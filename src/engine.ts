import { BLACK, PieceType, type Move, type Position, reverseColor, legalMoves, handTypes } from "./shogi";
import type { Difficulty } from "./game";

const value: Record<PieceType, number> = {
  pawn: 100, lance: 320, knight: 380, silver: 480, gold: 560, bishop: 810, rook: 940,
  king: 0, promPawn: 550, promLance: 520, promKnight: 530, promSilver: 540, horse: 1090, dragon: 1240,
};
const mate = 100_000;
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

function searchBest(position: Position, level: Difficulty, budget?: number): { usi: string; score?: number } | null {
  const moves = [...legalMoves(position)].sort((a, b) => movePriority(b) - movePriority(a));
  if (!moves.length) return null;
  const deadline = performance.now() + (budget ?? (level === "hard" ? 1550 : 520));
  const depthLimit = level === "hard" ? 4 : level === "normal" ? 2 : 1;
  let nodes = 0;

  function search(depth: number, alpha: number, beta: number, ply: number): number {
    if ((++nodes & 63) === 0 && performance.now() >= deadline) throw exhausted;
    const options = legalMoves(position);
    const first = options.next();
    if (first.done) return -mate + ply;
    if (depth === 0) return evaluate(position);
    const choices = [first.value, ...options].sort((a, b) => movePriority(b) - movePriority(a));
    let score = -Infinity;
    for (const move of choices) {
      position.doMove(move, { ignoreValidation: true });
      let reply: number;
      try {
        reply = -search(depth - 1, -beta, -alpha, ply + 1);
      } finally {
        position.undoMove(move);
      }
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
        position.doMove(move, { ignoreValidation: true });
        let score: number;
        try {
          score = -search(depth - 1, -Infinity, level === "easy" ? Infinity : -bestScore, 1);
        } finally {
          position.undoMove(move);
        }
        if (level === "easy" && score < mate / 2) score += Math.random() * 155;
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

export function chooseMove(position: Position, level: Difficulty, budget?: number): string | null {
  return searchBest(position, level, budget)?.usi ?? null;
}

export function adviseMove(position: Position, budget: number): EngineAdvice | null {
  const result = searchBest(position, "hard", budget);
  if (!result) return null;
  const score = result.score ?? evaluate(position);
  const evaluation: Evaluation = Math.abs(score) > mate / 2
    ? { kind: "mate", winner: score > 0 ? "turn" : "opponent", plies: mate - Math.abs(score) }
    : { kind: "cp", value: score };
  return { usi: result.usi, evaluation };
}
