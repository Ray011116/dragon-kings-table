import { invoke } from "@tauri-apps/api/core";
import type { Game } from "./game";
import { mobile } from "./platform";
import type { Position } from "./shogi";
import { engineWorker } from "./worker-client";

export interface CpuReply {
  usi: string;
  fallback: boolean;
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
  if (!mobile) {
    const cancel = () => void invoke("cpu_cancel", { request }).catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const lines = await invoke<string[]>("cpu_search", {
        request, game: game.id, initial: game.initial, moves: game.moves.map(ply => ply.usi),
        level: game.level, budgetMs,
      });
      signal.throwIfAborted();
      const usi = chooseEngineReply(lines, game.level === "easy");
      if (usi === "resign" || isLegal(usi)) return { usi, fallback: false };
    } catch {
      signal.throwIfAborted();
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  const usi = await engineWorker<string | null>(
    { kind: "cpu", sfen: position.sfen, level: game.level, budget: budgetMs }, signal, "本地引擎未及时响应",
  );
  if (!usi || !isLegal(usi)) throw new Error("本地引擎未返回可走的着法");
  return { usi, fallback: !mobile };
}
