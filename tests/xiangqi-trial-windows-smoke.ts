import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";
import { cpuStorageKey } from "../src/variants/xiangqi/cpu";
import { iccsPoint, importRecord } from "../src/variants/xiangqi/record";

const data = await mkdtemp(join(tmpdir(), "dkt-xiangqi-trial-"));
const port = await openPort();
const app = spawnPreview(resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe"), data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  browser = await connectToApp(port);
  const { call, click, count, evaluate, text } = browser;
  await switchTable(browser, "xiangqi");
  await call("Network.enable");
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  assert.equal(await evaluate("navigator.onLine"), false);
  await call("Emulation.setDeviceMetricsOverride", { width: 360, height: 850, deviceScaleFactor: 1, mobile: true });
  await wait(() => evaluate("innerWidth === 360"), "360px viewport");

  const slots = () => evaluate<string[]>(`["dragon-kings-table.variant.xiangqi", ${JSON.stringify(cpuStorageKey)}].map(k => localStorage.getItem(k))`);
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await wait(() => count('.xq-table [data-xq-cmd="undo"]'), "live Xiangqi board");
  const before = await slots();
  await click('[data-record-tool="library"]');
  const record = "b2b9 a9b9";
  await evaluate(`document.querySelector(".table-import textarea").value = ${JSON.stringify(record)}`);
  await click('.table-import [type="submit"]');
  await wait(() => count(".xq-replay"), "imported real archive");
  const cmd = (name: string) => click(`[data-xq-${name}]`);
  const seat = (side: string) => evaluate(`document.querySelector("[data-xq-trial-seat]").value = ${JSON.stringify(side)}`);
  const round = () => text(".xq-replay .xq-round");
  const status = () => text(".xq-replay .xq-status h2");
  const piece = (point: string) => text(`.xq-replay [data-xq-point="${iccsPoint(point)}"]`);
  const cpuMoved = async (side: string) => (await round())?.includes("+1 手 " + side) &&
    (await text("[data-xq-trial-status]"))?.endsWith("皮卡鱼");

  await click('[data-xq-ply="1"]');
  await seat("red");
  await cmd("branch");
  await wait(() => cpuMoved("黑方"), "real Pikafish plays Black");
  await cmd("branch-undo");
  assert.equal(await status(), "等待继续电脑落子");
  assert.equal(await piece("b9"), "炮");
  await evaluate('window.dispatchEvent(new Event("pagehide")); window.dispatchEvent(new Event("pageshow"))');
  await sleep(350);
  assert.equal(await status(), "等待继续电脑落子");
  await cmd("branch-continue");
  await wait(() => cpuMoved("黑方"), "explicit resume uses real Pikafish");
  await cmd("return");
  assert.equal(await piece("b9"), "炮");
  assert.equal(await count('[data-xq-ply="1"][aria-current="step"]'), 1);
  assert.equal(await count(".xq-point:disabled"), 90);

  await click('[data-xq-seek="first"]');
  await seat("black");
  await cmd("branch");
  await wait(() => cpuMoved("红方"), "real Pikafish plays Red from opening");
  await cmd("return");
  await seat("both");
  await cmd("branch");
  await click(`[data-xq-point="${iccsPoint("b2")}"]`);
  await click(`[data-xq-point="${iccsPoint("b9")}"]`);
  assert.equal(await piece("b9"), "炮");
  await cmd("branch-undo");
  assert.equal(await piece("b9"), "马");
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  await cmd("return");
  assert.deepEqual(await slots(), before);
  const archive = await evaluate<{ id: number }[]>('window.__TAURI_INTERNALS__.invoke("list_table_records",{variant:"xiangqi"})');
  assert.equal(archive.length, 1);
  const snapshot = await evaluate(`window.__TAURI_INTERNALS__.invoke("read_table_record",{variant:"xiangqi",id:${archive[0]!.id}})`);
  assert.equal(snapshot, importRecord(record));
  await closeWindow(app);
  console.log("PASS: native offline trial, legal undo, explicit CPU resume, both Pikafish seats, 360px and unchanged archive");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
