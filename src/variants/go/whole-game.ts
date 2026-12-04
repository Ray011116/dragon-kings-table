import type { replayRecord } from "./record";
import { coordinateOf, readReviewRoot, reviewBoundary, type GoAnalysisTransport } from "./review-analysis";
import { black, type Color } from "./rules";

export const scanVisits = 32;
const batchSize = 6;
const lastSupportedTurn = 2048;
const minimumLoss = 3;

export interface ScanFrame {
  step: number;
  moves: number;
  turn: Color;
  move: string | null;
  skip: string | null;
}

export function scanPlan(replay: ReturnType<typeof replayRecord>) {
  const frames: ScanFrame[] = [];
  const moves: string[] = [];
  const { size } = replay.seek(0);
  for (let step = 0; step <= replay.length; step++) {
    const game = replay.seek(step);
    const unavailable = game.moves > lastSupportedTurn ? "超出引擎可分析的手数范围。" : reviewBoundary(game);
    const action = replay.nextAction(step);
    const move = action?.type === "play" ? coordinateOf(action.point, size) : action?.type === "pass" ? "pass" : null;
    frames.push({ step, moves: game.moves, turn: game.turn, move, skip: unavailable });
    if (!unavailable && move && game.moves < lastSupportedTurn) moves.push(move);
  }
  return { size, moves, frames };
}

export type ScanScore = ReturnType<typeof readReviewRoot> | null | undefined;
export type ScanMetric = "scoreLead" | "winrate";

export function scanMetricValue(score: ScanScore, metric: ScanMetric): number | null {
  const value = score?.[metric];
  return value == null ? null : metric === "winrate" ? value * 100 : value;
}

export function keySwings(frames: readonly ScanFrame[], scores: readonly ScanScore[]) {
  return frames.flatMap(frame => {
    const before = scores[frame.step]?.scoreLead;
    const after = scores[frame.step + 1]?.scoreLead;
    if (before == null || after == null || !frame.move) return [];
    const loss = (frame.turn === black ? 1 : -1) * (before - after);
    return loss < minimumLoss ? [] : [{ ...frame, loss }];
  }).sort((a, b) => b.loss - a.loss || a.step - b.step).slice(0, 3);
}

type ScanStatus = "idle" | "checking" | "running" | "paused" | "finished" | "unavailable";
type Plan = ReturnType<typeof scanPlan>;

export function createWholeGameScan(
  plan: Plan, transport: GoAnalysisTransport, canAnalyze: () => Promise<boolean>,
  changed: () => void, nextId = () => crypto.randomUUID(),
) {
  const eligible = plan.frames.filter(frame => !frame.skip);
  const scores: ScanScore[] = Array.from({ length: plan.frames.length }, () => undefined);
  let status: ScanStatus = "idle";
  let generation = 0;
  let next = 0;
  let active: string | null = null;
  let error = "";
  let failures = 0;

  function stop() {
    if (status !== "checking" && status !== "running") return;
    generation++;
    if (active) void transport.cancel(active).catch(() => {});
    active = null;
    status = "paused";
    changed();
  }

  async function start() {
    if (status === "checking" || status === "running" || !eligible.length) return;
    if (status === "finished") {
      scores.fill(undefined);
      next = failures = 0;
      error = "";
    }
    const run = ++generation;
    status = "checking";
    changed();
    const available = await canAnalyze().catch(() => false);
    if (generation !== run) return;
    if (!available) {
      status = "unavailable";
      changed();
      return;
    }
    status = "running";
    const requestId = active = nextId();
    changed();
    while (next < eligible.length && generation === run) {
      const frames = eligible.slice(next, next + batchSize);
      const turns = frames.map(frame => frame.moves);
      const scanMore = next + frames.length < eligible.length;
      try {
        const raw = await transport.search({
          size: plan.size, moves: plan.moves.slice(0, turns.at(-1)), scanTurns: turns, scanMore, requestId,
        });
        if (generation !== run) return;
        if (!Array.isArray(raw)) throw new Error("KataGo 未返回整局分析批次。");
        const replies = new Map<number, unknown>();
        for (const reply of raw) {
          if (reply && typeof reply.turnNumber === "number") {
            replies.set(reply.turnNumber, replies.has(reply.turnNumber) ? null : reply);
          }
        }
        for (const frame of frames) {
          try {
            const root = readReviewRoot(replies.get(frame.moves), frame);
            if (root.visits > scanVisits) throw new Error("KataGo 返回的访问数超出扫描预算。");
            scores[frame.step] = root;
          } catch (cause) {
            scores[frame.step] = null;
            failures++;
            error = cause instanceof Error ? cause.message : String(cause);
          }
        }
      } catch (cause) {
        if (generation !== run) return;
        for (const frame of frames) scores[frame.step] = null;
        failures += frames.length;
        error = cause instanceof Error ? cause.message : String(cause);
      }
      next += frames.length;
      if (!scanMore) {
        active = null;
        status = "finished";
      }
      changed();
    }
  }

  return {
    start, stop, scores,
    get status() { return status; },
    get progress() { return { done: next, total: plan.frames.length, eligible: eligible.length, failures, error }; },
  };
}
