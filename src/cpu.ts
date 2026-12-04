import { invoke } from "@tauri-apps/api/core";
import type { EngineAdvice, Evaluation } from "./engine";
import { findLegalMove, type Game } from "./game";
import { android, mobile } from "./platform";
import { afterMove, type Move, type Position } from "./shogi";
import { engineWorker } from "./worker-client";

export interface CpuReply {
  usi: string;
  fallback: boolean;
}

let androidNative: Promise<boolean> | undefined;

function nativeEnabled(): boolean | Promise<boolean> {
  if (!mobile) return true;
  if (!android) return false;
  return androidNative ??= invoke<boolean>("cpu_native_enabled").catch(() => false);
}

type EngineLine = Pick<Game, "id" | "initial" | "moves">;
const continuationHistory = (game: Game) => game.continuationStart ? { initial: game.initial, moves: game.moves } : undefined;

function searchNative(game: EngineLine, level: string, budgetMs: number, request: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const cancel = () => void invoke("cpu_cancel", { request }).catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  return invoke<string[]>("cpu_search", {
    request, game: game.id, initial: game.initial, moves: game.moves.map(ply => ply.usi), level, budgetMs,
  }).finally(() => signal.removeEventListener("abort", cancel));
}

export function chooseEngineReply(lines: string[], weak: boolean, random = Math.random): string {
  const best = lines.at(-1)?.match(/^bestmove (\S+)/)?.[1];
  if (!best) throw new Error("离线引擎未返回着法");
  if (!weak || best === "resign" || best === "win") return best;

  const choices = lines.flatMap(line => {
    if (line.includes("upperbound") || line.includes("lowerbound")) return [];
    const depth = Number(line.match(/\bdepth (\d+)/)?.[1]);
    const rank = Number(line.match(/\bmultipv (\d+)/)?.[1] ?? 1);
    const score = line.match(/\bscore (cp|mate) (-?\d+)/);
    const usi = line.match(/\bpv (\S+)/)?.[1];
    return depth && score && usi ? [{ depth, rank, kind: score[1], value: Number(score[2]), usi }] : [];
  });
  const principal = [...choices].reverse().find(choice => choice.rank === 1 && choice.usi === best);
  if (!principal || principal.kind !== "cp") return best;
  const suitable = new Set([best]);
  for (const choice of choices) {
    if (choice.depth === principal.depth && choice.kind === "cp" && choice.value >= principal.value - 200) {
      suitable.add(choice.usi);
    }
  }
  const list = [...suitable];
  return list[Math.floor(random() * list.length)] ?? best;
}

export async function searchCpu(
  game: Game, position: Position, budgetMs: number, request: number, signal: AbortSignal,
  isLegal: (notation: string) => boolean,
): Promise<CpuReply> {
  const useNative = await nativeEnabled();
  signal.throwIfAborted();
  if (useNative) {
    try {
      const lines = await searchNative(game, game.level, budgetMs, request, signal);
      signal.throwIfAborted();
      const usi = chooseEngineReply(lines, game.level === "easy");
      if (usi === "resign" || isLegal(usi)) return { usi, fallback: false };
    } catch {
      signal.throwIfAborted();
    }
  }

  const usi = await engineWorker<string | null>(
    { kind: "cpu", sfen: position.sfen, level: game.level, budget: budgetMs, history: continuationHistory(game) },
    signal, "本地引擎未及时响应",
  );
  if (!usi || !isLegal(usi)) throw new Error("本地引擎未返回可走的着法");
  return { usi, fallback: useNative };
}

export interface MatchAdvice extends EngineAdvice {
  source: "native" | "worker";
}

function readEvaluation(line: string): Evaluation | undefined {
  const [, kind, value] = line.match(/\bscore (cp|mate) ([+-]?\d+|[+-])(?=\s|$)/) ?? [];
  if (!value) return;
  const score = Number(value);
  if (kind === "cp" && Number.isFinite(score)) return { kind, value: score };
  if (kind === "mate") return { kind, winner: value.startsWith("-") ? "opponent" : "turn",
    plies: Number.isFinite(score) ? Math.abs(score) : undefined };
}

export function readNativeAdvice(lines: string[]): EngineAdvice {
  const usi = chooseEngineReply(lines, false);
  let rootEvaluation: Evaluation | undefined;
  for (const line of [...lines].reverse()) {
    if (/\b(?:upperbound|lowerbound)\b/.test(line) ||
        Number(line.match(/\bmultipv (\d+)/)?.[1] ?? 1) !== 1) continue;
    const first = line.match(/\bpv (\S+)/)?.[1];
    if (!first) continue;
    const evaluation = readEvaluation(line);
    if (!evaluation) continue;
    if (first === usi) return { usi, evaluation };
    rootEvaluation ??= evaluation;
  }
  return { usi, evaluation: rootEvaluation };
}

export interface ReviewCandidate {
  evaluation: Evaluation;
  moves: Move[];
}

export interface ReviewAnalysis {
  source: MatchAdvice["source"];
  candidates: ReviewCandidate[];
}

export const reviewSearchBudgetMs = 850;
const matchAdviceBudgetMs = 280;
export const gameReviewBudgetMs = android ? matchAdviceBudgetMs : reviewSearchBudgetMs;

export function readNativeCandidates(lines: string[], position: Position): ReviewCandidate[] {
  const best = chooseEngineReply(lines, false);
  const rounds: { depth: number; candidates: { evaluation: Evaluation; pv: string[] }[] }[] = [];
  for (const line of lines) {
    if (!line.startsWith("info ") || /\b(?:upperbound|lowerbound)\b/.test(line)) continue;
    const evaluation = readEvaluation(line);
    const depth = Number(line.match(/\bdepth (\d+)/)?.[1] ?? 0);
    const rank = Number(line.match(/\bmultipv (\d+)/)?.[1] ?? 1);
    const pv = line.match(/\bpv\s+(.+)$/)?.[1]?.trim().split(/\s+/, 12);
    if (!evaluation || !pv?.[0]) continue;
    if (rank === 1) rounds.push({ depth, candidates: [{ evaluation, pv }] });
    else {
      const round = rounds.at(-1);
      if (round && depth === round.depth && rank === round.candidates.length + 1 && rank <= 3) {
        round.candidates.push({ evaluation, pv });
      }
    }
  }
  // Prefer a complete set with the returned best move. A deeper set may be interrupted mid-iteration.
  const chosen = rounds.reverse().filter(round => round.candidates[0]?.pv[0] === best)
    .sort((a, b) => b.candidates.length - a.candidates.length)[0];
  if (!chosen || !findLegalMove(position, best)) return [];
  const roots = new Set<string>();
  return chosen.candidates.flatMap(({ evaluation, pv }) => {
    if (roots.has(pv[0]!)) return [];
    roots.add(pv[0]!);
    let at = position;
    const moves: Move[] = [];
    for (const notation of pv) {
      const move = findLegalMove(at, notation);
      if (!move) break;
      moves.push(move);
      at = afterMove(at, move);
    }
    return moves.length ? [{ evaluation, moves }] : [];
  });
}

export async function analyzeReview(line: EngineLine, position: Position, request: number, signal: AbortSignal): Promise<ReviewAnalysis> {
  const budget = gameReviewBudgetMs;
  if (await nativeEnabled()) {
    try {
      const output = await searchNative(line, android ? "analysis" : "review", budget, request, signal);
      signal.throwIfAborted();
      const candidates = readNativeCandidates(output, position);
      if (candidates.length) return { source: "native", candidates };
    } catch {
      signal.throwIfAborted();
    }
  }
  const advice = await engineWorker<EngineAdvice | null>(
    { kind: "advice", sfen: position.sfen, budget }, signal, "局面分析超时",
  );
  const move = advice && findLegalMove(position, advice.usi);
  if (!move || !advice?.evaluation) throw new Error("引擎未返回可走的着法");
  return { source: "worker", candidates: [{ evaluation: advice.evaluation, moves: [move] }] };
}

export async function analyzePosition(game: Game, position: Position, request: number, signal: AbortSignal): Promise<MatchAdvice> {
  const budget = matchAdviceBudgetMs;
  if (await nativeEnabled()) {
    try {
      const lines = await searchNative(game, "analysis", budget, request, signal);
      signal.throwIfAborted();
      const advice = readNativeAdvice(lines);
      if (advice.evaluation && findLegalMove(position, advice.usi)) return { ...advice, source: "native" };
    } catch {
      signal.throwIfAborted();
    }
  }
  const advice = await engineWorker<EngineAdvice | null>(
    { kind: "advice", sfen: position.sfen, budget, history: continuationHistory(game) }, signal, "局面分析超时",
  );
  if (!advice || !findLegalMove(position, advice.usi)) throw new Error("引擎未返回可走的着法");
  return { ...advice, source: "worker" };
}
