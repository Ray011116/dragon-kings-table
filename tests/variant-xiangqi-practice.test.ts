import assert from "node:assert/strict";
import { test } from "node:test";
import { ExerciseGame, exerciseAnswers } from "../src/variants/xiangqi/practice";
import { formatIccs, parseIccs } from "../src/variants/xiangqi/record";
import { afterLegalMove, inCheck, legalMoves, mateInOne, type Position } from "../src/variants/xiangqi/rules";

const move = (iccs: string) => parseIccs(iccs)!;
const legal = (position: Position) => [...legalMoves(position)].map(formatIccs).sort();

test("a cannon check has two equivalent captures and a legal escape that misses the goal", () => {
  const start = new ExerciseGame("defend");
  assert.equal(inCheck(start.game.position.board, "red"), true);
  assert.deepEqual(legal(start.game.position), ["a7e7", "e0f0", "g8e7"]);
  assert.deepEqual(exerciseAnswers("defend", start.game.position, start.phase).map(formatIccs).sort(), ["a7e7", "g8e7"]);
  assert.equal(start.play(move("a7a8")).legal, false);
  assert.equal(start.game.history.length, 0);
  assert.equal(start.play(move("e0f0")).legal, true);
  assert.equal(start.phase, "retry");
  assert.equal(inCheck(start.game.position.board, "red"), false);
  for (const capture of ["a7e7", "g8e7"]) {
    const retry = new ExerciseGame("defend");
    assert.equal(retry.play(move(capture)).legal, true);
    assert.equal(retry.phase, "solved");
    assert.equal(retry.game.result, null);
  }
});

test("both first checks force the scripted legal reply and support all mate finishes", () => {
  const { game, phase } = new ExerciseGame("mate");
  const initial = game.position;
  assert.equal(inCheck(initial.board, "red"), false);
  assert.equal(inCheck(initial.board, "black"), false);
  assert.deepEqual(mateInOne(initial), []);
  assert.deepEqual(exerciseAnswers("mate", initial, phase).map(formatIccs).sort(), ["a7a9", "a7e7"]);
  for (const [first, reply, finishes] of [
    ["a7a9", "e9e8", ["f7e7", "f7f8"]],
    ["a7e7", "e9f9", ["f7f8", "g6h8"]],
  ] as const) {
    const check = afterLegalMove(initial, move(first));
    assert.equal(inCheck(check.board, "black"), true);
    assert.deepEqual(legal(check), [reply]);
    for (const finish of finishes) {
      const attempt = new ExerciseGame("mate");
      assert.equal(attempt.play(move(first)).legal, true);
      assert.deepEqual(attempt.game.history.map(ply => formatIccs(ply.move)), [first, reply]);
      assert.equal(attempt.phase, "finish");
      assert.deepEqual(exerciseAnswers("mate", attempt.game.position, attempt.phase).map(formatIccs).sort(), finishes);
      assert.equal(attempt.play(move(finish)).legal, true);
      assert.equal(attempt.phase, "solved");
      assert.deepEqual(attempt.game.result, { reason: "mate", winner: "red" });
    }
  }
});

test("ordinary legal moves miss either stage and a retry starts from the authored position", () => {
  const attempt = new ExerciseGame("mate");
  assert.equal(attempt.play(move("a7b7")).legal, true);
  assert.equal(attempt.phase, "retry");
  assert.equal(attempt.game.history.length, 1);
  const retry = new ExerciseGame("mate");
  retry.play(move("a7a9"));
  assert.equal(retry.play(move("a9a7")).legal, true);
  assert.equal(retry.phase, "retry");
  assert.equal(retry.game.result, null);
  assert.equal(new ExerciseGame("mate").game.history.length, 0);
});
