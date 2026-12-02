import { invoke } from "@tauri-apps/api/core";
import type { EngineAdvice, Evaluation } from "./engine";
import { findLegalMove, type Game } from "./game";
import { android, mobile } from "./platform";
import type { Position } from "./shogi";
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

function searchNative(game: Game, level: string, budgetMs: number, request: number, signal: AbortSignal) {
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
    { kind: "cpu", sfen: position.sfen, level: game.level, budget: budgetMs }, signal, "本地引擎未及时响应",
  );
  if (!usi || !isLegal(usi)) throw new Error("本地引擎未返回可走的着法");
  return { usi, fallback: useNative };
}

export interface MatchAdvice extends EngineAdvice {
  source: "native" | "worker";
}

export function readNativeAdvice(lines: string[]): EngineAdvice {
  const usi = chooseEngineReply(lines, false);
  let rootEvaluation: Evaluation | undefined;
  for (const line of [...lines].reverse()) {
    if (/\b(?:upperbound|lowerbound)\b/.test(line) ||
        Number(line.match(/\bmultipv (\d+)/)?.[1] ?? 1) !== 1) continue;
    const first = line.match(/\bpv (\S+)/)?.[1];
    if (!first) continue;
    const [, kind, value] = line.match(/\bscore (cp|mate) ([+-]?\d+|[+-])(?=\s|$)/) ?? [];
    let evaluation: Evaluation | undefined;
    if (kind === "cp" && Number.isFinite(Number(value))) evaluation = { kind, value: Number(value) };
    if (kind === "mate" && value) {
      const distance = Number(value);
      evaluation = { kind, winner: value.startsWith("-") ? "opponent" : "turn",
        plies: Number.isFinite(distance) ? Math.abs(distance) : undefined };
    }
    if (!evaluation) continue;
    if (first === usi) return { usi, evaluation };
    rootEvaluation ??= evaluation;
  }
  return { usi, evaluation: rootEvaluation };
}

export async function analyzePosition(game: Game, position: Position, request: number, signal: AbortSignal): Promise<MatchAdvice> {
  const budget = 280;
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
    { kind: "advice", sfen: position.sfen, budget }, signal, "局面分析超时",
  );
  if (!advice || !findLegalMove(position, advice.usi)) throw new Error("引擎未返回可走的着法");
  return { ...advice, source: "worker" };
}
