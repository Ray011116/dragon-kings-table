import { findLegalMove } from "./game";
import { BLACK, WHITE, afterMove, legalMoves, readPosition, type Move } from "./shogi";
import type { Tsume } from "./training-content";

export interface DailyChallenge {
  date: string;
  puzzle: Tsume;
  moves: string[];
  solved: boolean;
  solution?: string[];
}

export const maxDailyPlies = 255;
export function validDailyPlies(plies: unknown): plies is number {
  return typeof plies === "number" && Number.isInteger(plies) && plies > 0 && plies <= maxDailyPlies && plies % 2 === 1;
}

const dailyPuzzleLabels: Partial<Record<number, string>> = {
  1: "一手诘", 3: "三手诘", 5: "五手诘", 7: "七手诘", 9: "九手诘", 11: "十一手诘", 13: "十三手诘",
};
export const dailyPuzzleLabel = (plies: number) => dailyPuzzleLabels[plies] ?? `${plies} 手诘`;
const dateFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit",
});

export function publishedDate(now = new Date()): string {
  return dateFormat.format(now);
}

function dateStamp(date: string): number {
  const stamp = Date.parse(date + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(stamp) ||
      new Date(stamp).toISOString().slice(0, 10) !== date) throw new Error("每日题日期无效");
  return stamp;
}

export function isPublishedDaily(challenge: DailyChallenge): boolean {
  return /^shogigame-[a-z0-9-]{1,64}$/.test(challenge.puzzle.id);
}

export function validateDailySolution(challenge: DailyChallenge) {
  const { solution, puzzle } = challenge;
  if (isPublishedDaily(challenge) !== (solution !== undefined) ||
      (solution && (solution.length !== puzzle.plies || !dailyPosition({ ...challenge, moves: solution, solved: true }).complete))) {
    throw new Error("每日题解答无效");
  }
}

export function dailyPosition(challenge: DailyChallenge) {
  const { date, puzzle, moves, solved } = challenge;
  dateStamp(date);
  let position = readPosition(puzzle.initial);
  if (position.color !== BLACK || !position.board.findKing(WHITE) || position.board.isChecked(WHITE)) {
    throw new Error("每日题初始局面无效");
  }
  let last: Move | undefined;
  for (const notation of moves) {
    last = findLegalMove(position, notation);
    if (!last) throw new Error("每日题着法无法重放");
    position = afterMove(position, last);
    if (last.color === BLACK && !position.checked) throw new Error("每日题进攻着法没有形成王手");
  }
  const complete = position.color === WHITE && position.checked && legalMoves(position).next().done === true;
  if (moves.length > puzzle.plies || (complete && !solved) || (!complete &&
      (position.color !== BLACK || moves.length >= puzzle.plies))) throw new Error("每日题解题进度无效");
  return { position, last, complete };
}
