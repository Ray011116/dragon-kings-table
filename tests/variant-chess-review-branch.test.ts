import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_POSITION } from "chess.js";
import { ChessMatch } from "../src/variants/chess/game";
import { exportRecord, importRecord, loadRecord } from "../src/variants/chess/record";
import { ReviewBranch } from "../src/variants/chess/review-branch";

test("bare FEN opens as a setup-only record and survives PGN export and reimport", () => {
  for (const fen of [DEFAULT_POSITION, "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 34"]) {
    const raw = importRecord(fen);
    assert.equal(loadRecord(raw).game.initialFen, fen);
    const pgn = exportRecord(raw);
    assert.match(pgn, /\[SetUp "1"\]/);
    assert.equal(importRecord(pgn), raw);
  }
  assert.throws(() => importRecord("r3k2r/8/8/8/8/8/8/R3K2R b KQkq -"), /FEN.*六个字段/);
});

test("a branch alone can undo en passant, castling and promotion while preserving its fork point", () => {
  const fixtures = [
    { pgn: "1. e4 a6 2. e5 d5 3. Nf3 *", ply: 4, lan: "e5d6" },
    { pgn: '[SetUp "1"]\n[FEN "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 34"]\n\n34... O-O *', ply: 0, lan: "e8c8" },
    { pgn: '[SetUp "1"]\n[FEN "7k/8/8/8/8/8/4p3/K7 b - - 0 23"]\n\n23... e1=N 1/2-1/2', ply: 0, lan: "e2e1b" },
  ];
  for (const { pgn, ply, lan } of fixtures) {
    const { game } = loadRecord(importRecord(pgn));
    assert.ok(game.seek(ply));
    const original = game.save();
    const branch = new ReviewBranch(game, "basic");
    const before = branch.game.position.fen();
    assert.ok(branch.canPlay);
    assert.ok(branch.game.play(lan));
    assert.ok(branch.undo());
    assert.equal(branch.game.position.fen(), before);
    assert.equal(branch.game.outcome, null);
    assert.equal(branch.undo(), false);
    assert.equal(branch.game.moves.length, ply);
    assert.equal(game.save(), original);
  }
});

test("the original position history still counts toward automatic draws after forking", () => {
  const game = new ChessMatch();
  const cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
  for (const move of [...cycle, ...cycle, ...cycle, ...cycle]) assert.ok(game.play(move));
  assert.equal(game.outcome, "fivefold");
  game.seek(15);
  const branch = new ReviewBranch(game, "basic");
  assert.ok(branch.game.play("f6g8"));
  assert.equal(branch.game.outcome, "fivefold");
  assert.ok(branch.undo());
  assert.equal(branch.game.outcome, null);
  assert.equal(branch.game.currentClaim(), "threefold");
  assert.equal(game.outcome, "fivefold");
  assert.equal(game.cursor, 15);
});

test("undo invalidates a pending move and a restored CPU turn waits for explicit continue", async () => {
  const { game } = loadRecord(importRecord("1. e4 e5 2. Nf3 *"));
  game.seek(1);
  const branch = new ReviewBranch(game, "stockfish");
  branch.setHuman("b");
  assert.ok(branch.canPlay);
  assert.ok(branch.game.play("c7c5"));
  let release!: (move: string) => void;
  const old = branch.reply(async (input) => {
    assert.equal(input.initialFen, game.initialFen);
    assert.deepEqual(input.moves, ["e2e4", "c7c5"]);
    return new Promise(resolve => { release = resolve; });
  });
  assert.ok(branch.pending);
  assert.ok(branch.undo());
  release("g1f3");
  assert.equal(await old, false);
  assert.ok(branch.canPlay);
  assert.ok(branch.game.play("e7e5"));
  assert.ok(await branch.reply(async () => "g1f3"));
  assert.ok(branch.undo());
  assert.ok(branch.paused);
  branch.setEngine("basic");
  assert.equal(await branch.reply(async () => assert.fail("paused search")), false);
  branch.resume();
  assert.ok(await branch.reply(async (input) => {
    assert.deepEqual(input.moves, ["e2e4", "e7e5"]);
    return "b1c3";
  }));
  assert.equal(branch.game.moves.at(-1)?.san, "Nc3");
  assert.equal(game.cursor, 1);
  assert.equal(game.moves.at(-1)?.san, "Nf3");
});

test("a seat change or leaving invalidates the old engine response, even an error", async () => {
  const game = new ChessMatch();
  const branch = new ReviewBranch(game, "stockfish");
  branch.setHuman("b");
  const first = Promise.withResolvers<string>();
  const old = branch.reply(() => first.promise);
  branch.setHuman(null);
  first.reject(new Error("old engine failure"));
  assert.equal(await old, false);
  assert.equal(branch.error, "");
  branch.setHuman("b");
  const second = Promise.withResolvers<string>();
  const exiting = branch.reply(() => second.promise);
  branch.cancel();
  second.resolve("e2e4");
  assert.equal(await exiting, false);
  assert.equal(branch.game.moves.length, 0);
});

test("invalid CPU moves leave the branch in place and allow switching to a different source", async () => {
  const game = new ChessMatch();
  const branch = new ReviewBranch(game, "stockfish");
  branch.setHuman("b");
  assert.ok(await branch.reply(async () => "e7e5"));
  assert.match(branch.error, /合法着法/);
  assert.equal(branch.game.moves.length, 0);
  assert.equal(branch.game.position.fen(), game.position.fen());
  branch.setEngine("basic");
  assert.ok(await branch.reply(async () => "e2e4"));
  assert.equal(branch.game.moves.at(-1)?.san, "e4");
});
