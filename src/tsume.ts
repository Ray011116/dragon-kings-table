import { type Color, type Move, type Position, legalMoves } from "./shogi";
import { adviseMove } from "./engine";

interface MateLine { line: string[] }
const NO_MATE = null;
const searchLimit = Symbol("mate search limit");
export type MateAnswer = { status: "mate"; line: string[] } | { status: "no-mate"; refutation?: string } | { status: "limit" };

export function solveMate(position: Position, attacker: Color, plies: number): string[] | null {
  const answer = analyzeMate(position, attacker, plies);
  return answer.status === "mate" ? answer.line : null;
}

export function analyzeMate(
  position: Position,
  attacker: Color,
  plies: number,
  options: { nodeLimit?: number; omitDefenderDrops?: boolean } = {},
): MateAnswer {
  const cache = new Map<string, MateLine | null>();
  let nodes = 0;
  let refutation: string | undefined;
  const limit = options.nodeLimit ?? 120_000;

  function search(remaining: number): MateLine | null {
    const key = remaining + "/" + position.sfen;
    if (cache.has(key)) return cache.get(key) ?? NO_MATE;
    if (++nodes > limit) throw searchLimit;
    const answer = position.color === attacker ? attack(remaining) : defend(remaining);
    cache.set(key, answer);
    return answer;
  }

  function tryMove(move: Move, remaining: number, checking: boolean): MateLine | null {
    position.doMove(move, { ignoreValidation: true });
    try {
      const tail = checking && !position.checked ? NO_MATE : search(remaining - 1);
      return tail && { line: [move.usi, ...tail.line] };
    } finally {
      position.undoMove(move);
    }
  }

  function attack(remaining: number): MateLine | null {
    if (remaining <= 0) return NO_MATE;
    let shortest: MateLine | null = NO_MATE;
    for (const move of legalMoves(position)) {
      const line = tryMove(move, remaining, true);
      if (line && (!shortest || line.line.length < shortest.line.length)) shortest = line;
      if (shortest?.line.length === 1) break;
    }
    return shortest;
  }

  function defend(remaining: number): MateLine | null {
    if (!position.checked) return NO_MATE;
    let longest: MateLine = { line: [] };
    for (const move of legalMoves(position)) {
      if (options.omitDefenderDrops && typeof move.from === "string") continue;
      if (remaining <= 0) return NO_MATE;
      const line = tryMove(move, remaining, false);
      if (!line) {
        if (remaining === plies) refutation = move.usi;
        return NO_MATE;
      }
      if (line.line.length > longest.line.length) longest = line;
    }
    return longest;
  }

  try {
    const answer = search(plies);
    if (answer) return { status: "mate", line: answer.line };
    return refutation ? { status: "no-mate", refutation } : { status: "no-mate" };
  } catch (error) {
    if (error === searchLimit) return { status: "limit" };
    throw error;
  }
}

export function analyzePuzzleReply(position: Position, attacker: Color, remaining: number): MateAnswer {
  const answer = analyzeMate(position, attacker, remaining);
  if (answer.status !== "no-mate" || answer.refutation) return answer;
  // After a non-check or when no plies remain, any legal defense refutes the attempt.
  // Use the engine to choose a tactical reply in those positions.
  const reply = adviseMove(position, 280);
  return reply ? { status: "no-mate", refutation: reply.usi } : answer;
}
