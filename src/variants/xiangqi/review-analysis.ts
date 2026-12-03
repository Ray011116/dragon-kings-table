import { parseIccs } from "./record";
import { XiangqiGame, type Move, type Result } from "./rules";

interface Score {
  unit: "cp" | "mate";
  value: number;
  bound: "lower" | "upper" | null;
}

interface EngineLine {
  rank: number;
  depth: number | null;
  score: Score | null;
  pv: string;
}

export interface Candidate {
  rank: number;
  depth: number | null;
  score: Score | null;
  moves: Move[];
  notation: string[];
  ending: Result | null;
}

export function gameAt(prefix: readonly Move[]): XiangqiGame {
  const game = new XiangqiGame();
  for (const move of prefix) {
    if (!game.play(...move)) throw new Error("无法从正谱重建局面。");
  }
  return game;
}

function readInfo(line: string): EngineLine | null {
  if (!line.startsWith("info ") || line.startsWith("info string ")) return null;
  const parts = line.match(/^(.*?)\bpv\s+(.+)$/);
  if (!parts) return null;
  const fields = parts[1]!;
  const match = fields.match(/\bscore (cp|mate) (-?\d+)(?: (lowerbound|upperbound))?(?=\s|$)/);
  const depth = Number(fields.match(/\bdepth (\d+)(?=\s|$)/)?.[1]);
  const rank = Number(fields.match(/\bmultipv (\d+)(?=\s|$)/)?.[1] ?? 1);
  const value = Number(match?.[2]);
  if (!match || !Number.isSafeInteger(value) || !Number.isSafeInteger(depth) || depth < 1 || rank < 1 || rank > 3) {
    return null;
  }
  return {
    rank, depth, pv: parts[2]!,
    score: {
      unit: match[1] === "mate" ? "mate" : "cp", value,
      bound: match[3] === "lowerbound" ? "lower" : match[3] === "upperbound" ? "upper" : null,
    },
  };
}

function validate(line: EngineLine, game: XiangqiGame): Candidate | null {
  if (game.result) return null;
  const { rank, depth, score } = line;
  const red = game.position.turn === "red";
  const moves: Move[] = [];
  const notation: string[] = [];
  for (const token of line.pv.split(/\s+/)) {
    const move = parseIccs(token);
    if (!move || !game.play(...move)) return null;
    const ply = game.history.at(-1)!;
    moves.push(move);
    notation.push(ply.text + (ply.check ? " 将" : ""));
    // Pikafish and the table can disagree about when a repetition ends.
    if (game.result) break;
  }
  return {
    rank, depth, moves, notation, ending: game.result,
    score: score && !red ? {
      unit: score.unit, value: score.value === 0 ? 0 : -score.value,
      bound: score.bound === "lower" ? "upper" : score.bound === "upper" ? "lower" : null,
    } : score,
  };
}

export function reviewCandidates(prefix: readonly Move[], lines: readonly string[]): Candidate[] {
  const deepest = new Map<number, EngineLine>();
  let bestmove: string | undefined;
  for (const input of lines) {
    const line = input.trim();
    const info = readInfo(line);
    if (info && info.depth! >= (deepest.get(info.rank)?.depth ?? 0)) deepest.set(info.rank, info);
    else if (line.startsWith("bestmove ")) bestmove = line.split(/\s+/)[1];
  }
  const candidates: Candidate[] = [];
  const firstMoves = new Set<string>();
  for (const rank of [1, 2, 3]) {
    const scored = deepest.get(rank);
    const fallback = rank === 1 && bestmove ? { rank, depth: null, score: null, pv: bestmove } : null;
    const candidate = (scored && validate(scored, gameAt(prefix))) || (fallback && validate(fallback, gameAt(prefix)));
    if (!candidate) continue;
    const [from, to] = candidate.moves[0]!;
    const key = from + ":" + to;
    if (!firstMoves.has(key)) candidates.push(candidate);
    firstMoves.add(key);
  }
  return candidates;
}

export function scoreText(score: Score | null): string {
  if (!score) return "未返回评分";
  const { unit, value, bound } = score;
  const limit = bound === "lower" ? "下界 " : bound === "upper" ? "上界 " : "";
  if (unit === "cp") return limit + (value > 0 ? "+" : "") + value + " cp";
  if (value === 0) return limit + "将杀 0";
  return limit + (value > 0 ? "红方将杀 " : "红方被将杀 ") + Math.abs(value) + " 步";
}
