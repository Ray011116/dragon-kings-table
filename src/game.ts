import {
  BLACK, Color, InitialPositionSFEN, afterMove, legalMoves, makePly, matchResult,
  readPosition, reverseColor, type Move, type Ply, type Position, type Result,
} from "./shogi";

export type Mode = "local" | "cpu";
export type Difficulty = "easy" | "normal" | "hard";
export const BYOYOMI = 30_000;
export const MAIN_TIME = 600_000;
export const levels: Record<Difficulty, string> = { easy: "入门", normal: "普通", hard: "挑战" };
export const modeNames: Record<Mode, string> = { local: "同屏对弈", cpu: "人机对弈" };

export interface GameOptions {
  mode: Mode;
  human: Color;
  level: Difficulty;
  timed: boolean;
}

export interface Game extends GameOptions {
  id: string;
  revision: number;
  rulesVersion: 1;
  initial: string;
  moves: Ply[];
  continuationStart?: number;
  bottom: Color;
  time: Record<Color, number>;
  turnLeft: number;
  startedAt: number;
  finishedAt?: number;
  result?: Result;
}

export function createGame(options: GameOptions, initial: string = InitialPositionSFEN.STANDARD): Game {
  return {
    ...options, initial, id: crypto.randomUUID(), revision: 0, rulesVersion: 1,
    moves: [], bottom: options.mode === "cpu" ? options.human : BLACK,
    startedAt: Date.now(), time: { [Color.BLACK]: MAIN_TIME, [Color.WHITE]: MAIN_TIME },
    turnLeft: MAIN_TIME + BYOYOMI,
  };
}

export function positionOf(game: Game): Position {
  return readPosition(game.moves.at(-1)?.position ?? game.initial);
}

export function createContinuationGame(options: GameOptions, initial: string, prefix: readonly Pick<Ply, "usi">[]): Game | undefined {
  const game = createGame(options, initial);
  let position = readPosition(initial);
  if (matchResult(initial, game.moves, position)) return;
  for (const { usi } of prefix) {
    const move = findLegalMove(position, usi);
    if (!move) return;
    position = afterMove(position, move);
    game.moves.push(makePly(move, position));
    if (matchResult(initial, game.moves, position)) return;
  }
  if (prefix.length) game.continuationStart = prefix.length;
  return game;
}

export function movesSinceStart(game: Game): number {
  return game.moves.length - (game.continuationStart ?? 0);
}

export function timeLeft(game: Game, side: Color, turn: Color, started: number | null, now: number): number {
  if (side !== turn) return game.time[side] + BYOYOMI;
  return turnTime(game, started, now);
}

export function turnTime(game: Game, started: number | null, now: number): number {
  return Math.max(0, game.turnLeft - (started === null ? 0 : Math.max(0, Math.floor(now - started))));
}

export function endGame(game: Game, result: Result, turnLeft: number): Game {
  return { ...game, turnLeft, result, finishedAt: Date.now() };
}

export function timedOut(game: Game, position: Position, turnLeft: number): Game | undefined {
  if (!game.result && game.timed && turnLeft === 0) {
    return endGame(game, { reason: "timeout", winner: reverseColor(position.color) }, turnLeft);
  }
}

export function commitMove(game: Game, position: Position, move: Move, turnLeft: number): Game | undefined {
  const timeout = timedOut(game, position, turnLeft);
  if (timeout) return timeout;
  if (game.result || position.board.at(move.to)?.type === "king" || !position.isValidMove(move)) return;
  const next = afterMove(position, move);
  const ply = makePly(move, next);
  if (game.timed) ply.elapsedMs = game.time[position.color] + BYOYOMI - turnLeft;
  const moves = [...game.moves, ply];
  const time = game.timed
    ? { ...game.time, [position.color]: Math.max(0, turnLeft - BYOYOMI) }
    : game.time;
  const updated = { ...game, moves, time, turnLeft: time[next.color] + BYOYOMI };
  const result = matchResult(game.initial, moves, next);
  return result ? endGame(updated, result, updated.turnLeft) : updated;
}

export function undoLastMove(game: Game): Game | undefined {
  const last = game.moves.at(-1);
  if (!last || game.result || movesSinceStart(game) <= 0) return;
  const moves = game.moves.slice(0, -1);
  if (!game.timed) return { ...game, moves };

  const side = last.side;
  const previousTurns = moves.slice(game.continuationStart ?? 0).filter(ply => ply.side === side);
  // A legacy record can omit a move's time. In that case, refund only time
  // we can infer from the removed move and the saved remaining main time.
  const hasElapsedTime = (ply: Ply): ply is Ply & { elapsedMs: number } =>
    typeof ply.elapsedMs === "number" && Number.isFinite(ply.elapsedMs) && ply.elapsedMs >= 0;
  let main = game.time[side];
  if (previousTurns.every(hasElapsedTime)) {
    main = Math.max(0, MAIN_TIME - previousTurns.reduce((elapsed, ply) => elapsed + ply.elapsedMs, 0));
  } else if (hasElapsedTime(last)) {
    main = Math.min(MAIN_TIME, main + Math.max(0, last.elapsedMs - (main === 0 ? BYOYOMI : 0)));
  }
  return { ...game, moves, time: { ...game.time, [side]: main }, turnLeft: main + BYOYOMI };
}

export function findLegalMove(position: Position, usi: string): Move | undefined {
  for (const move of legalMoves(position)) if (move.usi === usi) return move;
}
