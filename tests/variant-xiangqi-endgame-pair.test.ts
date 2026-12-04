import assert from "node:assert/strict";
import { test } from "node:test";
import { endgamePairPosition } from "../src/variants/xiangqi/endgame-pair";
import { ExerciseGame, exerciseAnswers } from "../src/variants/xiangqi/practice";
import { formatIccs, parseIccs } from "../src/variants/xiangqi/record";
import { afterLegalMove, boardResult, inCheck, legalMoves } from "../src/variants/xiangqi/rules";

const move = (iccs: string) => parseIccs(iccs)!;

test("same board, opposite mover: Red can stalemate, Black has only the saving capture", () => {
  const red = endgamePairPosition("red");
  const black = endgamePairPosition("black");
  assert.deepEqual(red.board, black.board);
  assert.equal(inCheck(red.board, "red"), false);
  assert.equal(inCheck(red.board, "black"), false);
  const wins = [...legalMoves(red)].filter(m => boardResult(afterLegalMove(red, m))?.winner === "red");
  assert.deepEqual(wins.map(formatIccs).sort(), ["d8c8", "d8e8"]);
  assert.deepEqual([...legalMoves(black)].map(formatIccs), ["d7d8"]);
  for (const m of wins) {
    const exercise = new ExerciseGame("endgame-win");
    assert.deepEqual(exerciseAnswers(exercise.exercise, red, exercise.phase).map(formatIccs).sort(), ["d8c8", "d8e8"]);
    assert.match(exercise.play(m).text, /困毙判负/);
    assert.equal(exercise.phase, "solved");
    assert.deepEqual(exercise.game.result, { reason: "stalemate", winner: "red" });
    assert.equal(inCheck(exercise.game.position.board, "black"), false);
  }
  const attempt = new ExerciseGame("endgame-win");
  assert.match(attempt.play(move("d8d9")).text, /黑方还可走将4退1/);
  assert.equal(attempt.game.history.length, 0);
  assert.equal(attempt.phase, "endgame");
});

test("all states reachable after the saving capture allow moves and cannot give check", () => {
  const bare = afterLegalMove(endgamePairPosition("black"), move("d7d8"));
  const pending = [bare];
  const seen = new Set<string>();
  for (const position of pending) {
    const red = position.board.findIndex(p => p?.side === "red");
    const black = position.board.findIndex(p => p?.side === "black");
    const key = [red, black, position.turn].join(":");
    if (seen.has(key)) continue;
    seen.add(key);
    assert.equal(position.board.filter(Boolean).length, 2);
    assert.equal(inCheck(position.board, "red"), false);
    assert.equal(inCheck(position.board, "black"), false);
    const moves = [...legalMoves(position)];
    assert.ok(moves.length);
    for (const m of moves) pending.push(afterLegalMove(position, m));
  }
  assert.equal(seen.size, 27);
});

test("the fixed demonstration plays actual quiet moves and draws on the fourth occurrence", () => {
  const exercise = new ExerciseGame("endgame-draw");
  assert.deepEqual(exerciseAnswers(exercise.exercise, exercise.game.position, exercise.phase).map(formatIccs), ["d7d8"]);
  assert.equal(exercise.play(move("d7e7")).legal, false);
  assert.match(exercise.play(move("d7d8")).text, /吃掉红兵/);
  assert.equal(exercise.phase, "draw-demo");
  assert.equal(exercise.game.result, null);
  const base = exercise.game.position;
  assert.equal(exercise.play(move("e0f0")).legal, false);
  for (const count of [2, 3, 4]) {
    assert.match(exercise.continueDraw(), new RegExp("第 " + count + " 次出现"));
    assert.deepEqual(exercise.game.position, base);
    assert.deepEqual(exercise.game.history.slice(-4).map(ply => formatIccs(ply.move)), ["e0f0", "d8d7", "f0e0", "d7d8"]);
    if (count < 4) assert.equal(exercise.game.result, null);
  }
  assert.ok(exercise.game.history.every(ply => !ply.check));
  assert.equal(exercise.game.history.length, 13);
  assert.deepEqual(exercise.game.result, { reason: "repetition", winner: null });
  assert.equal(exercise.phase, "solved");
  exercise.continueDraw();
  assert.equal(exercise.game.history.length, 13);
});
