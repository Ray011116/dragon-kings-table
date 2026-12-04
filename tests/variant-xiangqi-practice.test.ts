import assert from "node:assert/strict";
import { test } from "node:test";
import { ExerciseGame, exerciseAnswers } from "../src/variants/xiangqi/practice";
import { formatIccs, parseIccs } from "../src/variants/xiangqi/record";
import { afterLegalMove, boardResult, inCheck, legalMoves, mateInOne, type Position } from "../src/variants/xiangqi/rules";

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

test("the original three-move drill has no shorter forced mate and accepts both checking starts", () => {
  const { game, phase } = new ExerciseGame("three-mate");
  const initial = game.position;
  assert.equal(inCheck(initial.board, "red"), false);
  assert.equal(inCheck(initial.board, "black"), false);
  const unrestrictedMateInTwo = [...legalMoves(initial)].filter(first => {
    const checked = afterLegalMove(initial, first);
    if (boardResult(checked)) return boardResult(checked)?.reason === "mate";
    return [...legalMoves(checked)].every(reply => mateInOne(afterLegalMove(checked, reply)).length > 0);
  });
  assert.deepEqual(unrestrictedMateInTwo, []);
  assert.deepEqual(exerciseAnswers("three-mate", initial, phase, 3).map(formatIccs).sort(), ["f7f8", "g6e7"]);

  // Independently enumerate every defense against both first moves and every
  // defense against each accepted continuation, including the shorter branch.
  for (const [first, defenses] of [
    ["f7f8", [["f9e9", "g5e5", [["d9e8", ["e5e8"]]]]]],
    ["g6e7", [["d9e8", "g5g9", []], ["f9e9", "e7c8", [["e9e8", ["g5e5", "g5g8"]], ["e9f9", ["g5g9"]]]]]],
  ] as const) {
    const firstCheck = afterLegalMove(initial, move(first));
    assert.deepEqual(legal(firstCheck), defenses.map(([reply]) => reply).sort());
    for (const [reply, second, finishes] of defenses) {
      const red = afterLegalMove(firstCheck, move(reply));
      assert.deepEqual(exerciseAnswers("three-mate", red, phase, 2).map(formatIccs), [second]);
      const secondCheck = afterLegalMove(red, move(second));
      assert.deepEqual(legal(secondCheck), finishes.map(([defense]) => defense).sort());
      if (!finishes.length) assert.deepEqual(boardResult(secondCheck), { reason: "mate", winner: "red" });
      for (const [defense, answers] of finishes) {
        const final = afterLegalMove(secondCheck, move(defense));
        assert.deepEqual(mateInOne(final).map(formatIccs).sort(), answers);
        assert.deepEqual(exerciseAnswers("three-mate", final, phase, 1).map(formatIccs).sort(), answers);
      }
    }
  }
});

test("interactive three-move drill shows defenses, explains a failed check, and picks the harder reply", () => {
  const attempt = new ExerciseGame("three-mate");
  assert.equal(attempt.play(move("g6g7")).legal, false);
  assert.equal(attempt.game.history.length, 0);
  assert.match(attempt.play(move("g6h8")).text, /将6平5.*余下2步内/);
  assert.equal(attempt.phase, "retry");
  assert.equal(attempt.game.history.length, 1);
  assert.match(new ExerciseGame("three-mate").play(move("g5h5")).text, /未将军/);

  for (const [first, second, finish, firstReply, secondReply] of [
    ["f7f8", "g5e5", "e5e8", "f9e9", "d9e8"],
    ["g6e7", "e7c8", "g5g9", "f9e9", "e9f9"],
  ] as const) {
    const session = new ExerciseGame("three-mate");
    const step = session.play(move(first));
    assert.equal(step.legal, true);
    assert.match(step.text, first === "g6e7" ? /士4进5、将6平5.*步数最多.*将6平5/ : /只有将6平5/);
    assert.equal(session.redMovesLeft, 2);
    assert.equal(session.play(move(second)).legal, true);
    assert.equal(session.redMovesLeft, 1);
    assert.match(session.play(move(finish)).text, /答对了.*将死/);
    assert.equal(session.phase, "solved");
    assert.deepEqual(session.game.history.map(ply => formatIccs(ply.move)), [first, firstReply, second, secondReply, finish]);
    assert.deepEqual(session.game.result, { reason: "mate", winner: "red" });
  }
});
