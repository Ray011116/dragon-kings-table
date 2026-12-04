import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";
import { goCpuStorageKey, newCpuMatch, saveCpuMatch } from "../src/variants/go/cpu";
import { sizes, white, type Size } from "../src/variants/go/rules";

const [exe, engineDir, weights] = process.argv.slice(2);
assert(exe && Boolean(engineDir) === Boolean(weights), "Pass the Windows executable, optionally with KataGo folder and weights.");
const basic = !engineDir;
const profile = await mkdtemp(join(tmpdir(), "dkt-go-replay-trial-"));
const view = ".go-replay";
const trial = "[data-go-trial] h2";
const branchNotice = "[data-go-trial-notice]";
type Client = Awaited<ReturnType<typeof connectToApp>>;
const cmd = (w: Client, name: string) => w.click(`${view} [data-go-cmd="${name}"]`);
const tool = (w: Client, name: string) => w.click(`[data-record-tool="${name}"]`);
const point = (w: Client, n: number) => w.click(`${view} [data-go-point="${n}"]`);
const choose = (w: Client, field: string, value: string) => w.evaluate(`(() => {
  const select = document.querySelector("[data-go-trial-${field}]");
  select.value = ${JSON.stringify(value)};
  select.dispatchEvent(new Event("change", { bubbles: true }));
})()`);
const slots = (w: Client) => w.evaluate<string[]>(`[
  localStorage.getItem("dragon-kings-table.variant.go"),
  localStorage.getItem(${JSON.stringify(goCpuStorageKey)})
]`);
const records = (w: Client) => w.evaluate<{ id: number }[]>(
  'window.__TAURI_INTERNALS__.invoke("list_table_records", { variant: "go" })');
const record = (w: Client, id: number) => w.evaluate<string>(
  `window.__TAURI_INTERNALS__.invoke("read_table_record", { variant: "go", id: ${id} })`);
const waitTurns = (w: Client, turns: number) => wait(async () => {
  const message = await w.text(branchNotice);
  if (message) throw new Error(message);
  return await w.text(trial) === `临时试走 · ${turns} 手`;
}, "temporary branch turn " + turns, 29_000);

async function importSource(w: Client, size: Size) {
  const sgf = `(;FF[4]GM[1]SZ[${size}]KM[7.5];B[dd];W[];B[gg];W[];B[])`;
  await tool(w, "library");
  await w.evaluate(`document.querySelector(".table-import textarea").value = ${JSON.stringify(sgf)}`);
  await w.click('.table-import [type="submit"]');
  await wait(() => w.count(view), "Go SGF record");
  await cmd(w, "next");
  await cmd(w, "next");
  assert.equal(await w.text("[data-go-progress]"), "操作 2 / 5");
  assert.match(await w.text(".go-status h2") ?? "", /白方停着/);
}

async function checkPendingUndo(w: Client, size: Size) {
  // Forward both commands to Tauri and delay delivery of one successful engine result.
  await w.evaluate(`(() => {
    const original = window.fetch.bind(window);
    let held = false;
    window.fetch = async (url, init) => {
      const search = String(url).endsWith("/go_review_search") && !held;
      const cancel = String(url).endsWith("/cancel_table_analysis");
      if (search) held = true;
      const native = original(url, init);
      const response = await native;
      if (search) {
        const query = await new Request(url, init).json();
        window.heldTrial = { ...query, status: response.headers.get("tauri-response") };
        await new Promise(resolve => { window.releaseTrial = resolve; });
      }
      if (cancel) window.cancelledTrial = await new Request(url, init).json();
      return response;
    };
  })()`);
  await point(w, 0);
  const held = await wait(() => w.evaluate<{ requestId: string; status: string; size: number; moves: string[] }>(
    "window.heldTrial"), "native trial response gate", 29_000);
  assert.equal(held.status, "ok");
  assert.equal(held.size, size);
  assert.deepEqual(held.moves, [`D${size - 3}`, "pass", `A${size}`]);
  await cmd(w, "trial-undo");
  const cancelled = await wait(() => w.evaluate<{ requestId: string }>("window.cancelledTrial"), "native cancellation");
  assert.equal(cancelled.requestId, held.requestId);
  await w.evaluate("window.releaseTrial(); new Promise(resolve => setTimeout(resolve, 150))");
  assert.equal(await w.text(trial), "临时试走 · 0 手");
  assert.equal(await w.count('.go-replay [data-go-point="0"] .go-stone'), 0);
  assert.equal(await w.text("[data-go-progress]"), "操作 2 / 5");
}

const port = await openPort();
const app = spawnPreview(resolve(exe), profile, port);
let client: Client | undefined;
try {
  const w = client = await connectToApp(port);
  await w.call("Network.enable");
  await w.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await w.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
  if (basic) await w.call("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36" });
  assert.equal(await w.evaluate("navigator.onLine"), false);
  await w.click(".mobile-desk");
  await w.click('.desk-picker[open] [data-desk="go"]');
  await w.click('main [data-action="navigate"][data-route="variant-play"]');
  await w.click('[data-go-cmd="start"]');
  await w.click('[data-go-point="40"]');
  await w.evaluate(`localStorage.setItem(${JSON.stringify(goCpuStorageKey)}, ${JSON.stringify(saveCpuMatch(newCpuMatch(white)))})`);
  const before = await slots(w);

  for (const size of sizes) {
    await importSource(w, size);
    const entries = await records(w);
    const saved = await record(w, entries[0]!.id);
    assert.equal(await w.count(`${view} [data-go-point]`), size ** 2);
    await cmd(w, "trial");
    await cmd(w, "trial-pass");
    assert.match(await w.text("[data-go-analysis-notice]") ?? "", /死子确认/);
    await cmd(w, "trial-undo");
    assert.equal(await w.text(trial), "临时试走 · 0 手");
    assert.equal(await w.count('[data-go-cmd="trial-undo"]:disabled'), 1);
    await cmd(w, "clear-trial");
    assert.equal(await w.text("[data-go-progress]"), "操作 2 / 5");

    await choose(w, "seat", "1");
    if (!basic && size === 9) {
      await cmd(w, "trial");
      await point(w, 0);
      await wait(async () => (await w.text(branchNotice))?.includes("model.txt.gz"), "missing engine on temporary branch");
      await cmd(w, "trial-basic");
      await waitTurns(w, 2);
      assert.match(await w.text("[data-go-trial]") ?? "", /基础电脑/);
      await cmd(w, "clear-trial");
      const engine = join(profile, "engines", "katago");
      await mkdir(engine, { recursive: true });
      await cp(resolve(engineDir!), engine, { recursive: true });
      await copyFile(resolve(weights!), join(engine, "model.txt.gz"));
    }
    await choose(w, "engine", basic ? "basic" : "katago");
    await cmd(w, "trial");
    if (!basic && size === 9) await checkPendingUndo(w, size);
    await point(w, 0);
    await waitTurns(w, 2);
    assert.match(await w.text("[data-go-trial]") ?? "", /轮到黑方.*你执黑/);
    await cmd(w, "trial-undo");
    assert.equal(await w.text(trial), "临时试走 · 1 手");
    assert.match(await w.text("[data-go-trial]") ?? "", /电脑落子已暂停/);
    assert.equal(await w.count(`${view} [data-go-point]:enabled`), 0);
    if (!basic && size === 9) {
      await cmd(w, "analyze");
      assert.match(await wait(() => w.text("[data-go-analysis-result]"), "paused trial analysis", 29_000), /黑方视角/);
      assert.equal(await w.count(`${view} [data-go-point]:enabled`), 0);
    }
    await cmd(w, "trial-continue");
    await waitTurns(w, 2);
    assert.equal(await w.count("[data-go-analysis-result]"), 0);
    await cmd(w, "clear-trial");
    assert.equal(await w.count('[data-go-cmd="compare"]:enabled'), 1);

    await choose(w, "seat", "2");
    await cmd(w, "trial");
    await waitTurns(w, 1);
    if (basic) assert.match(await w.text("[data-go-analysis-notice]") ?? "", /死子确认/);
    else assert.match(await w.text("[data-go-trial]") ?? "", /你执白/);
    await cmd(w, "trial-undo");
    assert.equal(await w.text(trial), "临时试走 · 0 手");
    assert.match(await w.text("[data-go-trial]") ?? "", /电脑落子已暂停/);
    await cmd(w, "clear-trial");
    assert.equal(await w.text("[data-go-progress]"), "操作 2 / 5");
    assert.equal(await w.count(`${view} .go-stone`), 1);
    await cmd(w, "last");
    assert.equal(await w.count('[data-go-cmd="trial"]:disabled'), 1);
    assert.match(await w.text("[data-go-analysis-notice]") ?? "", /死子确认/);
    assert.deepEqual(await records(w), entries);
    assert.equal(await record(w, entries[0]!.id), saved);
    assert.deepEqual(await slots(w), before);
    console.log(`${size} 路双人试走、两种执色、暂停续走与原谱保留通过。`);
  }
  assert.ok(await w.evaluate("document.documentElement.scrollWidth <= 360"));
  await closeWindow(app);
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
