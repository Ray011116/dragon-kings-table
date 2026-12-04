import assert from "node:assert/strict";
import { test } from "node:test";
import { createReviewAnalysis, readReviewResult, reviewBoundary, searchInput, tryReviewMove } from "../src/variants/go/review-analysis";
import { playReplayTrial, replayVariation, undoReplayTrial } from "../src/variants/go/replay-trial";
import { applyAction, black, createGame, white, type Action } from "../src/variants/go/rules";

function play(...points: number[]) {
  const game = createGame(9);
  for (const point of points) assert.equal(applyAction(game, { type: "play", point }), null);
  return game;
}

const pass: Action = { type: "pass" };
const candidate = (move: string, order: number, visits = 24, pv?: unknown) => ({ move, order, visits, scoreLead: -2.1, winrate: 0.37, pv });
const reply = (turnNumber: number, currentPlayer: "B" | "W", moveInfos: ReturnType<typeof candidate>[] = []) => ({
  id: "review", turnNumber, isDuringSearch: false,
  rootInfo: { currentPlayer, scoreLead: 3.8, winrate: 0.63, visits: 128 },
  moveInfos,
});

test("Go review serializes the exact played prefix as GTP, including pass and the missing I column", () => {
  const game = createGame(19);
  for (const action of [{ type: "play", point: 0 }, pass, { type: "play", point: 8 }, { type: "play", point: 360 }] as const) {
    assert.equal(applyAction(game, action), null);
  }
  assert.deepEqual(searchInput(game), { size: 19, moves: ["A19", "pass", "J19", "T1"] });
});

test("Go review forbids search at scoring, resignation, and positions after disputed resumption", () => {
  const scored = play(0);
  assert.equal(applyAction(scored, pass), null);
  assert.equal(reviewBoundary(scored), null);
  assert.equal(applyAction(scored, pass), null);
  assert.throws(() => searchInput(scored), /死子确认/);
  assert.equal(reviewBoundary(scored, "live"), "双方停着后进入死子确认，此处暂停分析。");
  assert.throws(() => tryReviewMove(scored, { type: "play", point: 2 }), /死子确认/);
  const resumed = structuredClone(scored);
  assert.equal(applyAction(resumed, { type: "resume" }), null);
  assert.equal(applyAction(resumed, { type: "play", point: 1 }), null);
  assert.throws(() => searchInput(resumed), /争议续弈/);
  assert.match(reviewBoundary(resumed, "live") ?? "", /争议续弈.*暂停分析。/);
  assert.equal(applyAction(scored, { type: "confirm", color: black }), null);
  assert.equal(applyAction(scored, { type: "confirm", color: white }), null);
  assert.throws(() => searchInput(scored), /已结束/);
  assert.match(reviewBoundary(scored, "live") ?? "", /棋局已结束。可悔棋/);
  const resigned = play(0);
  assert.equal(applyAction(resigned, { type: "resign" }), null);
  assert.throws(() => searchInput(resigned), /已结束/);
});

test("Go review retains the Black metrics on White's turn and filters invalid, unvisited or illegal moves", () => {
  const game = play(19, 20, 11, 28, 21, 30, 80, 38, 29);
  const before = structuredClone(game);
  const valid = reply(9, "W", [
    candidate("C7", 0), // Superko recapture at index 20.
    candidate("C6", 1), // Occupied at index 29.
    candidate("I9", 2),
    candidate("A8", 3, 0),
    candidate("pass", 6),
    candidate("E9", 4),
    candidate("E9", 5),
    candidate("A19", 9),
  ]);
  const parsed = readReviewResult(valid, game);
  assert.deepEqual(parsed.root, { scoreLead: 3.8, winrate: 0.63, visits: 128 });
  assert.deepEqual(parsed.candidates.map(row => [row.move, row.action]), [
    ["E9", { type: "play", point: 4 }], ["pass", { type: "pass" }],
  ]);
  assert.deepEqual(game, before);
  assert.throws(() => readReviewResult({ ...valid, warning: "changed rules" }, game), /完整分析/);
  assert.throws(() => readReviewResult({ ...valid, isDuringSearch: true }, game), /完整分析/);
  assert.throws(() => readReviewResult(reply(8, "W"), game), /完整分析/);
  assert.throws(() => readReviewResult(reply(9, "B"), game), /完整分析/);
  assert.throws(() => readReviewResult({ ...valid, rootInfo: { ...valid.rootInfo, winrate: -1 } }, game), /完整分析/);
});

test("Go trial inherits the local capture and ko state without changing either preceding state", () => {
  const base = play(2, 0, 9, 1);
  const original = structuredClone(base);
  const capture = tryReviewMove(base, { type: "play", point: 10 });
  assert.equal(capture.board[0], 0);
  assert.equal(capture.captured[black], 2);
  assert.throws(() => tryReviewMove(capture, { type: "play", point: 10 }), /已有棋子/);
  const stop = tryReviewMove(capture, pass);
  const end = tryReviewMove(stop, pass);
  assert.equal(end.phase, "review");
  assert.deepEqual(base, original);
  assert.equal(capture.passes, 0);
  assert.deepEqual(searchInput(stop).moves, ["C9", "A9", "A8", "B9", "B8", "pass"]);
});

test("Go review keeps ordinary candidates when PV is missing or begins with a different move", () => {
  const game = play();
  const { candidates } = readReviewResult(reply(0, "B", [
    candidate("A9", 0), candidate("B9", 1, 10, ["C9", "B9"]),
    candidate("C9", 2, 11, "C9"), candidate("D9", 3, 12, []),
  ]), game);
  assert.deepEqual(candidates.map(({ move, variation }) => [move, variation]), [
    ["A9", undefined], ["B9", undefined], ["C9", undefined], ["D9", undefined],
  ]);
  assert.equal(tryReviewMove(game, candidates[0]!.action).board[0], black);
});

test("Go PV caps the checked prefix at eight steps on 9, 13 and 19 lines", () => {
  for (const size of [9, 13, 19] as const) {
    const game = createGame(size);
    const moves = ["A", "B", "C", "D", "E", "F", "G", "H", "J"].map(col => col + size);
    const { candidates } = readReviewResult(reply(0, "B", [candidate(moves[0]!, 0, 24, moves)]), game);
    const variation = candidates[0]!.variation!;
    assert.equal(variation.length, 8);
    const positions = replayVariation(game, variation);
    assert.equal(positions.length, 9);
    assert.equal(positions[0]!.game.moves, 0);
    assert.deepEqual(searchInput(positions[8]!.game).moves, moves.slice(0, 8));
  }
});

test("Go PV stops on repeats, illegal coordinates and double pass, preserving the replay position", () => {
  const base = play(19, 20, 11, 28, 21, 30, 80, 38);
  const before = structuredClone(base);
  const { candidates } = readReviewResult(reply(8, "B", [
    candidate("C6", 0, 24, ["C6", "C7", "A9"]), // C7 immediately repeats the prior situation.
    candidate("A9", 1, 24, ["A9", "A9", "B9"]),
    candidate("B9", 2, 24, ["B9", "T19", "A9"]),
    candidate("pass", 3, 24, ["pass", "pass", "D9"]),
  ]), base);
  assert.deepEqual(candidates.map(row => row.variation?.length), [1, 1, 1, 2]);
  const positions = replayVariation(base, candidates[0]!.variation!);
  const capture = positions[1]!;
  assert.equal(capture.game.board[20], 0);
  assert.equal(capture.game.captured[black], 1);
  assert.throws(() => playReplayTrial(capture, { type: "play", point: 20 }), /劫/);
  assert.deepEqual(undoReplayTrial(capture, base)?.game, base);
  const played = playReplayTrial(capture, { type: "play", point: 0 });
  assert.equal(capture.game.board[0], 0);
  assert.equal(played.game.board[0], white);
  const passing = replayVariation(base, candidates[3]!.variation!);
  assert.equal(passing[1]!.game.phase, "play");
  assert.equal(passing[2]!.game.phase, "review");
  assert.equal(passing[2]!.game.passes, 2);
  assert.deepEqual(base, before);

  const onePass = tryReviewMove(base, { type: "pass" });
  const ending = readReviewResult(reply(9, "W", [candidate("pass", 0, 24, ["pass", "D9"])]), onePass);
  const end = replayVariation(onePass, ending.candidates[0]!.variation!);
  assert.equal(end.length, 2);
  assert.equal(end[1]!.game.phase, "review");
  assert.equal(onePass.passes, 1);
});

test("Go review sends a request ID, cancels the old request, and discards its late result", async () => {
  const cancelled: string[] = [];
  const queue: { id: string; finish(value: unknown): void; fail(reason: unknown): void }[] = [];
  let renders = 0;
  let id = 0;
  const analysis = createReviewAnalysis({
    search: ({ requestId }) => new Promise((finish, fail) => queue.push({ id: requestId, finish, fail })),
    cancel: async requestId => { cancelled.push(requestId); },
  }, () => { renders++; }, () => "req-" + ++id);
  const first = analysis.search(play());
  analysis.reset();
  const second = analysis.search(play(0));
  assert.deepEqual(queue.map(item => item.id), ["req-1", "req-2"]);
  assert.deepEqual(cancelled, ["req-1"]);
  queue[0]!.finish(reply(0, "B", [candidate("A9", 0, 24, ["A9", "B9"])]));
  await first;
  assert.deepEqual(analysis.state, { status: "pending", requestId: "req-2" });
  assert.equal(renders, 2);
  queue[1]!.finish(reply(1, "W", [candidate("B9", 0)]));
  await second;
  assert.equal(analysis.state.status, "ready");
  const third = analysis.search(play(0));
  analysis.reset(); // Unmount while IPC is outstanding.
  queue[2]!.fail(new Error("cancelled"));
  await third;
  assert.deepEqual(analysis.state, { status: "idle" });
  assert.deepEqual(cancelled, ["req-1", "req-3"]);
  assert.equal(renders, 4);
});
