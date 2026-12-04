import assert from "node:assert/strict";
import { test } from "node:test";
import {
  XiangqiGame, afterLegalMove, boardResult, inCheck, isLegal, legalMoves, opening, restore,
  type Kind, type Piece, type Position, type Side,
} from "../src/variants/xiangqi/rules";

// Files a–i from the left, ranks 0–9 from Black's back rank.
const at = (square: string) => square.charCodeAt(0) - 97 + Number(square[1]) * 9;
const kind: Record<string, Kind> = { k: "general", a: "advisor", e: "elephant", h: "horse", r: "chariot", c: "cannon", p: "soldier" };
function position(pieces: string, turn: Side = "red"): Position {
  const board = Array<Piece | null>(90).fill(null);
  for (const token of pieces.split(" ")) {
    const letter = token[0]!;
    board[at(token.slice(1))] = { side: letter === letter.toUpperCase() ? "red" : "black", kind: kind[letter.toLowerCase()]! };
  }
  return { board, turn };
}
const allowed = (p: Position, from: string, to: string) => isLegal(p, at(from), at(to));
const play = (game: XiangqiGame, from: string, to: string) => assert.ok(game.play(at(from), at(to)), from + " → " + to);
function perft(p: Position, depth: number): number {
  let nodes = 0;
  for (const move of legalMoves(p)) nodes += depth === 1 ? 1 : perft(afterLegalMove(p, move), depth - 1);
  return nodes;
}

test("opening pieces, Red to play, and legal move counts to three plies", () => {
  const p = opening();
  assert.equal(p.turn, "red");
  assert.equal(p.board.filter(Boolean).length, 32);
  assert.deepEqual([1, 2, 3].map(depth => perft(p, depth)), [44, 1920, 79666]);
});

test("generals and advisors stay in their own palace and follow its lines", () => {
  const p = position("Kd7 Af9 ke0 ad0");
  assert.ok(allowed(p, "d7", "d8"));
  assert.ok(!allowed(p, "d7", "c7") && !allowed(p, "d7", "d6") && !allowed(p, "d7", "e8"));
  assert.ok(allowed(p, "f9", "e8") && !allowed(p, "f9", "g8") && !allowed(p, "f9", "f8"));
  p.turn = "black";
  assert.ok(allowed(p, "e0", "e1") && allowed(p, "d0", "e1") && !allowed(p, "d0", "c1"));
});

test("a horse leg blocks just the two branches behind that leg", () => {
  for (const blocker of ["Pe6", "pe6"]) {
    const p = position("Kd9 kf0 He7 " + blocker);
    assert.ok(!allowed(p, "e7", "d5") && !allowed(p, "e7", "f5"));
    assert.ok(allowed(p, "e7", "c6") && allowed(p, "e7", "g6"));
  }
});

test("elephant eyes can be blocked by either color and elephants cannot cross the river", () => {
  for (const blocker of ["Pd6", "pd6"]) {
    const p = position("Kd9 kf0 Ec7 " + blocker);
    assert.ok(!allowed(p, "c7", "e5") && allowed(p, "c7", "a5"));
  }
  const p = position("Kd9 kf0 Ee5 ee4");
  assert.ok(!allowed(p, "e5", "g3") && allowed(p, "e5", "g7"));
  p.turn = "black";
  assert.ok(!allowed(p, "e4", "c6") && allowed(p, "e4", "c2"));
});

test("soldiers gain sideways movement only after crossing, including the last rank", () => {
  const p = position("Kd9 kf0 Pa5 Pc4 pi4 pg5");
  assert.ok(allowed(p, "a5", "a4") && !allowed(p, "a5", "b5"));
  assert.ok(allowed(p, "c4", "d4") && !allowed(p, "c4", "c5"));
  p.turn = "black";
  assert.ok(allowed(p, "i4", "i5") && !allowed(p, "i4", "h4"));
  assert.ok(allowed(p, "g5", "f5") && !allowed(p, "g5", "g4"));
  assert.ok(allowed(position("Kd9 kf0 Pa0"), "a0", "b0"));
});

test("cannons require exactly one screen for capture and none for a quiet move", () => {
  for (const screen of ["Pc5", "pc5"]) {
    const p = position("Kd9 kf0 Ca5 pe5 pg5 " + screen);
    assert.ok(allowed(p, "a5", "b5") && allowed(p, "a5", "e5"));
    assert.ok(!allowed(p, "a5", "c5") && !allowed(p, "a5", "d5") && !allowed(p, "a5", "g5"));
  }
  const p = position("Kd9 kf0 Ra5 pc5 pe5");
  assert.ok(allowed(p, "a5", "c5") && !allowed(p, "a5", "e5"));
});

test("an interposing piece may stay on the file or be replaced, but the generals may never face", () => {
  const p = position("Ke9 ke0 Re5");
  assert.ok(!inCheck(p.board, "red"));
  assert.ok(!allowed(p, "e5", "d5") && allowed(p, "e5", "e4"));
  assert.ok(!allowed(p, "e5", "e0"));
  const pinned = position("Ke9 ke0 re5 Rd5");
  assert.ok(allowed(pinned, "d5", "e5"));
  assert.ok(!allowed(position("Kd9 ke0"), "d9", "e9"));
  assert.ok(inCheck(position("Ke9 ke0").board, "black"));
});

test("check may be answered by escape, capture or interposition, but cannot be ignored", () => {
  const p = position("Ke9 kd0 re1 Ra1 Ra5");
  assert.ok(inCheck(p.board, "red"));
  assert.ok(allowed(p, "e9", "f9") && allowed(p, "a1", "e1") && allowed(p, "a5", "e5"));
  assert.ok(!allowed(p, "a5", "b5") && !allowed(p, "e9", "d9"));
  const cannon = position("Ke9 kd0 ce1 He7 Ra5");
  assert.ok(inCheck(cannon.board, "red"));
  assert.ok(allowed(cannon, "e7", "g8") && allowed(cannon, "a5", "e5"));
  const horse = position("Ke9 kf0 hd7 Ra8");
  assert.ok(inCheck(horse.board, "red") && allowed(horse, "a8", "d8"));
});

test("checks from soldiers respect their direction and river crossing", () => {
  assert.ok(inCheck(position("Ke9 kd0 pe8").board, "red"));
  assert.ok(inCheck(position("Ke9 kd0 pf9").board, "red"));
  assert.ok(!inCheck(position("Ke8 kd0 pe9").board, "red"));
});

test("mate and stalemate both lose, terminate play and have distinct reasons", () => {
  const mate = new XiangqiGame(position("Kd9 ke0 Ra2 Ri1"));
  play(mate, "a2", "a0");
  assert.deepEqual(mate.result, { reason: "mate", winner: "red" });
  assert.ok(!mate.play(at("e0"), at("e1")));
  const stalemate = new XiangqiGame(position("Kd9 ke0 Ra1 Hg3"));
  play(stalemate, "g3", "e2");
  assert.deepEqual(stalemate.result, { reason: "stalemate", winner: "red" });
  assert.ok(!inCheck(stalemate.position.board, "black"));
  assert.equal(boardResult(opening()), null);
});

const shuffle = [["b9", "c7"], ["b0", "c2"], ["c7", "b9"], ["c2", "b0"]] as const;
test("fourth identical position draws under the table rule, including the opening and after reopening", () => {
  let game = new XiangqiGame();
  for (let cycle = 0; cycle < 3; cycle++) {
    assert.equal(game.result, null);
    game = restore(game.serialize())!;
    for (const [from, to] of shuffle) play(game, from, to);
  }
  assert.deepEqual(game.result, { reason: "repetition", winner: null });
  assert.deepEqual(restore(game.serialize())?.result, game.result);
  assert.ok(!game.play(at("a6"), at("a5")));
  const data = JSON.parse(game.serialize());
  data.moves.push([at("a6"), at("a5")]);
  assert.equal(restore(JSON.stringify(data)), null);
});

test("unilateral continuous check loses when the same position occurs for the fourth time", () => {
  const game = new XiangqiGame(position("Kf9 ke0 Rd2"));
  for (let i = 0; i < 3; i++) {
    play(game, "d2", "e2"); play(game, "e0", "d0");
    play(game, "e2", "d2"); play(game, "d0", "e0");
  }
  assert.deepEqual(game.result, { reason: "perpetual", winner: "black" });
  const previous = game.fork().withoutLastMove()!;
  assert.equal(previous.result, null);
  assert.equal(previous.position.turn, "black");
  assert.equal(previous.history.length, 11);
  play(previous, "d0", "e0");
  assert.deepEqual(previous.result, game.result);
});

test("the perpetual-check penalty also applies to Black", () => {
  const game = new XiangqiGame(position("kf0 Ke9 rd7", "black"));
  for (let i = 0; i < 3; i++) {
    play(game, "d7", "e7"); play(game, "e9", "d9");
    play(game, "e7", "d7"); play(game, "d9", "e9");
  }
  assert.deepEqual(game.result, { reason: "perpetual", winner: "red" });
});

test("quiet moves earlier in the repetition interval prevent a perpetual-check loss", () => {
  const game = new XiangqiGame(position("Kf9 ke0 Rd2"));
  play(game, "d2", "d3"); play(game, "e0", "e1");
  play(game, "d3", "d2"); play(game, "e1", "e0");
  for (let i = 0; i < 2; i++) {
    play(game, "d2", "e2"); play(game, "e0", "d0");
    play(game, "e2", "d2"); play(game, "d0", "e0");
  }
  assert.deepEqual(game.result, { reason: "repetition", winner: null });
});

test("valid captures, side to move, and the move record round trip", () => {
  const game = new XiangqiGame();
  play(game, "b7", "b0");
  const restored = restore(game.serialize())!;
  assert.deepEqual(restored.position, game.position);
  assert.equal(restored.position.board.filter(Boolean).length, 31);
  assert.equal(restored.position.turn, "black");
  assert.equal(restored.history[0]?.text, "炮八进七");
  assert.ok(!restored.play(at("a6"), at("a5")));
  play(restored, "a0", "b0");
  assert.equal(restored.history[1]?.text, "车1平2");
});

test("undo restores the captured piece, side to move, and previous notation after a round trip", () => {
  const game = new XiangqiGame();
  assert.equal(game.withoutLastMove(), null);
  play(game, "b7", "b0");
  const before = game.serialize();
  play(game, "a0", "b0");
  const previous = restore(game.withoutLastMove()!.serialize())!;
  assert.equal(previous.serialize(), before);
  assert.equal(previous.position.turn, "black");
  assert.deepEqual(previous.position.board[at("b0")], { kind: "cannon", side: "red" });
  assert.deepEqual(previous.position.board[at("a0")], { kind: "chariot", side: "black" });
  assert.equal(previous.history.at(-1)?.text, "炮八进七");
  assert.equal(game.history.length, 2);
});

test("version, structure, coordinates, turn and legality are checked on restore", () => {
  for (const raw of ["", "null", "[", "{}", '{"version":2,"moves":[]}', '{"version":1,"moves":{}}']) {
    assert.equal(restore(raw), null);
  }
  for (const move of [[81, 81], [81, 0], [0, 9], [90, 89], [-1, 0], [54.1, 45], ["54", 45], [54, 45, 1], null]) {
    assert.equal(restore(JSON.stringify({ version: 1, moves: [move] })), null);
  }
});
