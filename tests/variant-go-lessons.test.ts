import assert from "node:assert/strict";
import { test } from "node:test";
import { answerLesson, lessons } from "../src/variants/go/lessons";
import { applyAction, black, libertiesAt, white } from "../src/variants/go/rules";

test("each original nine-line exercise has exactly one accepted answer and attempts leave its starting position intact", () => {
  const expected = [49, 50, 31, 0];
  for (const [index, lesson] of lessons.entries()) {
    const game = lesson.setup();
    const original = structuredClone(game);
    const answers = game.board.flatMap((_, point) => answerLesson(lesson, game, point).correct ? [point] : []);
    assert.deepEqual(answers, [expected[index]], lesson.title);
    assert.equal(game.size, 9);
    assert.equal(game.phase, "play");
    assert.deepEqual(game, original);
    assert.deepEqual(lesson.setup(), original);
  }
});

test("liberty selection uses orthogonal adjacency and capture removes both connected stones", () => {
  assert.deepEqual(libertiesAt(lessons[0].setup(), 40), new Set([49]));
  const game = lessons[1].setup();
  assert.match(answerLesson(lessons[1], game, 40).feedback, /已有棋子/);
  const capture = answerLesson(lessons[1], game, 50);
  assert.ok(capture.correct);
  assert.equal(capture.board.captured[black], 2);
  assert.equal(capture.board.board[40], 0);
  assert.equal(capture.board.board[41], 0);
});

test("both real eyes resist White, while White can legally capture in the false eye", () => {
  const result = answerLesson(lessons[2], lessons[2].setup(), 31);
  assert.ok(result.correct);
  for (const point of [30, 32]) {
    assert.match(applyAction(structuredClone(result.board), { type: "play", point }) ?? "", /禁止自杀/);
  }
  const falseEye = answerLesson(lessons[3], lessons[3].setup(), 0);
  assert.ok(falseEye.correct);
  assert.equal(falseEye.board.board[0], white);
  assert.equal(falseEye.board.board[1], 0);
  assert.equal(falseEye.board.captured[white], 1);
});
