import assert from "node:assert/strict";
import { test } from "node:test";
import { Chess } from "chess.js";
import { Practice, solutions } from "../src/variants/chess/practice";
import { ruleLessons } from "../src/variants/chess/rule-lessons";

function submit(practice: Practice, lan: string) {
  const move = practice.position.moves({ verbose: true }).find(move => move.lan === lan);
  assert.ok(move, lan);
  assert.equal(practice.play(move), true);
}

test("castling honors rights and attacks on transit squares, and moves both pieces", () => {
  const lesson = ruleLessons[0]!;
  const practice = new Practice(lesson);
  assert.equal(practice.position.isAttacked("f1", "b"), true);
  assert.deepEqual(solutions(lesson), ["O-O-O"]);
  assert.ok(!practice.position.moves({ verbose: true }).some(move => move.lan === "e1g1"));
  assert.deepEqual(solutions({ ...lesson, fen: lesson.fen.replace("KQq", "-") }), []);
  assert.deepEqual(solutions({ ...lesson, fen: "r3r2k/8/8/8/8/8/8/R3K2R w KQ - 0 1" }), []);
  submit(practice, "e1c1");
  assert.equal(practice.attempt?.solved, true);
  assert.deepEqual(practice.position.get("c1"), { color: "w", type: "k" });
  assert.deepEqual(practice.position.get("d1"), { color: "w", type: "r" });
});

test("en passant removes the pawn on a different square, expires, and cannot expose the king", () => {
  const lesson = ruleLessons[1]!;
  const before = new Chess("4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 11");
  before.move("d5");
  assert.equal(before.fen(), lesson.fen);
  const practice = new Practice(lesson);
  assert.deepEqual(solutions(lesson), ["exd6"]);
  submit(practice, "e5d6");
  assert.equal(practice.attempt?.solved, true);
  assert.equal(practice.position.get("d5"), undefined);
  assert.deepEqual(practice.position.get("d6"), { color: "w", type: "p" });
  practice.retry();
  assert.equal(practice.position.fen(), lesson.fen);
  submit(practice, "e5e6");
  assert.equal(practice.attempt?.solved, false);

  before.move("Kf1");
  before.move("Kf8");
  assert.ok(!before.moves({ verbose: true }).some(move => move.isEnPassant()));
  const pinned = new Chess("k3r3/8/8/3pP3/8/8/8/4K3 w - d6 0 12");
  assert.ok(!pinned.isCheck());
  assert.ok(!pinned.moves({ verbose: true }).some(move => move.isEnPassant()));
});

test("promotion must relieve check and all four legal pieces satisfy the lesson", () => {
  const lesson = ruleLessons[2]!;
  const practice = new Practice(lesson);
  assert.equal(solutions(lesson).length, 4);
  assert.ok(practice.position.isCheck());
  assert.ok(!practice.position.moves({ verbose: true }).some(move => move.from === "b7" && move.to === "b8"));
  for (const piece of ["q", "r", "b", "n"]) {
    submit(practice, "b7a8" + piece);
    assert.equal(practice.attempt?.solved, true);
    assert.deepEqual(practice.position.get("a8"), { color: "w", type: piece });
    practice.retry();
  }
});
