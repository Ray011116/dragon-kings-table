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

test("both knight forks survive every check reply, with distinct feedback for a check that misses the queen", () => {
  const session = new Practice(exercises[3]!);
  assert.deepEqual(solutions(session.exercise), ["Nbd7+", "Nfd7+"]);
  move(session, "f6h7");
  assert.equal(session.position.isCheck(), true);
  assert.ok(session.position.moves().includes("Kg8"));
  assert.equal(session.attempt?.solved, false);
  assert.match(session.attempt!.feedback, /没有攻击.*黑后/);
  session.retry();
  for (const lan of ["b6d7", "f6d7"]) {
    move(session, lan);
    assert.equal(session.attempt?.solved, true);
    const replies = session.position.moves({ verbose: true });
    assert.ok(replies.length > 0);
    for (const reply of replies) assert.ok(new Chess(reply.after).moves().includes("Nxb8"), reply.san);
    session.retry();
  }
  // A bishop on c8 can take the checking knight, even though d7 still attacks the queen.
  const defended = new Practice({ ...session.exercise, fen: "1qb2k2/8/1N3N2/8/8/8/8/4K3 w - - 0 1" });
  move(defended, "b6d7");
  assert.ok(defended.position.moves().includes("Bxd7"));
  assert.equal(defended.attempt?.solved, false);
});

test("either rook can pin the knight to the king, while attacking sideways leaves a legal knight move", () => {
  const session = new Practice(exercises[4]!);
  assert.deepEqual(solutions(session.exercise), ["Rae1", "Rhe1"]);
  move(session, "a1a7");
  assert.ok(session.position.moves({ square: "e7" }).includes("Nc6"));
  assert.equal(session.attempt?.solved, false);
  assert.match(session.attempt!.feedback, /没有排成一线/);
  session.retry();
  for (const lan of ["a1e1", "h1e1"]) {
    move(session, lan);
    assert.equal(session.position.isCheck(), false);
    assert.deepEqual(session.position.moves({ square: "e7" }), []);
    assert.ok(session.position.moves().length > 0);
    assert.equal(session.attempt?.solved, true);
    session.retry();
  }
});
