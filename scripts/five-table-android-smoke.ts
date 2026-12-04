import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { commitMove, createGame, endGame, findLegalMove, positionOf } from "../src/game";
import { BLACK, WHITE, Square } from "../src/shogi";
import { connectToApp, openPort, wait } from "./windows-app-test";

const [adbPath, serial, packageName, activityOverride] = process.argv.slice(2);
assert(adbPath && serial && packageName, "Pass adb.exe, the device serial and the installed test package.");
const activity = activityOverride ?? packageName + ".MainActivity";
const adb = (...args: string[]) =>
  execFileSync(adbPath, ["-s", serial, ...args], { encoding: "utf8", windowsHide: true, timeout: 15_000 }).trim();
const port = await openPort();
let web: Awaited<ReturnType<typeof connectToApp>> | undefined;

function launch() {
  adb("shell", "am", "start", "-n", packageName + "/" + activity);
}

async function connect() {
  const pid = await wait(async () => {
    try { return adb("shell", "pidof", packageName).split(/\s+/)[0]; }
    catch { return undefined; }
  }, "Android WebView process");
  adb("forward", "tcp:" + port, "localabstract:webview_devtools_remote_" + pid);
  web = await connectToApp(port);
  await web.call("Network.enable");
  await web.call("Network.emulateNetworkConditions", {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  assert.equal(await web.evaluate("navigator.onLine"), false);
}

function visible(selector: string) {
  return web!.evaluate<boolean>(
    `Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`,
  );
}

async function tap(selector: string) {
  const point = await wait(() => web!.evaluate<{ x: number; y: number } | false>(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element || element.disabled || !element.getClientRects().length) return false;
    element.scrollIntoView({block: "center"});
    const {left, top, width, height} = element.getBoundingClientRect();
    const x = left + width / 2;
    const y = top + height / 2;
    return element.contains(document.elementFromPoint(x, y)) ? {x, y} : false;
  })()`), "touch " + selector);
  await web!.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await web!.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function choose(setting: string, value: string) {
  await web!.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify('[data-preference][name="' + setting + '"]')});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event("change", {bubbles: true}));
  })()`);
}

const back = () => adb("shell", "input", "keyevent", "KEYCODE_BACK");
const page = (name: string, desk: string) =>
  wait(() => visible(`.shell[data-page="${name}"][data-desk="${desk}"]`), desk + " " + name);

async function switchDesk(desk: string) {
  await tap(".mobile-desk");
  await tap(`.desk-picker[open] [data-desk="${desk}"]`);
  await page("home", desk);
}

async function settings(desk: string) {
  await tap('.desk-overview-settings [data-route="settings"]');
  await page("settings", desk);
}

async function openMode(desk: string, route: "variant-play" | "variant-cpu") {
  await tap(`main button[data-action="navigate"][data-route="${route}"]`);
  await page(route, desk);
  await wait(() => visible("[data-table-root][data-ready]"), desk + " ready");
}

async function openRules(desk: string, content: string) {
  await tap('.desk-bottom [data-route="practice"]');
  await tap('main [data-route="variant-rules"]');
  await wait(() => visible(content), desk + " beginner lesson");
  back();
  await page("practice", desk);
  await tap('.desk-bottom [data-route="home"]');
  await page("home", desk);
}

async function matchText(selector: string, expected: RegExp, label: string) {
  await wait(async () => expected.test(await web!.text(selector) ?? ""), label);
}

try {
  launch();
  await connect();
  const viewport = await web!.evaluate<{ width: number; height: number }>(
    "({ width: innerWidth, height: innerHeight })",
  );
  assert(viewport.width < viewport.height, "Run the phone acceptance test in portrait.");
  assert(await visible(".desk-bottom"));
  assert.equal(await visible(".sidebar"), false);
  assert.equal(await web!.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);

  await page("home", "shogi");
  assert.equal(await web!.text(".mobile-desk strong"), "龙王之桌");
  await settings("shogi");
  await choose("defaultDesk", "go");
  await choose("language", "ja");
  assert.equal(await web!.text(".mobile-desk strong"), "竜王の卓");
  back();
  await page("home", "shogi");
  await switchDesk("xiangqi");
  assert.equal(await web!.text(".mobile-desk strong"), "楚漢の卓");
  await switchDesk("mahjong");
  assert.equal(await web!.text(".mobile-desk strong"), "国士の卓");
  await settings("mahjong");
  await choose("language", "en");
  assert.equal(await web!.text(".mobile-desk strong"), "Thirteen Orphans Table");
  await choose("language", "zh-CN");
  assert.equal(await web!.text(".mobile-desk strong"), "国士之桌");
  back();
  await page("home", "mahjong");

  web!.ws.close();
  // Background the activity first so WebView can persist its localStorage writes.
  adb("shell", "input", "keyevent", "KEYCODE_HOME");
  await sleep(6_000);
  adb("shell", "am", "force-stop", packageName);
  launch();
  await connect();
  await page("home", "go");
  assert.equal(await web!.text(".mobile-desk strong"), "天元之桌");
  console.log("Android table names, languages, default table and system Back passed.");
  await tap('.desk-bottom [data-route="practice"]');
  await tap('main [data-route="variant-practice"]');
  await wait(() => visible(".go-lessons"), "Go entry-level lessons");
  back();
  await page("practice", "go");
  await tap('.desk-bottom [data-route="home"]');
  await tap('main [data-route="variant-play"]');
  await tap('[data-go-cmd="start"]');
  await tap('[data-go-point="0"]');
  await wait(() => visible('[data-go-point="0"] .go-stone'), "Go corner touch");
  assert.equal(await visible(".desk-bottom"), false);
  back();
  await page("home", "go");
  await tap('main [data-action="desk-resume"]');
  await wait(() => visible('[data-go-point="0"] .go-stone'), "resumed Go game");

  back();
  await page("home", "go");
  await openMode("go", "variant-cpu");
  await web!.evaluate(`(() => {
    const size = document.querySelector('[data-go-cpu-size]');
    size.value = '13';
    size.dispatchEvent(new Event('change', {bubbles: true}));
  })()`);
  await tap('[data-go-cmd="start-cpu"]');
  assert.equal(await web!.count('.go-cpu [data-go-point]'), 169);
  await tap('.go-cpu [data-go-point="84"]');
  await wait(async () => await web!.count(".go-cpu .go-stone") === 2, "Go computer places a stone");
  await matchText(".go-cpu .go-status", /轮到你/, "Go computer reply");
  await matchText(".go-cpu", /基础电脑/, "Android Go opponent");
  await tap('[data-go-cmd="undo-cpu"]');
  await wait(async () => await web!.count(".go-cpu .go-stone") === 1, "Go undo removes one move");
  await matchText(".go-cpu .go-status", /电脑落子已暂停/, "Go undo pauses the computer");
  await tap('[data-go-cmd="continue-cpu"]');
  await wait(async () => await web!.count(".go-cpu .go-stone") === 2, "Go computer resumes after undo");
  await tap('[data-go-cmd="save-cpu"]');
  await matchText("[data-go-cpu-feedback]", /已保存/, "Go computer match archived");
  await tap('[data-record-tool="library"]');
  await page("variant-records", "go");
  await tap("[data-table-open]");
  await wait(() => visible(".go-replay"), "Go archive replay");
  await tap('.go-replay [data-go-cmd="next"]');
  await wait(async () => await web!.count(".go-replay .go-stone") === 1, "first move in Go replay");
  back();
  await wait(() => visible(".record-library"), "Android Back from Go replay");
  console.log("Android Go lesson, edge touch, local resume, offline computer and SQLite replay passed.");

  await switchDesk("chess");
  await openRules("chess", ".ch-practice");
  await openMode("chess", "variant-play");
  await tap('[data-chess-square="e2"]');
  await tap('[data-chess-square="e4"]');
  await matchText('[data-chess-ply="1"]', /e4/, "local chess move");
  back();
  await page("home", "chess");
  await openMode("chess", "variant-cpu");
  await tap('[data-chess-cpu-action="start-w"]');
  await tap('.ch-cpu [data-chess-square="e2"]');
  await tap('.ch-cpu [data-chess-square="e4"]');
  await wait(() => visible('[data-chess-cpu-action="seek-2"]'), "chess computer reply");
  await matchText(".ch-cpu", /基础电脑/, "Android chess opponent");
  await tap('[data-chess-cpu-action="undo"]');
  await matchText("[data-chess-cpu-status]", /已暂停/, "chess undo pauses the computer");
  assert.equal(await web!.count('[data-chess-cpu-action="seek-2"]'), 0);
  await tap('[data-chess-cpu-action="pause"]');
  await wait(() => visible('[data-chess-cpu-action="seek-2"]'), "chess computer resumes after undo");
  console.log("Android chess lesson, local move and offline computer passed.");

  await switchDesk("xiangqi");
  await openRules("xiangqi", ".xq-rule-lessons");
  await openMode("xiangqi", "variant-play");
  await tap('[data-xq-point="54"]');
  await tap('[data-xq-point="45"]');
  await matchText(".xq-status h2", /黑/, "local Xiangqi move");
  back();
  await page("home", "xiangqi");
  await openMode("xiangqi", "variant-cpu");
  await tap('[data-xq-cpu="start"]');
  await tap('.xq-cpu [data-xq-point="54"]');
  await tap('.xq-cpu [data-xq-point="45"]');
  await matchText(".xq-cpu .xq-round", /2 手/, "Xiangqi computer reply");
  await matchText("[data-xq-cpu-source]", /基础电脑/, "Android Xiangqi opponent");
  await tap('[data-xq-cpu="undo"]');
  await matchText(".xq-cpu .xq-round", /1 手/, "Xiangqi undo removes one move");
  await tap('[data-xq-cpu="continue"]');
  await matchText(".xq-cpu .xq-round", /2 手/, "Xiangqi computer resumes after undo");
  console.log("Android Xiangqi lesson, local move and offline computer passed.");

  await switchDesk("mahjong");
  assert.equal(await web!.count('main .desk-cards [data-action="navigate"]'), 1);
  assert.equal(await web!.text('main .desk-cards [data-route="variant-play"] strong'), "人机对弈");
  await openRules("mahjong", ".mj-practice-heading");
  await tap('.desk-bottom [data-route="practice"]');
  await tap('main [data-route="variant-daily-discard"]');
  await matchText(".mj-practice-heading h1", /每日何切/, "Android daily discard");
  await tap('[data-mj-practice^="tile:"]');
  await wait(() => visible(".mj-practice-answer"), "daily discard answer");
  await tap('[data-mj-practice="back"]');
  await page("practice", "mahjong");
  await tap('.desk-bottom [data-route="home"]');
  await openMode("mahjong", "variant-play");
  const mahjongSnapshot = () => web!.evaluate<string | null>('localStorage.getItem("dragon-kings-table.variant.mahjong")');
  const existingMahjong = await mahjongSnapshot() !== null;
  if (existingMahjong) await tap('[data-mj="new"]');
  await wait(async () => await web!.count('[data-mj^="start:"]') === 3, "three Mahjong formats");
  await tap('[data-mj="start:south"]');
  if (existingMahjong) await tap('[data-mj="confirm-start"]');
  const deal = await wait(mahjongSnapshot, "initial Mahjong deal saved");
  assert.equal(JSON.parse(deal).mode, "south");
  await tap('button[data-mj^="discard:"]:enabled');
  await wait(async () => await mahjongSnapshot() !== deal, "Mahjong discard saved");
  console.log("Android riichi lesson, daily discard, three formats and CPU half-game deal passed.");

  await switchDesk("shogi");
  await tap('main [data-route="cpu"]');
  await tap('#new-game [type="submit"]');
  await tap(`[data-action="square"][data-index="${new Square(7, 7).index}"]`);
  await tap(`[data-action="square"][data-index="${new Square(7, 6).index}"]`);
  await matchText(".score", /2 手/, "shogi computer reply");
  await tap('[data-action="match-undo"]');
  await matchText(".score", /1 手/, "shogi undo removes one move");
  await tap('[data-action="resume"]');
  await matchText(".score", /2 手/, "shogi computer resumes after undo");
  back();
  await page("home", "shogi");
  await tap('.desk-bottom [data-route="practice"]');
  await tap('main [data-route="lessons"]');
  assert.equal(await web!.count('[data-action="training-open"][data-id="opening-against-fourth-file"]'), 1);
  await tap('[data-action="training-open"][data-id="tactic-interpose"]');
  await matchText("main h1", /合驹解王手/, "shogi tutorial available");
  back();
  await page("lessons", "shogi");
  let reviewGame = createGame({ mode: "local", human: BLACK, level: "normal", timed: false });
  for (const notation of ["7g7f", "3c3d", "2g2f"]) {
    const position = positionOf(reviewGame);
    reviewGame = commitMove(reviewGame, position, findLegalMove(position, notation)!, 0)!;
  }
  const record = endGame(reviewGame, { winner: WHITE, reason: "resign" }, 0);
  await web!.evaluate(`window.__TAURI_INTERNALS__.invoke("save_game", {
    snapshot: ${JSON.stringify(JSON.stringify(record))}, expectedRevision: -1
  })`);
  await tap('.desk-bottom [data-route="history"]');
  await tap('[data-action="open-record"]');
  await tap('[data-action="review-next"]');
  await tap('[data-action="review-analyze"]');
  await matchText(".review-evaluation", /先手视角[\s\S]*内置引擎/, "Android Shogi replay advice");
  await tap('[data-action="review-candidate"][data-candidate="0"]');
  await matchText(".review-position", /第 2 手/, "recommendation opens a branch");
  await tap('[data-action="review-undo"]');
  await matchText(".review-position", /第 1 手/, "trial undo returns to its starting position");
  back();
  await wait(() => visible('[data-action="review-try"]'), "Android Back returns to the main record");
  await matchText(".review-position", /第 1 手/, "main record remains at original ply");

  console.log(JSON.stringify({ offlineWebView: true, viewport, deskNames: true,
    languages: ["zh-CN", "ja", "en"], defaultDeskSurvivesRestart: true,
    systemBack: true, cornerTouch: true, resume: true,
    offlineCpu: ["go", "chess", "xiangqi", "mahjong", "shogi"], courses: 5 }));
} finally {
  web?.ws.close();
  try { adb("forward", "--remove", "tcp:" + port); } catch {}
}
