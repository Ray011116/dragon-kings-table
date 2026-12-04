import assert from "node:assert/strict";
import { test } from "node:test";
import { formatIccs, importRecord, replayRecord } from "../src/variants/xiangqi/record";
import { compareRecordedMove, reviewCandidates, scoreText } from "../src/variants/xiangqi/review-analysis";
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

const search = (move: string, score: string, pv = move) => [
  "info depth 13 multipv 1 score " + score + " nodes 29000 pv " + pv, "bestmove " + move,
];

test("record comparison reports signed scores for the player to move on either side", () => {
  const redMove = prefix("b2b9")[0]!;
  const red = compareRecordedMove([], redMove, [search("h2e2", "cp 32"), search("b2b9", "cp -8")]);
  assert.equal(red.side, "red");
  assert.equal(red.difference, 40);
  assert.equal(red.best?.notation[0], "炮二平五");
  assert.equal(red.played.notation[0], "炮八进七");
  const blackMove = prefix("b2e2 h9g7")[1]!;
  const black = compareRecordedMove(prefix("b2e2"), blackMove, [search("b9c7", "cp 9"), search("h9g7", "cp 25")]);
  assert.equal(black.side, "black");
  assert.equal(scoreText(black.played.score, black.side), "+25 cp");
  assert.equal(black.difference, -16);
});

test("record comparison requires the final forced bestmove and its matching legal PV", () => {
  const actual = prefix("b2b9")[0]!;
  assert.throws(() => compareRecordedMove([], actual, [search("h2e2", "cp 32"), search("h2e2", "cp 0", "b2b9")]),
    /未返回正谱实走/);
  for (const pv of ["h2e2", "b2b9 b0c2"]) {
    const result = compareRecordedMove([], actual, [search("h2e2", "cp 32"), search("b2b9", "cp 12", pv)]);
    assert.equal(result.played.score, null);
    assert.equal(result.difference, null);
    assert.match(result.notes.join(""), /缺少可验证/);
  }
  const noBest = compareRecordedMove([], actual, [["bestmove (none)"], search("b2b9", "cp 12")]);
  assert.equal(noBest.best, null);
  assert.match(noBest.notes.join(""), /未返回本桌合法/);
});

test("record comparison keeps mate and bounds distinct and honors the latest bound", () => {
  const position = prefix("b2e2");
  const actual = prefix("b2e2 h9g7")[1]!;
  const comparison = compareRecordedMove(position, actual, [
    search("b9c7", "mate -4"),
    ["info depth 12 score cp 10 pv h9g7", ...search("h9g7", "cp 12 lowerbound")],
  ]);
  assert.equal(comparison.difference, null);
  assert.equal(scoreText(comparison.best!.score, comparison.side), "黑方被将杀 4 步");
  assert.equal(scoreText(comparison.played.score, comparison.side), "下界 +12 cp");
  assert.match(comparison.notes.join(""), /将杀.*上界或下界/);
});

test("record comparison reports the table's repetition ending without a score difference", () => {
  const cycle = " b9c7 b0c2 c7b9 c2b0";
  const text = "a3a4" + cycle.repeat(2) + " b9c7 b0c2 c7b9";
  const actual = prefix(text + " c2b0").at(-1)!;
  const comparison = compareRecordedMove(prefix(text), actual, [
    search("h0g2", "cp 41"), search("c2b0", "cp 0", "c2b0 b9c7"),
  ]);
  assert.equal(comparison.difference, null);
  assert.equal(comparison.played.ending?.reason, "repetition");
  assert.deepEqual(comparison.played.moves.map(formatIccs), ["c2b0"]);
  assert.match(comparison.notes.join(""), /桌规裁定/);
});
