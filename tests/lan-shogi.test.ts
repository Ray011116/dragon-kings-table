import assert from "node:assert/strict";
import { test } from "node:test";
import { positionOf, type Game } from "../src/game";
import type { LanBoard } from "../src/lan/board";
import { createLanBoard } from "../src/lan/shogi-board";
import { Replay } from "../src/replay";
import { BLACK, WHITE, InitialPositionSFEN, Square } from "../src/shogi";

const id = "10000000-0000-4000-8000-000000000001";
const read = (board: LanBoard): Game => JSON.parse(board.snapshot(id));

function replay(board: LanBoard, moves: readonly string[]) {
  moves.forEach((move, index) => assert(board.apply(index % 2 === 0 ? "first" : "second", move), move));
}

test("LAN Shogi rejects invalid and wrong-seat actions without changing its snapshot", () => {
  const board = createLanBoard();
  const initial = board.snapshot(id);
  assert.equal(read(board).initial, InitialPositionSFEN.STANDARD);
  assert.equal(read(board).id, id);
  assert.equal(read(board).mode, "local");
  assert.equal(read(board).revision, 0);
  assert.equal(read(board).timed, false);
  assert(!board.apply("second", "7g7f"));
  for (const usi of ["7g7g", "7g7f+", "P*5e", "7g7f ", "resign", "7g7f;3c3d"]) assert(!board.apply("first", usi), usi);
  assert.equal(board.snapshot(id), initial);
  assert.equal(board.status().text, "先手行棋");
});

test("LAN Shogi replays promotion, capture and drops without changing the standard start", () => {
  const board = createLanBoard();
  const opening = ["7g7f", "3c3d", "8h2b+", "3a2b"] as const;
  replay(board, opening);
  const exchange = read(board);
  const before = board.snapshot(id);
  assert(!board.apply("first", "B*5g"));
  assert(!board.apply("first", "P*5e"));
  assert.equal(board.snapshot(id), before);
  assert.equal(positionOf(exchange).hand(BLACK).count("bishop"), 1);
  assert.equal(positionOf(exchange).hand(WHITE).count("bishop"), 1);
  assert(board.apply("first", "B*5e"));
  assert(board.apply("second", "B*5d"));
  const result = read(board);
  assert.equal(positionOf(result).board.at(new Square(5, 5))?.type, "bishop");
  assert.equal(positionOf(result).board.at(new Square(5, 4))?.color, WHITE);
  assert.equal(result.moves[2]?.position.includes("+B"), true);

  board.reset();
  assert.equal(read(board).moves.length, 0);
  replay(board, [...opening, "B*5e", "B*5d"]);
  assert.deepEqual(read(board), result);
});

test("automatic repetition and mate terminate play and expose a replayable finished Game", () => {
  const board = createLanBoard();
  const cycle = ["5i4h", "5a4b", "4h5i", "4b5a"];
  replay(board, [...cycle, ...cycle, ...cycle]);
  assert.deepEqual(read(board).result, { winner: null, reason: "repetition" });
  assert.deepEqual(board.status(), { text: "无胜负 · 千日手", ended: true });
  const endedDraw = board.snapshot(id);
  assert(!board.apply("first", "7g7f"));
  assert.equal(board.snapshot(id, "first"), endedDraw);
  assert.equal(new Replay(read(board), true).index, 12);
  board.reset();
  assert.equal(board.status().ended, false);

  replay(board, ["7g7f", "5a4b", "8h3c+", "4b3c", "7i6h", "3c2d", "1i1h", "2d3e", "3g3f", "3e3f", "P*3g", "3f4g", "2h4h"]);
  const game = read(board);
  assert.deepEqual(game.result, { winner: BLACK, reason: "mate" });
  assert.equal(board.status().text, "先手胜 · 将死");
  assert(!board.apply("second", "4g3f"));
  assert(game.finishedAt! >= game.startedAt);
  assert.equal(new Replay(game, true).current.position.sfen, game.moves.at(-1)?.position);
});

test("resignation snapshots can be retried without overwriting the live state", () => {
  const board = createLanBoard();
  replay(board, ["7g7f"]);
  const live = board.snapshot(id);
  const resigned = board.snapshot(id, "second");
  const finished: Game = JSON.parse(resigned);
  assert.deepEqual(finished.result, { winner: BLACK, reason: "resign" });
  assert.equal(finished.id, id);
  assert.equal(finished.revision, 0);
  assert(finished.finishedAt! >= finished.startedAt);
  assert.equal(board.snapshot(id, "second"), resigned);
  assert.equal(board.snapshot(id), live);
  assert(!board.status().ended);
  assert.deepEqual(JSON.parse(board.snapshot(id, "first")).result, { winner: WHITE, reason: "resign" });
});
