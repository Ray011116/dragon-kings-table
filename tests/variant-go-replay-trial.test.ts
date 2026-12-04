import assert from "node:assert/strict";
import { test } from "node:test";
import { advanceCpuMatch, isCpuTurn } from "../src/variants/go/cpu";
import { playReplayTrial, startReplayTrial, undoReplayTrial } from "../src/variants/go/replay-trial";
import { reviewBoundary, searchInput } from "../src/variants/go/review-analysis";
import { applyAction, black, createGame, saveGame, score, sizes, white, type Action, type Game, type Size } from "../src/variants/go/rules";

const pass = { type: "pass" } as const;
const place = (point: number) => ({ type: "play", point } as const);
function act(game: Game, ...actions: Action[]) {
  for (const action of actions) assert.equal(applyAction(game, action), null);
  return game;
}

function ko(size: Size) {
  const points = [19, 20, 11, 28, 21, 30, 80, 38, 29].map(point =>
    point === 80 ? size ** 2 - 1 : Math.floor(point / 9) * size + point % 9);
  return act(createGame(size), ...points.map(place));
}

for (const size of sizes) {
  test(`Go replay: ${size} lines retain capture, superko, komi and the original snapshot`, () => {
    const source = ko(size);
    const before = saveGame(source);
    const base = startReplayTrial(source, null);
    assert.deepEqual(base.game, source);
    assert.notEqual(base.game.history, source.history);
    assert.throws(() => playReplayTrial(base, place(2 * size + 2)), /劫/);
    const extra = playReplayTrial(base, place(size * size - 2));
    assert.equal(extra.game.captured[black], 1);
    assert.deepEqual(undoReplayTrial(extra, source)?.game, source);
    assert.equal(saveGame(source), before);
    assert.equal(undoReplayTrial(base, source), null);
    assert.deepEqual(score(base.game), score(source));
  });

  test(`Go replay: ${size} lines preserve a pass at the fork and pause an undone CPU reply`, () => {
    const source = act(createGame(size), place(0), pass);
    const manual = startReplayTrial(source, null);
    const end = playReplayTrial(manual, pass);
    assert.equal(end.game.phase, "review");
    assert.match(reviewBoundary(end.game) ?? "", /死子确认/);
    assert.deepEqual(undoReplayTrial(end, source)?.game, source);
    assert.equal(undoReplayTrial(manual, source), null);

    const asWhite = startReplayTrial(source, white);
    assert(asWhite.human !== null);
    assert.equal(isCpuTurn(asWhite), true);
    assert.deepEqual(searchInput(asWhite.game), { size, moves: [`A${size}`, "pass"] });
    assert.throws(() => playReplayTrial(asWhite, place(size ** 2 - 1)), /轮到电脑/);
    const responded = advanceCpuMatch(asWhite, place(size ** 2 - 1));
    const paused = undoReplayTrial(responded, source);
    assert(paused && paused.human !== null);
    assert.equal(paused.id, asWhite.id);
    assert.equal(paused.paused, true);
    assert.deepEqual(paused.game, source);
    assert.equal(undoReplayTrial(paused, source), null);

    const asBlack = startReplayTrial(source, black);
    assert(asBlack.human !== null);
    const humanTurn = playReplayTrial(asBlack, place(size ** 2 - 1));
    const rewind = undoReplayTrial(humanTurn, source);
    assert(rewind && rewind.human !== null);
    assert.equal(rewind.paused, false);
    assert.deepEqual(rewind.game, source);
  });
}

test("Go replay keeps terminal, dead-stone and disputed resumption boundaries for all trial modes", () => {
  const end = act(createGame(13), pass, pass);
  const resumed = act(structuredClone(end), { type: "resume" });
  const resigned = act(createGame(19), { type: "resign" });
  for (const human of [null, black, white]) {
    assert.throws(() => startReplayTrial(end, human), /死子确认/);
    assert.throws(() => startReplayTrial(resumed, human), /争议续弈/);
    assert.throws(() => startReplayTrial(resigned, human), /已结束/);
  }
});
