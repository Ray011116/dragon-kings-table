import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewAnalysis } from "../src/cpu";
import type { Evaluation } from "../src/engine";
import { commitMove, createGame, endGame, findLegalMove, positionOf } from "../src/game";
import { Replay } from "../src/replay";
import { ReviewGameAnalysis, reviewGameKey, reviewScoreSeries, reviewTurningPoints } from "../src/replay-game-analysis";
import { BLACK, WHITE, type Position } from "../src/shogi";
import { engineFixtures } from "../scripts/shogi-engine-fixtures";

const cp = (value: number): Evaluation => ({ kind: "cp", value });
const mate = (winner: "turn" | "opponent", plies: number): Evaluation => ({ kind: "mate", winner, plies });

function replayOf(moves: string[], initial?: string) {
  let game = createGame({ mode: "local", timed: false, human: BLACK, level: "normal" }, initial);
  for (const usi of moves) {
    const position = positionOf(game);
    game = commitMove(game, position, findLegalMove(position, usi)!, 0)!;
  }
  return new Replay(endGame(game, { winner: WHITE, reason: "resign" }, 0));
}

function analysis(position: Position, lines: [string, Evaluation][], source: ReviewAnalysis["source"] = "native"): ReviewAnalysis {
  return { source, candidates: lines.map(([usi, evaluation]) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return { evaluation, moves: [move] };
  }) };
}

test("reopened records reuse a report only for the same initial position and main line", () => {
  const { record } = replayOf(["7g7f"]);
  assert.equal(reviewGameKey(record), reviewGameKey({ ...record, moves: [...record.moves] }));
  const other = replayOf(["2g2f"]).record;
  assert.notEqual(reviewGameKey(record), reviewGameKey({ ...record, moves: other.moves }));
  assert.notEqual(reviewGameKey(record), reviewGameKey({ ...record, initial: engineFixtures[3]!.sfen }));
  assert.notEqual(reviewGameKey(record), reviewGameKey({ ...record, id: other.id }));
});

test("scores each main-line move while a variation is selected and reuses the next root", async () => {
  const replay = replayOf(["7g7f", "3c3d"]);
  replay.startVariation();
  replay.play("1g1f");
  const run = new ReviewGameAnalysis(replay);
  const seen: string[][] = [];
  await run.run(async (line, position) => {
    seen.push(line.moves.map(move => move.usi));
    if (line.moves.length) return analysis(position, [["3c3d", cp(50)]]);
    return analysis(position, [["2g2f", cp(180)]]);
  }, () => {});
  assert.deepEqual(seen, [[], ["7g7f"]]);
  assert.equal(replay.variationId, 1);
  assert.equal(replay.current.move?.usi, "1g1f");
  assert.equal(run.status, "complete");
  assert.deepEqual(run.rows.map(row => [row.turn, row.actual.usi, row.difference]), [
    [BLACK, "7g7f", 230], [WHITE, "3c3d", 0],
  ]);
  assert.deepEqual(run.rows[0]?.actualScore, { source: "native", evaluation: cp(-50), fromReply: true });
  assert.deepEqual(reviewTurningPoints(run.rows).map(point => point.ply), [1]);
  assert.deepEqual(reviewScoreSeries(run.rows), [{ source:"native", points:[{ ply:1, value:-50 }, { ply:2, value:-50 }] }]);
});

test("uses the actual candidate on the same root and keeps mixed-engine scores separate", async () => {
  const run = new ReviewGameAnalysis(replayOf(["7g7f", "3c3d"]));
  await run.run(async (line, position) => {
    if (line.moves.length === 0) return analysis(position, [["2g2f", cp(25)], ["7g7f", cp(40)]]);
    if (line.moves.length === 1) return analysis(position, [["8c8d", cp(70)]]);
    return analysis(position, [["2g2f", cp(90)]], "worker");
  }, () => {});
  assert.equal(run.rows[0]?.difference, -15);
  assert.equal(run.rows[0]?.actualScore?.fromReply, undefined);
  assert.equal(run.rows[1]?.difference, undefined);
  assert.deepEqual(run.rows[1]?.actualScore, { source: "worker", evaluation: cp(-90), fromReply: true });
  assert.deepEqual(reviewTurningPoints(run.rows), []);
  assert.deepEqual(reviewScoreSeries(run.rows), [
    { source:"native", points:[{ ply:1, value:40 }] },
    { source:"worker", points:[{ ply:2, value:90 }] },
  ]);
});

test("worker turns can be key moves while mate scores keep their own markers", async () => {
  const run = new ReviewGameAnalysis(replayOf(["7g7f", "3c3d"]));
  await run.run(async (line, position) => line.moves.length === 0
    ? analysis(position, [["2g2f", cp(185)]], "worker")
    : analysis(position, [["3c3d", cp(30)]], "worker"), () => {});
  assert.deepEqual(reviewTurningPoints(run.rows).map(point => point.ply), [1]);

  const mating = new ReviewGameAnalysis(replayOf(["R*5b"], engineFixtures[3]!.sfen));
  await mating.run(async (_line, position) => analysis(position, [["R*5b", mate("turn", 1)]], "worker"), () => {});
  assert.deepEqual(reviewScoreSeries(mating.rows), [{ source:"worker", points:[{ ply:1, mate:1 }] }]);
});

test("keeps mate distance in the original perspective without subtracting mate from cp", async () => {
  const run = new ReviewGameAnalysis(replayOf(["R*5b"], engineFixtures[3]!.sfen));
  await run.run(async (line, position) => line.moves.length
    ? analysis(position, [["5a4a", mate("opponent", 2)]])
    : analysis(position, [["4c5b", mate("turn", 1)]]), () => {});
  assert.equal(run.rows[0]?.difference, undefined);
  assert.deepEqual(run.rows[0]?.actualScore?.evaluation, mate("turn", 3));
  assert.deepEqual(run.rows[0]?.preferredScore.evaluation, mate("turn", 1));
});

test("cancel discards a late result and resume starts from the first unfinished move", async () => {
  const run = new ReviewGameAnalysis(replayOf(["7g7f", "3c3d"]));
  let resolveLate!: () => void;
  let observeSecond!: () => void;
  const second = new Promise<void>(resolve => { observeSecond = resolve; });
  let lateSignal: AbortSignal | undefined;
  const firstRun = run.run(async (line, position, signal) => {
    if (!line.moves.length) return analysis(position, [["7g7f", cp(10)]]);
    lateSignal = signal;
    return new Promise(resolve => {
      resolveLate = () => resolve(analysis(position, [["3c3d", cp(999)]]));
      observeSecond();
    });
  }, () => {});
  await second;
  assert.equal(run.rows.length, 1);
  assert(run.pause());
  assert(lateSignal?.aborted);
  assert.equal(run.status, "paused");
  await run.run(async (line, position) => {
    assert.equal(line.moves.length, 1);
    return analysis(position, [["3c3d", cp(34)]]);
  }, () => {});
  resolveLate();
  await firstRun;
  assert.equal(run.status, "complete");
  assert.equal(run.rows.length, 2);
  assert.deepEqual(run.rows[1]?.actualScore?.evaluation, cp(34));
});
