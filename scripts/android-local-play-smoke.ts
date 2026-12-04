import assert from "node:assert/strict";
import { findLegalMove, positionOf, type Game } from "../src/game";
import { BLACK } from "../src/shogi";
import { openAndroidTest } from "./android-ui-test";
import { wait } from "./windows-app-test";

const [adb, serial, pkg] = process.argv.slice(2);
assert(adb && serial && pkg, "Pass adb, device serial and the disposable QA package.");
const app = await openAndroidTest(adb, serial, pkg, "com.ray011116.dragon_kings_table.MainActivity");
const { desk, tap, input, invoke, text, visible, expectText, evaluate } = app;
const action = (id: string) => tap(`[data-action="${id}"]`);
const slot = (name: string) => evaluate<string | null>(`localStorage.getItem("dragon-kings-table.variant.${name}")`);
async function open(id: string, route = "variant-play") {
  await desk(id);
  await tap(`main [data-action="navigate"][data-route="${route}"]`);
}
const shogiLocal = async () => (await invoke<string[]>("active_games"))
  .map(raw => JSON.parse(raw) as Game).find(game => game.mode === "local");

try {
  await app.offline();
  await open("shogi", "local");
  if (await visible('[data-action="new-game"]')) await action("new-game");
  await input('#new-game [name="timed"]', "yes");
  await tap('#new-game [type="submit"]');
  const game = await wait(shogiLocal, "new Shogi match");
  assert(game.timed);
  await action("match-evaluation");
  await expectText(".match-evaluation", /先手视角.*YaneuraOu/);
  await action("match-hint");
  await expectText(".match-hint", /建议.*YaneuraOu/);
  await wait(() => visible(".square.hint"), "Shogi recommended point");
  const clock = `[data-clock="${BLACK}"]`;
  const before = await text(clock);
  await wait(async () => (await text(clock)) !== before, "timed match clock");
  const move = findLegalMove(positionOf(game), "7g7f")!;
  assert(typeof move.from !== "string");
  await tap(`[data-action="square"][data-index="${move.from.index}"]`);
  await tap(`[data-action="square"][data-index="${move.to.index}"]`);
  await wait(async () => (await shogiLocal())?.moves.length === 1, "Shogi move persisted");
  await action("match-undo");
  await wait(async () => (await shogiLocal())?.moves.length === 0, "Shogi undo persisted");
  console.log("PASS Shogi timed same-screen play, native score, recommendation and undo");

  await open("go");
  const go = (id: string) => tap(`[data-go-cmd="${id}"]`);
  if (await visible('[data-go-cmd="new"]')) {
    await go("new");
    await go("accept-new");
  } else await go("start");
  await tap('[data-go-point="40"]');
  const played = await wait(() => slot("go"), "saved Go move");
  await go("pass");
  await go("pass");
  await expectText(".go-status", /死子/);
  await go("undo");
  await go("undo");
  assert.equal(await slot("go"), played);
  await go("undo");
  await wait(async () => !(await visible(".go-stone")), "undid local Go stone");
  console.log("PASS Go same-screen pass, dead-stone review and undo");

  await open("chess");
  for (const square of ["e2", "e4"]) await tap(`[data-chess-square="${square}"]`);
  await wait(() => visible('[data-chess-ply="1"]'), "local chess move");
  await tap('[data-chess-cmd="undo"]');
  await wait(async () => !await visible('[data-chess-ply="1"]'), "local chess undo");
  assert.equal(JSON.parse((await slot("chess"))!).moves.length, 0);
  console.log("PASS Chess same-screen undo persisted");

  await open("xiangqi");
  for (const point of [54, 45]) await tap(`[data-xq-point="${point}"]`);
  await expectText(".xq-status h2", /黑/);
  await tap('[data-xq-cmd="undo"]');
  await expectText(".xq-status h2", /红/);
  assert.equal(JSON.parse((await slot("xiangqi"))!).moves.length, 0);
  console.log("PASS Xiangqi same-screen undo persisted");
} finally {
  app.close();
}
