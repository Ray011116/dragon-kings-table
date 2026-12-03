import assert from "node:assert/strict";
import { test } from "node:test";
import { afterLegalMove, opening } from "../src/variants/xiangqi/rules";
import { compareExact, fenBoard, fromIccs, parseLine, redScore, toIccs } from "../scripts/analysis/xiangqi/format";

test("ICCS rank zero is Red's back rank and all board points round-trip", () => {
  assert.deepEqual(fromIccs("a0i9"), [81, 8]);
  assert.deepEqual(fromIccs("b2b9"), [64, 1]);
  for (let point = 0; point < 90; point++) {
    assert.deepEqual(fromIccs(toIccs([0, point])), [0, point]);
  }
  assert.throws(() => fromIccs("j0a9"));
  assert.throws(() => fromIccs("a10b9"));
  assert.throws(() => toIccs([0, 90]));
});

test("Pikafish FEN keeps Black at the top, uppercases Red and encodes the side to move", () => {
  const start = opening();
  assert.equal(fenBoard(start), "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - -");
  const afterCapture = afterLegalMove(start, fromIccs("b2b9"));
  assert.equal(fenBoard(afterCapture), "rCbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/7C1/9/RNBAKABNR b - -");
});

test("score normalization flips the sign and bound for Black, preserving mate and zero", () => {
  const black = parseLine("info depth 8 multipv 1 score cp 147 lowerbound nodes 2000 time 8 pv a9b9")!;
  assert.deepEqual(redScore(black.score, "black"), { unit: "cp", value: -147, bound: "upper" });
  assert.deepEqual(redScore(black.score, "red"), black.score);
  const mate = parseLine("info depth 8 multipv 1 score mate -2 nodes 1000 pv a9b9")!;
  assert.deepEqual(redScore(mate.score, "black"), { unit: "mate", value: 2, bound: "exact" });
  assert.equal(redScore({ unit: "cp", value: 0, bound: "exact" }, "black").value, 0);
  assert.equal(parseLine("info string NNUE evaluation using pikafish.nnue"), null);
});

test("comparison uses the deepest common exact depth and keeps mate distinct", () => {
  const line = (depth: number, score: string, move: string) =>
    parseLine(`info depth ${depth} multipv 1 score ${score} nodes 1000 pv ${move}`)!;
  const best = [line(5, "cp 20", "b2e2"), line(6, "cp 25 lowerbound", "b2e2"), line(7, "cp 25", "b2e2")];
  const played = [line(5, "cp -105", "b2b9"), line(6, "cp -130", "b2b9")];
  const pair = compareExact(best, played);
  assert.equal(pair?.depth, 5);
  assert.equal(pair?.bestMinusPlayedMoverCp, 125);
  assert.equal(compareExact(best, [played[1]!]), null);
  assert.equal(compareExact(best, [line(5, "cp 18", "b2e2")])?.bestMinusPlayedMoverCp, 0);
  assert.equal(compareExact(best, [line(5, "mate -1", "b2b9")])?.bestMinusPlayedMoverCp, null);
});
