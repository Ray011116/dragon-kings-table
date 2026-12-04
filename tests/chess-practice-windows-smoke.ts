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
  const slot = 'localStorage.getItem("dragon-kings-table.variant.chess")';
  const action = (key: string) => click(practice + ' [data-practice="' + key + '"]');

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
  assert.equal(await evaluate(`(() => {
    const dialog = document.querySelector(${JSON.stringify(practice)});
    return innerWidth === 360 && dialog.scrollWidth <= dialog.clientWidth && dialog.getBoundingClientRect().right <= innerWidth;
  })()`), true, "360px training dialog has no horizontal overflow");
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
  await action("close");
  assert.match((await text(".ch-variation"))!, /c5/);
  await click('[data-chess-cmd="mainline"]');
  await click('[data-chess-cmd="live"]');
  assert.match((await text(".ch-status"))!, /第 2 手/);
  assert.equal(await evaluate(slot), current);
  await closeWindow(app);
  console.log("PASS: five offline exercises, fork and pin alternatives and feedback at 360px, live cursor and archived branch isolation");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
