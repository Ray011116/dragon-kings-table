import { afterLegalMove, inCheck, legalMoves, type Move, type Position } from "./rules";

interface Defense {
  move: Move;
  redMoves: number;
}

type CheckResult =
  | { kind: "quiet" }
  | { kind: "mate" }
  | { kind: "escape"; move: Move }
  | { kind: "continue"; defenses: Defense[] };

// Only red checking moves count. Every legal black reply must remain solvable.
function shortestMate(position: Position, limit: number): number | null {
  if (limit < 1) return null;
  let shortest = limit + 1;
  for (const move of legalMoves(position)) {
    const result = assessCheck(afterLegalMove(position, move), Math.min(limit, shortest - 1) - 1);
    if (result.kind === "mate") return 1;
    if (result.kind === "continue") shortest = 1 + Math.max(...result.defenses.map(reply => reply.redMoves));
  }
  return shortest <= limit ? shortest : null;
}

export function assessCheck(position: Position, redMovesLeft: number): CheckResult {
  if (!inCheck(position.board, position.turn)) return { kind: "quiet" };
  const defenses: Defense[] = [];
  for (const move of legalMoves(position)) {
    const redMoves = shortestMate(afterLegalMove(position, move), redMovesLeft);
    if (redMoves === null) return { kind: "escape", move };
    defenses.push({ move, redMoves });
  }
  return defenses.length ? { kind: "continue", defenses } : { kind: "mate" };
}

export function checkingMateMoves(position: Position, limit: number): Move[] {
  if (limit < 1) return [];
  return [...legalMoves(position)].filter(move => {
    const result = assessCheck(afterLegalMove(position, move), limit - 1);
    return result.kind === "mate" || result.kind === "continue";
  });
}
