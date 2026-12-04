import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyAction, black, canUndoTurn, createGame, restoreGame, saveGame, score, sizes, undoLastTurn, white,
  type Action, type Game,
} from "../src/variants/go/rules";

function act(game: Game, ...actions: Action[]) {
  for (const action of actions) assert.equal(applyAction(game, action), null, JSON.stringify(action));
}
const move = (point: number): Action => ({ type: "play", point });
const pass: Action = { type: "pass" };
const resume: Action = { type: "resume" };
const mark = (point: number): Action => ({ type: "mark", point });
const agree = (color: 1 | 2): Action => ({ type: "confirm", color });

function reject(game: Game, action: Action, reason: RegExp) {
  const before = structuredClone(game);
  assert.match(applyAction(game, action) ?? "", reason);
  assert.deepEqual(game, before);
}

function fromMoves(...points: number[]) {
  const game = createGame(9);
  act(game, ...points.map(move));
  return game;
}

function ko() {
  return fromMoves(19, 20, 11, 28, 21, 30, 80, 38, 29);
}

for (const size of sizes) {
  test(`go: ${size}-line undo rebuilds capture, superko and the saved prefix`, () => {
    const game = createGame(size);
    const points = [19, 20, 11, 28, 21, 30, 80, 38, 29].map(point =>
      point === 80 ? size ** 2 - 1 : Math.floor(point / 9) * size + point % 9);
    assert.equal(canUndoTurn(game), false);
    assert.equal(undoLastTurn(game), null);
    act(game, ...points.slice(0, -1).map(move));
    const before = structuredClone(game);
    const capture = move(points[8]!);
    const recapture = move(points[1]!);
    act(game, capture);
    assert.equal(game.captured[black], 1);
    reject(game, recapture, /劫/);
    const captured = saveGame(game);
    const previous = undoLastTurn(restoreGame(captured)!)!;
    assert.deepEqual(previous, before);
    assert.equal(saveGame(game), captured);
    act(previous, capture);
    assert.equal(saveGame(previous), captured);
    reject(previous, recapture, /劫/);
  });
}

test("go: undo one pass removes its dead marks and confirmations, and restores earlier review history after resumption", () => {
  const game = fromMoves(0, 80);
  const beforePasses = structuredClone(game);
  act(game, pass);
  const beforeReview = structuredClone(game);
  act(game, pass, mark(0), agree(black));
  assert.deepEqual(undoLastTurn(game), beforeReview);
  act(game, agree(white));
  assert.equal(game.phase, "scored");
  const restored = undoLastTurn(game)!;
  assert.deepEqual(restored, beforeReview);
  assert.deepEqual(undoLastTurn(restored), beforePasses);
  act(restored, pass, mark(0), agree(white), resume);
  const resumed = structuredClone(restored);
  assert.deepEqual(undoLastTurn(resumed), beforeReview);
  act(restored, move(1));
  assert.deepEqual(undoLastTurn(restored), resumed);
  assert.deepEqual(score(restoreGame(saveGame(resumed))!), score(resumed));
});

test("go: undo resignation reopens the same turn, even without a placement", () => {
  const game = createGame(19);
  act(game, { type: "resign" });
  assert.equal(canUndoTurn(game), true);
  assert.deepEqual(undoLastTurn(game), createGame(19));
});

for (const size of sizes) {
  test(`go: ${size} lines, black first, all four corners playable and saved`, () => {
    const game = createGame(size);
    const n = size * size;
    assert.equal(game.board.length, n);
    act(game, move(0), move(size - 1), move(n - 1), move(n - size));
    assert.equal(game.board[0], black);
    assert.equal(game.board[size - 1], white);
    assert.equal(game.moves, 4);
    assert.deepEqual(restoreGame(saveGame(game)), game);
  });
}

test("go: occupancy and invalid coordinates are rejected atomically", () => {
  const game = fromMoves(8);
  reject(game, move(8), /已有/);
  for (const point of [-1, 81, 0.5, NaN]) reject(game, move(point), /超出/);
});

test("go: capturing a connected chain removes all and only that chain", () => {
  const game = fromMoves(2, 0, 9, 1, 10);
  assert.deepEqual(game.board.slice(0, 3), [0, 0, black]);
  assert.equal(game.captured[black], 2);
});

test("go: a move captures distinct opposing chains simultaneously", () => {
  const game = fromMoves(2, 1, 10, 9, 18, 80, 0);
  assert.equal(game.board[1], 0);
  assert.equal(game.board[9], 0);
  assert.equal(game.captured[black], 2);
  assert.equal(game.board[0], black);
});

test("go: reject corner self-capture and self-capture of an existing chain", () => {
  const single = fromMoves(9, 80, 1);
  reject(single, move(0), /自杀/);
  const chain = fromMoves(9, 0, 2, 80, 10);
  reject(chain, move(1), /自杀/);
});

test("go: opposite row ends and diagonals are not connected", () => {
  const game = fromMoves(7, 8, 79, 9, 17);
  assert.equal(game.board[8], 0);
  assert.equal(game.board[9], white);
  const diagonal = fromMoves(1, 0, 80, 10, 9);
  assert.equal(diagonal.board[0], 0);
  assert.equal(diagonal.board[10], white);
});

test("go: simple ko, legal recapture after an answered threat", () => {
  const game = ko();
  assert.equal(game.captured[black], 1);
  reject(game, move(20), /劫/);
  act(game, move(56), move(70), move(20));
  assert.equal(game.board[29], 0);
  assert.equal(game.captured[white], 1);
});

test("go: older ko survives passes, negotiation, resumption and reload", () => {
  const game = ko();
  act(game, pass, pass, mark(19), agree(black), resume);
  const restored = restoreGame(saveGame(game))!;
  assert.equal(restored.turn, white);
  reject(restored, move(20), /劫/);
});

test("go: situational superko forbids closing a three-ko cycle after five intervening captures", () => {
  // Three separated kos. Black can take at 29 and 65, White at 33.
  const blackSetup = [19, 11, 21, 24, 32, 34, 42, 55, 47, 57, 80];
  const whiteSetup = [20, 28, 30, 38, 23, 15, 25, 56, 64, 66, 74];
  const game = createGame(9);
  blackSetup.forEach((point, i) => act(game, move(point), move(whiteSetup[i]!)));
  const start = game.board.slice();
  act(game, ...[29, 33, 65, 20, 24].map(move));
  assert.equal(game.captured[black] + game.captured[white], 5);
  assert.equal(game.turn, white);
  assert.deepEqual(game.board.filter((cell, i) => cell !== start[i]), [0, black]);
  reject(game, move(56), /劫/);
});

test("go: consecutive passes negotiate, resumption preserves next player and resets pass streak", () => {
  const game = fromMoves(20);
  act(game, pass, move(21), pass);
  assert.equal(game.phase, "play");
  act(game, pass);
  assert.equal(game.phase, "review");
  reject(game, move(0), /不能落子/);
  act(game, mark(20), agree(white), resume, pass);
  assert.equal(game.phase, "play");
  assert.equal(game.turn, black);
  assert.equal(game.board[20], black);
  assert.equal(game.dead.size + game.confirmed.size, 0);
});

test("go: dead marks toggle an entire chain, diagonal stones stay separate, edits revoke consent", () => {
  const game = fromMoves(0, 79, 1, 80, 11);
  act(game, pass, pass, mark(1), agree(black));
  assert.deepEqual(game.dead, new Set([0, 1]));
  reject(game, agree(black), /确认/);
  reject(game, mark(2), /一串棋子/);
  assert.deepEqual(restoreGame(saveGame(game)), game);
  act(game, mark(0));
  assert.equal(game.confirmed.size + game.dead.size, 0);
  act(game, mark(0), agree(white), agree(black));
  assert.equal(game.phase, "scored");
  reject(game, resume, /不能恢复/);
  assert.deepEqual(restoreGame(saveGame(game)), game);
});

test("go: area counting splits neutral points and uses single-side Chinese winning margin", () => {
  // Each side encloses the adjacent corner, leaving one mixed-border region.
  const game = fromMoves(1, 79, 9, 71);
  act(game, pass, pass);
  const initial = score(game);
  assert.deepEqual(initial.stones, { 1: 2, 2: 2 });
  assert.deepEqual(initial.territory, { 1: 1, 2: 1 });
  assert.equal(initial.neutral, 75);
  assert.equal(initial.whiteTotal, 44.25);
  assert.equal(initial.blackTotal + initial.whiteTotal, 81);
  assert.equal(initial.margin, 3.75);
  assert.equal(initial.winner, white);
  act(game, mark(79), mark(71));
  const final = score(game);
  assert.deepEqual(final.stones, { 1: 2, 2: 0 });
  assert.deepEqual(final.territory, { 1: 79, 2: 0 });
  assert.equal(final.neutral, 0);
  assert.equal(final.winner, black);
  assert.equal(final.margin, 36.75);
  assert.equal(game.board[79], white);
});

test("go: empty board has no owner and prisoners do not add to area", () => {
  const empty = score(createGame(19));
  assert.equal(empty.neutral, 361);
  assert.equal(empty.margin, 3.75);
  const captured = fromMoves(2, 0, 9, 1, 10);
  assert.equal(captured.captured[black], 2);
  assert.equal(score(captured).blackTotal, 81 - 3.75);
});

test("go: resignation locks the game and survives restart", () => {
  const game = fromMoves(40);
  act(game, { type: "resign" });
  assert.equal(game.phase, "resigned");
  assert.equal(game.turn, white);
  reject(game, pass, /不能停着/);
  reject(game, move(0), /不能落子/);
  assert.deepEqual(restoreGame(saveGame(game)), game);
});

test("go: saves validate version, dimensions, action schema and replay legality", () => {
  const save = (actions: unknown) => JSON.stringify({ version: 1, size: 9, actions });
  for (const raw of ["", "null", "{}", '{"version":2,"size":9,"actions":[]}', '{"version":1,"size":7,"actions":[]}',
    save(null), save([null]), save([{ type: "undo" }]), save([{ type: "play", point: "1" }]), save([move(81)]),
    save([pass, pass, { type: "confirm", color: 3 }]), save([resume]), save([move(1), move(1)]),
    save([pass, pass, agree(black), agree(black)]), save([{ type: "resign" }, pass])]) {
    assert.equal(restoreGame(raw), null, raw);
  }
});
