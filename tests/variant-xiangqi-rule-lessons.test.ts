import assert from "node:assert/strict";
import { test } from "node:test";
import { iccsPoint, formatIccs } from "../src/variants/xiangqi/record";
import { ruleLessons, tryRuleMove } from "../src/variants/xiangqi/rule-lessons";
import { inCheck, legalMoves } from "../src/variants/xiangqi/rules";

const [cannon, horse, generals] = ruleLessons;
const tryAt = (lesson: (typeof ruleLessons)[number], square: string) => tryRuleMove(lesson, iccsPoint(square));

test("the three authored positions start safely and each has a legal answer", () => {
  for (const lesson of ruleLessons) {
    assert.equal(inCheck(lesson.position.board, "red"), false);
    assert.equal(inCheck(lesson.position.board, "black"), false);
    assert.ok([...legalMoves(lesson.position, lesson.from)].some(([, to]) => "position" in tryRuleMove(lesson, to)));
  }
});

test("a cannon can capture over one screen, but zero and two screens explain why the move fails", () => {
  assert.match(tryAt(cannon!, "b7").text, /没有炮架/);
  assert.match(tryAt(cannon!, "h4").text, /两个棋子/);
  assert.match(tryAt(cannon!, "b3").text, /这步合法.*空的/);
  const answer = tryAt(cannon!, "f4");
  assert.ok("position" in answer);
  assert.equal(answer.position.board[iccsPoint("c4")]?.kind, "soldier");
  assert.equal(answer.position.board[iccsPoint("f4")]?.kind, "cannon");
  assert.equal(cannon!.position.board[iccsPoint("f4")]?.kind, "chariot");
});

test("one blocked horse leg rules out both landings while the other capture remains available", () => {
  for (const square of ["g4", "g6"]) {
    const answer = tryAt(horse!, square);
    assert.ok(!("position" in answer));
    assert.match(answer.text, /那一格被红兵占住/);
  }
  const answer = tryAt(horse!, "c6");
  assert.ok("position" in answer);
  assert.equal(answer.position.board[iccsPoint("c6")]?.kind, "horse");
});

test("moving the only intervening piece horizontally fails and all legal vertical solutions work", () => {
  const example = generals!;
  for (const square of ["a4", "d4", "f4", "i4"]) {
    const answer = tryAt(example, square);
    assert.ok(!("position" in answer));
    assert.match(answer.text, /将帅会照面/);
  }
  const solutions = [...legalMoves(example.position, example.from)].map(move => {
    const result = tryRuleMove(example, move[1]);
    assert.ok("position" in result);
    assert.equal(inCheck(result.position.board, "red"), false);
    return formatIccs(move);
  });
  assert.deepEqual(solutions.sort(), ["e4e1", "e4e2", "e4e3", "e4e5", "e4e6", "e4e7", "e4e8"]);
});
