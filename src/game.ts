import { BLACK, Color, InitialPositionSFEN, type Ply, type Result } from "./shogi";

export type Mode = "local" | "cpu" | "endgame";
export type Difficulty = "easy" | "normal" | "hard";
export interface Game {
  id: string;
  mode: Mode;
  initial: string;
  moves: Ply[];
  human: Color;
  bottom: Color;
  level: Difficulty;
  timed: boolean;
  time: Record<Color, number>;
  startedAt: number;
  finishedAt?: number;
  result?: Result;
  scenario?: string;
}

const KEY = "dragon-kings-table/v1";
export const BYOYOMI = 30_000;
export const MAIN_TIME = 600_000;

export interface SaveData {
  active: Partial<Record<Mode, Game>>;
  history: Game[];
  solved: string[];
  learned: string[];
}

export function readSave(): SaveData {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<SaveData>;
    return {
      active: data.active ?? {}, history: data.history ?? [],
      solved: data.solved ?? [], learned: data.learned ?? [],
    };
  } catch {
    return { active: {}, history: [], solved: [], learned: [] };
  }
}

export function writeSave(data: SaveData): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function createGame(options: {
  mode: Mode;
  human?: Color;
  bottom?: Color;
  level?: Difficulty;
  timed?: boolean;
  initial?: string;
  scenario?: string;
}): Game {
  const human = options.human ?? BLACK;
  return {
    ...options, id: crypto.randomUUID(), initial: options.initial ?? InitialPositionSFEN.STANDARD,
    moves: [], human, bottom: options.bottom ?? human, level: options.level ?? "normal",
    timed: options.timed ?? false, startedAt: Date.now(),
    time: { [Color.BLACK]: MAIN_TIME, [Color.WHITE]: MAIN_TIME },
  };
}

export interface TurnClock { side: Color; remaining: number; started: number | null }

export function remaining(clock: TurnClock, now: number): number {
  return Math.max(0, clock.remaining - (clock.started === null ? 0 : Math.max(0, now - clock.started)));
}

export function resumeClock(turn: TurnClock, now: number) {
  turn.started ??= now;
}

export function pauseClock(turn: TurnClock, now: number) {
  turn.remaining = remaining(turn, now);
  turn.started = null;
}

export function commitClock(game: Game, turn: TurnClock, now: number) {
  game.time[turn.side] = Math.max(0, remaining(turn, now) - BYOYOMI);
}
