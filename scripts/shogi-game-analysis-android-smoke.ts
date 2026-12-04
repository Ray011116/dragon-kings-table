import assert from "node:assert/strict";
import { commitMove, createGame, endGame, findLegalMove, positionOf, type Game } from "../src/game";
import { BLACK, WHITE } from "../src/shogi";
import { openAndroidTest } from "./android-ui-test";
import { wait } from "./windows-app-test";

const [adb, serial, pkg] = process.argv.slice(2);
assert(adb && serial && pkg, "Pass adb, an Android test serial, and a fresh test package.");
const activity = "com.ray011116.dragon_kings_table.MainActivity";
const app = await openAndroidTest(adb, serial, pkg, activity);
const { tap, visible, evaluate, expectText, invoke, count, key } = app;
const action = (id: string, ply?: number) => tap(
  `[data-action="${id}"]${ply === undefined ? "" : `[data-ply="${ply}"]`}`);
const status = (value: string) => wait(() => visible(`.review-game[data-status="${value}"]`), "analysis " + value, 35_000);

try {
  await app.offline();
  let game = createGame({ mode:"local", timed:false, human:BLACK, level:"normal" },
    "4k4/9/9/9/4r4/9/3G1R3/9/5K3 b - 1");
  const moves = ["6g6f", "5a6a", "4g5g", "5e5g+", "4i3i", "5g5h"];
  for (const usi of moves) {
    const move = findLegalMove(positionOf(game), usi);
    assert(move, usi);
    game = commitMove(game, positionOf(game), move, 0)!;
  }
  const original = endGame(game, { winner:WHITE, reason:"resign" }, 0);
  await invoke("save_game", { snapshot:JSON.stringify(original), expectedRevision:-1 });
  await tap('.desk-bottom [data-route="history"]');
  await tap(`[data-action="open-record"][data-id="${original.id}"]`);
  await action("review-last");
  await action("review-game-start");
  await status("running");
  await wait(() => count('[data-action="review-game-jump"]'), "first scored ply");
  key("HOME");
  await wait(() => evaluate<boolean>("document.hidden"), "WebView background");
  app.adb("shell", "am", "start", "-n", pkg + "/" + activity);
  await status("paused");
  const partial = await count('[data-action="review-game-jump"]');
  assert(partial > 0 && partial < moves.length);
  await action("review-game-start");
  await status("complete");
  assert.equal(await count('[data-action="review-game-jump"]'), moves.length);
  await expectText(".review-game-rows", /内置引擎/);
  assert(await visible('[data-score-source="worker"] svg'));
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);

  await action("review-game-turning", 3);
  await expectText(".review-position", /第 2 手/);
  await action("review-last");
  await action("review-game-continue", 3);
  await expectText("#choice-title", /从此局面续弈/);
  await expectText(".review-position", /第 2 手/);
  await tap('#review-continue-form [type="submit"]');
  const continued = await wait(async () => (await invoke<string[]>("active_games"))
    .map(raw => JSON.parse(raw) as Game).find(item => item.mode === "cpu"), "new CPU continuation");
  assert.equal(continued.continuationStart, 2);
  assert.deepEqual(continued.moves.map(move => move.usi), moves.slice(0, 2));
  assert.equal(continued.initial, original.initial);
  await action("return-to-replay");
  await status("complete");
  await expectText(".review-position", /第 2 手/);
  assert.equal(await count('[data-action="review-game-jump"]'), moves.length);
  assert.deepEqual(JSON.parse(await invoke<string>("read_finished_game", { id:original.id })), original);
  await action("review-back");
  await tap(`[data-action="open-record"][data-id="${original.id}"]`);
  await status("complete");
  assert.equal(await count('[data-action="review-game-jump"]'), moves.length);
  console.log(JSON.stringify({ worker:true, offline:true, rows:moves.length, retainedBeforeResume:partial, chart:true,
    keyMove:3, continuationStartsAfter:2, reportRestoredFromHistory:true, originalPreserved:true }));
} finally {
  app.close();
}
