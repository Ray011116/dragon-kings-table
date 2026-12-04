import { BLACK, PieceType, type Move, type Position, type RulePly, reverseColor, legalMoves, handTypes, repetitionResult } from "./shogi";
import type { Difficulty } from "./game";

const value: Record<PieceType, number> = {
  pawn: 100, lance: 320, knight: 380, silver: 480, gold: 560, bishop: 810, rook: 940,
  king: 0, promPawn: 550, promLance: 520, promKnight: 530, promSilver: 540, horse: 1090, dragon: 1240,
};
const mate = 100_000;
const perpetual = 40_000;
const exhausted = Symbol("search budget");
const movePriority = (move: Move) =>
  (move.capturedPieceType ? value[move.capturedPieceType] * 4 - value[move.pieceType] : 0) +
  (move.promote ? 350 : 0);

function evaluate(position: Position): number {
  let score = 0;
  for (const square of position.board.listNonEmptySquares()) {
    const piece = position.board.at(square)!;
    const sign = piece.color === position.color ? 1 : -1;
    const rank = piece.color === BLACK ? square.rank : 10 - square.rank;
    if (piece.type === PieceType.KING) {
      let shelter = 0;
      for (const fileOffset of [-1, 0, 1]) {
        const forward = piece.color === BLACK ? -1 : 1;
        const guard = position.board.at(square.neighbor(fileOffset, forward));
        if (guard?.color === piece.color) shelter += guard.type === PieceType.GOLD || guard.type === PieceType.SILVER ? 24 : 8;
      }
      score += sign * (shelter + (rank >= 8 ? 12 : 0));
    } else {
      const largePiece = piece.type === PieceType.ROOK || piece.type === PieceType.BISHOP;
      score += sign * (value[piece.type] + (largePiece ? 0 : (9 - rank) * 5) + (4 - Math.abs(5 - square.file)) * 3);
    }
  }
  for (const side of [position.color, reverseColor(position.color)]) {
    for (const type of handTypes) {
      score += position.hand(side).count(type) * (value[type] + 18) * (side === position.color ? 1 : -1);
    }
  }
  return score - (position.checked ? 40 : 0);
}

export type Evaluation = { kind: "cp"; value: number } | { kind: "mate"; winner: "turn" | "opponent"; plies?: number };
export interface EngineAdvice {
  usi: string;
  evaluation?: Evaluation;
}

export interface EngineHistory {
  initial: string;
  moves: readonly RulePly[];
}

function searchBest(position: Position, level: Difficulty, budget?: number, history?: EngineHistory): { usi: string; score?: number } | null {
  const moves = [...legalMoves(position)].sort((a, b) => movePriority(b) - movePriority(a));
  if (!moves.length) return null;
  const deadline = performance.now() + (budget ?? (level === "hard" ? 1550 : 520));
  const depthLimit = level === "hard" ? 4 : level === "normal" ? 2 : 1;
  const line = history && [...history.moves];
  let nodes = 0;

  function replyAfter(move: Move, depth: number, alpha: number, beta: number, ply: number): number {
    position.doMove(move, { ignoreValidation: true });
    try {
      line?.push({ position: position.sfen, side: move.color, check: position.checked });
      return -search(depth, alpha, beta, ply);
    } finally {
      line?.pop();
      position.undoMove(move);
    }
  }

  function search(depth: number, alpha: number, beta: number, ply: number): number {
    if ((++nodes & 63) === 0 && performance.now() >= deadline) throw exhausted;
    const options = legalMoves(position);
    const first = options.next();
    if (first.done) return -mate + ply;
    if (history && line) {
      const repetition = repetitionResult(history.initial, line, line.at(-1)!.position);
      if (repetition) return repetition.winner === null ? 0 : repetition.winner === position.color ? perpetual : -perpetual;
    }
    if (depth === 0) return evaluate(position);
    const choices = [first.value, ...options].sort((a, b) => movePriority(b) - movePriority(a));
    let score = -Infinity;
    for (const move of choices) {
      const reply = replyAfter(move, depth - 1, -beta, -alpha, ply + 1);
      score = Math.max(score, reply);
      alpha = Math.max(alpha, score);
      if (alpha >= beta) break;
    }
    return score;
  }

  let best = moves[0]!;
  let score: number | undefined;
  for (let depth = 1; depth <= depthLimit; depth++) {
    let bestScore = -Infinity;
    let candidate = best;
    try {
      for (const move of [best, ...moves.filter(move => move !== best)]) {
        let score = replyAfter(move, depth - 1, -Infinity, level === "easy" ? Infinity : -bestScore, 1);
        if (level === "easy" && score < mate / 2 && Math.abs(score) !== perpetual) score += Math.random() * 155;
        if (score > bestScore) {
          bestScore = score;
          candidate = move;
        }
      }
    } catch (error) {
      if (error !== exhausted) throw error;
      break;
    }
    best = candidate;
    score = bestScore;
    if (bestScore > mate / 2 || performance.now() >= deadline) break;
  }
  return { usi: best.usi, score };
}

export function chooseMove(position: Position, level: Difficulty, budget?: number, history?: EngineHistory): string | null {
  return searchBest(position, level, budget, history)?.usi ?? null;
}

export function adviseMove(position: Position, budget: number, history?: EngineHistory): EngineAdvice | null {
  const result = searchBest(position, "hard", budget, history);
  if (!result) return null;
  const score = result.score ?? evaluate(position);
  if (Math.abs(score) === perpetual) return { usi: result.usi };
  const evaluation: Evaluation = Math.abs(score) > mate / 2
    ? { kind: "mate", winner: score > 0 ? "turn" : "opponent", plies: mate - Math.abs(score) }
    : { kind: "cp", value: score };
  return { usi: result.usi, evaluation };
}
