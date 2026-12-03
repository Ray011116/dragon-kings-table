import assert from "node:assert/strict";
import { test } from "node:test";
import { Chess } from "chess.js";
import { chooseBasicMove, cpuSlotKey, decodeCpu, encodeCpu, stockfishMove, type CpuSession } from "../src/variants/chess/cpu";
import { ChessMatch } from "../src/variants/chess/game";
import { canonicalRecord, cpuRecord, describeRecord, loadRecord } from "../src/variants/chess/record";

test("CPU slots preserve sides, engine, pause and the whole review line under an independent key", () => {
  const game = new ChessMatch();
  assert.ok(game.play("e2e4"));
  assert.ok(game.play("c7c5"));
  assert.ok(game.seek(1));
  const session: CpuSession = { game, human: "b", engine: "basic", paused: true, archived: false };
  const restored = decodeCpu(encodeCpu(session));
  assert.equal(cpuSlotKey, "dragon-kings-table.variant.chess.cpu");
  assert.equal(restored.human, "b");
  assert.equal(restored.engine, "basic");
  assert.ok(restored.paused);
  assert.equal(restored.game.save(), game.save());
  assert.throws(() => decodeCpu(game.save()), /人机存档格式/);
  assert.throws(() => decodeCpu(encodeCpu({ ...session, archived: true })), /未结束/);
});

test("basic CPU finds mate, makes a deterministic legal move, and leaves its input unchanged", () => {
  const board = new Chess();
  for (const san of ["f3", "e5", "g4"]) board.move(san);
  const fen = board.fen();
  assert.equal(chooseBasicMove(board), "d8h4");
  assert.equal(board.fen(), fen);
  board.move("Qh4#");
  assert.equal(chooseBasicMove(board), null);
  const opening = new Chess();
  const answer = chooseBasicMove(opening);
  assert.ok(opening.moves({ verbose: true }).some(move => move.lan === answer));
  assert.equal(chooseBasicMove(opening), answer);
});

test("the engine answer must be legal for the current turn, including the exact promotion suffix", () => {
  const board = new Chess("7k/4P3/8/8/8/8/8/K7 w - - 0 1");
  assert.equal(stockfishMove(["info depth 8 score cp 12 pv e7e8n", "bestmove e7e8n ponder h8h7"], board), "e7e8n");
  assert.throws(() => stockfishMove(["bestmove e7e8"], board), /合法着法/);
  assert.throws(() => stockfishMove(["bestmove h8h7"], board), /合法着法/);
  assert.throws(() => stockfishMove(["bestmove (none)"], board), /合法着法/);
});

test("terminal CPU games use the existing v2 archive with replay, inherited result and seat labels", () => {
  const game = new ChessMatch();
  for (const move of ["f2f3", "e7e5", "g2g4", "d8h4"]) assert.ok(game.play(move));
  assert.ok(game.seek(1));
  const raw = cpuRecord(game, "b");
  assert.equal(canonicalRecord(raw), raw);
  assert.equal(describeRecord(raw).result, "黑方胜");
  assert.equal(describeRecord(raw).title, "电脑（白） 对 玩家（黑）");
  assert.equal(describeRecord(raw).finished, true);
  assert.equal(loadRecord(raw).game.moves.at(-1)?.san, "Qh4#");
  assert.equal(game.cursor, 1);
});
