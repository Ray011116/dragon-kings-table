import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";
import { iccsPoint } from "../src/variants/xiangqi/record";

const data = await mkdtemp(join(tmpdir(), "dkt-xiangqi-practice-"));
const port = await openPort();
const executable = resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const app = spawnPreview(executable, data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  browser = await connectToApp(port);
  const { click, evaluate, text, count, call } = browser;
  const live = ".xq-table:not([hidden])";
  const practice = ".xq-practice";
  const action = (name: string) => click(`${practice} [data-xq-practice="${name}"]`);
  const feedback = () => text(practice + " [data-xq-practice-feedback]");
  const point = (root: string, square: string) => click(`${root} [data-xq-point="${iccsPoint(square)}"]`);
  async function move(root: string, from: string, to: string) {
    await point(root, from);
    await point(root, to);
  }
  const slot = () => evaluate<string>('localStorage.getItem("dragon-kings-table.variant.xiangqi")');
  const archived = () => evaluate<string[]>(`(() => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    return invoke("list_table_records", { variant: "xiangqi" }).then(rows => Promise.all(
      rows.map(row => invoke("read_table_record", { variant: "xiangqi", id: row.id }))
    ));
  })()`);
  async function chooseExercise(id: string) {
    await evaluate(`(() => {
      const picker = document.querySelector("[data-xq-exercise]");
      picker.value = ${JSON.stringify(id)};
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
  }

  await switchTable(browser, "xiangqi");
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await wait(() => count(live + " .xq-point"), "Xiangqi board");
  await move(live, "b2", "e2");
  await move(live, "h9", "g7");
  const current = await slot();
  assert.equal(JSON.parse(current).moves.length, 2);
  await click('[data-record-tool="save"]');
  await wait(() => text(".table-record-feedback").then(value => value?.includes("已保存")), "save original game");
  assert.deepEqual(await archived(), [current]);
  await point(live, "a3");

  await call("Network.enable");
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  assert.equal(await evaluate("navigator.onLine"), false);
  await call("Emulation.setDeviceMetricsOverride", { width: 360, height: 850, deviceScaleFactor: 1, mobile: true });
  await wait(() => evaluate("innerWidth === 360"), "360px viewport");
  await click('[data-xq-cmd="practice"]');
  assert.equal(await count(practice + " .xq-point"), 90);
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  assert.match((await text(practice + " .xq-status"))!, /红方应将/);
  await move(practice, "a7", "a8");
  assert.match((await feedback())!, /不合法/);
  await move(practice, "e0", "f0");
  assert.match((await feedback())!, /解除了将军，但黑炮仍在/);
  await action("retry");
  await action("answers");
  assert.match((await text(practice + " .xq-record"))!, /马三退五、车九平五/);
  await move(practice, "g8", "e7");
  assert.match((await feedback())!, /吃掉将军的黑炮/);

  await chooseExercise("mate");
  await move(practice, "a7", "a9");
  assert.match((await feedback())!, /黑方只有将5进1/);
  await move(practice, "f7", "e7");
  assert.match((await feedback())!, /答对了.*将死/);
  await action("retry");
  await move(practice, "a7", "e7");
  assert.match((await feedback())!, /黑方只有将5平6/);
  await move(practice, "g6", "h8");
  assert.match((await feedback())!, /答对了.*将死/);

  await call("Emulation.setDeviceMetricsOverride", { width: 320, height: 850, deviceScaleFactor: 1, mobile: true });
  await wait(() => evaluate("innerWidth === 320"), "320px viewport");
  await chooseExercise("three-mate");
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  assert.match((await feedback())!, /三步内将死/);
  await move(practice, "g6", "h8");
  assert.match((await feedback())!, /将6平5.*余下2步内/);
  await action("answers");
  assert.match((await text(practice + " .xq-record"))!, /兵四进一、马三进五/);
  await action("retry");
  await move(practice, "g6", "e7");
  assert.match((await feedback())!, /士4进5、将6平5.*步数最多.*将6平5/);
  await move(practice, "e7", "c8");
  assert.match((await feedback())!, /将5平6.*将5进1/);
  await move(practice, "g5", "g9");
  assert.match((await feedback())!, /答对了.*将死/);
  await action("retry");
  await move(practice, "f7", "f8");
  assert.match((await feedback())!, /只有将6平5/);
  await move(practice, "g5", "e5");
  assert.match((await feedback())!, /只有士4进5/);
  await move(practice, "e5", "e8");
  assert.match((await feedback())!, /答对了.*将死/);
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);

  await chooseExercise("opening");
  assert.match(await text(practice + " h2") ?? "", /中炮对屏风马/);
  assert.match(await text(practice + " .xq-round") ?? "", /1 \/ 6 手 · 红方/);
  await move(practice, "b2", "e2");
  assert.match((await feedback())!, /左炮平中也能形成中炮.*右车走二路/);
  assert.match(await text(practice + " .xq-round") ?? "", /1 \/ 6 手 · 红方/);
  await action("answers");
  assert.match(await text(practice + " .xq-record") ?? "", /炮二平五.*中兵/);
  for (const [from, to, explanation] of [
    ["h2", "e2", /炮二平五.*中路|炮二平五.*中卒/],
    ["h9", "g7", /马8进7.*护住中卒/],
    ["h0", "g2", /马二进三.*腾出了车位/],
    ["i9", "h9", /车9平8.*炮挡在前面/],
    ["i0", "h0", /车一平二.*沿线瞄住黑炮/],
    ["b9", "c7", /马2进3.*两匹正马/],
  ] as const) {
    await move(practice, from, to);
    assert.match((await feedback())!, explanation);
  }
  assert.equal(await count(practice + " .xq-point:disabled"), 90);
  assert.match(await text(practice + " .xq-round") ?? "", /练习完成/);
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  await action("retry");
  assert.match(await text(practice + " .xq-round") ?? "", /1 \/ 6 手 · 红方/);
  assert.equal(await text(`${practice} [data-xq-point="${iccsPoint("h2")}"]`), "炮");

  await chooseExercise("endgame-win");
  assert.equal(await text(practice + " .xq-round"), "红方先行");
  await move(practice, "d8", "d9");
  assert.match(await feedback() ?? "", /黑方还可走将4退1/);
  await action("answers");
  assert.match(await text(practice + " .xq-record") ?? "", /兵六平七、兵六平五/);
  await move(practice, "d8", "e8");
  assert.equal(await text(practice + " .xq-round"), "红方胜 · 困毙");
  await chooseExercise("endgame-draw");
  assert.equal(await text(practice + " .xq-round"), "黑方先行");
  await move(practice, "d7", "d8");
  assert.match(await feedback() ?? "", /吃掉红兵.*棋局仍可走/);
  assert.match(await text(practice + " [data-xq-draw-rule]") ?? "", /第四次.*长将判负/);
  for (const count of [2, 3, 4]) {
    await action("draw-round");
    assert.match(await feedback() ?? "", new RegExp("第 " + count + " 次出现"));
  }
  assert.equal(await text(practice + " .xq-round"), "和棋 · 四次重复");
  assert.equal(await count(practice + ' [data-xq-practice="draw-round"]:not([hidden])'), 0);
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  await action("return");
  assert.equal(await count(practice), 0);
  assert.equal(await slot(), current);
  assert.equal(await evaluate(`document.querySelector('${live} [data-xq-point="${iccsPoint("a3")}"]').getAttribute("aria-pressed")`), "true");

  await click('[data-xq-cmd="daily"]');
  const daily = ".xq-daily";
  await move(daily, "a7", "a9");
  assert.match((await text(daily + " .xq-hint"))!, /答对了/);
  await click('[data-xq-daily="return"]');
  assert.equal(await slot(), current);

  await call("Emulation.setDeviceMetricsOverride", { width: 320, height: 850, deviceScaleFactor: 1, mobile: true });
  await wait(() => evaluate("innerWidth === 320"), "320px viewport");
  await click('[data-xq-cmd="rules"]');
  const rules = ".xq-rule-lessons";
  const lessonFeedback = () => text(rules + " [data-xq-rule-feedback]");
  const retryRules = () => click(rules + ' [data-xq-rules="retry"]');
  async function chooseRule(index: number) {
    await evaluate(`(() => {
      const picker = document.querySelector("[data-xq-rule-lesson]");
      picker.value = "${index}";
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
  }
  assert.equal(await count(rules + " .xq-point"), 90);
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  await move(rules, "b4", "b7");
  assert.match((await lessonFeedback())!, /没有炮架/);
  await point(rules, "h4");
  assert.match((await lessonFeedback())!, /两个棋子/);
  await retryRules();
  await move(rules, "b4", "f4");
  assert.match((await lessonFeedback())!, /答对了.*红兵/);
  await chooseRule(1);
  await move(rules, "e5", "g6");
  assert.match((await lessonFeedback())!, /马腿被蹩住/);
  await point(rules, "c6");
  assert.match((await lessonFeedback())!, /答对了.*吃卒/);
  await chooseRule(2);
  await move(rules, "e4", "d4");
  assert.match((await lessonFeedback())!, /将帅会照面/);
  await point(rules, "e5");
  assert.match((await lessonFeedback())!, /答对了.*隔开将帅/);
  await click(rules + ' [data-xq-rules="return"]');
  assert.equal(await count(rules), 0);
  assert.equal(await slot(), current);
  assert.equal(await evaluate(`document.querySelector('${live} [data-xq-point="${iccsPoint("a3")}"]').getAttribute("aria-pressed")`), "true");
  assert.equal(await count('[data-xq-cmd="daily"],[data-xq-cmd="practice"],[data-xq-cmd="rules"]'), 3);

  await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await click('[data-record-tool="library"]');
  await wait(() => count("[data-table-open]"), "read SQLite archive");
  assert.equal(await count("[data-table-open]"), 1);
  await click("[data-table-open]");
  await click('[data-xq-seek="last"]');
  assert.match((await text(".xq-replay .xq-round"))!, /第 2 \/ 2 手/);
  assert.deepEqual(await archived(), [current]);
  assert.equal(await slot(), current);
  await closeWindow(app);
  console.log("PASS: offline 320px endgame pair, opening and rule lessons, existing mate drills and daily, unchanged live slot and SQLite archive");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
