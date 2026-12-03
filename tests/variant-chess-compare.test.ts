import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_POSITION } from "chess.js";
import { ChessMatch } from "../src/variants/chess/game";
import { importRecord, loadRecord } from "../src/variants/chess/record";
import { compareReviewMove, selectedReviewMove, type ReviewSearchInput } from "../src/variants/chess/review-analysis";

function mainline(pgn: string, ply: number) {
  const { game } = loadRecord(importRecord(pgn));
  assert.ok(game.seek(ply));
  const selected = selectedReviewMove(game);
  assert.ok(selected);
  return selected;
}
const analysis = (score: string, root: string, pv: string = root) =>
  [`info depth 12 score ${score} pv ${pv}`, `bestmove ${root}`];

test("the second search uses the exact same pre-move history and black score perspective", async () => {
  const selected = mainline("1. e4 e5 2. Nf3 *", 2);
  const calls: { input: ReviewSearchInput; only?: string }[] = [];
  const result = await compareReviewMove(selected, async (input, only) => {
    calls.push({ input, only });
    return only ? analysis("cp 15", "e7e5", "e7e5 g1f3") : analysis("cp 35", "c7c5", "c7c5 g1f3");
  }, () => true);
  assert.equal(selected.move.color, "b");
  assert.deepEqual(calls, [
    { input: { initialFen: DEFAULT_POSITION, moves: ["e2e4"] }, only: undefined },
    { input: { initialFen: DEFAULT_POSITION, moves: ["e2e4"] }, only: "e7e5" },
  ]);
  assert.equal(result?.best.value, 35);
  assert.equal(result?.actual.value, 15);
  assert.equal(result?.difference, 20);
});

test("the selected last move can be compared when it mates, and reuses the same score", async () => {
  const selected = mainline("1. f3 e5 2. g4 Qh4# 0-1", 4);
  let calls = 0;
  const result = await compareReviewMove(selected, async () => {
    calls++;
    return analysis("mate 1", "d8h4");
  }, () => true);
  assert.equal(calls, 1);
  assert.equal(result?.best, result?.actual);
  assert.equal(result?.actual.unit, "mate");
  assert.equal(result?.actual.value, 1);
  assert.equal(result?.difference, null);
  assert.equal(selectedReviewMove(new ChessMatch()), null);
});

test("a black FEN-start promotion preserves its suffix, and a bound has no exact difference", async () => {
  const fen = "7k/8/8/8/8/8/4p3/K7 b - - 0 23";
  const selected = mainline(`[SetUp "1"]\n[FEN "${fen}"]\n\n23... e1=N 1/2-1/2`, 1);
  const result = await compareReviewMove(selected, async (input, only) => {
    assert.deepEqual(input, { initialFen: fen, moves: [] });
    if (!only) return analysis("cp 400 lowerbound", "e2e1q");
    assert.equal(only, "e2e1n");
    return analysis("cp 0", "e2e1n");
  }, () => true);
  assert.equal(result?.actual.san[0], "e1=N");
  assert.equal(result?.best.bound, "≥");
  assert.equal(result?.difference, null);
});

test("a restricted search rejects a different bestmove or a PV that starts with another move", async () => {
  const selected = mainline("1. e4 *", 1);
  for (const [lines, error] of [
    [analysis("cp 5", "d2d4"), /首着与实走不符/],
    [analysis("cp 5", "e2e4", "d2d4"), /以实走开头/],
    [["bestmove (none)"], /没有返回可走/],
  ] as const) {
    await assert.rejects(compareReviewMove(selected, async (_, only) => only ? [...lines] : analysis("cp 12", "d2d4"),
      () => true), error);
  }
});

test("a late root result skips the second search; a late forced result never becomes a comparison", async () => {
  const selected = mainline("1. e4 *", 1);
  assert.equal(await compareReviewMove(selected, async () => assert.fail("superseded search started"), () => false), null);
  let calls = 0;
  let current = true;
  const staleRoot = await compareReviewMove(selected, async () => {
    calls++;
    current = false;
    return analysis("cp 12", "d2d4");
  }, () => current);
  assert.equal(staleRoot, null);
  assert.equal(calls, 1);

  current = true;
  const staleActual = await compareReviewMove(selected, async (_, only) => {
    if (!only) return analysis("cp 12", "d2d4");
    current = false;
    return analysis("cp 5", "e2e4");
  }, () => current);
  assert.equal(staleActual, null);
});
