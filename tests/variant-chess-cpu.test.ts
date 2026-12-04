import assert from "node:assert/strict";
import { test } from "node:test";
import { Chess } from "chess.js";
import { chooseBasicMove, chooseStockfishMove, cpuSlotKey, decodeCpu, encodeCpu, stockfishMove, type CpuSession } from "../src/variants/chess/cpu";
import { ChessMatch } from "../src/variants/chess/game";
import { canonicalRecord, cpuRecord, describeRecord, loadRecord } from "../src/variants/chess/record";

test("CPU slots preserve sides, engine, pause and the whole review line under an independent key", () => {
  const game = new ChessMatch();
  assert.ok(game.play("e2e4"));
  assert.ok(game.play("c7c5"));
  assert.ok(game.seek(1));
  const session: CpuSession = { game, human: "b", engine: "basic", difficulty: "beginner", paused: true, archived: false };
  const restored = decodeCpu(encodeCpu(session));
  assert.equal(cpuSlotKey, "dragon-kings-table.variant.chess.cpu");
  assert.equal(restored.human, "b");
  assert.equal(restored.engine, "basic");
  assert.equal(restored.difficulty, "beginner");
  assert.ok(restored.paused);
  assert.equal(restored.game.save(), game.save());
  assert.throws(() => decodeCpu(game.save()), /人机存档格式/);
  assert.throws(() => decodeCpu(encodeCpu({ ...session, archived: true })), /未结束/);
  const legacy = JSON.parse(encodeCpu(session));
  delete legacy.difficulty;
  for (const engine of ["basic", "stockfish"]) {
    const migrated = decodeCpu(JSON.stringify({ ...legacy, engine }));
    assert.equal(migrated.difficulty, "standard");
    assert.equal(migrated.game.save(), game.save());
    assert.equal(migrated.engine, engine);
  }
  for (const difficulty of [null, "master", 2]) {
    assert.throws(() => decodeCpu(JSON.stringify({ ...legacy, difficulty })), /难度无效/);
  }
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

test("basic difficulty changes which legal move is selected in a position with a recapture", () => {
  const board = new Chess();
  for (const move of ["e4", "e5", "Nf3", "Nc6"]) board.move(move);
  const before = board.fen();
  assert.equal(chooseBasicMove(board, "beginner"), "f3e5");
  assert.equal(chooseBasicMove(board, "standard"), "b1c3");
  assert.equal(board.fen(), before);
});

test("Stockfish standard uses bestmove and beginner can take a screened alternative", async () => {
  const board = new Chess();
  const best = ["info depth 10 score cp 52 pv e2e4 e7e5", "bestmove e2e4"];
  const alternative = ["info depth 10 score cp 14 pv b1c3 e7e5", "info depth 11 score cp 12 upperbound pv b1c3 e7e5", "bestmove b1c3"];
  const calls: (string | undefined)[] = [];
  const search = async (only?: string) => { calls.push(only); return only ? alternative : best; };
  assert.equal(await chooseStockfishMove(board, "standard", search, () => true), "e2e4");
  assert.deepEqual(calls.splice(0), [undefined]);
  assert.equal(await chooseStockfishMove(board, "beginner", search, () => true), "b1c3");
  assert.deepEqual(calls, [undefined, "b1c3"]);
});

test("Stockfish beginner keeps its bestmove when the other root is missing, too weak or not comparable", async () => {
  const board = new Chess();
  const best = ["info depth 10 score cp 52 pv e2e4 e7e5", "bestmove e2e4"];
  for (const [score, root] of [
    ["cp 15", "d2d4"], ["cp -150", "b1c3"], ["cp 50", "b1c3"],
    ["cp 15 lowerbound", "b1c3"], ["mate -1", "b1c3"],
  ]) {
    const search = async (only?: string) => only ? [`info depth 10 score ${score} pv ${root}`, `bestmove ${root}`] : best;
    assert.equal(await chooseStockfishMove(board, "beginner", search, () => true), "e2e4");
  }
  const failed = async (only?: string) => { if (only) throw new Error("timeout"); return best; };
  assert.equal(await chooseStockfishMove(board, "beginner", failed, () => true), "e2e4");
});

test("Stockfish keeps a mate and rejects a response invalidated during either search", async () => {
  const board = new Chess();
  for (const move of ["f3", "e5", "g4"]) board.move(move);
  const mate = async (only?: string) => {
    assert.equal(only, undefined);
    return ["info depth 10 score mate 1 pv d8h4", "bestmove d8h4"];
  };
  assert.equal(await chooseStockfishMove(board, "beginner", mate, () => true), "d8h4");
  for (const stopAfter of [1, 2]) {
    let reads = 0;
    const search = async (only?: string) => {
      reads++;
      return only ? ["info depth 10 score cp 14 pv b1c3", "bestmove b1c3"]
        : ["info depth 10 score cp 52 pv e2e4", "bestmove e2e4"];
    };
    assert.equal(await chooseStockfishMove(new Chess(), "beginner", search, () => reads < stopAfter), null);
    assert.equal(reads, stopAfter);
  }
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
