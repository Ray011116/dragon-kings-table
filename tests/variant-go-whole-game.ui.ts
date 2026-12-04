import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { latencyQueries } from "../scripts/analysis/go/scan-latency";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";
import { goCpuStorageKey, newCpuMatch, saveCpuMatch } from "../src/variants/go/cpu";
import { white } from "../src/variants/go/rules";

const [exe, engineDir, weights] = process.argv.slice(2);
assert(exe && engineDir && weights, "Pass the Windows application, official engine directory and weights.");
const profile = await mkdtemp(join(tmpdir(), "dkt-go-whole-game-"));
const port = await openPort();
const app = spawnPreview(resolve(exe), profile, port);
const exec = promisify(execFile);
const enginePids = async () => {
  assert(app.pid);
  const { stdout } = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    `(Get-CimInstance Win32_Process -Filter "ParentProcessId = ${app.pid} AND Name = 'katago.exe'").ProcessId`,
  ], { windowsHide: true, timeout: 8_000 });
  return stdout.trim().split(/\s+/).filter(Boolean).map(Number);
};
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
  const metric = (name: string) => w.click(`[data-go-scan-metric="${name}"]`);
  const pressedMetric = () => w.text('[data-go-scan-metric][aria-pressed="true"]');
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
    const wire = window.goScanWire = { searches: [], cancels: [], engineCalls: 0, holdTurn: null, release: {} };
    window.fetch = async (url, init) => {
      const route = String(url).split("/").at(-1);
      const request = original(url, init);
      if (["go_review_search", "go_katago_available", "go_scan_engine_identity", "cancel_table_analysis"].includes(route)) wire.engineCalls++;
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
        await new Promise(resolve => { wire.release[row.requestId + ":" + row.scanTurns[0]] = resolve; });
      }
      return response;
    };
  })()`);
  interface Query { requestId: string; size: number; moves: string[]; scanTurns: number[]; scanMore: boolean; scanEngineKey: string; status?: string }
  const replyKey = (row: Query) => `${row.requestId}:${row.scanTurns[0]}`;
  const searches = () => w.evaluate<Query[]>("window.goScanWire.searches");
  const engineCalls = () => w.evaluate<number>("window.goScanWire.engineCalls");
  const pauseDelivery = (turn: number) => w.evaluate(`window.goScanWire.holdTurn = ${turn}`);
  const held = (newerThan = 0) => wait(() => w.evaluate<Query | null>(`(() => {
    const wire = window.goScanWire;
    return wire.searches.slice(${newerThan}).find(row =>
      Object.hasOwn(wire.release, row.requestId + ":" + row.scanTurns[0])) ?? null;
  })()`), "held native KataGo response", 29_000);
  const release = (row: Query) => w.evaluate(`(() => {
    window.goScanWire.release[${JSON.stringify(replyKey(row))}]();
    delete window.goScanWire.release[${JSON.stringify(replyKey(row))}];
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
  const opening = (await searches())[0]!;
  assert.equal(opening.requestId, tail.requestId);
  assert.equal(opening.scanMore, true);
  assert.equal(tail.scanMore, false);
  assert.equal(tail.scanEngineKey, opening.scanEngineKey);
  assert.ok(opening.scanEngineKey);
  assert.ok(tail.moves.includes("pass"));
  await selectCurve(2);
  assert.equal(await progress(), "操作 2 / 8");
  assert.match(await selection() ?? "", /2 手后 · [+-]?[0-9]+[.][0-9] 目 · 32 次访问/);
  const callsWhileScanning = await engineCalls();
  await metric("winrate");
  assert.equal(await pressedMetric(), "胜率");
  assert.match(await w.text("[data-go-scan-axis]") ?? "", /黑方视角 · 胜率（%）/);
  assert.equal(await progress(), "操作 2 / 8");
  assert.match(await selection() ?? "", /2 手后 · [0-9]+[.][0-9]% · 32 次访问/);
  await selectCurve(6);
  assert.match(await selection() ?? "", /6 手后 · 暂未扫描/);
  assert.equal(await engineCalls(), callsWhileScanning);
  await cmd("scan-stop");
  await cancelled(tail);
  await release(tail);
  assert.match(await scanStatus() ?? "", /已暂停.*已处理 6/);
  assert.match(await selection() ?? "", /6 手后 · 暂未扫描/);
  const callsAtPause = await engineCalls();
  await metric("scoreLead");
  await metric("winrate");
  assert.equal(await engineCalls(), callsAtPause);
  const seenBeforeResume = (await searches()).length;
  await tool("library");
  await w.click(`[data-table-open="${id9}"]`);
  await wait(async () => (await scanStatus())?.includes("已暂停 · 已处理 6"), "restored paused report from the archive list");
  assert.equal(await pressedMetric(), "胜率");
  await selectCurve(6);
  assert.match(await selection() ?? "", /6 手后 · 暂未扫描/);
  assert.equal((await searches()).length, seenBeforeResume);
  await pauseDelivery(6);
  await cmd("scan-start");
  const resumed = await held(seenBeforeResume);
  assert.notEqual(resumed.requestId, tail.requestId);
  assert.deepEqual(resumed.scanTurns, tail.scanTurns);
  await release(resumed);
  await wait(async () => (await scanStatus())?.includes("扫描完成"), "whole game completed");
  assert.equal(await pressedMetric(), "胜率");
  assert.equal(await progress(), "操作 6 / 8");
  assert.match(await selection() ?? "", /6 手后 · [0-9]+[.][0-9]% · 32 次访问/);
  await cmd("last");
  assert.match(await selection() ?? "", /死子确认/);
  assert.ok(!(await selection())?.includes("%"));
  const key = await wait(() => w.evaluate<string | null>(
    'document.querySelector("[data-go-scan-key]")?.dataset.goScanKey ?? null'), "real root swing key");
  await w.click(`[data-go-scan-key="${key}"]`);
  assert.equal(await progress(), `操作 ${key} / 8`);
  const selectedKey = `[data-go-scan-key="${key}"][aria-current="step"]`;
  const keyText = await w.text(selectedKey);
  assert.match(keyText ?? "", /估计失.*目/);
  const callsAtKey = await engineCalls();
  await metric("scoreLead");
  assert.equal(await w.text(selectedKey), keyText);
  assert.equal(await progress(), `操作 ${key} / 8`);
  assert.equal(await engineCalls(), callsAtKey);
  await cmd("compare");
  await wait(() => w.count("[data-go-comparison]"), "existing same-root recorded move comparison", 56_000);
  await cmd("trial");
  assert.match(await w.text("[data-go-trial]") ?? "", /临时试走 · 0 手/);
  await cmd("trial-pass");
  assert.match(await w.text("[data-go-trial]") ?? "", /临时试走 · 1 手/);
  const beforeMetric = await w.evaluate<string>('document.querySelector("[data-go-board]").innerHTML');
  const callsInTrial = await engineCalls();
  await w.call("Emulation.setDeviceMetricsOverride", { width: 320, height: 780, deviceScaleFactor: 1, mobile: true });
  await metric("winrate");
  assert.equal(await w.text(selectedKey), keyText);
  assert.equal(await progress(), `操作 ${key} / 8`);
  assert.match(await w.text("[data-go-trial]") ?? "", /临时试走 · 1 手/);
  assert.equal(await w.evaluate('document.querySelector("[data-go-board]").innerHTML'), beforeMetric);
  assert.equal(await engineCalls(), callsInTrial);
  assert.ok(await w.evaluate(`Array.from(document.querySelectorAll("[data-go-scan-metric]")).every(button => {
    const area = button.getBoundingClientRect();
    return area.width > 0 && area.height >= 44 && area.left >= 0 && area.right <= 320;
  })`));
  await w.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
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
  assert.equal(await w.count("[data-go-scan-output]:not([hidden])"), 0, "different record cannot inherit the finished report");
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
  assert.notEqual(manual.requestId, old19.requestId);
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
  await wait(async () => (await scanStatus())?.includes("扫描完成"), "finished report reopened");
  await release(leaving);
  assert.equal((await searches()).length, seen + 1);
  assert.equal(await pressedMetric(), "胜率");
  const callsAtRestore = await engineCalls();
  await metric("scoreLead");
  await w.click(`[data-go-scan-key="${key}"]`);
  await w.evaluate(`document.querySelector("[data-go-trial-seat]").value = "manual"`);
  await cmd("trial");
  assert.equal(await progress(), `操作 ${key} / 8`);
  assert.match(await w.text("[data-go-trial] h2") ?? "", /临时试走 · 0 手/);
  assert.equal(await engineCalls(), callsAtRestore);
  await cmd("clear-trial");
  assert.equal(await record(id19), record19);
  assert.equal(await record(id9), record9);
  assert.deepEqual(await slots(), before);
  assert.equal((await records()).length, 2);
  assert.ok(await w.evaluate("document.documentElement.scrollWidth <= 360"));

  const invoke = <T>(route: string, input: object) => w.evaluate<T>(
    `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(route)}, ${JSON.stringify(input)})`);
  const file = join(engine, "model.txt.gz");
  const { atime, mtime } = await stat(file);
  const identity = await invoke<string>("go_scan_engine_identity", {});
  await utimes(file, atime, new Date(mtime.getTime() + 3000));
  assert.notEqual(await invoke<string>("go_scan_engine_identity", {}), identity);
  await tool("library");
  await w.click(`[data-table-open="${id9}"]`);
  await wait(() => w.count('[data-go-cmd="scan-start"]:enabled'), "new engine identity checked");
  assert.equal(await w.count("[data-go-scan-output]:not([hidden])"), 0, "changing the model stamp invalidates the old report");
  assert.equal((await searches()).length, seen + 1);
  const batch = async (requestId: string, size: 9 | 19, batchIndex: number, scanMore: boolean) => {
    const fixture = latencyQueries(size)[batchIndex]!;
    const result = await invoke<{ rootInfo: { visits: number } }[]>("go_review_search", {
      requestId, size, moves: fixture.moves.map(([, move]) => move), scanTurns: fixture.analyzeTurns, scanMore,
    });
    assert.deepEqual(result.map(reply => reply.rootInfo.visits), [32, 32, 32, 32, 32, 32]);
  };
  const parkedPid = async () => {
    const pids = await enginePids();
    assert.equal(pids.length, 1, "only one engine process is parked for this app");
    return pids[0]!;
  };
  assert.deepEqual(await enginePids(), []);
  await batch("pid-reuse", 9, 0, true);
  const openingPid = await parkedPid();
  await batch("pid-reuse", 9, 1, true);
  assert.equal(await parkedPid(), openingPid);
  await batch("pid-reuse", 9, 2, false);
  assert.deepEqual(await enginePids(), []);

  await batch("pid-expiry", 19, 0, true);
  await parkedPid();
  await wait(async () => !(await enginePids()).length, "idle expiry releases KataGo", 8_000);
  await batch("pid-cancel", 19, 0, true);
  await parkedPid();
  await invoke("cancel_table_analysis", { requestId: "pid-cancel" });
  assert.deepEqual(await enginePids(), []);
  await batch("pid-foreground", 19, 0, true);
  const foreground = await invoke<{ rootInfo: { visits: number } }>("go_review_search", {
    requestId: "pid-single", size: 19, moves: ["D4"],
  });
  assert.equal(foreground.rootInfo.visits, 128);
  assert.deepEqual(await enginePids(), []);

  await batch("pid-close", 9, 0, true);
  await parkedPid();
  await closeWindow(app);
  assert.deepEqual(await enginePids(), []);
  console.log("Native offline KataGo: paused and completed reports reopen, two records stay isolated, the engine stamp invalidates, PID reuse and 128-visit foreground.");
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
