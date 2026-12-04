import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";
import { goCpuStorageKey, newCpuMatch, saveCpuMatch } from "../src/variants/go/cpu";
import { white } from "../src/variants/go/rules";

const [exe, engineDir, weights] = process.argv.slice(2);
assert(exe && engineDir && weights, "Pass the Windows application, official engine directory and weights.");
const profile = await mkdtemp(join(tmpdir(), "dkt-go-whole-game-"));
const port = await openPort();
const app = spawnPreview(resolve(exe), profile, port);
let client: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  const w = client = await connectToApp(port);
  await w.call("Network.enable");
  await w.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await w.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
  assert.equal(await w.evaluate("navigator.onLine"), false);
  const cmd = (name: string) => w.click(`[data-go-cmd="${name}"]`);
  const tool = (name: string) => w.click(`[data-record-tool="${name}"]`);
  const scanStatus = () => w.text("[data-go-scan-status]");
  const selection = () => w.text("[data-go-scan-selection]");
  const progress = () => w.text("[data-go-progress]");
  const slots = () => w.evaluate<string[]>(`[localStorage.getItem("dragon-kings-table.variant.go"),
    localStorage.getItem(${JSON.stringify(goCpuStorageKey)})]`);
  const records = () => w.evaluate<{ id: number }[]>(`window.__TAURI_INTERNALS__.invoke("list_table_records", { variant: "go" })`);
  const record = (id: number) => w.evaluate<string>(`window.__TAURI_INTERNALS__.invoke("read_table_record", { variant: "go", id: ${id} })`);

  await w.click(".mobile-desk");
  await w.click('.desk-picker[open] [data-desk="go"]');
  await w.click('main [data-action="navigate"][data-route="variant-play"]');
  await cmd("start");
  await w.click('[data-go-point="40"]');
  await w.evaluate(`localStorage.setItem(${JSON.stringify(goCpuStorageKey)}, ${JSON.stringify(saveCpuMatch(newCpuMatch(white, 13)))})`);
  const before = await slots();
  const bringIn = async (size: number) => {
    await tool("library");
    await wait(() => w.count(".table-import textarea"), "SGF input");
    const sgf = `(;FF[4]GM[1]SZ[${size}]KM[7.5];B[dd];W[aa];B[];W[ee];B[bb];W[ff];B[];W[])`;
    await w.evaluate(`document.querySelector(".table-import textarea").value = ${JSON.stringify(sgf)}`);
    await w.click('.table-import [type="submit"]');
    await wait(() => w.count(".go-replay [data-go-whole-game]"), "whole analysis mounted");
    return (await records())[0]!.id;
  };

  const id9 = await bringIn(9);
  const record9 = await record(id9);
  await cmd("scan-start");
  await wait(async () => (await scanStatus())?.includes("KataGo 或权重不可用"), "missing engine notice");
  assert.equal(await w.count("[data-go-scan-output]:not([hidden])"), 0);
  const engine = join(profile, "engines", "katago");
  await mkdir(engine, { recursive: true });
  await cp(resolve(engineDir), engine, { recursive: true });
  await copyFile(resolve(weights), join(engine, "model.txt.gz"));

  await w.evaluate(`(() => {
    const original = window.fetch.bind(window);
    const wire = window.goScanWire = { searches: [], cancels: [], holdTurn: null, release: {} };
    window.fetch = async (url, init) => {
      const route = String(url).split("/").at(-1);
      const request = original(url, init);
      if (route !== "go_review_search" && route !== "cancel_table_analysis") return request;
      const row = await new Request(url, init).json();
      if (route === "cancel_table_analysis") {
        wire.cancels.push(row.requestId);
        return request;
      }
      if (!row.scanTurns) return request;
      wire.searches.push(row);
      const response = await request;
      row.status = response.headers.get("tauri-response");
      if (row.scanTurns[0] === wire.holdTurn) {
        wire.holdTurn = null;
        await new Promise(resolve => { wire.release[row.requestId] = resolve; });
      }
      return response;
    };
  })()`);
  interface Query { requestId: string; size: number; moves: string[]; scanTurns: number[]; status?: string }
  const searches = () => w.evaluate<Query[]>("window.goScanWire.searches");
  const pauseDelivery = (turn: number) => w.evaluate(`window.goScanWire.holdTurn = ${turn}`);
  const held = (newerThan = 0) => wait(async () => {
    const rows = await searches();
    const pending = await w.evaluate<string[]>("Object.keys(window.goScanWire.release)");
    return rows.slice(newerThan).find(row => pending.includes(row.requestId));
  }, "held native KataGo response", 29_000);
  const release = (row: Query) => w.evaluate(`(() => {
    window.goScanWire.release[${JSON.stringify(row.requestId)}]();
    delete window.goScanWire.release[${JSON.stringify(row.requestId)}];
  })()`);
  const cancelled = (row: Query) => wait(() => w.evaluate<boolean>(
    `window.goScanWire.cancels.includes(${JSON.stringify(row.requestId)})`), "native cancellation");
  const selectCurve = (step: number) => w.evaluate(`(() => {
    const range = document.querySelector("[data-go-whole-game] input");
    range.value = "${step}";
    range.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);

  await pauseDelivery(6);
  await cmd("scan-start");
  await wait(async () => (await scanStatus())?.includes("已处理 6 / 8"), "progress before the next batch");
  const tail = await held();
  assert.equal(tail.status, "ok");
  assert.equal(tail.size, 9);
  assert.deepEqual(tail.scanTurns, [6, 7]);
  assert.ok(tail.moves.includes("pass"));
  await selectCurve(2);
  assert.equal(await progress(), "操作 2 / 8");
  assert.match(await selection() ?? "", /2 手后 · [+-]?[0-9]+[.][0-9] 目 · 32 次访问/);
  await release(tail);
  await wait(async () => (await scanStatus())?.includes("扫描完成"), "whole game completed");
  await cmd("last");
  assert.match(await selection() ?? "", /死子确认/);
  assert.ok(!(await selection())?.includes("0.0 目"));
  const key = await wait(() => w.evaluate<string | null>(
    'document.querySelector("[data-go-scan-key]")?.dataset.goScanKey ?? null'), "real root swing key");
  await w.click(`[data-go-scan-key="${key}"]`);
  assert.equal(await progress(), `操作 ${key} / 8`);
  assert.match(await w.text(`[data-go-scan-key="${key}"]`) ?? "", /估计失/);
  await cmd("compare");
  await wait(() => w.count("[data-go-comparison]"), "existing same-root recorded move comparison", 56_000);
  await cmd("trial");
  assert.match(await w.text("[data-go-trial]") ?? "", /临时试走 · 0 手/);
  await cmd("trial-pass");
  assert.match(await w.text("[data-go-trial]") ?? "", /临时试走 · 1 手/);
  await cmd("clear-trial");
  assert.equal(await progress(), `操作 ${key} / 8`);
  await w.evaluate(`(() => {
    const seat = document.querySelector("[data-go-trial-seat]");
    seat.value = "${Number(key) % 2 ? 1 : 2}";
    seat.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await cmd("trial");
  await wait(async () => (await w.text("[data-go-trial] h2"))?.includes("1 手"), "native computer trial from the key position", 29_000);
  await cmd("clear-trial");
  assert.equal(await record(id9), record9);
  assert.deepEqual(await slots(), before);

  const id19 = await bringIn(19);
  const record19 = await record(id19);
  await pauseDelivery(0);
  await cmd("scan-start");
  const old19 = await held();
  assert.equal(old19.status, "ok");
  assert.equal(old19.size, 19);
  assert.deepEqual(old19.scanTurns, [0, 1, 2, 3, 4, 5]);
  await w.evaluate(`(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  })()`);
  await cancelled(old19);
  await release(old19);
  await w.evaluate("new Promise(resolve => setTimeout(resolve, 100))");
  assert.match(await scanStatus() ?? "", /已暂停.*已处理 0/);
  let seen = (await searches()).length;
  await pauseDelivery(0);
  await cmd("scan-start");
  const manual = await held(seen);
  await cmd("scan-stop");
  await cancelled(manual);
  await release(manual);
  assert.match(await scanStatus() ?? "", /已暂停.*已处理 0/);

  seen = (await searches()).length;
  await pauseDelivery(0);
  await cmd("scan-start");
  const leaving = await held(seen);
  assert.equal(leaving.status, "ok");
  await tool("library");
  await cancelled(leaving);
  await w.click(`[data-table-open="${id9}"]`);
  await wait(() => w.count(".go-replay [data-go-whole-game]"), "other record mounted");
  await release(leaving);
  await w.evaluate("new Promise(resolve => setTimeout(resolve, 100))");
  assert.equal(await scanStatus(), "");
  assert.equal(await w.count("[data-go-scan-output]:not([hidden])"), 0);
  assert.equal(await record(id19), record19);
  assert.equal(await record(id9), record9);
  assert.deepEqual(await slots(), before);
  assert.equal((await records()).length, 2);
  assert.ok(await w.evaluate("document.documentElement.scrollWidth <= 360"));
  await closeWindow(app);
  console.log("Native offline KataGo: serial 32-visit scan, pass, real key jump, both trial modes, 19-line async cancellation, intact SQLite archives and slots.");
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
