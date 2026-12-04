import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";

const exe = resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-chess-practice-"));
const port = await openPort();
const app = spawnPreview(exe, data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  browser = await connectToApp(port);
  const { click, evaluate, text, count, call } = browser;
  const practice = ".ch-practice[open]";
  const feedback = practice + " [data-practice-feedback]";
  const demoConclusion = practice + " [data-practice-demo-conclusion]";
  const slot = 'localStorage.getItem("dragon-kings-table.variant.chess")';
  const action = (key: string) => click(practice + ' [data-practice="' + key + '"]');
  const cellLabel = (square: string) => evaluate<string>(`document.querySelector(${JSON.stringify(practice + ` [data-chess-square="${square}"]`)}).ariaLabel`);

  async function move(from: string, to: string, root = ".chess-table") {
    await click(root + ' [data-chess-square="' + from + '"]');
    await click(root + ' [data-chess-square="' + to + '"]');
  }
  async function choose(index: number) {
    await evaluate(`(() => {
      const select = document.querySelector("${practice} [data-practice-exercise]");
      select.value = "${index}";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
  }
  async function open() {
    await click('[data-chess-cmd="practice"]');
    assert.equal(await count(practice + " .ch-cell"), 64);
  }
  async function network(offline: boolean) {
    await call("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  }

  await switchTable(browser, "chess");
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await move("e2", "e4");
  await move("e7", "e5");
  await click('[data-chess-ply="1"]');
  const current = await evaluate<string>(slot);
  assert.equal(JSON.parse(current).cursor, 1);
  await call("Network.enable");
  await network(true);
  await open();
  await action("hint");
  assert.match((await text(practice + " [data-practice-hint]"))!, /黑方的兵/);
  await move("a2", "a3", practice);
  assert.match((await text(feedback))!, /没有将死/);
  await action("retry");
  await move("d2", "d8", practice);
  assert.match((await text(feedback))!, /Rd8#.*达成/);
  await action("solution");
  assert.match((await text(practice + " [data-practice-answer]"))!, /Ra8#、Rd8#/);
  await choose(1);
  await move("h2", "h8", practice);
  assert.match((await text(feedback))!, /Rh8#.*达成/);
  await choose(2);
  await move("c7", "c8", practice);
  await click(practice + ' [data-promote="c7c8q"]');
  assert.match((await text(feedback))!, /逼和/);
  await action("retry");
  await move("c7", "c8", practice);
  await click(practice + ' [data-promote="c7c8r"]');
  assert.match((await text(feedback))!, /c8=R.*达成/);

  await call("Emulation.setDeviceMetricsOverride", { width: 360, height: 720, deviceScaleFactor: 1, mobile: false });
  await choose(3);
  await action("hint");
  assert.match((await text(practice + " [data-practice-hint]"))!, /f8 黑王.*b8 黑后/);
  await move("f6", "h7", practice);
  assert.match((await text(feedback))!, /Nh7\+.*没有攻击.*黑后/);
  await action("retry");
  await move("f6", "d7", practice);
  assert.match((await text(feedback))!, /Nfd7\+.*达成/);
  await action("retry");
  await move("b6", "d7", practice);
  assert.match((await text(feedback))!, /Nbd7\+.*达成/);
  await action("solution");
  assert.match((await text(practice + " [data-practice-answer]"))!, /Nbd7\+、Nfd7\+.*所有合法应将/s);

  await choose(4);
  await move("a1", "a7", practice);
  assert.match((await text(feedback))!, /Ra7.*没有排成一线.*c6/);
  await action("retry");
  await move("a1", "e1", practice);
  assert.match((await text(feedback))!, /Rae1.*达成/);
  await action("retry");
  await move("h1", "e1", practice);
  assert.match((await text(feedback))!, /Rhe1.*达成/);
  await action("solution");
  assert.match((await text(practice + " [data-practice-answer]"))!, /Rae1、Rhe1.*会暴露黑王/s);

  await choose(5);
  await move("a1", "a5", practice);
  assert.match((await text(feedback))!, /Ra5\+.*Kd6.*吃不到后/);
  await action("retry");
  await move("a1", "e1", practice);
  assert.match((await text(feedback))!, /Re1\+.*达成/);
  await action("demo");
  await action("demo-next");
  assert.match((await text(feedback))!, /Re1\+/);
  await action("demo-next");
  assert.match(await cellLabel("d6"), /黑方王/);
  await action("demo-next");
  assert.match((await text(demoConclusion))!, /Rxe8.*吃掉黑后/);
  assert.match(await cellLabel("e8"), /白方车/);
  await action("demo-exit");
  assert.match((await text(feedback))!, /Re1\+.*达成/);

  await choose(6);
  await move("e5", "d5", practice);
  assert.match((await text(feedback))!, /Kd5.*Kd7.*对王/);
  await action("retry");
  await move("e5", "d6", practice);
  assert.match((await text(feedback))!, /Kd6.*达成/);
  await action("solution");
  assert.match((await text(practice + " [data-practice-answer]"))!, /Kd6、Ke6、Kf6/);
  await action("demo");
  assert.match((await text(practice + " .ch-panel"))!, /固定示范/);
  assert.match(await cellLabel("e5"), /白方王/);
  await move("e5", "d6", practice);
  assert.match((await text(feedback))!, /示范起始局面/);
  await action("demo-next");
  assert.match((await text(feedback))!, /第 1 手.*Ke6/);
  for (let i = 1; i < 11; i++) await action("demo-next");
  assert.match((await text(demoConclusion))!, /例胜.*升后/);
  assert.match(await cellLabel("e8"), /白方后/);
  await action("demo-prev");
  assert.match(await cellLabel("e7"), /白方兵/);
  await action("demo-exit");
  assert.match((await text(feedback))!, /Kd6.*达成/);

  await choose(7);
  assert.match((await text(feedback))!, /黑方行棋/);
  await move("e8", "d7", practice);
  assert.match((await text(feedback))!, /Kd7.*Kf6.*关键格/);
  await action("retry");
  await move("e8", "e7", practice);
  assert.match((await text(feedback))!, /Ke7.*达成/);
  await action("demo");
  for (let i = 0; i < 12; i++) await action("demo-next");
  assert.match((await text(demoConclusion))!, /例和.*逼和/);
  assert.match(await cellLabel("e8"), /黑方王/);
  assert.equal(await evaluate(`(() => {
    const dialog = document.querySelector(${JSON.stringify(practice)});
    return innerWidth === 360 && dialog.scrollWidth <= dialog.clientWidth && dialog.getBoundingClientRect().right <= innerWidth;
  })()`), true, "360px training dialog has no horizontal overflow");
  assert.equal(await evaluate(slot), current);
  await call("Emulation.clearDeviceMetricsOverride");
  await action("close");
  assert.match((await text(".ch-status"))!, /第 1 手/);
  assert.equal(await evaluate(slot), current);
  await network(false);

  await click('[data-record-tool="save"]');
  await wait(() => text(".table-record-feedback").then(value => value?.includes("已保存")), "save live game to library");
  await click('[data-record-tool="library"]');
  await click("[data-table-open]");
  await click('[data-chess-ply="1"]');
  await click('[data-chess-cmd="branch"]');
  await move("c7", "c5");
  await open();
  await choose(7);
  await action("demo");
  await action("demo-next");
  await action("close");
  assert.match((await text(".ch-variation"))!, /c5/);
  await click('[data-chess-cmd="mainline"]');
  await click('[data-chess-cmd="live"]');
  assert.match((await text(".ch-status"))!, /第 2 手/);
  assert.equal(await evaluate(slot), current);
  await closeWindow(app);
  console.log("PASS: eight offline exercises, skewer and king-and-pawn demonstrations, 360px viewport, live and archived state isolation");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
