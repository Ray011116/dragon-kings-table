import assert from "node:assert/strict";
import { test } from "node:test";
import { dailyMate, mateAnswers } from "../src/variants/xiangqi/daily";
import { formatIccs, parseIccs } from "../src/variants/xiangqi/record";
import { XiangqiGame, inCheck, legalMoves } from "../src/variants/xiangqi/rules";

test("local calendar days rotate over three puzzles and stay fixed between midnight and late evening", () => {
  const day = (n: number, hour = 0) => dailyMate(new Date(2026, 11, n, hour));
  assert.deepEqual(day(3, 0), day(3, 23));
  assert.equal(day(3).dateLabel, "2026-12-03");
  assert.notEqual(day(3).title, day(4).title);
  assert.notEqual(day(4).title, day(5).title);
  assert.equal(day(6).title, day(3).title);
  assert.equal(day(2).title, day(5).title);
  assert.equal(day(32).title, day(2).title);
  assert.equal(day(32).dateLabel, "2027-01-01");
});

test("all authored answers, including equivalent mates, exactly match the legal move enumeration", () => {
  const expected = [["a7a9"], ["a7a9", "a7e7"], ["a7a9", "e7c8"]];
  for (const [i, keys] of expected.entries()) {
    const puzzle = dailyMate(new Date(2026, 11, 3 + i));
    assert.equal(puzzle.position.turn, "red");
    assert.equal(inCheck(puzzle.position.board, "black"), false);
    assert.equal(inCheck(puzzle.position.board, "red"), false);
    const answers = mateAnswers(puzzle);
    assert.deepEqual(answers.map(answer => formatIccs(answer.move)).sort(), [...keys].sort());
    assert.deepEqual(Object.keys(puzzle.explanations).sort(), [...keys].sort());
    for (const { move, explanation } of answers) {
      const attempt = new XiangqiGame(puzzle.position);
      assert.ok(explanation);
      assert.ok(attempt.play(...move));
      assert.deepEqual(attempt.result, { reason: "mate", winner: "red" });
      assert.equal([...legalMoves(attempt.position)].length, 0);
    }
  }
});

test("legal non-mates and illegal moves are rejected as answers, and retry gets the original position", () => {
  const puzzle = dailyMate(new Date(2026, 11, 3));
  const attempt = new XiangqiGame(puzzle.position);
  assert.equal(attempt.play(...parseIccs("a7b8")!), false);
  assert.equal(attempt.play(...parseIccs("a7b7")!), true);
  assert.equal(attempt.result, null);
  const retry = new XiangqiGame(puzzle.position);
  assert.equal(retry.history.length, 0);
  assert.equal(retry.play(...parseIccs("a7a9")!), true);
  assert.equal(retry.result?.reason, "mate");
});
