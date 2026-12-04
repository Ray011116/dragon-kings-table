import assert from "node:assert/strict";
import { test } from "node:test";
import { Chess, DEFAULT_POSITION } from "chess.js";
import { ChessMatch, drawClaim, forcedOutcome, positionKey } from "../src/variants/chess/game";

function play(line: string, game = new ChessMatch()) {
  for (const lan of line.split(/\s+/)) assert.ok(game.play(lan), lan);
  return game;
}

const cycle = "g1f3 g8f6 f3g1 f6g8";
const circle = (n: number) => Array(n).fill(cycle).join(" ");

test("standard start, 20 legal moves, illegal input leaves the game intact", () => {
  const game = new ChessMatch();
  assert.equal(game.position.fen(), DEFAULT_POSITION);
  assert.equal(game.position.moves().length, 20);
  const original = game.save();
  for (const move of ["e2e5", "a7a6", "c1g5", "e1g1", "e2e4q", "--", "e4"]) {
    assert.equal(game.play(move), false, move);
  }
  assert.equal(game.save(), original);
});

test("both sides of castling, attacked transit square, king move forfeits castling", () => {
  const game = play("e2e4 d7d5 e4d5 d8d5 b1c3 d5d8 g1f3 b8c6 f1b5 c8d7 e1g1 d8c8");
  play("f1e1", game);
  // The black queen blocks c8, so queenside castling has to wait.
  assert.equal(game.play("e8c8"), false);
  play("c8d8 d2d3 e7e6 a2a3 d8e7 a3a4 e8c8", game);
  assert.equal(game.position.get("c8")?.type, "k");
  assert.equal(game.position.get("d8")?.type, "r");
  assert.equal(game.moves[10]?.san, "O-O");
  assert.equal(game.moves.at(-1)?.san, "O-O-O");
  const transit = new Chess("4kr2/8/8/8/8/8/8/4K2R w K - 0 1");
  assert.ok(!transit.moves().includes("O-O"));
  const lost = play("e2e4 a7a6 e1e2 a6a5 e2e1 b7b6 g1f3 b6b5 f1c4 b5c4");
  assert.equal(lost.play("e1g1"), false);
});

test("en passant is immediate, strips the captured pawn and cannot expose its own king", () => {
  const line = "e2e4 a7a6 e4e5 d7d5";
  const game = play(line);
  assert.ok(game.play("e5d6"));
  assert.equal(game.position.get("d5"), undefined);
  assert.equal(game.moves.at(-1)?.san, "exd6");
  assert.equal(play(line + " g1f3 a6a5").play("e5d6"), false);
  const pinned = new Chess("4r1k1/8/8/3pP3/8/8/8/4K3 w - d6 0 12");
  assert.ok(!pinned.moves().includes("exd6"));
  assert.equal(positionKey(pinned.fen()).split(" ")[3], "-");
});

test("repetition compares legal en passant and castling rights but ignores clocks", () => {
  const p = "4k3/8/8/3pP3/8/8/8/4K3 w - ";
  assert.notEqual(positionKey(new Chess(p + "d6 0 5").fen()), positionKey(new Chess(p + "- 0 5").fen()));
  assert.equal(positionKey(DEFAULT_POSITION), positionKey(DEFAULT_POSITION.replace("0 1", "8 5")));
  assert.notEqual(positionKey(DEFAULT_POSITION), positionKey(DEFAULT_POSITION.replace("KQkq", "KQ")));
});

test("promotion requires an explicit choice and all four under/promotion results survive reload", () => {
  const line = "a2a4 h7h5 a4a5 h5h4 a5a6 h4h3 a6b7 h3g2";
  for (const kind of ["q", "r", "b", "n"]) {
    const game = play(line);
    assert.equal(game.play("b7a8"), false);
    assert.equal(game.play("b7a8k"), false);
    assert.ok(game.play("b7a8" + kind));
    const restored = ChessMatch.load(game.save());
    assert.equal(restored.position.get("a8")?.type, kind);
    assert.equal(restored.moves.at(-1)?.captured, "r");
  }
});

test("checkmate locks play, stalemate and common insufficient-material endings draw", () => {
  const mate = play("f2f3 e7e5 g2g4 d8h4");
  assert.equal(mate.outcome, "black-mate");
  assert.equal(mate.play("a2a3"), false);
  assert.equal(ChessMatch.load(mate.save()).outcome, "black-mate");
  assert.equal(forcedOutcome(new Chess("7k/5K2/6Q1/8/8/8/8/8 b - - 0 1"), 1), "stalemate");
  for (const rank of ["4K3", "2B1K3", "1N2K3"]) {
    assert.equal(forcedOutcome(new Chess("4k3/8/8/8/8/8/8/" + rank + " w - - 0 1"), 1), "material");
  }
  assert.equal(forcedOutcome(new Chess("4kb2/8/8/8/8/8/8/2B1K3 w - - 0 1"), 1), "material");
  assert.equal(forcedOutcome(new Chess("4k3/8/8/8/8/8/8/1NN1K3 w - - 0 1"), 1), null);
});

test("third occurrence is claimable; fifth occurrence automatically ends the game", () => {
  const game = play(circle(2));
  assert.equal(game.outcome, null);
  assert.equal(game.currentClaim(), "threefold");
  const claimed = ChessMatch.load(game.save());
  assert.ok(claimed.claim(null));
  assert.equal(ChessMatch.load(claimed.save()).outcome, "threefold");
  play(circle(2), game);
  assert.equal(game.outcome, "fivefold");
  assert.equal(game.claim(null), false);
});

test("a valid declared move claims repetition without playing the intended move", () => {
  const game = play(cycle + " g1f3 g8f6 f3g1");
  assert.equal(game.currentClaim(), null);
  assert.deepEqual(game.intendedClaims().map(move => move.lan), ["f6g8"]);
  assert.equal(game.claim("f6h5"), false);
  const before = game.position.fen();
  assert.ok(game.claim("f6g8"));
  const restored = ChessMatch.load(game.save());
  assert.equal(restored.outcome, "threefold");
  assert.equal(restored.position.fen(), before);
  assert.equal(restored.moves.length, 7);
});

test("50/75 moves are counted per side, pawn moves/captures reset the count, mate takes precedence", () => {
  const field = "4k2r/8/8/8/8/8/1P6/R3K3 w - - ";
  const p = new Chess(field + "99 55");
  assert.equal(drawClaim(p.fen(), 1), null);
  const next = p.move("Ra2");
  assert.equal(drawClaim(next.after, 1), "fifty");
  assert.equal(forcedOutcome(p, 1), null);
  p.move("Rh7");
  p.move("b4");
  assert.equal(drawClaim(p.fen(), 1), null);
  const capture = new Chess("4k2r/8/8/8/8/8/8/R3K2R w - - 99 55");
  capture.move("Rxh8+");
  assert.equal(drawClaim(capture.fen(), 1), null);
  assert.equal(forcedOutcome(new Chess(field + "149 80"), 1), null);
  assert.equal(forcedOutcome(new Chess(field + "150 80"), 1), "seventy-five");
  assert.equal(forcedOutcome(new Chess("7k/6Q1/5K2/8/8/8/8/8 b - - 150 80"), 1), "white-mate");
});

test("review before and after special moves is read-only and reload preserves the cursor and live state", () => {
  const game = play("e2e4 a7a6 e4e5 d7d5 e5d6");
  const final = game.position.fen();
  game.seek(4);
  assert.equal(game.view().get("d5")?.type, "p");
  assert.equal(game.play("e5d6"), false);
  assert.equal(game.agree(), false);
  const restored = ChessMatch.load(game.save());
  assert.equal(restored.cursor, 4);
  assert.equal(restored.position.fen(), final);
  assert.ok(restored.seek(0));
  assert.equal(restored.view().fen(), DEFAULT_POSITION);
  assert.ok(restored.seek(5));
  assert.ok(restored.play("c7d6"));
  assert.ok(restored.agree());
  assert.equal(ChessMatch.load(restored.save()).outcome, "agreement");
});

test("storage rejects unknown versions, illegal or post-terminal moves, invalid cursor and forged decisions", () => {
  const data = JSON.parse(new ChessMatch().save());
  const mate = ["f2f3", "e7e5", "g2g4", "d8h4"];
  for (const change of [
    { version: 2 }, { moves: "e2e4" }, { moves: ["e2e4q"] }, { moves: [...mate, "a2a3"] },
    { cursor: -1 }, { cursor: 1.5 }, { cursor: 1 }, { moves: [null] },
    { decision: { kind: "agreement" } }, { decision: { kind: "claim", intended: null } },
    { decision: { kind: "claim", intended: "g1f3" } }, { decision: { kind: "mate" } },
  ]) assert.throws(() => ChessMatch.load(JSON.stringify({ ...data, ...change })));
  assert.throws(() => ChessMatch.load("broken"));
});

test("undo restores the exact pre-move FEN and survives reload for each special move", () => {
  const fixtures: [string, string][] = [
    ["e2e4 d7d5 e4d5 d8d5 b1c3 d5d8 g1f3 b8c6 f1b5 c8d7", "e1g1"],
    ["e2e4 a7a6 e4e5 d7d5", "e5d6"],
    ...["q", "r", "b", "n"].map(kind => ["a2a4 h7h5 a4a5 h5h4 a5a6 h4h3 a6b7 h3g2", "b7a8" + kind]),
  ];
  for (const [prefix, move] of fixtures) {
    const game = play(prefix);
    const before = game.save();
    const fen = game.position.fen();
    assert.ok(game.play(move));
    const after = game.save();
    assert.ok(game.seek(game.moves.length - 1));
    assert.equal(game.undo(), false, "review does not truncate the line");
    assert.ok(game.seek(game.moves.length));
    assert.ok(game.undo());
    assert.equal(game.save(), before);
    assert.equal(game.position.fen(), fen);
    assert.equal(ChessMatch.load(game.save()).position.fen(), fen);
    assert.ok(game.play(move));
    assert.equal(game.save(), after);
  }
});

test("undo reopens mate and fivefold repetition and rolls back repetition counts", () => {
  const mate = play("f2f3 e7e5 g2g4 d8h4");
  assert.ok(mate.undo());
  assert.equal(mate.outcome, null);
  assert.equal(mate.position.turn(), "b");
  assert.equal(ChessMatch.load(mate.save()).outcome, null);
  assert.ok(mate.play("d8h4"));
  assert.equal(mate.outcome, "black-mate");

  const repeated = play(circle(4));
  assert.equal(repeated.outcome, "fivefold");
  assert.ok(repeated.undo());
  assert.equal(repeated.outcome, null);
  assert.ok(repeated.play("f6g8"));
  assert.equal(repeated.outcome, "fivefold");
  while (repeated.moves.length > 7) assert.ok(repeated.undo());
  assert.ok(repeated.play("f6g8"));
  assert.equal(repeated.outcome, null);
  assert.equal(repeated.currentClaim(), "threefold");
  while (repeated.moves.length) assert.ok(repeated.undo());
  assert.equal(repeated.currentClaim(), null);
  assert.equal(repeated.undo(), false);
  assert.equal(repeated.position.fen(), DEFAULT_POSITION);
});

test("undo withdraws a claimed or agreed draw as one action before removing any moves", () => {
  const prefix = cycle + " g1f3 g8f6 f3g1";
  for (const decide of [(game: ChessMatch) => game.claim("f6g8"), (game: ChessMatch) => game.agree()]) {
    const game = play(prefix);
    const before = game.save();
    assert.ok(decide(game));
    const restored = ChessMatch.load(game.save());
    assert.ok(restored.undo());
    assert.equal(restored.outcome, null);
    assert.equal(restored.save(), before);
    assert.ok(restored.undo());
    assert.equal(restored.moves.length, 6);
  }
});

test("a saved game can claim on the intended 100th ply, claim after it, or play on to the mandatory 150th", () => {
  // Quiet legal line from the standard opening with no repeated positions.
  const quiet = `g1h3 g8h6 b1a3 h6g4 h3f4 g4e3 f4h3 h8g8 h1g1 g8h8 g1h1 e3d5 h3f4 d5c3 f4g6 b8c6
    h1g1 c3e4 g6f4 h8g8 a3b1 c6b8 g1h1 e4d6 b1a3 d6e4 h1g1 e4f6 a3c4 f6d5 f4d3 d5f6 d3b4 f6h5
    b4d3 b8a6 d3f4 a6b4 c4b6 b4a6 b6d5 a6b4 d5c3 b4a6 c3e4 a8b8 f4g6 b8a8 g1h1 a6b8 e4g5 b8c6
    g6h4 h5g3 h4f3 g3f5 f3g1 f5h6 g5e6 c6b4 e6g5 a8b8 g1h3 b4c6 a1b1 c6e5 h3g1 e5c6 g1f3 h6g4
    g5h3 c6e5 f3d4 e5c6 d4b5 c6b4 h3f4 b8a8 f4d3 g4h6 h1g1 b4c6 d3b4 c6d4 b4c6 h6g4 b5a3 d4b5
    g1h1 g4f6 c6e5 b5d4 a3c4 g8h8 c4a5 f6g4 e5c6 a8b8 c6b4 d4c6 b4a6 c6d4 h1g1 d4b3 a6b4 h8g8
    a5c4 b3d4 c4a5 g4e5 a5c6 d4b3 g1h1 b3c5 b4d5 c5e4 c6b4 e4g3 h1g1 e5c6 g1h1 g8h8 d5f4 c6a5
    b4d3 g3f5 f4h5 f5h4 h1g1 b8a8 h5f4 h4f5 f4e6 f5g3 g1h1 a8b8 d3f4 a5c6 h1g1 c6b4 f4d5 g3h5
    g1h1 b4a6 d5b6 b8a8 e6f4 h5f6 f4d3 f6e4`.split(/\s+/);
  const game = play(quiet.slice(0, 99).join(" "));
  assert.equal(game.currentClaim(), null);
  const intended = ChessMatch.load(game.save());
  assert.ok(intended.claim(quiet[99]!));
  assert.equal(ChessMatch.load(intended.save()).outcome, "fifty");
  assert.ok(game.play(quiet[99]!));
  const current = ChessMatch.load(game.save());
  assert.ok(current.claim(null));
  assert.equal(current.outcome, "fifty");
  play(quiet.slice(100).join(" "), game);
  assert.equal(ChessMatch.load(game.save()).outcome, "seventy-five");
});
