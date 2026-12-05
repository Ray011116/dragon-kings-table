export type Side = "red" | "black";
export type Kind = "general" | "advisor" | "elephant" | "horse" | "chariot" | "cannon" | "soldier";
export interface Piece { side: Side; kind: Kind }
export interface Position { board: (Piece | null)[]; turn: Side }
export type Move = readonly [from: number, to: number];
export type Result =
  | { reason: "mate" | "stalemate" | "perpetual" | "resignation"; winner: Side }
  | { reason: "repetition"; winner: null };

export const nameOf: Record<Side, Record<Kind, string>> = {
  red: { general: "帅", advisor: "仕", elephant: "相", horse: "马", chariot: "车", cannon: "炮", soldier: "兵" },
  black: { general: "将", advisor: "士", elephant: "象", horse: "马", chariot: "车", cannon: "砲", soldier: "卒" },
};
export const opposing = (side: Side): Side => side === "red" ? "black" : "red";
const file = (point: number) => point % 9;
const rank = (point: number) => Math.floor(point / 9);
const onBoard = (point: number) => Number.isInteger(point) && point >= 0 && point < 90;
const homeHalf = (side: Side, y: number) => side === "red" ? y >= 5 : y <= 4;

export function opening(): Position {
  const board = Array<Piece | null>(90).fill(null);
  const back: Kind[] = ["chariot", "horse", "elephant", "advisor", "general", "advisor", "elephant", "horse", "chariot"];
  for (const side of ["black", "red"] as const) {
    const put = (x: number, y: number, kind: Kind) => {
      board[(side === "black" ? y : 9 - y) * 9 + x] = { side, kind };
    };
    back.forEach((kind, x) => put(x, 0, kind));
    for (const x of [1, 7]) put(x, 2, "cannon");
    for (const x of [0, 2, 4, 6, 8]) put(x, 3, "soldier");
  }
  return { board, turn: "red" };
}

// Call only for distinct points on the same rank or file.
function screens(board: Position["board"], from: number, to: number): number {
  const step = Math.sign(to - from) * (file(from) === file(to) ? 9 : 1);
  let count = 0;
  for (let p = from + step; p !== to; p += step) if (board[p]) count++;
  return count;
}

function reaches(board: Position["board"], piece: Piece, from: number, to: number): boolean {
  const x = file(to), y = rank(to);
  const dx = x - file(from), dy = y - rank(from);
  const w = Math.abs(dx), h = Math.abs(dy);
  const palace = x >= 3 && x <= 5 && (piece.side === "red" ? y >= 7 : y <= 2);
  switch (piece.kind) {
    case "general":
      if (dx === 0 && board[to]?.kind === "general") return screens(board, from, to) === 0;
      return palace && w + h === 1;
    case "advisor": return palace && w === 1 && h === 1;
    case "elephant":
      return homeHalf(piece.side, y) && w === 2 && h === 2 && !board[(from + to) / 2];
    case "horse":
      return w * h === 2 && !board[from + (w === 2 ? Math.sign(dx) : 9 * Math.sign(dy))];
    case "chariot": return (w === 0 || h === 0) && screens(board, from, to) === 0;
    case "cannon": return (w === 0 || h === 0) && screens(board, from, to) === (board[to] ? 1 : 0);
    case "soldier": return (w === 0 && dy === (piece.side === "red" ? -1 : 1)) ||
      (h === 0 && w === 1 && !homeHalf(piece.side, rank(from)));
  }
}

export function inCheck(board: Position["board"], side: Side): boolean {
  const king = board.findIndex(p => p?.side === side && p.kind === "general");
  return board.some((p, from) => p !== null && p.side !== side && reaches(board, p, from, king));
}

function relocated(board: Position["board"], from: number, to: number): Position["board"] {
  const next = board.slice();
  next[to] = next[from]!;
  next[from] = null;
  return next;
}

export function isLegal({ board, turn }: Position, from: number, to: number): boolean {
  if (!onBoard(from) || !onBoard(to) || from === to) return false;
  const mover = board[from], target = board[to];
  if (!mover || mover.side !== turn || target?.side === turn || target?.kind === "general") return false;
  return reaches(board, mover, from, to) && !inCheck(relocated(board, from, to), turn);
}

export function* legalMoves(position: Position, origin?: number): Generator<Move> {
  for (let from = origin ?? 0; from <= (origin ?? 89); from++) {
    if (position.board[from]?.side !== position.turn) continue;
    for (let to = 0; to < 90; to++) if (isLegal(position, from, to)) yield [from, to];
  }
}

export function afterLegalMove(position: Position, [from, to]: Move): Position {
  return { board: relocated(position.board, from, to), turn: opposing(position.turn) };
}

export function boardResult(position: Position): Result | null {
  if (!legalMoves(position).next().done) return null;
  return { reason: inCheck(position.board, position.turn) ? "mate" : "stalemate", winner: opposing(position.turn) };
}

export function mateInOne(position: Position): Move[] {
  return [...legalMoves(position)].filter(move => boardResult(afterLegalMove(position, move))?.reason === "mate");
}

const chinese = "〇一二三四五六七八九";
function moveName({ board, turn }: Position, from: number, to: number): string {
  const piece = board[from]!;
  const name = nameOf[turn][piece.kind];
  const number = (n: number) => turn === "red" ? chinese[n]! : String(n);
  const column = (p: number) => number(turn === "red" ? 9 - file(p) : 1 + file(p));
  const sameFile = board.flatMap((p, i) =>
    p?.side === turn && p.kind === piece.kind && file(i) === file(from) ? [i] : []);
  if (turn === "black") sameFile.reverse();
  let source = name + column(from);
  if (sameFile.length > 1) {
    const place = sameFile.indexOf(from);
    const prefix = place === 0 ? "前" : place === sameFile.length - 1 ? "后" :
      sameFile.length === 3 ? "中" : number(place + 1);
    source = prefix + name + column(from);
  }
  const dy = rank(to) - rank(from);
  if (dy === 0) return source + "平" + column(to);
  const direction = (turn === "red" ? dy < 0 : dy > 0) ? "进" : "退";
  return source + direction + (file(from) === file(to) ? number(Math.abs(dy)) : column(to));
}

const code: Record<Kind, string> = {
  general: "k", advisor: "a", elephant: "e", horse: "h", chariot: "r", cannon: "c", soldier: "p",
};
function positionKey({ board, turn }: Position): string {
  return turn + board.map(p => !p ? "." : (p.side === "red" ? code[p.kind].toUpperCase() : code[p.kind])).join("");
}

interface Ply { move: Move; side: Side; text: string; check: boolean }

export class XiangqiGame {
  readonly history: Ply[] = [];
  private readonly seen = new Map<string, { first: number; count: number }>();
  result: Result | null;
  private readonly start: Position;
  constructor(public position = opening(), private readonly lanId?: string) {
    this.start = position;
    this.result = boardResult(position);
    this.seen.set(positionKey(position), { first: 0, count: 1 });
  }

  fork(): XiangqiGame {
    const copy = new XiangqiGame(this.start, this.lanId);
    copy.position = this.position;
    copy.result = this.result;
    for (const ply of this.history) copy.history.push(ply);
    copy.seen.clear();
    for (const [key, count] of this.seen) copy.seen.set(key, { ...count });
    return copy;
  }

  withoutLastMove(): XiangqiGame | null {
    if (!this.history.length) return null;
    const previous = new XiangqiGame(this.start, this.lanId);
    // Replay the retained plies to rebuild the first occurrence and check history.
    for (const { move } of this.history.slice(0, -1)) previous.play(...move);
    return previous;
  }

  play(from: number, to: number): boolean {
    if (this.result || !isLegal(this.position, from, to)) return false;
    const side = this.position.turn;
    const text = moveName(this.position, from, to);
    this.position = afterLegalMove(this.position, [from, to]);
    const check = inCheck(this.position.board, this.position.turn);
    this.history.push({ move: [from, to], side, text, check });
    this.result = boardResult(this.position);
    const key = positionKey(this.position);
    const previous = this.seen.get(key);
    if (!previous) {
      this.seen.set(key, { first: this.history.length, count: 1 });
    } else if (++previous.count === 4 && !this.result) {
      const interval = this.history.slice(previous.first);
      const alwaysChecks = (s: Side) => interval.every(ply => ply.side !== s || ply.check);
      const red = alwaysChecks("red"), black = alwaysChecks("black");
      this.result = red === black ? { reason: "repetition", winner: null } :
        { reason: "perpetual", winner: red ? "black" : "red" };
    }
    return true;
  }

  serialize(lan?: { id: string; resigned?: Side }): string {
    const resigned = this.result?.reason === "resignation" ? opposing(this.result.winner) :
      this.result === null ? lan?.resigned : undefined;
    return JSON.stringify({ version: 1, moves: this.history.map(ply => ply.move), lanId: lan?.id ?? this.lanId, resigned });
  }
}

// Replay rebuilds natural results and repetition evidence before checking an optional resignation.
export function restore(raw: string): XiangqiGame | null {
  try {
    const data = JSON.parse(raw);
    if (data?.version !== 1 || !Array.isArray(data.moves)) return null;
    if (data.lanId !== undefined && typeof data.lanId !== "string") return null;
    const game = new XiangqiGame(undefined, data.lanId);
    for (const move of data.moves) {
      if (!Array.isArray(move) || move.length !== 2 || !game.play(move[0], move[1])) return null;
    }
    if (data.resigned !== undefined) {
      if (game.result || (data.resigned !== "red" && data.resigned !== "black")) return null;
      game.result = { reason: "resignation", winner: opposing(data.resigned) };
    }
    return game;
  } catch {
    return null;
  }
}
