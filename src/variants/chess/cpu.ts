import { Chess, type Color, type Move } from "chess.js";
import { ChessMatch } from "./game";

export const cpuSlotKey = "dragon-kings-table.variant.chess.cpu";
export type CpuEngine = "stockfish" | "basic";
export interface CpuSession {
  game: ChessMatch;
  human: Color;
  engine: CpuEngine;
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
  const game = ChessMatch.load(data.snapshot);
  if (data.archived && !game.outcome) throw new Error("未结束的人机局面被标为已归档");
  return { game, human: data.human, engine: data.engine, paused: data.paused, archived: data.archived };
}

const material = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

function estimate(fen: string, turn: Color): number {
  const board = new Chess(fen);
  return board.board().flat().reduce((value, piece) => {
    if (!piece) return value;
    const center = piece.type === "k" ? 0 : 7 - Math.abs("abcdefgh".indexOf(piece.square[0]!) - 3.5) -
      Math.abs(Number(piece.square[1]) - 4.5);
    return value + (piece.color === turn ? 1 : -1) * (material[piece.type] + center);
  }, 0);
}

export function chooseBasicMove(board: Chess): string | null {
  const turn = board.turn();
  let best: Move | null = null;
  let bestScore = -Infinity;
  for (const move of board.moves({ verbose: true })) {
    const next = new Chess(move.after);
    const replies = next.moves({ verbose: true });
    const score = replies.length ? Math.min(...replies.map(reply =>
      reply.san.endsWith("#") ? -100_000 : estimate(reply.after, turn))) :
      next.isCheck() ? 100_000 : 0;
    if (score > bestScore || (score === bestScore && best && move.lan < best.lan)) {
      best = move;
      bestScore = score;
    }
  }
  return best?.lan ?? null;
}

export function stockfishMove(lines: string[], position: Chess): string {
  const move = [...lines].reverse().find(line => /^bestmove\s/.test(line.trim()))?.trim().split(/\s+/)[1];
  if (!move || !position.moves({ verbose: true }).some(candidate => candidate.lan === move)) {
    throw new Error("Stockfish 没有返回这个局面的合法着法");
  }
  return move;
}
