import { Chess, type Move, type Square } from "chess.js";
import type { ChessMatch } from "./game";

export interface ReviewSearchInput {
  initialFen: string;
  moves: string[];
}

export interface ReviewAnalysis {
  unit: "cp" | "mate";
  value: number;
  bound: "" | "≥" | "≤";
  uci: string[];
  san: string[];
}

export function formatPositionScore({ unit, value, bound }: ReviewAnalysis): string {
  const signed = value > 0 ? `+${value}` : value;
  return unit === "cp" ? `${bound}${signed} cp` : `${bound}mate ${signed}（${Math.abs(value)} 步${value < 0 ? "被" : ""}将杀）`;
}

export function reviewSearchInput(game: ChessMatch, ply = game.cursor): ReviewSearchInput {
  return { initialFen: game.initialFen, moves: game.moves.slice(0, ply).map(move => move.lan) };
}

export type SelectedMove = {
  ply: number;
  move: Pick<Move, "before" | "color" | "lan" | "san">;
  input: ReviewSearchInput;
};

export function selectedReviewMove(game: ChessMatch): SelectedMove | null {
  const move = game.moves[game.cursor - 1];
  return move ? { ply: game.cursor, move, input: reviewSearchInput(game, game.cursor - 1) } : null;
}

export interface MoveComparison {
  selected: SelectedMove;
  best: ReviewAnalysis;
  actual: ReviewAnalysis;
  difference: number | null;
}

export async function compareReviewMove(
  selected: SelectedMove,
  search: (input: ReviewSearchInput, searchMove?: string) => Promise<string[]>,
  current: () => boolean,
): Promise<MoveComparison | null> {
  if (!current()) return null;
  const { input, move } = selected;
  const bestLines = await search(input);
  if (!current()) return null;
  const best = parseReviewAnalysis(bestLines, move.before);
  let actual = best;
  if (best.uci[0] !== move.lan) {
    const actualLines = await search(input, move.lan);
    if (!current()) return null;
    actual = parseReviewAnalysis(actualLines, move.before, move.lan);
  }
  const difference = best.unit === "cp" && actual.unit === "cp" && !best.bound && !actual.bound
    ? best.value - actual.value : null;
  return { selected, best, actual, difference };
}

export function parseReviewAnalysis(lines: string[], fen: string, requiredRoot?: string): ReviewAnalysis {
  const reversed = [...lines].reverse().map(line => line.trim());
  const end = reversed.findIndex(line => /^bestmove\s/.test(line));
  const final = reversed[end]?.split(/\s+/)[1];
  if (!final || final === "(none)" || final === "0000") throw new Error("引擎没有返回可走的首选");
  if (requiredRoot && final !== requiredRoot) throw new Error("引擎返回的首着与实走不符");
  // The final PV can be a bound. Preserve it and reject a PV unrelated to bestmove.
  for (const text of reversed.slice(end + 1)) {
    if (!text.startsWith("info ") || text.startsWith("info string ")) continue;
    const value = /\bscore\s+(cp|mate)\s+(-?\d+)(?:\s+(lowerbound|upperbound))?(?=\s|$)/.exec(text);
    const pv = /\bpv\s+(.+)$/.exec(text)?.[1]?.split(/\s+/) ?? [];
    if (!value || !Number.isSafeInteger(Number(value[2])) || pv[0] !== final) continue;
    const board = new Chess(fen);
    const san = pv.map(lan => {
      const move = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(lan) &&
        board.moves({ square: lan.slice(0, 2) as Square, verbose: true }).find(candidate => candidate.lan === lan);
      if (!move) throw new Error(`引擎变化含有非法走法 ${lan}`);
      board.move(move);
      return move.san;
    });
    const bound = value[3] === "lowerbound" ? "≥" : value[3] === "upperbound" ? "≤" : "";
    return { unit: value[1] === "cp" ? "cp" : "mate", value: Number(value[2]), bound, uci: pv.slice(0, 6), san: san.slice(0, 6) };
  }
  throw new Error(requiredRoot ? "引擎没有返回以实走开头的评分变化" : "引擎没有返回与首选一致的评分变化");
}
