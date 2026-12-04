import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";
import { goCpuStorageKey, restoreCpuMatch } from "../src/variants/go/cpu";
import { sizes, type Size } from "../src/variants/go/rules";

const [exe, engineDir, weights] = process.argv.slice(2);
assert(exe && Boolean(engineDir) === Boolean(weights), "Pass the Windows executable, optionally with KataGo folder and weights.");
const profile = await mkdtemp(join(tmpdir(), "dkt-go-live-analysis-"));
const local = ".go-table:not(.go-cpu):not([hidden])";
const cpu = ".go-cpu";
const result = "[data-go-live-analysis-result]";
const candidate = "[data-go-live-candidate]";
const hint = "[data-go-live-analysis-status]";
type Client = Awaited<ReturnType<typeof connectToApp>>;
const cmd = (w: Client, scope: string, name: string) => w.click(`${scope} [data-go-cmd="${name}"]`);
const point = (w: Client, scope: string, n: number) => w.click(`${scope} [data-go-point="${n}"]`);
const localSlot = (w: Client) => w.evaluate<string>('localStorage.getItem("dragon-kings-table.variant.go")');
const cpuSlot = (w: Client) => w.evaluate<string>(`localStorage.getItem(${JSON.stringify(goCpuStorageKey)})`);
const pick = (w: Client, selector: string, value: number | string) => w.evaluate(`(() => {
  const select = document.querySelector(${JSON.stringify(selector)});
  select.value = ${JSON.stringify(String(value))};
  select.dispatchEvent(new Event("change", { bubbles: true }));
})()`);
const analyze = (w: Client, scope: string) => cmd(w, scope, "live-analyze");
const disabled = (w: Client, scope: string) => w.count(`${scope} [data-go-cmd=live-analyze]:disabled`);
const readAnalysis = (w: Client, scope: string) => wait(() => w.text(`${scope} ${result}`), "live KataGo result", 29_000);

async function start(w: Client, scope: string, size: Size, restarting: boolean) {
  const isCpu = scope === cpu;
  if (restarting) await cmd(w, scope, isCpu ? "new-cpu" : "new");
  await pick(w, `${scope} ${restarting ? "dialog " : ""}[data-go-${isCpu ? "cpu-" : ""}size]`, size);
  await cmd(w, scope, restarting ? "accept-new" : isCpu ? "start-cpu" : "start");
}

async function installWireProbe(w: Client) {
  // Preserve the native calls. The test can hold replies or substitute one pass candidate.
  await w.evaluate(`(() => {
    const original = window.fetch.bind(window);
    const probe = window.goWire = { hold: {}, rows: [], release: {}, pass: false };
    window.fetch = async (url, init) => {
      const command = String(url).split("/").at(-1);
      const kind = command === "go_review_search" ? "search" : command === "cancel_table_analysis" ? "cancel" : null;
      const native = original(url, init);
      if (!kind) return native;
      const hold = probe.hold[kind];
      delete probe.hold[kind];
      const pass = kind === "search" && probe.pass;
      if (pass) probe.pass = false;
      const { requestId, size, moves } = await new Request(url, init).json();
      const row = { kind, requestId, size, moves, status: null };
      probe.rows.push(row);
      const response = await native;
      row.status = response.headers.get("tauri-response");
      if (hold) await new Promise(resolve => { probe.release[requestId + kind] = resolve; });
      if (!pass || row.status !== "ok") return response;
      const body = await response.json();
      body.moveInfos = [{ ...body.moveInfos[0], move: body.moveInfos[0].move, visits: 0 },
        { ...body.moveInfos[0], move: "pass", order: 1 }];
      return new Response(JSON.stringify(body), { headers: response.headers });
    };
  })()`);
}

interface WireRow { kind: "search" | "cancel"; requestId: string; size?: number; moves?: string[]; status?: string }
const wire = (w: Client) => w.evaluate<WireRow[]>("window.goWire.rows");
const latest = async (w: Client, kind: WireRow["kind"]) => (await wire(w)).filter(row => row.kind === kind).at(-1);
const release = (w: Client, row: WireRow) => w.evaluate(`window.goWire.release[${JSON.stringify(row.requestId + row.kind)}]()`);
const cancelled = (w: Client, id: string) => wait(async () => {
  const row = await latest(w, "cancel");
  return row?.requestId === id && row.status === "ok" ? row : null;
}, "native cancellation acknowledged");
const flushReply = (w: Client) => w.evaluate("new Promise(resolve => setTimeout(resolve, 100))");
async function holdSuccess(w: Client, scope: string) {
  await w.evaluate("window.goWire.hold.search = true");
  const previous = (await latest(w, "search"))?.requestId;
  await analyze(w, scope);
  return wait(async () => {
    const row = await latest(w, "search");
    return row?.requestId !== previous && row?.status === "ok" ? row : null;
  }, "held successful native analysis", 29_000);
}

const port = await openPort();
const app = spawnPreview(resolve(exe), profile, port);
let w: Client | undefined;
try {
  w = await connectToApp(port);
  await w.call("Network.enable");
  await w.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await w.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
  if (!engineDir) await w.call("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36" });
  assert.equal(await w.evaluate("navigator.onLine"), false);
  await w.click(".mobile-desk");
  await w.click('.desk-picker[open] [data-desk="go"]');
  await w.click('main [data-action="navigate"][data-route="variant-play"]');
  await wait(() => w!.count("[data-go-size]"), "Go mounted");
  await start(w, local, 9, false);
  await point(w, local, 0);
  if (engineDir && weights) {
    await analyze(w, local);
    await wait(async () => (await w!.text(`${local} ${hint}`))?.includes("model.txt.gz"), "missing local KataGo");
    const dir = join(profile, "engines", "katago");
    await mkdir(dir, { recursive: true });
    await cp(resolve(engineDir), dir, { recursive: true });
    await copyFile(resolve(weights), join(dir, "model.txt.gz"));
    await installWireProbe(w);

    for (const size of sizes) {
      if (size !== 9) {
        await start(w, local, size, true);
        await point(w, local, 0);
      }
      const before = await localSlot(w);
      await analyze(w, local);
      assert.match(await readAnalysis(w, local), /黑方视角 · 目差 .*目 · 胜率 .*% · .*次访问/);
      assert.match(await w.text(`${local} ${candidate}`) ?? "", /^首选/);
      assert(await w.count(`${local} [data-go-recommendation]`));
      const search = await latest(w, "search");
      assert.equal(search?.size, size);
      assert.deepEqual(search?.moves, ["A" + size]);
      assert.equal(await localSlot(w), before);

      await cmd(w, local, "open-cpu");
      await wait(() => w!.count(cpu), "Go CPU mounted");
      await start(w, cpu, size, size !== 9);
      const humanTurn = await cpuSlot(w);
      await analyze(w, cpu);
      assert.match(await readAnalysis(w, cpu), /黑方视角/);
      assert.equal(await cpuSlot(w), humanTurn);
      assert.equal(await localSlot(w), before);

      if (size === 9) {
        const old = await holdSuccess(w, cpu);
        await w.evaluate("window.goWire.hold.cancel = true");
        await point(w, cpu, 0);
        const cancellation = await cancelled(w, old.requestId);
        assert.equal((await latest(w, "search"))?.requestId, old.requestId);
        assert.equal(await disabled(w, cpu), 1);
        assert.match(await w.text(`${cpu} ${hint}`) ?? "", /自己的回合/);
        await release(w, old);
        await flushReply(w);
        assert.equal(await w.count(`${cpu} ${result}`), 0);
        assert.equal((await latest(w, "search"))?.requestId, old.requestId);
        await release(w, cancellation);
      } else {
        await point(w, cpu, 0);
      }
      await wait(async () => restoreCpuMatch(await cpuSlot(w!))?.game.moves === 2, "real CPU reply", 29_000);
      assert.equal(await w.count(`${cpu} ${result}`), 0);
      await cmd(w, cpu, "leave-cpu");
      assert.equal(await w.count(`${local} ${result}`), 0);
      assert.equal(await localSlot(w), before);
      console.log(`${size} 路同屏与人机真实分析、棋盘候选和存档隔离通过。`);
    }

    const old = await holdSuccess(w, local);
    await cmd(w, local, "undo");
    await cancelled(w, old.requestId);
    await release(w, old);
    await flushReply(w);
    assert.equal(await w.count(result), 0);
    await cmd(w, local, "pass");
    await w.evaluate("window.goWire.pass = true");
    await analyze(w, local);
    await readAnalysis(w, local);
    assert.match(await w.text('[data-go-live-candidate="pass"]') ?? "", /首选 · 停着/);
    assert.equal(await w.count("[data-go-recommendation]"), 0);
    assert.deepEqual((await latest(w, "search"))?.moves, ["pass"]);

    const hidden = await holdSuccess(w, local);
    await w.evaluate(`(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    })()`);
    await cancelled(w, hidden.requestId);
    await release(w, hidden);
    await flushReply(w);
    assert.equal(await w.count(result), 0);
    await cmd(w, local, "pass");
    assert.equal(await disabled(w, local), 1);
    assert.match(await w.text(hint) ?? "", /死子确认/);
    await cmd(w, local, "resume");
    assert.equal(await disabled(w, local), 1);
    assert.match(await w.text(hint) ?? "", /争议续弈/);

    await start(w, local, 19, true);
    const replacing = await holdSuccess(w, local);
    await cmd(w, local, "new");
    await cancelled(w, replacing.requestId);
    await release(w, replacing);
    await flushReply(w);
    await cmd(w, local, "cancel");
    assert.equal(await w.count(result), 0);
    const leaving = await holdSuccess(w, local);
    await w.click('.desk-bottom [data-route="home"]');
    await cancelled(w, leaving.requestId);
    await release(w, leaving);
    assert.equal(await w.count(result), 0);
  } else {
    assert.equal(await disabled(w, local), 1);
    assert.match(await w.text(hint) ?? "", /尚无本机 KataGo 分析/);
    await cmd(w, local, "open-cpu");
    await start(w, cpu, 9, false);
    assert.equal(await disabled(w, cpu), 1);
    assert.match(await w.text(`${cpu} ${hint}`) ?? "", /基础电脑/);
    await point(w, cpu, 0);
    await wait(async () => restoreCpuMatch(await cpuSlot(w!))?.game.moves === 2, "offline basic CPU reply");
    console.log("Android 用户代理下显示分析不可用，基础电脑正常应手。");
  }
  assert.ok(await w.evaluate("document.documentElement.scrollWidth <= 360"));
  await closeWindow(app);
} finally {
  w?.ws.close();
  if (app.exitCode === null) app.kill();
}
