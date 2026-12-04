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
    const previous = position.turn() === "w" ? "b" : "w";
    const king = position.findPiece({ type: "k", color: previous })[0]!;
    assert.equal(position.isGameOver(), false);
    assert.equal(position.isAttacked(king, position.turn()), false);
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

test("the rook skewer forces the king off the file and wins the queen after every legal reply", () => {
  const exercise = exercises[5]!;
  assert.equal(exercise.goal, "skewer");
  assert.deepEqual(solutions(exercise), ["Re1+"]);
  const session = new Practice(exercise);
  move(session, "a1a5");
  assert.equal(session.position.isCheck(), true);
  const escapingKing = new Chess(session.position.fen());
  escapingKing.move("Kd6");
  assert.equal(escapingKing.moves({ square: "a5", verbose: true }).some(next => next.to === "e8"), false);
  assert.equal(session.attempt?.solved, false);
  assert.match(session.attempt!.feedback, /Kd6.*吃不到后/);

  session.retry();
  move(session, "a1e1");
  assert.equal(session.attempt?.solved, true);
  const replies = session.position.moves({ verbose: true });
  assert.deepEqual(replies.map(reply => reply.san).sort(), ["Kd4", "Kd5", "Kd6", "Kf4", "Kf5", "Kf6"]);
  for (const reply of replies) {
    const board = new Chess(reply.after);
    assert.equal(board.move("Rxe8").captured, "q", reply.san);
    assert.equal(board.moves({ verbose: true }).some(next => next.to === "e8"), false, reply.san);
  }
  assert.deepEqual(session.demonstration.map(step => step.san), ["Re1+", "Kd6", "Rxe8"]);
  assert.equal(new Chess(session.demonstration.at(-1)!.after).get("e8")?.color, "w");

  const blocked = new Practice({ ...exercise, fen: "4q3/8/8/4k3/8/2n5/8/R5K1 w - - 0 1" });
  move(blocked, "a1e1");
  assert.ok(blocked.position.moves({ verbose: true }).some(reply => reply.lan === "c3e2"));
  assert.equal(blocked.attempt?.solved, false);
});

test("the paired king and pawn puzzles change only who moves first, with all first-move answers accepted", () => {
  const win = new Practice(exercises[6]!);
  const draw = new Practice(exercises[7]!);
  assert.deepEqual(win.position.board(), draw.position.board());
  assert.equal(win.position.turn(), "w");
  assert.equal(draw.position.turn(), "b");
  assert.deepEqual(solutions(win.exercise), ["Kd6", "Ke6", "Kf6"]);
  assert.deepEqual(solutions(draw.exercise), ["Ke7"]);
  move(win, "e5d5");
  assert.equal(win.attempt?.solved, false);
  assert.match(win.attempt!.feedback, /Kd7.*对王/);
  assert.ok(win.position.moves().includes("Kd7"));
  win.retry();
  for (const lan of ["e5d6", "e5e6", "e5f6"]) {
    move(win, lan);
    assert.equal(win.attempt?.solved, true);
    win.retry();
  }
  move(draw, "e8d7");
  assert.equal(draw.attempt?.solved, false);
  assert.match(draw.attempt!.feedback, /Kf6.*关键格/);
  assert.ok(draw.position.moves().includes("Kf6"));
  draw.retry();
  move(draw, "e8e7");
  assert.equal(draw.attempt?.solved, true);
});

test("the fixed king and pawn lines legally reach a safe promotion and an actual stalemate", () => {
  for (const entry of exercises.filter(entry => entry.goal === "king-pawn")) {
    assert.ok(entry.goal === "king-pawn");
    const session = new Practice(entry);
    const board = new Chess(entry.fen);
    assert.equal(session.attempt, null);
    assert.equal(session.position.fen(), entry.fen);
    assert.deepEqual(session.demonstration.map(move => move.lan), entry.demonstration.moves);
    for (const step of session.demonstration) {
      assert.equal(board.fen(), step.before);
      assert.equal(board.move(step.lan).after, step.after);
    }
    if (session.position.turn() === "w") {
      assert.equal(board.get("e8")?.type, "q");
      assert.ok(board.moves().length > 0);
      assert.ok(!board.moves().includes("Kxe8"));
    } else {
      assert.equal(board.isCheck(), false);
      assert.equal(board.isStalemate(), true);
    }
    assert.equal(session.position.fen(), entry.fen);
  }
});
