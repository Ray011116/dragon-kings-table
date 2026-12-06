import assert from "node:assert/strict";
import { openAndroidTest } from "./android-ui-test";
import { wait } from "./windows-app-test";

const [adb, serial, pkg] = process.argv.slice(2);
assert(adb && serial && pkg, "Pass adb, device serial and an isolated Android QA package.");
assert.notEqual(pkg, "com.ray011116.dragon_kings_table", "The smoke test writes to QA storage.");
const activity = "com.ray011116.dragon_kings_table.MainActivity";
const draw = '[data-action="daily-public-draw"]';
const source = '[data-action="daily-public-open"]';
const records = '.desk-bottom [data-route="history"]';
type DrawnGame = { day: string; id: string };

const selected = async (app: Awaited<ReturnType<typeof openAndroidTest>>) => {
  await app.desk("shogi");
  await app.tap(records);
  await app.page("history");
  await wait(() => app.visible(draw), "public game draw appears in Shogi records");
};
const saved = (app: Awaited<ReturnType<typeof openAndroidTest>>) =>
  app.invoke<DrawnGame | null>("read_daily_public_game");

let app = await openAndroidTest(adb, serial, pkg, activity);
if (process.argv.includes("--verify-link")) {
  try {
    await selected(app);
    const previous = await saved(app);
    assert(previous, "Draw a game before testing the source link.");
    await app.tap(source);
    const url = "https://shogi.numberplace20.com/kifu/" + previous.id;
    await wait(() => app.adb("shell", "dumpsys", "activity", "activities").includes(url),
      "system browser receives the drawn game's URL");
    console.log("PASS Android opens the saved game in the system browser");
  } finally {
    app.close();
  }
  process.exit(0);
}
let game: DrawnGame;
try {
  await selected(app);
  assert.equal(await saved(app), null, "Opening records alone does not draw a game. Use a clean QA installation.");
  assert.equal(await app.visible(source), false);
  await app.tap(draw);
  game = await wait(() => saved(app), "manual draw reaches the live public directory", 55_000);
  assert.match(game.id, /^[1-9][0-9]{0,15}$/);
  assert.match(game.day, /^\d{4}-\d{2}-\d{2}$/);
  await app.expectText(draw, /今日已抽取/);
  assert.ok(await app.visible(source));
  assert.equal(await app.evaluate(`document.querySelector(${JSON.stringify(draw)}).disabled`), true);
} finally {
  app.close();
}

app = await openAndroidTest(adb, serial, pkg, activity);
try {
  await app.offline();
  await selected(app);
  await app.expectText(draw, /今日已抽取/);
  assert.deepEqual(await saved(app), game);
  await app.evaluate(`(() => {
    const RealDate = window.Date;
    const tomorrow = new RealDate();
    tomorrow.setDate(tomorrow.getDate() + 1);
    window.Date = new Proxy(RealDate, {
      construct(target, args) { return new target(...(args.length ? args : [+tomorrow])); },
    });
  })()`);
  await app.desk("shogi");
  await app.tap(records);
  await app.expectText(draw, /抽取一局/);
  assert.ok(await app.visible(source));
  assert.deepEqual(await saved(app), game, "Crossing midnight without tapping must preserve the previous selection.");
  console.log(`PASS Android user-triggered public draw, daily limit, restart, and retained selection after midnight (game ${game.id})`);
} finally {
  app.close();
}
