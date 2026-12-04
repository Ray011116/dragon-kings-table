import assert from "node:assert/strict";
import { test } from "node:test";
import { ChessMatch } from "../src/variants/chess/game";
import { PositionAnalysis } from "../src/variants/chess/position-analysis";
import { withStockfish } from "../src/variants/chess/stockfish";

test("live analysis uses the displayed turn and prefix, validates the move and leaves the match intact", async () => {
  const game = new ChessMatch();
  assert.ok(game.play("e2e4"));
  assert.ok(game.play("c7c5"));
  assert.ok(game.seek(1));
  const before = game.save();
  const analysis = new PositionAnalysis();
  assert.ok(await analysis.request(game, () => true, async input => {
    assert.deepEqual(input, { initialFen: game.initialFen, moves: ["e2e4"] });
    return ["info depth 8 score cp 23 lowerbound pv e7e5", "bestmove e7e5"];
  }));
  assert.equal(analysis.result?.color, "b");
  assert.equal(analysis.result?.score.bound, "≥");
  assert.equal(analysis.result?.move.from, "e7");
  assert.equal(analysis.result?.move.to, "e5");
  assert.equal(game.save(), before);

  assert.ok(await analysis.request(game, () => true, async () => ["info depth 8 score cp 23 pv e2e4", "bestmove e2e4"]));
  assert.equal(analysis.result, null);
  assert.match(analysis.error, /非法走法/);
});

test("the shared Stockfish queue skips invalidated analysis and serializes a CPU turn behind an active request", async () => {
  const game = new ChessMatch();
  const analysis = new PositionAnalysis();
  const first = Promise.withResolvers<string[]>();
  const entered = Promise.withResolvers<void>();
  const search = () => { entered.resolve(); return first.promise; };
  const abandoned = analysis.request(game, () => true, search);
  await entered.promise;
  analysis.reset();
  const queued = analysis.request(game, () => true, async () => assert.fail("obsolete search entered the native queue"));
  analysis.reset();
  let cpuRan = false;
  const cpu = withStockfish(async () => { cpuRan = true; });
  assert.equal(cpuRan, false);
  first.resolve(["info depth 8 score cp 21 pv e2e4", "bestmove e2e4"]);
  assert.equal(await abandoned, false);
  assert.equal(await queued, false);
  await cpu;
  assert.equal(cpuRan, true);
  assert.equal(analysis.result, null);
});

test("a hidden or terminal position cannot publish a recommendation", async () => {
  const game = new ChessMatch();
  const analysis = new PositionAnalysis();
  const lines = Promise.withResolvers<string[]>();
  const entered = Promise.withResolvers<void>();
  let visible = true;
  const pending = analysis.request(game, () => visible, () => { entered.resolve(); return lines.promise; });
  await entered.promise;
  visible = false;
  lines.resolve(["info depth 4 score cp 21 pv e2e4", "bestmove e2e4"]);
  assert.equal(await pending, false);
  assert.equal(analysis.result, null);
  assert.equal(analysis.pending, false);

  for (const lan of ["f2f3", "e7e5", "g2g4", "d8h4"]) assert.ok(game.play(lan));
  assert.equal(await analysis.request(game, () => true, async () => assert.fail("terminal search")), false);
});
