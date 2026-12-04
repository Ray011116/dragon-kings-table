import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";
import { cpuStorageKey, restoreCpu, saveCpu } from "../src/variants/xiangqi/cpu";
import { formatIccs, iccsPoint, importRecord } from "../src/variants/xiangqi/record";
import { legalMoves, restore } from "../src/variants/xiangqi/rules";

const data = await mkdtemp(join(tmpdir(), "dkt-xiangqi-cpu-"));
const port = await openPort();
const app = spawnPreview(resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe"), data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  browser = await connectToApp(port);
  const { click, evaluate, count, text, call } = browser;
  const cpu = ".xq-cpu";
  const live = ".xq-table:not([hidden])";
  const action = (name: string) => click(`${cpu} [data-xq-cpu="${name}"]`);
  const source = () => text("[data-xq-cpu-source]");
  const getSlot = (key: string) => evaluate<string>(`localStorage.getItem(${JSON.stringify(key)})`);
  const current = async () => restoreCpu(await getSlot(cpuStorageKey));
  const history = async () => (await current())?.game.history.length;
  async function move(root: string, from: string, to: string) {
    await click(`${root} [data-xq-point="${iccsPoint(from)}"]`);
    await click(`${root} [data-xq-point="${iccsPoint(to)}"]`);
  }
  async function humanMoveThen(next: string) {
    const token = formatIccs(legalMoves((await current())!.game.position).next().value!);
    await click(`${cpu} [data-xq-point="${iccsPoint(token.slice(0, 2))}"]`);
    await evaluate(`document.querySelector(${JSON.stringify(`${cpu} [data-xq-point="${iccsPoint(token.slice(2))}"]`)}).click(); ${next}`);
  }
  const enterCpu = () => click('[data-xq-cmd="cpu"]');
  const archive = () => evaluate<{id: number; moves: number; finished: boolean}[]>(`window.__TAURI_INTERNALS__.invoke(
    "list_table_records", { variant: "xiangqi" })`);

  const sameScreen = () => click('main [data-action="navigate"][data-route="variant-play"]');
  await switchTable(browser, "xiangqi");
  await sameScreen();
  await wait(() => count(live + " .xq-point"), "Xiangqi board");
  await move(live, "b2", "e2");
  const shared = await getSlot("dragon-kings-table.variant.xiangqi");
  assert.equal(JSON.parse(shared).moves.length, 1);
  await call("Network.enable");
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  assert.equal(await evaluate("navigator.onLine"), false);
  await call("Emulation.setDeviceMetricsOverride", { width: 360, height: 850, deviceScaleFactor: 1, mobile: true });
  await wait(() => evaluate("innerWidth === 360"), "360px viewport");

  await click('[data-xq-cmd="undo"]');
  assert.equal(JSON.parse(await getSlot("dragon-kings-table.variant.xiangqi")).moves.length, 0);
  assert.equal(await text(live + " .xq-status h2"), "红方行棋");
  await move(live, "b2", "e2");

  await enterCpu();
  assert.equal(await evaluate('document.querySelector(".xq-cpu-setup [data-xq-cpu-level]").value'), "standard");
  await action("start");
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  assert.equal(await history(), 0);
  await move(cpu, "b2", "e2");
  await wait(async () => await history() === 2 && await source() === "对手 · 皮卡鱼", "real Pikafish plays Black");
  const standard = formatIccs((await current())!.game.history.at(-1)!.move);
  assert.equal((await current())?.difficulty, "standard");
  await action("save");
  await wait(async () => (await archive()).some(row => row.moves === 2 && !row.finished), "human-CPU archive");
  await action("back");
  assert.equal(await getSlot("dragon-kings-table.variant.xiangqi"), shared);
  await enterCpu();
  assert.equal(await history(), 2);
  await action("undo");
  assert.equal(await history(), 1);
  assert.equal(await text(cpu + " .xq-status h2"), "等待继续电脑落子");
  await action("back");
  await enterCpu();
  await sleep(400);
  assert.equal(await history(), 1);
  await action("continue");
  await wait(async () => await history() === 2 && await source() === "对手 · 皮卡鱼", "explicit continuation uses real Pikafish");
  await humanMoveThen(`document.querySelector('[data-xq-cpu="undo"]').click()`);
  await sleep(400);
  assert.equal(await history(), 2);
  assert.equal(await text(cpu + " .xq-status h2"), "轮到你");
  await action("new");
  await evaluate('document.querySelector(".xq-cpu dialog [data-xq-cpu-level]").value = "beginner"');
  await action("confirm");
  await move(cpu, "b2", "e2");
  await wait(async () => await history() === 2 && await source() === "对手 · 皮卡鱼", "real Pikafish beginner replies");
  const beginner = formatIccs((await current())!.game.history.at(-1)!.move);
  assert.notEqual(beginner, standard);
  console.log(`Pikafish after b2e2: standard ${standard}, beginner ${beginner}`);
  assert.equal((await current())?.difficulty, "beginner");
  await action("undo");
  assert.equal(await text(cpu + " .xq-status h2"), "等待继续电脑落子");
  await action("back");
  await enterCpu();
  assert.equal((await current())?.difficulty, "beginner");
  assert.match(await text(cpu + " .xq-round") ?? "", /入门/);
  await action("continue");
  await wait(async () => await history() === 2 && await source() === "对手 · 皮卡鱼", "resumed beginner replies");
  assert.equal(formatIccs((await current())!.game.history.at(-1)!.move), beginner);
  await action("new");
  assert.equal(await evaluate('document.querySelector(".xq-cpu dialog [data-xq-cpu-level]").value'), "beginner");
  await evaluate('document.querySelector(".xq-cpu dialog [data-xq-cpu-level]").value = "standard"');
  await action("cancel");
  assert.equal((await current())?.difficulty, "beginner");
  await action("new");
  await evaluate(`document.querySelector(".xq-cpu dialog select").value = "black"`);
  await evaluate('document.querySelector(".xq-cpu dialog [data-xq-cpu-level]").value = "standard"');
  await action("confirm");
  await wait(async () => await history() === 1 && await source() === "对手 · 皮卡鱼", "real Pikafish opens as Red");
  assert.equal((await current())?.human, "black");

  // Fire the lifecycle event in the same browser turn as the move. The native
  // search is real, and the cancel and move completion cannot race the fixture.
  await humanMoveThen('window.dispatchEvent(new Event("pagehide"))');
  assert.equal(await text(cpu + " .xq-status h2"), "电脑已暂停");
  await sleep(400);
  assert.equal(await history(), 2);
  await evaluate('window.dispatchEvent(new Event("pageshow"))');
  await wait(async () => await history() === 3 && await source() === "对手 · 皮卡鱼", "foreground resumes");

  await humanMoveThen(`document.querySelector('nav [data-route="home"]').click()`);
  await wait(async () => await count(cpu) === 0, "table unmounted");
  await sleep(400);
  assert.equal(await history(), 4);
  await sameScreen();
  await enterCpu();
  await wait(async () => await history() === 5 && await source() === "对手 · 皮卡鱼", "return resumes once");
  await action("back");

  const loop = "b0c2 b9c7 c2b0 c7b9 ";
  const repeated = restore(importRecord(loop + loop + "b0c2 b9c7 c2b0"))!;
  const seed = saveCpu({ human: "black", difficulty: "standard", game: repeated });
  await evaluate(`localStorage.setItem(${JSON.stringify(cpuStorageKey)}, ${JSON.stringify(seed)})`);
  await enterCpu();
  await move(cpu, "c7", "b9");
  assert.equal(await text(cpu + " .xq-status h2"), "和棋 · 四次重复");
  assert.equal(await count(cpu + " .xq-point:disabled"), 90);
  await wait(async () => (await archive()).some(row => row.moves === 12 && row.finished), "automatic terminal archive");
  assert.equal(await getSlot("dragon-kings-table.variant.xiangqi"), shared);
  await action("back");
  await enterCpu();
  assert.equal(await text(cpu + " .xq-status h2"), "和棋 · 四次重复");
  await action("undo");
  assert.equal(await history(), 11);
  assert.equal(await text(cpu + " .xq-status h2"), "轮到你");
  assert.ok((await archive()).some(row => row.moves === 12 && row.finished), "undo leaves the archived terminal record intact");
  await move(cpu, "c7", "b9");
  assert.equal(await text(cpu + " .xq-status h2"), "和棋 · 四次重复");
  await closeWindow(app);
  console.log("PASS: offline Pikafish on both seats, single-ply undo, explicit resume, cancellation, repetition and SQLite");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
