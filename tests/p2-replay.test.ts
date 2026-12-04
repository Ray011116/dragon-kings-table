import assert from "node:assert/strict";
import { test } from "node:test";
import { commitMove, createGame, endGame, findLegalMove, positionOf, type Game } from "../src/game";
import { Replay } from "../src/replay";
import { BLACK, WHITE, afterMove } from "../src/shogi";

function finished(moves: string[], initial?: string): Game {
  let game = createGame({ mode: "local", human: BLACK, timed: false, level: "normal" }, initial);
  for (const usi of moves) {
    const position = positionOf(game);
    const move = findLegalMove(position, usi);
    assert(move, usi);
    game = commitMove(game, position, move, 0)!;
  }
  return endGame(game, { winner: WHITE, reason: "resign" }, 0);
}

test("replay starts at the requested end and reconstructs captures, promotion and drops from USI", () => {
  const initial = "4g3k/4P4/9/9/9/9/9/9/K8 b R 1";
  const game = finished(["5b5a+", "1a1b", "R*4b"], initial);
  const replay = new Replay(game, true);
  assert.equal(replay.index, 3);
  assert.equal(replay.current.position.sfen, positionOf(game).sfen);
  assert.equal(replay.current.move?.usi, "R*4b");
  assert.equal(replay.play("1b1c"), false);
  replay.seek(1);
  assert.equal(replay.current.move?.promote, true);
  assert.equal(replay.current.move?.capturedPieceType, "gold");
  assert.equal(replay.current.position.sfen, game.moves[0]?.position);
  replay.seek(-12);
  assert.equal(replay.index, 0);
  assert.equal(replay.current.position.sfen, initial);
});

test("trying an alternative after stepping back saves both lines for the session", () => {
  const game = finished(["7g7f", "3c3d", "2g2f"]);
  const snapshot = JSON.stringify(game);
  const replay = new Replay(game);
  replay.seek(1);
  replay.startVariation();
  assert.equal(replay.play("5a5i"), false);
  assert.equal(replay.play("8c8d"), true);
  assert.equal(replay.play("2g2f"), true);
  const first = replay.variationId!;
  const firstFinish = replay.current.position.sfen;
  replay.seek(2);
  assert.equal(replay.play("2g2f"), true);
  assert.equal(replay.variationId, first);
  replay.seek(2);
  assert.equal(replay.play("5g5f"), true);
  const second = replay.variationId!;
  assert.notEqual(second, first);
  assert.equal(replay.variations.length, 2);
  assert.equal(replay.first, 1);
  assert.equal(replay.current.move?.usi, "5g5f");
  replay.selectLine(first);
  replay.seek(3);
  assert.equal(replay.current.position.sfen, firstFinish);
  replay.selectLine();
  assert.equal(replay.index, 1);
  replay.seek(3);
  assert.equal(replay.current.position.sfen, positionOf(game).sfen);
  assert.equal(JSON.stringify(game), snapshot);
  assert.equal(new Replay(game).variations.length, 0);
});

test("zero-move records open and an invalid archived move reports its number", () => {
  const game = finished([]);
  const replay = new Replay(game, true);
  assert.equal(replay.index, 0);
  assert.equal(replay.last, 0);
  replay.startVariation();
  replay.selectLine();
  assert.equal(replay.variations.length, 0);
  const injured = finished(["7g7f"]);
  injured.moves[0]!.usi = "7g7c";
  assert.throws(() => new Replay(injured), /第 1 手/);
});

test("undo removes only the active branch tip and preserves the original and sibling lines", () => {
  const game = finished(["7g7f", "3c3d", "2g2f"]);
  const replay = new Replay(game);
  replay.seek(1);
  assert.equal(replay.undoVariationMove(), false);
  replay.startVariation();
  assert.equal(replay.undoVariationMove(), false);
  assert(replay.play("8c8d"));
  assert(replay.play("2g2f"));
  const sibling = replay.variationId;
  replay.seek(2);
  assert.equal(replay.undoVariationMove(), false);
  assert(replay.play("5g5f"));
  assert(replay.canUndoVariationMove);
  assert(replay.undoVariationMove());
  assert.equal(replay.index, 2);
  assert.equal(replay.last, 2);
  assert.deepEqual(replay.movesThroughCurrent.map(move => move.usi), ["7g7f", "8c8d"]);
  assert(replay.undoVariationMove());
  assert.equal(replay.index, 1);
  assert.equal(replay.last, 1);
  assert.equal(replay.undoVariationMove(), false);
  assert(replay.play("3c3d"));
  replay.selectLine(sibling);
  replay.seek(3);
  assert.equal(replay.current.move?.usi, "2g2f");
  replay.selectLine();
  assert.equal(replay.index, 1);
  replay.seek(3);
  assert.deepEqual(replay.movesThroughCurrent, game.moves);
});

test("trying a candidate from a branch preserves its played history and the source line", () => {
  const replay = new Replay(finished(["7g7f", "3c3d", "2g2f"]));
  replay.seek(1);
  const position = replay.current.position;
  const first = findLegalMove(position, "8c8d")!;
  const second = findLegalMove(afterMove(position, first), "5g5f")!;
  assert.equal(replay.tryLine([first, first]), false);
  assert.equal(replay.variations.length, 0);
  assert.equal(replay.tryLine([first, second]), true);
  const originalBranch = replay.variationId!;
  assert.deepEqual(replay.movesThroughCurrent.map(move => move.usi), ["7g7f", "8c8d"]);
  assert.equal(replay.last, 3);

  const other = findLegalMove(replay.current.position, "2g2f")!;
  assert.equal(replay.tryLine([other]), true);
  assert.notEqual(replay.variationId, originalBranch);
  assert.deepEqual(replay.movesThroughCurrent.map(move => move.usi), ["7g7f", "8c8d", "2g2f"]);
  replay.selectLine(originalBranch);
  replay.seek(3);
  assert.equal(replay.current.move?.usi, "5g5f");
  replay.selectLine();
  replay.seek(3);
  assert.deepEqual(replay.movesThroughCurrent.map(move => move.usi), ["7g7f", "3c3d", "2g2f"]);
});
