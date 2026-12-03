import assert from "node:assert/strict";
import { test } from "node:test";
import { replayRecord } from "../src/variants/go/record";
import { comparisonGap, createReviewAnalysis, recordedMove } from "../src/variants/go/review-analysis";
import { black, createGame, type Game } from "../src/variants/go/rules";
import { importRecord } from "../src/variants/go/sgf";

const candidate = (move: string, order: number, scoreLead = 0, winrate = 0.5, visits = 8) =>
  ({ move, order, scoreLead, winrate, visits });
const frame = (game: Game, moveInfos: ReturnType<typeof candidate>[], hash: string | null = "A1") => ({
  id: "review", isDuringSearch: false, turnNumber: game.moves,
  rootInfo: { currentPlayer: game.turn === black ? "B" : "W", scoreLead: 3, winrate: 0.63, visits: 128, thisHash: hash },
  moveInfos,
});

test("Go comparison selects the exact next operation, including either pass, and respects the replay boundaries", () => {
  const replay = replayRecord(importRecord("(;FF[4]SZ[9];B[dd];W[];B[])"));
  assert.equal(recordedMove(replay.seek(0), replay.nextAction(0)), "D6");
  assert.equal(recordedMove(replay.seek(1), replay.nextAction(1)), "pass");
  assert.equal(recordedMove(replay.seek(2), replay.nextAction(2)), "pass");
  assert.equal(recordedMove(replay.seek(3), replay.nextAction(3)), null);
  assert.equal(recordedMove(createGame(9), { type: "resign" }), null);
  const resumed = replayRecord('{"version":1,"size":9,"actions":[{"type":"pass"},{"type":"pass"},{"type":"resume"},{"type":"play","point":40}]}');
  assert.equal(recordedMove(resumed.seek(2), resumed.nextAction(2)), null);
  assert.equal(recordedMove(resumed.seek(3), resumed.nextAction(3)), null);
  const short = replayRecord(importRecord("(;FF[4]SZ[9];B[dd])"));
  assert.equal(recordedMove(short.seek(1), short.nextAction(1)), null);
});

test("Go comparison reuses a visited candidate beyond the five displayed and reports Black's difference", async () => {
  const game = createGame(9);
  const calls: (string | undefined)[] = [];
  const analysis = createReviewAnalysis({
    search: async input => {
      calls.push(input.onlyMove);
      return frame(game, [
        candidate("B9", 0, 4, 0.75), ...["B8", "B7", "B6", "B5"].map((move, i) => candidate(move, i + 1)),
        candidate("A9", 9, -2, 0.5, 1),
      ]);
    },
    cancel: async () => {},
  }, () => {});
  await analysis.search(game, "A9");
  assert.deepEqual(calls, [undefined]);
  assert.equal(analysis.state.status, "ready");
  const state = analysis.state;
  if (state.status !== "ready" || !state.comparison) assert.fail("no comparison");
  assert.equal(state.result.candidates.length, 5);
  assert.equal(state.comparison.actual?.visits, 1);
  assert.equal(state.comparison.source, "candidate");
  assert.deepEqual(comparisonGap(state.comparison), { points: 6, percentagePoints: 25 });
});

test("Go comparison restricts a missing White pass on the same history and inverts the difference for White", async () => {
  const game = replayRecord(importRecord("(;FF[4]SZ[9];B[dd])")).seek(1);
  const calls: { moves: string[]; onlyMove?: string }[] = [];
  const analysis = createReviewAnalysis({
    search: async ({ moves, onlyMove }) => {
      calls.push({ moves, onlyMove });
      return frame(game, onlyMove ? [candidate("pass", 0, 4, 0.75, 127)] :
        [candidate("E5", 0, -2, 0.5), candidate("pass", 2, 0, 0.5, 0)]);
    },
    cancel: async () => {},
  }, () => {});
  await analysis.search(game, "pass");
  assert.deepEqual(calls, [{ moves: ["D6"], onlyMove: undefined }, { moves: ["D6"], onlyMove: "pass" }]);
  const state = analysis.state;
  if (state.status !== "ready" || !state.comparison) assert.fail("no comparison");
  assert.equal(state.comparison.source, "restricted");
  assert.equal(state.comparison.actual?.visits, 127);
  assert.deepEqual(comparisonGap(state.comparison), { points: 6, percentagePoints: 25 });
});

test("Go comparison leaves the actual and difference absent for bad hashes, missing scores or failed supplemental search", async () => {
  const game = createGame(9);
  const invalidReplies = [
    frame(game, [candidate("A9", 0)], "other"),
    frame(game, [candidate("A9", 0)], null),
    frame(game, [candidate("A9", 0, 0, 0.5, 0)]),
    frame(game, [candidate("B9", 0)]),
    new Error("failed"),
  ];
  for (const output of invalidReplies) {
    const analysis = createReviewAnalysis({
      search: async ({ onlyMove }) => {
        if (!onlyMove) return frame(game, [candidate("D4", 0)]);
        if (output instanceof Error) throw output;
        return output;
      },
      cancel: async () => {},
    }, () => {});
    await analysis.search(game, "A9");
    const state = analysis.state;
    if (state.status !== "ready" || !state.comparison) assert.fail("no comparison");
    assert.equal(state.comparison.best?.move, "D4");
    assert.equal(state.comparison.actual, null);
    assert.equal(comparisonGap(state.comparison), null);
  }
});

test("Go comparison cancels the restricted request and ignores its late success", async () => {
  const game = createGame(9);
  const cancelled: string[] = [];
  let id = 0;
  let complete: (value: unknown) => void = () => assert.fail("no supplemental search");
  const analysis = createReviewAnalysis({
    search: ({ onlyMove }) => onlyMove ? new Promise(resolve => { complete = resolve; }) :
      Promise.resolve(frame(game, [candidate("D4", 0)])),
    cancel: async requestId => { cancelled.push(requestId); },
  }, () => {}, () => "test-" + ++id);
  const query = analysis.search(game, "A9");
  await Promise.resolve();
  analysis.reset();
  assert.deepEqual(cancelled, ["test-2"]);
  complete(frame(game, [candidate("A9", 0)]));
  await query;
  assert.deepEqual(analysis.state, { status: "idle" });
});
