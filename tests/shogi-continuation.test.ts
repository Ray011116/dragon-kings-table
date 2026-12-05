import assert from "node:assert/strict";
import { test } from "node:test";
import { validateArchive } from "../src/archive-data";
import { chooseMove } from "../src/engine";
import { BYOYOMI, MAIN_TIME, commitMove, createContinuationGame, createGame, endGame, findLegalMove,
  positionOf, undoLastMove, type Game, type GameOptions } from "../src/game";
import { exportOriginalCsa, exportOriginalKifu, importCsa, importKifu } from "../src/record-io";
import { Replay } from "../src/replay";
import { BLACK, WHITE } from "../src/shogi";

const options: GameOptions = { mode: "cpu", human: BLACK, level: "normal", timed: true };
const cycle = (a: string, b: string, c: string, d: string) => Array.from({ length: 3 }, () => [a, b, c, d]).flat();
const repetitions = cycle("5i4i", "5a4a", "4i5i", "4a5a");
const checks = cycle("4c5c", "5a4a", "5c4c", "4a5a");
const quietInitial = "4k4/9/9/9/9/9/9/9/4K4 b - 1";
const checkInitial = "4k4/9/5R3/9/9/9/9/9/4K4 b - 1";

function play(game: Game, usi: string, elapsed = 0) {
  const position = positionOf(game);
  const move = findLegalMove(position, usi);
  assert(move, usi);
  const next = commitMove(game, position, move, game.turnLeft - elapsed);
  assert(next);
  return next;
}

test("continuation from a timed main line preserves fourfold repetition and starts fresh clocks", () => {
  let source = createGame({ ...options, mode: "local" }, quietInitial);
  for (const usi of repetitions.slice(0, 10)) source = play(source, usi, 15_000);
  const finished = endGame(source, { winner: WHITE, reason: "resign" }, source.turnLeft);
  const replay = new Replay(finished, true);
  const game = createContinuationGame(options, replay.record.initial, replay.movesThroughCurrent)!;
  const legacy = createGame(options, replay.current.position.sfen);
  assert.equal(game.initial, quietInitial);
  assert.equal(game.continuationStart, 10);
  assert.equal(positionOf(game).sfen, positionOf(legacy).sfen);
  assert.equal(game.turnLeft, MAIN_TIME + BYOYOMI);
  assert.deepEqual(game.time, legacy.time);
  assert(game.moves.every(ply => ply.elapsedMs === undefined));
  assert(finished.moves.every(ply => ply.elapsedMs === 15_000));
  assert.equal(undoLastMove(game), undefined);
  assert.equal(undoLastMove(play(game, repetitions[10]!, 5000))?.turnLeft, game.turnLeft);
  const final = play(play(game, repetitions[10]!), repetitions[11]!);
  assert.deepEqual(final.result, { reason: "repetition", winner: null });
  assert.equal(play(play(legacy, repetitions[10]!), repetitions[11]!).result, undefined);
  assert.equal(createContinuationGame(options, final.initial, final.moves), undefined);
  assert.equal(new Replay(final, true).canContinue, false);
  const completedReplay = new Replay(final, true);
  assert.equal(completedReplay.canContinueFromOriginal(repetitions.length), false);
  assert.equal(completedReplay.startVariationFromOriginal(repetitions.length), false);
  assert.equal(completedReplay.canContinueFromOriginal(repetitions.length - 1), true);
  assert.equal(createContinuationGame(options, final.initial, [{ usi: "5a5b" }]), undefined);

  const backup = (saved: Game) => JSON.stringify({ format: "dragon-kings-table.archive", version: 1, games: [saved], progress: [] });
  assert.doesNotThrow(() => validateArchive(backup(final)));
  assert.doesNotThrow(() => validateArchive(backup(legacy)));
  assert.throws(() => validateArchive(backup({ ...final, continuationStart: final.moves.length + 1 })), /续弈起点/);
  for (const restored of [importKifu(exportOriginalKifu(new Replay(final))), importCsa(exportOriginalCsa(new Replay(final)))]) {
    assert.deepEqual(restored.moves.map(ply => ply.usi), repetitions);
  }
});

test("key move practice branches from the main line and keeps the browsing cursor and existing trials", () => {
  let source = createGame({ ...options, mode: "local" });
  for (const usi of ["7g7f", "3c3d", "2g2f"]) source = play(source, usi);
  const replay = new Replay(endGame(source, { winner: WHITE, reason: "resign" }, 0), true);
  replay.startVariation();
  const earlier = replay.variationId;
  assert(replay.play("8c8d"));
  assert(replay.startVariationFromOriginal(1));
  assert.deepEqual(replay.movesThroughCurrent.map(move => move.usi), ["7g7f"]);
  assert(replay.play("8c8d"));
  const practice = replay.variationId;
  replay.selectLine();
  assert.equal(replay.index, 3);
  replay.selectLine(practice);
  assert.deepEqual(replay.movesThroughCurrent.map(move => move.usi), ["7g7f", "8c8d"]);
  replay.selectLine(earlier);
  assert.equal(replay.index, 4);
  assert.equal(replay.record.moves[1]?.usi, "3c3d");
});

test("a trial branch carries earlier checks into the continuous-check loss", () => {
  let source = createGame({ ...options, mode: "local", timed: false }, checkInitial);
  for (const usi of checks.slice(0, 8)) source = play(source, usi);
  const replay = new Replay(endGame(source, { winner: null, reason: "resign" }, 0), true);
  replay.startVariation();
  for (const usi of checks.slice(8, 11)) assert(replay.play(usi));
  const game = createContinuationGame(options, replay.record.initial, replay.movesThroughCurrent)!;
  assert.equal(game.continuationStart, 11);
  assert.deepEqual(play(game, checks[11]!).result, { reason: "perpetual", winner: WHITE });
  assert.equal(play(createGame(options, replay.current.position.sfen), checks[11]!).result, undefined);
  assert.equal(replay.record.moves.length, 8);
  assert.equal(replay.index, 11);

  const board = positionOf(game);
  assert.notEqual(chooseMove(board, "normal", 350), checks[11]);
  assert.equal(chooseMove(board, "normal", 350, game), checks[11],
    "the fallback search takes the win from a fourth occurrence when it can see the history");
});
