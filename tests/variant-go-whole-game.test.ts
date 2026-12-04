import assert from "node:assert/strict";
import { test } from "node:test";
import { replayRecord } from "../src/variants/go/record";
import { readReviewRoot } from "../src/variants/go/review-analysis";
import { applyAction, black, createGame, saveGame, type Size } from "../src/variants/go/rules";
import {
  createScanReportCache, createWholeGameScan, keySwings, scanMetricValue, scanPlan, scanReportKey, scanVisits, type ScanFrame,
} from "../src/variants/go/whole-game";

function record(size: Size, count: number) {
  const game = createGame(size);
  for (let i = 0; i < count; i++) {
    assert.equal(applyAction(game, { type: "play", point: Math.floor(i / 2) * size + (i % 2) }), null);
  }
  return game;
}
const root = (frame: ScanFrame, scoreLead: number, winrate = 0.5) => ({
  turnNumber: frame.moves, isDuringSearch: false, moveInfos: [],
  rootInfo: { currentPlayer: frame.turn === black ? "B" : "W", scoreLead, winrate, visits: scanVisits },
});

test("whole Go scan keeps main-line coordinates and single pass, then leaves review and disputed resumption unscored", () => {
  const game = record(19, 3);
  for (const action of [{ type: "pass" }, { type: "pass" }, { type: "mark", point: 0 },
    { type: "confirm", color: black }, { type: "resume" }, { type: "play", point: 360 }] as const) {
    assert.equal(applyAction(game, action), null);
  }
  const plan = scanPlan(replayRecord(saveGame(game)));
  assert.equal(plan.size, 19);
  assert.deepEqual(plan.moves.slice(0, 4), ["A19", "B19", "A18", "pass"]);
  assert.deepEqual(plan.frames.filter(frame => !frame.skip).map(frame => frame.moves), [0, 1, 2, 3, 4]);
  assert.match(plan.frames[5]!.skip ?? "", /死子确认/);
  assert.ok(plan.frames.slice(5).every(frame => frame.skip));
  assert.match(plan.frames[8]!.skip ?? "", /争议续弈/);
  const resigned = record(9, 1);
  assert.equal(applyAction(resigned, { type: "resign" }), null);
  assert.match(scanPlan(replayRecord(saveGame(resigned))).frames[2]!.skip ?? "", /棋局已结束/);
});

test("adjacent score changes follow the mover, retain pass and exclude gaps and small changes", () => {
  const game = record(9, 4);
  assert.equal(applyAction(game, { type: "pass" }), null);
  const { frames } = scanPlan(replayRecord(saveGame(game)));
  const scores = [9, 5, 13, undefined, 1, -5].map(value => value === undefined ? null :
    { scoreLead: value, visits: scanVisits, winrate: 0.5 });
  assert.deepEqual(keySwings(frames, scores).map(({ step, move, loss }) => [step, move, loss]),
    [[1, "B9", 8], [4, "pass", 6], [0, "A9", 4]]);
  const differentWinrates = scores.map((score, step) => score && { ...score, winrate: step % 2 });
  assert.deepEqual(keySwings(frames, differentWinrates), keySwings(frames, scores));
  assert.equal(keySwings(frames, [{ scoreLead: 0, winrate: 0, visits: scanVisits },
    { scoreLead: -6, winrate: null, visits: scanVisits }])[0]?.loss, 6);
});

test("Go chart uses black winrate in percent, preserves genuine zero and leaves missing metrics empty", () => {
  const partial = { scoreLead: null, winrate: 0.25, visits: scanVisits };
  assert.equal(scanMetricValue(partial, "winrate"), 25);
  assert.equal(scanMetricValue(partial, "scoreLead"), null);
  assert.equal(scanMetricValue({ scoreLead: -2.5, winrate: 0, visits: scanVisits }, "winrate"), 0);
  assert.equal(scanMetricValue({ scoreLead: 0, winrate: 1, visits: scanVisits }, "scoreLead"), 0);
  assert.equal(scanMetricValue({ scoreLead: 0, winrate: 1, visits: scanVisits }, "winrate"), 100);
  assert.equal(scanMetricValue(null, "scoreLead"), null);
  assert.equal(scanMetricValue(undefined, "winrate"), null);

  const frame = scanPlan(replayRecord(saveGame(record(9, 1)))).frames[1]!;
  const whiteToMove = root(frame, -10, 0.25);
  assert.equal(scanMetricValue(readReviewRoot(whiteToMove, frame), "winrate"), 25);
  assert.throws(() => readReviewRoot(root(frame, Number.NaN, Number.NaN), frame), /可用的整局评分/);
  assert.throws(() => readReviewRoot({ ...whiteToMove, turnNumber: 0 }, frame), /当前局面/);
});

test("whole Go scan is progressive and serial, resumes the cancelled range and leaves invalid roots empty", async () => {
  const plan = scanPlan(replayRecord(saveGame(record(19, 8))));
  const cancelled: string[] = [];
  const batches: { requestId: string; size: number; moves: string[]; turns: number[]; more: boolean; succeed(value: unknown): void }[] = [];
  const controller = createWholeGameScan(plan, {
    search: ({ requestId, size, moves, scanTurns, scanMore }) => new Promise(resolve =>
      batches.push({ requestId, size, moves, turns: scanTurns!, more: scanMore!, succeed: resolve })),
    cancel: async id => { cancelled.push(id); },
  }, async () => "model-a", () => {});
  const run = controller.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(batches.length, 1);
  assert.equal(batches[0]?.size, 19);
  assert.deepEqual(batches[0]?.turns, [0, 1, 2, 3, 4, 5]);
  assert.equal(batches[0]?.moves.length, 5);
  assert.equal(batches[0]?.more, true);
  const first = plan.frames.slice(0, 6).map(frame => root(frame, 2, 0.25));
  first[3]!.rootInfo.scoreLead = Number.NaN;
  first[4]!.rootInfo.winrate = 1.01;
  first[5]!.rootInfo.visits = scanVisits + 1;
  batches[0]!.succeed(first.reverse());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(controller.progress.done, 6);
  assert.deepEqual(controller.scores[3], { scoreLead: null, winrate: 0.25, visits: scanVisits });
  assert.deepEqual(controller.scores[4], { scoreLead: 2, winrate: null, visits: scanVisits });
  assert.equal(controller.scores[5], null);
  assert.equal(controller.scores[6], undefined);
  assert.deepEqual(batches[1]?.turns, [6, 7, 8]);
  assert.equal(batches[1]?.requestId, batches[0]?.requestId);
  assert.equal(batches[1]?.more, false);
  controller.stop();
  assert.deepEqual(cancelled, [batches[1]!.requestId]);
  const resumed = controller.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(batches[2]?.turns, batches[1]?.turns);
  assert.notEqual(batches[2]?.requestId, batches[1]?.requestId);
  const last = plan.frames.slice(6).map(frame => root(frame, 4, 0.75));
  batches[1]!.succeed(plan.frames.slice(6).map(frame => root(frame, 1, 0.03)));
  await run;
  assert.equal(controller.scores[8], undefined);
  batches[2]!.succeed(last);
  await resumed;
  assert.equal(controller.status, "finished");
  assert.equal(controller.progress.failures, 1);
  assert.equal(controller.scores[8]?.scoreLead, 4);
  assert.equal(scanMetricValue(controller.scores[8], "winrate"), 75);
  assert.equal(scanMetricValue(controller.scores[3], "winrate"), 25);
});

test("whole Go scan can cancel the parked engine between batches and retry an engine failure", async () => {
  const plan = scanPlan(replayRecord(saveGame(record(9, 8))));
  const firstBatch = plan.frames.slice(0, 6).map(frame => root(frame, 2));
  const lastBatch = plan.frames.slice(6).map(frame => root(frame, 1));
  const requests: string[] = [];
  const cancelled: string[] = [];
  const scan = createWholeGameScan(plan, {
    search: async ({ requestId, scanMore }) => {
      requests.push(requestId);
      if (requests.length === 2) throw new Error("engine exited");
      return scanMore ? firstBatch : lastBatch;
    },
    cancel: async id => { cancelled.push(id); },
  }, async () => "model-a", () => {
    if (scan.status === "running" && scan.progress.done === 6 && !cancelled.length) scan.stop();
  });
  await scan.start();
  assert.deepEqual(cancelled, requests);
  assert.equal(requests.length, 1);
  assert.equal(scan.status, "paused");
  await scan.start();
  assert.notEqual(requests[1], requests[0]);
  assert.equal(scan.scores[6], null);
  assert.match(scan.progress.error, /engine exited/);
  await scan.start();
  assert.notEqual(requests[2], requests[1]);
  assert.equal(requests[2], requests[3]);
  assert.equal(scan.progress.failures, 0);
  assert.equal(scan.scores[6]?.scoreLead, 1);
});

test("whole Go scan can stop while checking capabilities, and unavailable engines do not dispatch", async () => {
  const plan = scanPlan(replayRecord(saveGame(record(9, 1))));
  let resolveAvailability!: (key: string | null) => void;
  const scan = createWholeGameScan(plan, {
    search: async () => { assert.fail("no search should be sent"); },
    cancel: async () => { assert.fail("no request existed"); },
  }, () => new Promise(resolve => { resolveAvailability = resolve; }), () => {});
  const first = scan.start();
  scan.stop();
  resolveAvailability("model-a");
  await first;
  assert.equal(scan.status, "paused");
  const second = scan.start();
  resolveAvailability(null);
  await second;
  assert.equal(scan.status, "unavailable");
  assert.equal(scan.progress.done, 0);
});

test("Go reports use exact snapshots and keep only the four most recently used entries", async () => {
  const source = record(9, 2);
  const raw = saveGame(source);
  const other = structuredClone(source);
  assert.equal(applyAction(other, { type: "pass" }), null);
  const key = await scanReportKey(raw);
  assert.equal(await scanReportKey(raw), key);
  assert.notEqual(await scanReportKey(saveGame(other)), key);
  assert.notEqual(await scanReportKey(saveGame(record(19, 2))), key);
  const cache = createScanReportCache();
  const report = { engineKey: "model-a", scores: [null], failures: 1, error: "unavailable" };
  for (const id of [key, "a", "b", "c"]) cache.save(id, report, "winrate");
  assert.equal(cache.read(key)?.metric, "winrate");
  cache.save("d", report, "scoreLead");
  assert.equal(cache.size, 4);
  assert.equal(cache.read("a"), undefined);
  assert.equal(cache.read(key)?.report, report);
});

test("Go reports restore completed batches without searching and resume from the same prefix", async () => {
  const plan = scanPlan(replayRecord(saveGame(record(9, 8))));
  const calls: { requestId: string; turns: number[]; key: string; finish(raw: unknown): void }[] = [];
  const cancellations: string[] = [];
  const transport = {
    search: ({ requestId, scanTurns, scanEngineKey }: { requestId: string; scanTurns?: number[]; scanEngineKey?: string }) =>
      new Promise(resolve => calls.push({ requestId, turns: scanTurns!, key: scanEngineKey!, finish: resolve })),
    cancel: async (id: string) => { cancellations.push(id); },
  };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const first = createWholeGameScan(plan, transport, async () => "model-a", () => {});
  const pending = first.start();
  await flush();
  calls[0]!.finish(plan.frames.slice(0, 6).map((frame, i) => root(frame, 2 - i * 2, 0.4)));
  await flush();
  first.stop();
  const partial = first.snapshot();
  assert(partial && partial.scores.length === 6);
  assert.deepEqual(cancellations, [calls[1]!.requestId]);

  const reopened = createWholeGameScan(plan, transport, async () => "model-a", () => {});
  assert.equal(reopened.restore(partial), true);
  assert.equal(reopened.status, "paused");
  assert.equal(calls.length, 2);
  calls[1]!.finish(plan.frames.slice(6).map(frame => root(frame, 77, 0.9)));
  await pending;
  assert.equal(reopened.scores[8], undefined);
  const resuming = reopened.start();
  await flush();
  assert.deepEqual([calls[2]!.turns, calls[2]!.key], [[6, 7, 8], "model-a"]);
  assert.notEqual(calls[2]!.requestId, calls[1]!.requestId);
  calls[2]!.finish(plan.frames.slice(6).map(frame => root(frame, 3, 0.6)));
  await resuming;
  const finished = reopened.snapshot();
  assert(finished);
  const later = createWholeGameScan(plan, transport, async () => "model-b", () => {});
  assert.equal(later.restore(finished), true);
  assert.equal(later.status, "finished");
  assert.equal(scanMetricValue(later.scores[8], "winrate"), 60);
  assert.equal(calls.length, 3);
  const restarting = later.start();
  await flush();
  assert.deepEqual([calls[3]!.turns, calls[3]!.key], [[0, 1, 2, 3, 4, 5], "model-b"]);
  assert.equal(later.scores[8], undefined);
  later.stop();
  calls[3]!.finish([]);
  await restarting;
});

test("Go rejects a second batch if the native engine changed and drops the mixed report", async () => {
  const plan = scanPlan(replayRecord(saveGame(record(9, 8))));
  const scan = createWholeGameScan(plan, {
    async search({ scanTurns }) {
      if (scanTurns?.[0] === 0) return plan.frames.slice(0, 6).map(frame => root(frame, 2));
      throw "go-scan-engine-changed";
    },
    cancel: async () => {},
  }, async () => "model-a", () => {});
  await scan.start();
  assert.equal(scan.status, "stale");
  assert.equal(scan.progress.done, 0);
  assert.equal(scan.snapshot(), null);
});
