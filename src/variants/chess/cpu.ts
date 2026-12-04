import { Chess, type Color, type Move } from "chess.js";
import { ChessMatch } from "./game";
import { parseReviewAnalysis } from "./review-analysis";

export const cpuSlotKey = "dragon-kings-table.variant.chess.cpu";
export type CpuEngine = "stockfish" | "basic";
export type CpuDifficulty = "beginner" | "standard";
export interface CpuSession {
  game: ChessMatch;
  human: Color;
  engine: CpuEngine;
  difficulty: CpuDifficulty;
  paused: boolean;
  archived: boolean;
}

export function encodeCpu(session: CpuSession): string {
  const { game, ...settings } = session;
  return JSON.stringify({ version: 1, ...settings, snapshot: game.save() });
}

export function decodeCpu(raw: string): CpuSession {
  const data = JSON.parse(raw);
  if (data?.version !== 1 || !["w", "b"].includes(data.human) ||
      !["stockfish", "basic"].includes(data.engine) || typeof data.paused !== "boolean" ||
      typeof data.archived !== "boolean" || typeof data.snapshot !== "string") throw new Error("人机存档格式无效");
  const difficulty = data.difficulty === undefined ? "standard" : data.difficulty;
  if (difficulty !== "beginner" && difficulty !== "standard") throw new Error("人机存档的难度无效");
  const game = ChessMatch.load(data.snapshot);
  if (data.archived && !game.outcome) throw new Error("未结束的人机局面被标为已归档");
  return { game, human: data.human, engine: data.engine, difficulty, paused: data.paused, archived: data.archived };
}

const material = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

function estimate(board: Chess, turn: Color): number {
  return board.board().flat().reduce((value, piece) => {
    if (!piece) return value;
    const center = piece.type === "k" ? 0 : 7 - Math.abs("abcdefgh".indexOf(piece.square[0]!) - 3.5) -
      Math.abs(Number(piece.square[1]) - 4.5);
    return value + (piece.color === turn ? 1 : -1) * (material[piece.type] + center);
  }, 0);
}

export function chooseBasicMove(board: Chess, difficulty: CpuDifficulty = "standard", excluded?: string): string | null {
  const turn = board.turn();
  let best: Move | null = null;
  let bestScore = -Infinity;
  for (const move of board.moves({ verbose: true })) {
    if (move.lan === excluded) continue;
    const next = new Chess(move.after);
    const score = basicScore(next, move, turn, difficulty);
    if (score > bestScore || (score === bestScore && best && move.lan < best.lan)) {
      best = move;
      bestScore = score;
    }
  }
  return best?.lan ?? null;
}

function basicScore(next: Chess, move: Move, turn: Color, difficulty: CpuDifficulty): number {
  if (move.san.endsWith("#")) return 100_000;
  if (difficulty === "beginner") return next.isStalemate() || next.isInsufficientMaterial() ? 0 : estimate(next, turn);
  const replies = next.moves({ verbose: true });
  return replies.length ? Math.min(...replies.map(reply =>
    reply.san.endsWith("#") ? -100_000 : estimate(new Chess(reply.after), turn))) : 0;
}

export function stockfishMove(lines: string[], position: Chess): string {
  const move = [...lines].reverse().find(line => /^bestmove\s/.test(line.trim()))?.trim().split(/\s+/)[1];
  if (!move || !position.moves({ verbose: true }).some(candidate => candidate.lan === move)) {
    throw new Error("Stockfish 没有返回这个局面的合法着法");
  }
  return move;
}

function exactStockfishScore(lines: string[], fen: string, move: string): number | null {
  const latest = parseReviewAnalysis(lines, fen, move);
  if (latest.unit === "mate") return null;
  if (!latest.bound) return latest.value;
  // The node limit can interrupt a re-search. Take the last completed score
  // for the same bestmove, without treating a bound as an exact score.
  const complete = parseReviewAnalysis(lines.filter(line => !/\b(?:lowerbound|upperbound)\b/.test(line)), fen, move);
  return complete.unit === "cp" ? complete.value : null;
}

export async function chooseStockfishMove(
  position: Chess,
  difficulty: CpuDifficulty,
  search: (only?: string) => Promise<string[]>,
  current: () => boolean,
): Promise<string | null> {
  if (!current()) return null;
  const lines = await search();
  if (!current()) return null;
  const best = stockfishMove(lines, position);
  if (difficulty === "standard") return best;

  try {
    const fen = position.fen();
    const first = exactStockfishScore(lines, fen, best);
    if (first === null) return best;
    const candidate = chooseBasicMove(position, "beginner", best);
    if (!candidate) return best;
    const alternateLines = await search(candidate);
    if (!current()) return null;
    const alternate = exactStockfishScore(alternateLines, fen, candidate);
    if (alternate !== null && first - alternate >= 15 && first - alternate <= 180) return candidate;
  } catch {
    // The alternate is optional. The legal first result has already been obtained.
  }
  return current() ? best : null;
}
