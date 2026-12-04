import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";
import { goCpuStorageKey, newCpuMatch, restoreCpuMatch, saveCpuMatch } from "../src/variants/go/cpu";
import { black, createGame, restoreGame, saveGame, sizes } from "../src/variants/go/rules";

const [exe, engineDir, weights] = process.argv.slice(2);
assert(exe && Boolean(engineDir) === Boolean(weights), "Pass the Windows executable, optionally with KataGo folder and weights.");
const basic = !engineDir;
type Client = Awaited<ReturnType<typeof connectToApp>>;
const command = (w: Client, name: string) => w.click(`[data-go-cmd="${name}"]`);
const point = (w: Client, n: number) => w.click(`.go-table:not([hidden]) [data-go-point="${n}"]`);
const liveRaw = (w: Client) => w.evaluate<string>('localStorage.getItem("dragon-kings-table.variant.go")');
const cpuRaw = (w: Client) => w.evaluate<string>(`localStorage.getItem(${JSON.stringify(goCpuStorageKey)})`);
const shelf = (w: Client) => w.evaluate<{ id: number }[]>(
  'window.__TAURI_INTERNALS__.invoke("list_table_records", { variant: "go", finished: true })');
const archived = (w: Client, id: number) => w.evaluate<string>(
  `window.__TAURI_INTERNALS__.invoke("read_table_record", { variant: "go", id: ${id} })`);

async function launch(profile: string, check: (w: Client) => Promise<void>) {
  const port = await openPort();
  const app = spawnPreview(resolve(exe!), profile, port);
  let w: Client | undefined;
  try {
    w = await connectToApp(port);
    await w.call("Network.enable");
    await w.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await w.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    if (basic) await w.call("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36" });
    assert.equal(await w.evaluate("navigator.onLine"), false);
    await w.click(".mobile-desk");
    await w.click('.desk-picker[open] [data-desk="go"]');
    await check(w);
    await closeWindow(app);
  } finally {
    w?.ws.close();
    if (app.exitCode === null) app.kill();
  }
}

async function waitWhiteReply(w: Client) {
  return wait(async () => {
    const match = restoreCpuMatch(await cpuRaw(w))!;
    return match.game.moves === 2 && match.game.turn === black ? match : null;
  }, "CPU's legal White reply", 29_000);
}

async function cancelPending(w: Client, move: number) {
  // Run the original IPC and hold only its response to make the stale-result test deterministic.
  await w.evaluate(`(() => {
    const fetchNative = window.fetch.bind(window);
    const traces = window.goTrace = {};
    const gate = new Promise(resolve => { window.releaseGoReply = resolve; });
    let held = false;
    window.fetch = async (url, init) => {
      const text = String(url);
      const search = text.endsWith("/go_review_search") && !held;
      const cancel = text.endsWith("/cancel_table_analysis");
      if (search) held = true;
      const native = fetchNative(url, init);
      if (search || cancel) {
        const { requestId } = await new Request(url, init).json();
        traces[search ? "search" : "cancel"] = requestId;
      }
      const response = await native;
      if (search) {
        const status = response.headers.get("tauri-response");
        traces.response = { status, error: status === "error" ? await response.clone().text() : "" };
        await gate;
      }
      return response;
    };
  })()`);
  await point(w, move);
  const id = await wait(() => w.evaluate<string>("window.goTrace.search"), "native analysis dispatched");
  assert.equal(await w.text(".go-cpu .go-status h2"), "电脑思考中…");
  await command(w, "undo-cpu");
  assert.equal(await wait(() => w.evaluate<string>("window.goTrace.cancel"), "native cancel dispatched"), id);
  const response = await wait(() => w.evaluate<{ status: string; error: string }>("window.goTrace.response"), "held native response", 29_000);
  if (response.status === "error") assert.match(response.error, /引擎计算已取消/);
  else assert.equal(response.status, "ok");
  await w.evaluate("window.releaseGoReply(); new Promise(resolve => setTimeout(resolve, 150))");
  const undone = restoreCpuMatch(await cpuRaw(w))!;
  assert.equal(undone.game.moves, 0);
  assert.equal(undone.paused, false);
  assert.match(await w.text(".go-cpu .go-status h2") ?? "", /轮到你/);
  console.log(`真实原生搜索与撤销请求使用相同 ID，迟到的响应未写入（${response.error || response.status}）。`);
}

for (const size of sizes) {
  const profile = await mkdtemp(join(tmpdir(), "dkt-go-undo-"));
  if (engineDir && weights) {
    const engine = join(profile, "engines", "katago");
    await mkdir(engine, { recursive: true });
    await cp(resolve(engineDir), engine, { recursive: true });
    await copyFile(resolve(weights), join(engine, "model.txt.gz"));
  }
  let singlePass = "";
  let paused = "";
  await launch(profile, async w => {
    if (size !== 19) {
      await w.evaluate(`localStorage.setItem("dragon-kings-table.variant.go", ${JSON.stringify(saveGame(createGame(size)))})`);
      await w.evaluate(`localStorage.setItem(${JSON.stringify(goCpuStorageKey)}, ${JSON.stringify(saveCpuMatch(newCpuMatch(black, size)))})`);
    }
    await w.click('main [data-action="navigate"][data-route="variant-play"]');
    await wait(() => w.count("[data-go-boardname]"), "Go board mounted");
    if (size === 19) await command(w, "start");
    assert.equal(await w.text("[data-go-boardname]"), `${size} 路棋盘`);
    assert.equal(await w.count('[data-go-cmd="undo"]'), 0);
    const points = [19, 20, 11, 28, 21, 30, 80, 38, 29].map(p =>
      p === 80 ? size ** 2 - 1 : Math.floor(p / 9) * size + p % 9);
    for (const p of points.slice(0, -1)) await point(w, p);
    const before = await liveRaw(w);
    await point(w, points[8]!);
    assert.equal(restoreGame(await liveRaw(w))?.captured[black], 1);
    await command(w, "undo");
    assert.equal(await liveRaw(w), before);
    await point(w, points[8]!);
    const afterCapture = await liveRaw(w);
    await point(w, points[1]!);
    assert.match(await w.text(".go-feedback") ?? "", /劫/);
    assert.equal(await liveRaw(w), afterCapture);

    await command(w, "pass");
    singlePass = await liveRaw(w);
    await command(w, "pass");
    await point(w, points[8]!);
    await command(w, "agree-1");
    await command(w, "agree-2");
    assert.equal(restoreGame(await liveRaw(w))?.phase, "scored");
    assert.match(await w.text(".go-count + .go-note") ?? "", /黑贴 3¾ 子/);
    const terminal = await liveRaw(w);
    const record = await wait(async () => (await shelf(w))[0], "automatic terminal archive");
    assert.equal(await archived(w, record.id), terminal);
    await command(w, "undo");
    assert.equal(await liveRaw(w), singlePass);
    assert.equal(await w.count(".go-count"), 0);
    assert.equal(await archived(w, record.id), terminal);

    await command(w, "open-cpu");
    if (size === 19) await command(w, "start-cpu");
    if (!basic && size === 9) await cancelPending(w, 0);
    await point(w, 0);
    const replied = await waitWhiteReply(w);
    await command(w, "undo-cpu");
    paused = await cpuRaw(w);
    const undone = restoreCpuMatch(paused)!;
    assert.equal(undone.id, replied.id);
    assert.equal(undone.game.moves, 1);
    assert.equal(undone.game.size, size);
    assert.equal(undone.paused, true);
    assert.equal(undone.game.board[0], black);
    assert.equal(await w.text(".go-cpu .go-status h2"), "电脑落子已暂停");
    assert.equal(await liveRaw(w), singlePass);
  });
  await launch(profile, async w => {
    await w.click('main [data-action="desk-resume"][data-route="variant-cpu"]');
    await wait(() => w.count('[data-go-cmd="continue-cpu"]'), "persistent CPU pause");
    assert.equal(await cpuRaw(w), paused);
    await command(w, "continue-cpu");
    const resumed = await waitWhiteReply(w);
    assert.equal(resumed.game.size, size);
    assert.equal(resumed.paused, false);
    assert.equal(await liveRaw(w), singlePass);
    await w.click('.desk-bottom [data-route="home"]');
    await w.click('main [data-action="desk-resume"][data-route="variant-play"]');
    await wait(() => w.count('[data-go-cmd="pass"]'), "same-screen continuation");
    assert.match(await w.text(".go-status p") ?? "", /再次停着将进入死子确认/);
    assert.equal(await liveRaw(w), singlePass);
  });
  console.log(`${size} 路同屏提子、劫、终局回退与人机暂停续局通过。`);
}
