import assert from "node:assert/strict";
import { test } from "node:test";
import { formatIccs, importRecord, replayRecord } from "../src/variants/xiangqi/record";
import { reviewCandidates, scoreText } from "../src/variants/xiangqi/review-analysis";
import type { Move } from "../src/variants/xiangqi/rules";

const prefix = (text: string): Move[] => replayRecord(importRecord(text)).history.map(ply => ply.move);

test("Pikafish MultiPV validates Chinese captures and flips Black's scores and bounds", () => {
  const position = prefix("b2b9");
  const result = reviewCandidates(position, [
    "info string NNUE evaluation using pikafish.nnue",
    "info depth 4 multipv 1 score cp 22 pv a9b9",
    "info depth 9 multipv 1 score cp 124 lowerbound nodes 700 pv a9b9 b0c2",
    "info depth 8 multipv 1 score cp 37 pv a9b9",
    "info depth 9 multipv 2 score mate -4 nodes 701 pv b7e7",
    "info depth 9 multipv 3 score cp -9 nodes 701 pv h9g7 a9b9",
    "bestmove a9b9 ponder b0c2",
  ]);
  assert.deepEqual(position.map(formatIccs), ["b2b9"]);
  assert.deepEqual(result.map(candidate => candidate.rank), [1, 2]);
  assert.deepEqual(result[0]?.notation, ["车1平2", "马八进七"]);
  assert.deepEqual(result[0]?.score, { unit: "cp", value: -124, bound: "upper" });
  assert.equal(scoreText(result[0]!.score), "上界 -124 cp");
  assert.equal(scoreText(result[1]!.score), "红方将杀 4 步");
});

test("scoreless bestmove is separately validated and never inherits an invalid PV score", () => {
  const result = reviewCandidates([], [
    "info depth 6 score cp 200 pv b2e2 b0c2",
    "bestmove h2e2",
  ]);
  assert.deepEqual(result[0]?.moves.map(formatIccs), ["h2e2"]);
  assert.equal(result[0]?.score, null);
  assert.equal(scoreText(result[0]!.score), "未返回评分");
  assert.deepEqual(reviewCandidates([], ["bestmove (none)", "bestmove a6a5"]), []);
});

test("analysis reports engine repetition estimates while trial continuations obey the table adjudication", () => {
  const cycle = " b9c7 b0c2 c7b9 c2b0";
  const beforeReturn = " b9c7 b0c2 c7b9";
  const lines = ["info depth 18 multipv 1 score cp 0 pv c2b0 b9c7", "bestmove c2b0"];
  const [third] = reviewCandidates(prefix("a3a4" + cycle + beforeReturn), lines);
  assert.equal(third?.ending, null);
  assert.equal(third?.moves.length, 2);
  assert.equal(scoreText(third!.score), "0 cp");
  const [fourth] = reviewCandidates(prefix("a3a4" + cycle.repeat(2) + beforeReturn), lines);
  assert.deepEqual(fourth?.ending, { reason: "repetition", winner: null });
  assert.deepEqual(fourth?.moves.map(formatIccs), ["c2b0"]);
  assert.deepEqual(reviewCandidates(prefix("a3a4" + cycle.repeat(3)), lines), []);
});

test("valid unindexed lines keep the latest score and do not duplicate the same root move", () => {
  const result = reviewCandidates([], [
    "info depth 10 score mate -1 upperbound pv b2e2",
    "info depth 10 multipv 2 score cp -9 pv b2e2",
    "info depth 11 multipv 3 score cp 999999999999999999999 pv h2e2",
  ]);
  assert.equal(result.length, 1);
  assert.equal(scoreText(result[0]!.score), "上界 红方被将杀 1 步");
});
