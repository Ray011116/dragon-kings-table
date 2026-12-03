import assert from "node:assert/strict";
import { test } from "node:test";
import { scoreRecord } from "../scripts/analysis/shogi/score";
import { engineFixtures } from "../scripts/shogi-engine-fixtures";
import { BLACK, InitialPositionSFEN, WHITE } from "../src/shogi";

const info = (move: string, score: string) => `info depth 8 score ${score} pv ${move}`;
const reply = (move: string, ...lines: string[]) => ({ lines: [...lines, "bestmove " + move], elapsedMs: 100 });
const opening = { name: "test-opening", initial: InitialPositionSFEN.STANDARD, moves: ["7g7f", "3c3d"] };

test("per-ply USI scores use the same pre-move root and preserve the side to move", async () => {
  const calls: [string, readonly string[], string | undefined][] = [];
  const result = await scoreRecord(opening, async (initial, prefix, only) => {
    calls.push([initial, prefix, only]);
    if (!prefix.length) return reply("7g7f", info("7g7f", "cp 16"));
    if (only) return reply("3c3d", info("3c3d", "cp -20"), info("3c3d", "cp -99 upperbound"));
    return reply("8c8d", info("8c8d", "cp 40"));
  });
  assert.deepEqual(calls, [
    [opening.initial, [], undefined],
    [opening.initial, ["7g7f"], undefined],
    [opening.initial, ["7g7f"], "3c3d"],
  ]);
  const [first, second] = result.plies;
  assert.equal(first?.turn, BLACK);
  assert.equal(first?.actual.method, "bestmove");
  assert.equal(first?.actual.elapsedMs, null);
  assert.deepEqual(first?.comparison, { kind: "cp", bestMinusActual: 0 });
  assert.equal(second?.turn, WHITE);
  assert.equal(second?.actual.method, "searchmoves");
  assert.deepEqual(second?.actual.evaluation, { kind: "cp", value: -20 });
  assert.deepEqual(second?.comparison, { kind: "cp", bestMinusActual: 60 });
});

test("mate is kept separate from cp and a complete mating PV replays to checkmate", async () => {
  const record = { ...engineFixtures[3]!, initial: engineFixtures[3]!.sfen, moves: ["5i6i"] };
  const result = await scoreRecord(record, async (_initial, _prefix, only) =>
    only ? reply("5i6i", info("5i6i", "cp 90")) : reply("4c5b", info("4c5b", "mate 1")));
  const [row] = result.plies;
  assert.deepEqual(row?.comparison, { kind: "mate" });
  assert.deepEqual(row?.best.evaluation, { kind: "mate", winner: "turn", plies: 1 });
  assert.deepEqual(row?.best.pv, ["4c5b"]);
  assert.equal(row?.best.pvEndsInMate, true);
});

test("bounds alone give no exact comparison", async () => {
  const record = { ...opening, moves: ["7g7f"] };
  const missing = await scoreRecord(record, async () => reply("7g7f", info("7g7f", "cp 61 lowerbound")));
  assert.deepEqual(missing.plies[0]?.comparison, { kind: "unavailable" });
});

test("ignored searchmoves falls back to the visible position after the move and restores the original perspective", async () => {
  const record = { ...opening, moves: ["7g7f"] };
  const result = await scoreRecord(record, async (_initial, prefix) => prefix.length
    ? reply("3c3d", info("3c3d", "cp 33")) : reply("2g2f", info("2g2f", "cp 61")));
  const row = result.plies[0]!;
  assert.equal(row.actual.method, "after-actual");
  assert.deepEqual(row.actual.evaluation, { kind: "cp", value: -33 });
  assert.deepEqual(row.actual.pv, ["7g7f", "3c3d"]);
  assert.deepEqual(row.comparison, { kind: "cp", bestMinusActual: 94 });
});

test("post-move mate distances include the played ply and reverse the winner", async () => {
  const record = { ...opening, moves: ["7g7f"] };
  const result = await scoreRecord(record, async (_initial, prefix, only) => {
    if (prefix.length) return reply("3c3d", info("3c3d", "mate 3"));
    if (only) return reply("7g7f", info("7g7f", "mate -4 upperbound"));
    return reply("2g2f", info("2g2f", "cp 45"));
  });
  const row = result.plies[0]!;
  assert.deepEqual(row.actual.evaluation, { kind: "mate", winner: "opponent", plies: 4 });
  assert.deepEqual(row.comparison, { kind: "mate" });
});
