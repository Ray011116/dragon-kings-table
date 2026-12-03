import assert from "node:assert/strict";
import { test } from "node:test";
import { readNativeAdvice, readNativeCandidates } from "../src/cpu";
import { adviseMove } from "../src/engine";
import { findLegalMove } from "../src/game";
import { evaluationLabel } from "../src/match-ui";
import { BLACK, InitialPositionSFEN, WHITE, afterMove, readPosition } from "../src/shogi";

test("live analysis uses the exact score of the engine's best move", () => {
  assert.deepEqual(readNativeAdvice([
    "info depth 11 multipv 1 score cp 60 pv 7g7f",
    "info depth 12 multipv 1 score cp 130 pv 2g2f 8c8d",
    "info depth 13 multipv 2 score cp 97 pv 2g2f",
    "info depth 14 score cp 150 lowerbound pv 2g2f",
    "bestmove 2g2f ponder 8c8d",
  ]), { usi: "2g2f", evaluation: { kind: "cp", value: 130 } });
  assert.deepEqual(readNativeAdvice(["info score cp 111 pv 2g2f", "bestmove 7g7f"]),
    { usi: "7g7f", evaluation: { kind: "cp", value: 111 } });
  assert.equal(readNativeAdvice(["info score cp 111 upperbound pv 7g7f", "bestmove 7g7f"]).evaluation, undefined);
});

test("the assessment uses a fixed first-player perspective and labels mate separately", () => {
  const score = { kind: "cp", value: 130 } as const;
  assert.equal(evaluationLabel(score, BLACK), "形势分（先手视角） +130");
  assert.equal(evaluationLabel(score, WHITE), "形势分（先手视角） -130");
  const loss = readNativeAdvice(["info score mate -3 pv 4a5a", "bestmove 4a5a"]).evaluation!;
  assert.equal(evaluationLabel(loss, WHITE), "先手可在 3 手内将死");
  const unknown = readNativeAdvice(["info score mate + pv 2g2f", "bestmove 2g2f"]).evaluation!;
  assert.equal(evaluationLabel(unknown, WHITE), "后手可强制将死");
});

test("the offline worker advises a legal forced mate without changing the position", () => {
  const position = readPosition("4k4/9/3G1G3/9/9/9/9/9/4K4 b R 1");
  const initial = position.sfen;
  const advice = adviseMove(position, 280)!;
  assert(findLegalMove(position, advice.usi));
  assert.deepEqual(advice.evaluation, { kind: "mate", winner: "turn", plies: 1 });
  assert.equal(position.sfen, initial);
});

test("replay analysis keeps a complete scored set and only exposes legal candidate moves", () => {
  const start = readPosition(InitialPositionSFEN.STANDARD);
  const position = afterMove(start, findLegalMove(start, "7g7f")!);
  const original = position.sfen;
  const candidates = readNativeCandidates([
    "info depth 11 multipv 1 score cp -20 pv 8c8d 2g2f",
    "info depth 11 multipv 2 score cp -50 pv 3c3d 7g7f",
    "info depth 11 multipv 3 score mate -7 pv 4a3b 2g2f",
    "info depth 12 multipv 1 score cp 99 upperbound pv 4a3b",
    "info depth 13 multipv 1 score cp -45 pv 8c8d",
    "bestmove 8c8d ponder 2g2f",
  ], position);
  assert.deepEqual(candidates.map((line) => line.moves.map(move => move.usi)), [["8c8d", "2g2f"], ["3c3d"], ["4a3b", "2g2f"]]);
  assert.equal(evaluationLabel(candidates[0]!.evaluation, position.color), "形势分（先手视角） +20");
  assert.equal(evaluationLabel(candidates[2]!.evaluation, position.color), "先手可在 7 手内将死");
  assert.equal(position.sfen, original);
  assert.deepEqual(readNativeCandidates(["info score cp 30 pv 7g7f", "bestmove 7g7f"], position), []);
});
