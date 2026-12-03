import assert from "node:assert/strict";
import { test } from "node:test";
import { Chess } from "chess.js";
import { exercises, Practice, solutions } from "../src/variants/chess/practice";

function move(session: Practice, lan: string) {
  const candidate = session.position.moves({ verbose: true }).find(move => move.lan === lan);
  assert.ok(candidate, lan);
  assert.equal(session.play(candidate), true);
}

test("every exercise starts legally and has at least one accepted solution", () => {
  for (const exercise of exercises) {
    const position = new Chess(exercise.fen);
    const blackKing = position.findPiece({ type: "k", color: "b" })[0]!;
    assert.equal(position.turn(), "w");
    assert.equal(position.isGameOver(), false);
    assert.equal(position.isAttacked(blackKing, "w"), false);
    assert.ok(solutions(exercise).length > 0);
  }
});

test("both back-rank mates are accepted and a legal miss can be retried", () => {
  const exercise = exercises[0]!;
  assert.deepEqual(solutions(exercise), ["Ra8#", "Rd8#"]);
  const session = new Practice(exercise);
  move(session, "a2a3");
  assert.equal(session.attempt?.solved, false);
  assert.equal(session.play(session.position.moves({ verbose: true })[0]!), false);
  session.retry();
  assert.equal(session.position.fen(), exercise.fen);
  assert.equal(session.attempt, null);
  for (const lan of ["a2a8", "d2d8"]) {
    move(session, lan);
    assert.ok(session.position.isCheckmate());
    assert.equal(session.attempt?.solved, true);
    session.retry();
  }
});

test("king and rook seal the corner, and a move from another position is rejected", () => {
  const session = new Practice(exercises[1]!);
  const foreign = new Chess().moves({ verbose: true })[0]!;
  assert.equal(session.play(foreign), false);
  assert.equal(session.position.fen(), exercises[1]!.fen);
  move(session, "h2h8");
  assert.equal(session.attempt?.solved, true);
});

test("the queen promotion is legal but stalemates, while the rook promotion leaves an escape", () => {
  const session = new Practice(exercises[2]!);
  assert.deepEqual(solutions(session.exercise), ["c8=R"]);
  move(session, "c7c8q");
  assert.ok(session.position.isStalemate());
  assert.match(session.attempt!.feedback, /逼和/);
  session.retry();
  move(session, "c7c8r");
  assert.deepEqual(session.position.moves(), ["Ka6"]);
  assert.equal(session.attempt?.solved, true);
});
