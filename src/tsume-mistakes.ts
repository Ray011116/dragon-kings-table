import { validDailyPlies, dailyPosition, validateDailySolution } from "./daily";
import { puzzles, type Tsume } from "./training-content";

export const mistakeStorageKey = "dkt.shogi.tsume-mistakes.v1";
export interface Mistake {
  puzzle: Tsume;
  date?: string;
  solution?: string[];
  mastered: boolean;
}

export const mistakeId = ({ puzzle, date }: Mistake) => JSON.stringify([date ?? null, puzzle.id, puzzle.version]);

export function readMistakes(raw: string | null): Mistake[] {
  if (!raw) return [];
  const data: unknown = JSON.parse(raw);
  if (!Array.isArray(data)) throw new Error("错题记录格式无效");
  const entries = new Map<string, Mistake>();
  for (const entry of data) {
    if (typeof entry?.mastered !== "boolean" || typeof entry.puzzle?.id !== "string" ||
        !Number.isSafeInteger(entry.puzzle.version)) continue;
    if (entry.date === undefined) {
      const puzzle = puzzles.find(p => p.id === entry.puzzle.id && p.version === entry.puzzle.version);
      if (puzzle) {
        const item = { puzzle, mastered: entry.mastered };
        entries.set(mistakeId(item), item);
      }
      continue;
    }
    const { date, puzzle, solution, mastered } = entry;
    if (typeof date !== "string" || typeof puzzle.initial !== "string" ||
        typeof puzzle.title !== "string" || typeof puzzle.theme !== "string" || !validDailyPlies(puzzle.plies) ||
        (solution !== undefined && (!Array.isArray(solution) || !solution.every(move => typeof move === "string")))) continue;
    const source = { puzzle, date, solution, moves: [], solved: false };
    try {
      dailyPosition(source);
      validateDailySolution(source);
      const item = { date, puzzle, solution, mastered };
      entries.set(mistakeId(item), item);
    } catch {
      // One invalid entry should not hide the rest of the local list.
    }
  }
  return [...entries.values()];
}

export class TsumeMistakes {
  entries: Mistake[] = [];
  error = "";
  saveFailed = false;

  constructor() {
    try {
      this.entries = readMistakes(localStorage.getItem(mistakeStorageKey));
    } catch {
      this.error = "无法读取本机错题记录。";
    }
  }

  save() {
    try {
      localStorage.setItem(mistakeStorageKey, JSON.stringify(this.entries));
      this.error = "";
      this.saveFailed = false;
    } catch {
      this.error = "错题记录保存失败。";
      this.saveFailed = true;
    }
  }

  set(entry: Mistake) {
    const id = mistakeId(entry);
    if (this.entries.find(item => mistakeId(item) === id)?.mastered === entry.mastered) return;
    this.entries = [entry, ...this.entries.filter(item => mistakeId(item) !== id)];
    this.save();
  }
}
