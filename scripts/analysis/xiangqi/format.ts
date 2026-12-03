import type { Kind, Move, Position, Side } from "../../../src/variants/xiangqi/rules";

const pieces: Record<Kind, string> = {
  general: "k", advisor: "a", elephant: "b", horse: "n", chariot: "r", cannon: "c", soldier: "p",
};

export function fenBoard({ board, turn }: Position): string {
  const ranks = Array.from({ length: 10 }, (_, row) =>
    board.slice(row * 9, row * 9 + 9).map(piece => {
      if (!piece) return ".";
      const letter = pieces[piece.kind];
      return piece.side === "red" ? letter.toUpperCase() : letter;
    }).join("").replace(/\.+/g, blanks => String(blanks.length)));
  return ranks.join("/") + (turn === "red" ? " w - -" : " b - -");
}

export function fromIccs(move: string): Move {
  if (!/^[a-i][0-9][a-i][0-9]$/.test(move)) throw new Error("Invalid ICCS move " + move);
  const point = (offset: number) => (9 - Number(move[offset + 1])) * 9 + move.charCodeAt(offset) - 97;
  return [point(0), point(2)];
}

export function toIccs([from, to]: Move): string {
  const square = (point: number) => {
    if (!Number.isInteger(point) || point < 0 || point > 89) throw new Error("Invalid square " + point);
    return String.fromCharCode(97 + point % 9) + (9 - Math.floor(point / 9));
  };
  return square(from) + square(to);
}

export interface Score { unit: "cp" | "mate"; value: number; bound: "exact" | "lower" | "upper" }
export interface Line { rank: number; depth: number; nodes: number; score: Score; pv: string[] }

export function redScore(score: Score, turn: Side): Score {
  return turn === "red" ? score : {
    ...score,
    value: score.value === 0 ? 0 : -score.value,
    bound: score.bound === "lower" ? "upper" : score.bound === "upper" ? "lower" : "exact",
  };
}

export function cpDifference(best: Score, played: Score): number | null {
  if (best.unit !== "cp" || played.unit !== "cp" || best.bound !== "exact" || played.bound !== "exact") return null;
  return best.value - played.value;
}

export function compareExact(best: Line[], played: Line[]) {
  const exactPlayed = new Map(played.filter(line => line.score.bound === "exact").map(line => [line.depth, line]));
  for (const line of best.toReversed()) {
    const other = exactPlayed.get(line.depth);
    if (!other || line.score.bound !== "exact") continue;
    return {
      depth: line.depth, best: line, played: other,
      bestMinusPlayedMoverCp: line.pv[0] === other.pv[0] && line.score.unit === "cp" && other.score.unit === "cp" ? 0 :
        cpDifference(line.score, other.score),
    };
  }
  return null;
}

export function parseLine(line: string): Line | null {
  if (!line.startsWith("info depth ")) return null;
  const depth = line.match(/\bdepth (\d+)/);
  const rank = line.match(/\bmultipv (\d+)/);
  const nodes = line.match(/\bnodes (\d+)/);
  const score = line.match(/\bscore (cp|mate) (-?\d+)(?: (lowerbound|upperbound))?/);
  const pv = line.match(/\bpv (.+)$/);
  if (!depth || !rank || !nodes || !score || !pv) return null;
  return {
    depth: Number(depth[1]), rank: Number(rank[1]), nodes: Number(nodes[1]),
    score: {
      unit: score[1] === "mate" ? "mate" : "cp", value: Number(score[2]),
      bound: score[3] === "lowerbound" ? "lower" : score[3] === "upperbound" ? "upper" : "exact",
    },
    pv: pv[1]!.trim().split(/\s+/),
  };
}
