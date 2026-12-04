import assert from "node:assert/strict";
import { test } from "node:test";
import { openingLesson } from "../src/variants/xiangqi/opening-lesson";
import { ExerciseGame, exerciseTitle } from "../src/variants/xiangqi/practice";
import { formatIccs, iccsPoint, parseIccs } from "../src/variants/xiangqi/record";
import { afterLegalMove, isLegal, opening } from "../src/variants/xiangqi/rules";

const move = (iccs: string) => parseIccs(iccs)!;

test("central cannon and screen horses use six legal alternating plies from standard opening", () => {
  const exercise = new ExerciseGame("opening");
  assert.equal(exerciseTitle.opening, "中炮对屏风马");
  assert.deepEqual(exercise.game.position, opening());
  const expected = [
    ["h2e2", "炮二平五", "中兵"],
    ["h9g7", "马8进7", "护住中卒"],
    ["h0g2", "马二进三", "腾出了车位"],
    ["i9h9", "车9平8", "炮挡在前面"],
    ["i0h0", "车一平二", "沿线瞄住黑炮"],
    ["b9c7", "马2进3", "两匹正马"],
  ] as const;
  assert.deepEqual(openingLesson.map(step => step.iccs), expected.map(([iccs]) => iccs));
  for (const [index, [iccs, notation, lesson]] of expected.entries()) {
    assert.equal(exercise.game.position.turn, index % 2 ? "black" : "red");
    const [from, to] = move(iccs);
    const piece = exercise.game.position.board[from];
    assert.ok(isLegal(exercise.game.position, from, to));
    const reply = exercise.play([from, to]);
    assert.ok(reply.legal && reply.text.includes(notation) && reply.text.includes(lesson));
    assert.equal(exercise.game.position.board[from], null);
    assert.deepEqual(exercise.game.position.board[to], piece);
    assert.equal(exercise.game.history.length, index + 1);
  }
  assert.equal(exercise.phase, "solved");
  assert.equal(exercise.game.result, null);
  assert.equal(exercise.play(move("g3g4")).legal, false);

  const position = exercise.game.position;
  assert.equal(position.board[iccsPoint("e2")]?.kind, "cannon");
  assert.ok(isLegal(position, ...move("e2e6")));
  const takesSoldier = afterLegalMove(position, move("e2e6"));
  assert.ok(isLegal(takesSoldier, ...move("g7e6")) && isLegal(takesSoldier, ...move("c7e6")));
  assert.ok(isLegal(position, ...move("h0h7")));
  assert.ok(isLegal(afterLegalMove(position, move("h0h7")), ...move("h9h7")));
});

test("legal alternatives explain their consequence and leave the current lesson step intact", () => {
  const exercise = new ExerciseGame("opening");
  assert.equal(exercise.play(move("h9g7")).legal, false);
  assert.equal(exercise.game.history.length, 0);
  assert.ok(isLegal(exercise.game.position, ...move("b2e2")));
  assert.deepEqual(exercise.play(move("b2e2")), {
    legal: true, text: "左炮平中也能形成中炮，会为左翼出车腾出炮位。本课由右炮平中，随后演示右车走二路。",
  });
  assert.equal(exercise.game.history.length, 0);
  assert.deepEqual(exercise.game.position, opening());
  exercise.play(move("h2e2"));
  assert.ok(isLegal(exercise.game.position, ...move("b9c7")));
  assert.match(exercise.play(move("b9c7")).text, /另一侧正马也能护中卒/);
  assert.equal(exercise.game.position.turn, "black");
  assert.deepEqual(exercise.game.history.map(ply => formatIccs(ply.move)), ["h2e2"]);
  exercise.play(move("h9g7"));
  assert.equal(exercise.game.position.turn, "red");
  assert.deepEqual(new ExerciseGame("opening").game.position, opening());
});
