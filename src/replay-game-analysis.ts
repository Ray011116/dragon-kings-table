import type { ReviewAnalysis } from "./cpu";
import type { Evaluation } from "./engine";
import type { Replay } from "./replay";
import { BLACK, legalMoves, type Color, type Move, type Position, type Ply } from "./shogi";

type Source = ReviewAnalysis["source"];
type MainLine = Pick<Replay, "record" | "original">;
interface ScoredMove {
  evaluation: Evaluation;
  source: Source | "rules";
}

export interface ReviewGameRow {
  ply: number;
  turn: Color;
  actual: Move;
  preferred: Move;
  preferredScore: ScoredMove;
  actualScore?: ScoredMove & { fromReply?: boolean };
  difference?: number;
}

type Analyze = (line: { id: string; initial: string; moves: Ply[] }, position: Position, signal: AbortSignal) => Promise<ReviewAnalysis>;

export function reviewGameKey(record: MainLine["record"]): string {
  return JSON.stringify([record.id, record.initial, record.moves.map(ply => ply.usi)]);
}

function previousTurn(evaluation: Evaluation): Evaluation {
  return evaluation.kind === "cp" ? { kind: "cp", value: -evaluation.value } : {
    kind: "mate", winner: evaluation.winner === "turn" ? "opponent" : "turn",
    plies: evaluation.plies === undefined ? undefined : evaluation.plies + 1,
  };
}

export function reviewTurningPoints(rows: readonly ReviewGameRow[]) {
  return rows.flatMap(row => {
    const actual = row.actualScore;
    const best = row.preferredScore;
    if (!actual || actual.source !== best.source) return [];
    const wins = (score: Evaluation) => score.kind === "mate" && score.winner === "turn";
    const loses = (score: Evaluation) => score.kind === "mate" && score.winner === "opponent";
    if (wins(best.evaluation) && !wins(actual.evaluation) || loses(actual.evaluation) && !loses(best.evaluation)) {
      return [{ ply: row.ply, weight: Infinity }];
    }
    // Rank relative to each engine's own threshold. The worker uses a shallower search.
    const threshold = best.source === "native" ? 100 : 150;
    const difference = row.difference ?? 0;
    return difference >= threshold ? [{ ply: row.ply, weight: difference / threshold }] : [];
  }).sort((a, b) => b.weight - a.weight || a.ply - b.ply).slice(0, 5);
}

export function reviewScoreSeries(rows: readonly ReviewGameRow[]) {
  return (["native", "worker"] as const).flatMap(source => {
    const points = rows.flatMap(row => {
      const actual = row.actualScore;
      if (!actual || actual.source !== source && !(actual.source === "rules" && row.preferredScore.source === source)) return [];
      const { evaluation } = actual;
      const sign = row.turn === BLACK ? 1 : -1;
      const score = evaluation.kind === "cp" ? { value: sign * evaluation.value } :
        { mate: sign * (evaluation.winner === "turn" ? 1 : -1) };
      return [{ ply: row.ply, ...score }];
    });
    return points.length ? [{ source, points }] : [];
  });
}

export class ReviewGameAnalysis {
  readonly rows: ReviewGameRow[] = [];
  status: "idle" | "running" | "paused" | "complete" | "failed" = "idle";
  readonly key: string;
  private readonly mainLine: MainLine;
  private task?: AbortController;
  private lookAhead?: { index: number; result: ReviewAnalysis };

  constructor({ record, original }: MainLine) {
    this.key = reviewGameKey(record);
    this.mainLine = { record, original };
  }

  get total() { return this.mainLine.record.moves.length; }

  pause() {
    if (!this.task) return false;
    this.task.abort();
    this.task = undefined;
    this.status = this.rows.length === this.total ? "complete" : "paused";
    return true;
  }

  async run(analyze: Analyze, changed: () => void) {
    if (this.task || this.rows.length === this.total) return;
    const task = new AbortController();
    this.task = task;
    this.status = "running";
    changed();

    try {
      const { original, record } = this.mainLine;
      const at = async (index: number) => {
        if (this.lookAhead?.index === index) return this.lookAhead.result;
        const result = await analyze({ id: record.id, initial: record.initial, moves: record.moves.slice(0, index) },
          original[index]!.position, task.signal);
        task.signal.throwIfAborted();
        this.lookAhead = { index, result };
        return result;
      };
      for (let index = this.rows.length; index < this.total; ++index) {
        const root = await at(index);
        task.signal.throwIfAborted();
        const { move: actual, position: next } = original[index + 1]!;
        const best = root.candidates[0];
        const preferred = best?.moves[0];
        if (!best || !preferred || !actual) throw new Error("当前局面缺少引擎候选");
        const line = root.candidates.find(candidate => candidate.moves[0]?.usi === actual.usi);
        let actualScore: ReviewGameRow["actualScore"];
        if (line) {
          actualScore = { source: root.source, evaluation: line.evaluation };
        } else if (legalMoves(next).next().done) {
          if (next.checked) actualScore = { source: "rules", evaluation: { kind: "mate", winner: "turn", plies: 1 } };
        } else {
          const reply = await at(index + 1);
          task.signal.throwIfAborted();
          const evaluation = reply.candidates[0]?.evaluation;
          if (evaluation) actualScore = { source: reply.source, evaluation: previousTurn(evaluation), fromReply: true };
        }
        const difference = actualScore?.source === root.source && actualScore.evaluation.kind === "cp" && best.evaluation.kind === "cp"
          ? best.evaluation.value - actualScore.evaluation.value : undefined;
        this.rows.push({ ply: index + 1, turn: actual.color, actual, preferred,
          preferredScore: { source: root.source, evaluation: best.evaluation }, actualScore, difference });
        changed();
        task.signal.throwIfAborted();
      }
      this.status = "complete";
    } catch (error) {
      if (task.signal.aborted) return;
      this.status = "failed";
      console.warn("整局分析失败", error);
    } finally {
      if (this.task === task) {
        this.task = undefined;
        changed();
      }
    }
  }
}
