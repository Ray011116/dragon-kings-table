import { type Color, type Move, type Position, legalMoves } from "./shogi";

interface MateLine { line: string[] }
const NO_MATE = null;

export function solveMate(position: Position, attacker: Color, plies: number): string[] | null {
  const cache = new Map<string, MateLine | null>();

  function search(remaining: number): MateLine | null {
    const key = remaining + "/" + position.sfen;
    if (cache.has(key)) return cache.get(key) ?? NO_MATE;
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
      if (remaining <= 0) return NO_MATE;
      const line = tryMove(move, remaining, false);
      if (!line) return NO_MATE;
      if (line.line.length > longest.line.length) longest = line;
    }
    return longest;
  }

  return search(plies)?.line ?? null;
}
