import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseEngineReply } from "../src/cpu";
import { BYOYOMI, MAIN_TIME, commitMove, createGame, findLegalMove, positionOf, turnTime } from "../src/game";
import { BLACK, WHITE, canAgreeImpasse, settleImpasse, readPosition } from "../src/shogi";

const timedGame = () => createGame({ mode: "local", human: BLACK, level: "normal", timed: true });

test("saving and resuming mid-readout preserves remaining time and resets it on the next turn", () => {
  const game = { ...timedGame(), turnLeft: 17_500 };
  const position = positionOf(game);
  assert.equal(turnTime(game, null, 10_000), 17_500);
  const left = turnTime(game, 10_000, 12_500);
  assert.equal(left, 15_000);
  const next = commitMove(game, position, findLegalMove(position, "7g7f")!, left)!;
  assert.equal(next.moves[0]?.elapsedMs, MAIN_TIME + 15_000);
  assert.equal(next.time[BLACK], 0);
  assert.equal(next.turnLeft, MAIN_TIME + BYOYOMI);
  const reply = positionOf(next);
  const second = commitMove(next, reply, findLegalMove(reply, "3c3d")!, MAIN_TIME + BYOYOMI - 1000)!;
  assert.equal(second.turnLeft, BYOYOMI);
  assert.equal(second.time[WHITE], MAIN_TIME - 1000);
});

test("a move at zero loses on time without being added to the record", () => {
  const game = timedGame();
  const position = positionOf(game);
  const move = findLegalMove(position, "7g7f")!;
  assert.equal(commitMove(game, position, move, 1)?.moves.length, 1);
  const late = commitMove(game, position, move, 0)!;
  assert.deepEqual(late.result, { reason: "timeout", winner: WHITE });
  assert.deepEqual(late.moves, []);
});

test("mutual entering kings use the 24-point count for agreed impasse", () => {
  const position = (hands: string) => readPosition("4K4/9/9/9/9/9/9/9/4k4 b " + hands + " 1");
  assert.deepEqual(settleImpasse(position("2R2B4P4g4s4n4l14p")), { winner: null, reason: "impasse" });
  assert.deepEqual(settleImpasse(position("2R2B3P4g4s4n4l15p")), { winner: WHITE, reason: "impasse" });
});

test("either side entering the enemy camp enables an impasse agreement", () => {
  assert.equal(canAgreeImpasse(positionOf(timedGame())), false);
  assert.equal(canAgreeImpasse(readPosition("4K4/9/9/4k4/9/9/9/9/9 b - 1")), true);
});

test("beginner choices use completed lines near the best score and keep a forced mate", () => {
  const variations = [
    "info depth 2 multipv 2 score cp 15 pv 5g5f",
    "info depth 3 multipv 1 score cp 10 pv 7g7f",
    "info depth 3 multipv 2 score cp -75 pv 2g2f",
    "info depth 3 multipv 3 score cp -500 pv 9g9f",
    "info depth 3 multipv 4 score cp 0 upperbound pv 1g1f",
  ];
  assert.equal(chooseEngineReply([...variations, "bestmove 7g7f"], false, () => 0.99), "7g7f");
  assert.equal(chooseEngineReply([...variations, "bestmove 7g7f"], true, () => 0.99), "2g2f");
  variations.push("info depth 3 multipv 1 score mate 1 pv G*5b");
  assert.equal(chooseEngineReply([...variations, "bestmove G*5b"], true, () => 0.99), "G*5b");
});
