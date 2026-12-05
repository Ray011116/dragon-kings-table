import assert from "node:assert/strict";
import { test } from "node:test";
import { answerGuidedLesson, answerLesson, lessons } from "../src/variants/go/lessons";
import { coordinateOf } from "../src/variants/go/review-analysis";
import { applyAction, black, libertiesAt, restoreGame, sameChain, saveGame, score, white } from "../src/variants/go/rules";

test("nine-line point exercises accept all and only their equivalent legal answers", () => {
  const expected = [[49], [50], [31], [0], null, null, [31, 39], [31], [2, 3], [0]];
  for (const [index, lesson] of lessons.entries()) {
    if ("steps" in lesson) continue;
    const game = lesson.setup();
    const original = structuredClone(game);
    const answers = game.board.flatMap((_, point) => answerLesson(lesson, game, point).correct ? [point] : []);
    assert.deepEqual(answers, expected[index], lesson.title);
    assert.equal(game.size, 9);
    assert.equal(game.phase, "play");
    assert.deepEqual(game, original);
    assert.deepEqual(lesson.setup(), original);
  }
});

test("both connections join the specified black stones, and cutting the remaining bridge leaves White split", () => {
  const connect = lessons[6];
  const start = connect.setup();
  assert.equal(sameChain(start, 30, 40), false);
  for (const bridge of [31, 39]) {
    const joined = answerLesson(connect, start, bridge);
    assert.equal(joined.correct, true);
    assert.equal(sameChain(joined.board, 30, 40), true);
  }
  const cut = lessons[7];
  const cutStart = cut.setup();
  const miss = answerLesson(cut, cutStart, 0);
  assert.equal(miss.correct, false);
  assert.equal(miss.board, cutStart);
  assert.match(miss.feedback, /一手接上/);
  const separated = answerLesson(cut, cutStart, 31);
  assert.ok(separated.correct);
  assert.equal(separated.board.board[30], white);
  assert.equal(separated.board.board[40], white);
  assert.equal(separated.board.board[31], black);
  assert.equal(sameChain(separated.board, 30, 40), false);
  assert.match(applyAction(structuredClone(separated.board), { type: "play", point: 31 }) ?? "", /已有棋子/);
});

test("both life answers protect the single eye and allow a legal capture on either invasion of the two-point eye", () => {
  const lesson = lessons[8];
  const game = lesson.setup();
  assert.deepEqual(libertiesAt(game, 0), new Set([1, 2, 3, 4]));
  const miss = answerLesson(lesson, game, 1);
  assert.equal(miss.correct, false);
  assert.equal(miss.board, game);
  for (const [answer, single, left, right] of [[2, 1, 3, 4], [3, 4, 1, 2]] as const) {
    const alive = answerLesson(lesson, lesson.setup(), answer);
    assert.ok(alive.correct);
    assert.match(applyAction(structuredClone(alive.board), { type: "play", point: single }) ?? "", /禁止自杀/);
    for (const [invasion, reply] of [[left, right], [right, left]] as const) {
      const trial = structuredClone(alive.board);
      assert.equal(applyAction(trial, { type: "play", point: invasion }), null);
      assert.equal(applyAction(trial, { type: "play", point: reply }), null);
      assert.equal(trial.board[invasion], 0);
      assert.equal(trial.captured[black], alive.board.captured[black] + 1);
      assert.equal(sameChain(trial, 0, 5), true);
    }
  }
});

test("filling a connected black chain's only eye legally captures all three stones", () => {
  const lesson = lessons[9];
  const game = lesson.setup();
  assert.equal(sameChain(game, 1, 9), true);
  assert.deepEqual(libertiesAt(game, 1), new Set([0]));
  const capture = answerLesson(lesson, game, 0);
  assert.ok(capture.correct);
  assert.equal(capture.board.captured[white], game.captured[white] + 3);
  assert.equal(capture.board.board[0], white);
  assert.deepEqual(libertiesAt(capture.board, 0), new Set([1, 9]));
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

test("guided ko preserves the rejected position, plays a real threat and answer, and legally recaptures", () => {
  const lesson = lessons[4];
  const start = lesson.setup();
  assert.equal(start.turn, white);
  const wrong = answerGuidedLesson(lesson, start, 0, { type: "play", point: 80 });
  assert.equal(wrong.correct, false);
  assert.equal(wrong.board, start);
  const recapture = { type: "play", point: 20 } as const;
  assert.match(applyAction(structuredClone(start), recapture) ?? "", /劫/);
  const denied = answerGuidedLesson(lesson, start, 0, recapture);
  assert.equal(denied.correct, true);
  assert.equal(denied.board, start);
  assert.match(denied.feedback, /立即回提被禁止/);
  const threat = answerGuidedLesson(lesson, denied.board, 1, { type: "play", point: 61 });
  assert.ok(threat.correct);
  assert.equal(threat.board.turn, black);
  assert.deepEqual(libertiesAt(threat.board, 62), new Set([71]));
  const defense = answerGuidedLesson(lesson, threat.board, 2, { type: "play", point: 71 });
  assert.ok(defense.correct);
  assert.deepEqual(libertiesAt(defense.board, 62), new Set([70, 80]));
  const finish = answerGuidedLesson(lesson, defense.board, 3, recapture);
  assert.ok(finish.correct);
  assert.equal(finish.board.board[20], white);
  assert.equal(finish.board.board[29], 0);
  assert.equal(finish.board.captured[white], 1);
  assert.match(applyAction(structuredClone(finish.board), { type: "play", point: 29 }) ?? "", /劫/);
  assert.deepEqual(lesson.setup(), start);
});

test("guided pass uses the table's actual two-pass transition and can restart from the original board", () => {
  const lesson = lessons[5];
  const start = lesson.setup();
  const pass = { type: "pass" } as const;
  const first = answerGuidedLesson(lesson, start, 0, pass);
  assert.ok(first.correct);
  assert.equal(first.board.phase, "play");
  assert.equal(first.board.turn, white);
  assert.equal(first.board.passes, 1);
  const wrong = answerGuidedLesson(lesson, first.board, 1, { type: "play", point: 0 });
  assert.equal(wrong.correct, false);
  assert.equal(wrong.board, first.board);
  const second = answerGuidedLesson(lesson, first.board, 1, pass);
  assert.ok(second.correct);
  assert.equal(second.board.phase, "review");
  assert.deepEqual(second.board.board, start.board);
  assert.match(second.feedback, /进入死子确认/);
  assert.deepEqual(lesson.setup(), start);
});

test("the original ladder removes all nine white stones via legal moves and accepts a retry", () => {
  const lesson = lessons[10];
  const start = lesson.setup();
  assert.deepEqual(libertiesAt(start, 39), new Set([40, 48]));
  const wrong = answerGuidedLesson(lesson, start, 0, { type: "play", point: 40 });
  assert.equal(wrong.correct, false);
  assert.equal(wrong.board, start);
  assert.match(wrong.feedback, /先堵住下边/);
  const otherDirection = structuredClone(start);
  assert.equal(applyAction(otherDirection, { type: "play", point: 40 }), null);
  assert.equal(applyAction(otherDirection, { type: "play", point: 48 }), null);
  assert.equal(libertiesAt(otherDirection, 39).size, 3);

  let game = start;
  const lengths = [1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 1, 0];
  assert.equal(lesson.steps.length, lengths.length);
  for (const [index, step] of lesson.steps.entries()) {
    const played = structuredClone(game);
    if (game.turn === white) {
      assert.equal(step.move.type, "play");
      assert.deepEqual(libertiesAt(game, 39), new Set([step.move.point]));
      for (const [point, cell] of game.board.entries()) {
        if (cell || point === step.move.point) continue;
        const elsewhere = structuredClone(game);
        if (applyAction(elsewhere, { type: "play", point })) continue;
        assert.deepEqual(libertiesAt(elsewhere, 39), new Set([step.move.point]));
        assert.equal(applyAction(elsewhere, step.move), null);
        assert.equal(elsewhere.board[39], 0);
      }
    }
    assert.equal(applyAction(played, step.move), null, step.prompt);
    const outcome = answerGuidedLesson(lesson, game, index, step.move);
    assert.equal(outcome.correct, true, step.prompt);
    assert.deepEqual(outcome.board, played);
    assert.equal(libertiesAt(played, 39).size, lengths[index], step.prompt);
    game = outcome.board;
  }
  assert.equal(game.captured[black], 9);
  assert.equal(game.board.includes(white), false);
  assert.deepEqual(lesson.setup(), start);
});

test("the same chase reaches a different result only after White connects to the ladder breaker", () => {
  const plain = lessons[10], guided = lessons[11];
  let clean = plain.setup(), withBreaker = guided.setup();
  assert.deepEqual(clean.board.flatMap((cell, point) => cell === withBreaker.board[point] ? [] : [point]), [70]);
  assert.deepEqual(libertiesAt(clean, 39), libertiesAt(withBreaker, 39));
  for (const [index, step] of guided.steps.entries()) {
    assert.deepEqual(step.move, plain.steps[index]?.move);
    const next = answerGuidedLesson(guided, withBreaker, index, step.move);
    assert.equal(next.correct, true, step.prompt);
    assert.equal(applyAction(clean, step.move), null);
    withBreaker = next.board;
    if (index < guided.steps.length - 1) {
      assert.deepEqual(libertiesAt(clean, 39), libertiesAt(withBreaker, 39));
      assert.equal(sameChain(withBreaker, 39, 70), false);
    }
  }
  assert.deepEqual(libertiesAt(clean, 39), new Set([70, 78]));
  assert.deepEqual(libertiesAt(withBreaker, 39), new Set([71, 78, 79]));
  assert.equal(sameChain(withBreaker, 39, 70), true);
  assert.equal(withBreaker.captured[black], 0);
  for (const liberty of libertiesAt(withBreaker, 39)) {
    const next = structuredClone(withBreaker);
    assert.equal(applyAction(next, { type: "play", point: liberty }), null);
    assert.equal(libertiesAt(next, 39).size, 2);
  }
});

test("the original scoring puzzle marks a capturable chain and both confirmations settle the real score", () => {
  const lesson = lessons[12];
  const start = lesson.setup();
  assert.equal(start.phase, "review");
  assert.deepEqual(start.actions.slice(-2), [{ type: "pass" }, { type: "pass" }]);
  const trial = structuredClone(start);
  assert.equal(applyAction(trial, { type: "resume" }), null);
  assert.equal(trial.turn, black);
  assert.deepEqual(libertiesAt(trial, 1), new Set([0]));
  assert.equal(applyAction(trial, { type: "play", point: 0 }), null);
  assert.equal(trial.captured[black], 2);

  for (const point of [0, 3, 70]) {
    const wrong = answerGuidedLesson(lesson, start, 0, { type: "mark", point });
    assert.equal(wrong.correct, false);
    assert.equal(wrong.board, start);
  }
  const unmarked = score(start);
  assert.equal(unmarked.stones[white], 5);
  assert.equal(unmarked.territory[black], 0);
  for (const [point, first, second] of [[1, black, white], [2, white, black]] as const) {
    const marked = answerGuidedLesson(lesson, start, 0, { type: "mark", point });
    assert.ok(marked.correct);
    assert.deepEqual(marked.board.dead, new Set([1, 2]));
    assert.deepEqual(marked.board.captured, start.captured);
    assert.deepEqual(marked.board.board, start.board);
    const preview = score(marked.board);
    assert.deepEqual(preview.stones, { 1: 5, 2: 3 });
    assert.deepEqual(preview.territory, { 1: 3, 2: 1 });
    assert.equal(preview.neutral, 69);
    assert.deepEqual(preview.owner.slice(0, 3), [black, black, black]);

    const agreed = answerGuidedLesson(lesson, marked.board, 1, { type: "confirm", color: first });
    assert.ok(agreed.correct);
    assert.equal(agreed.board.phase, "review");
    const duplicate = answerGuidedLesson(lesson, agreed.board, 2, { type: "confirm", color: first });
    assert.equal(duplicate.correct, false);
    assert.equal(duplicate.board, agreed.board);
    const settled = answerGuidedLesson(lesson, agreed.board, 2, { type: "confirm", color: second });
    assert.ok(settled.correct);
    assert.equal(settled.board.phase, "scored");
    assert.deepEqual(score(settled.board), preview);
    assert.equal(preview.blackTotal, 38.75);
    assert.equal(preview.whiteTotal, 42.25);
    assert.equal(preview.winner, white);
    assert.equal(preview.margin, 1.75);
    assert.deepEqual(restoreGame(saveGame(settled.board)), settled.board);
  }
  assert.deepEqual(lesson.setup(), start);
});

test("the sente boundary threatens a legal capture that White can prevent by connecting", () => {
  const lesson = lessons[13];
  const start = lesson.setup();
  const played = answerGuidedLesson(lesson, start, 0, lesson.steps[0].move);
  assert.ok(played.correct);
  assert.deepEqual(score(start).owner.slice(72, 75), [0, 0, 0]);
  assert.deepEqual(score(played.board).owner.slice(72, 75), [black, black, black]);
  assert.deepEqual(libertiesAt(played.board, 76), new Set([77]));
  const away = { type: "play", point: 8 } as const; // J9
  const missed = answerGuidedLesson(lesson, played.board, 1, away);
  assert.equal(missed.correct, false);
  assert.equal(missed.board, played.board);
  const ignored = structuredClone(played.board);
  assert.equal(applyAction(ignored, away), null);
  assert.equal(applyAction(ignored, { type: "play", point: 77 }), null);
  assert.equal(ignored.board[76], 0);
  assert.equal(ignored.captured[black], 1);

  const answered = answerGuidedLesson(lesson, played.board, 1, lesson.steps[1].move);
  assert.ok(answered.correct);
  assert.ok(sameChain(answered.board, 76, 68));
  assert.equal(answered.board.turn, black);
  assert.equal(applyAction(answered.board, away), null);
  assert.equal(answered.board.board[76], white);
  assert.deepEqual(lesson.setup(), start);
});

test("the gote boundary gains territory while White can close a different boundary immediately", () => {
  const lesson = lessons[14];
  const start = lesson.setup();
  assert.deepEqual(score(start).owner.slice(0, 3), [0, 0, 0]);
  assert.deepEqual(score(start).owner.slice(78), [0, 0, 0]);
  const tooSmall = { type: "play", point: 2 } as const; // C9
  assert.equal(applyAction(structuredClone(start), tooSmall), null);
  assert.equal(answerGuidedLesson(lesson, start, 0, tooSmall).correct, false);
  const first = answerGuidedLesson(lesson, start, 0, lesson.steps[0].move);
  assert.ok(first.correct);
  assert.deepEqual(score(first.board).owner.slice(0, 3), [black, black, black]);
  assert.ok(sameChain(first.board, 4, 13));
  assert.ok(libertiesAt(first.board, 4).size > 1);
  const second = answerGuidedLesson(lesson, first.board, 1, lesson.steps[1].move);
  assert.ok(second.correct);
  assert.deepEqual(score(second.board).owner.slice(0, 3), [black, black, black]);
  assert.deepEqual(score(second.board).owner.slice(78), [white, white, white]);
  assert.deepEqual(second.board.captured, start.captured);
  assert.equal(second.board.turn, black);
  assert.deepEqual(lesson.setup(), start);
});

test("19-line opening accepts exactly the four stars and eight small corners", () => {
  const lesson = lessons[15];
  const start = lesson.setup();
  assert.equal(start.size, 19);
  assert.equal(start.actions.length, 0);
  const answers = start.board.flatMap((_, point) => {
    const move = { type: "play", point } as const;
    const answer = answerGuidedLesson(lesson, start, 0, move);
    if (!answer.correct) {
      assert.equal(answer.board, start);
      return [];
    }
    assert.equal(answer.board.board[point], black);
    assert.equal(answer.board.turn, white);
    assert.deepEqual(answer.board.actions, [move]);
    return [coordinateOf(point, start.size)];
  });
  assert.deepEqual(answers.sort(), ["C16", "C4", "D16", "D17", "D3", "D4", "Q16", "Q17", "Q3", "Q4", "R16", "R4"]);
  assert.deepEqual(lesson.setup(), start);
});

test("both low approaches can be followed by the scripted move and legal corner enclosure", () => {
  const lesson = lessons[16];
  const start = lesson.setup();
  assert.equal(start.size, 19);
  assert.equal(start.board[319], black);
  assert.equal(start.board[60], white);
  assert.equal(start.turn, black);
  const prematureDefense = answerGuidedLesson(lesson, start, 0, { type: "play", point: 282 });
  assert.equal(prematureDefense.correct, false);
  for (const point of [43, 97]) {
    let game = start;
    for (const [index, step] of lesson.steps.entries()) {
      const move = index === 0 ? { type: "play", point } as const : step.move;
      const played = structuredClone(game);
      assert.equal(applyAction(played, move), null);
      const answer = answerGuidedLesson(lesson, game, index, move);
      assert.ok(answer.correct);
      assert.deepEqual(answer.board, played);
      game = answer.board;
    }
    assert.equal(game.board[point], black);
    assert.equal(game.board[72], white);
    assert.equal(game.board[282], black);
    assert.equal(game.turn, white);
  }
  assert.deepEqual(lesson.setup(), start);
});
