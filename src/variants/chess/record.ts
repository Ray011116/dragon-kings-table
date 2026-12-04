import { Chess, DEFAULT_POSITION, type Color, type Square } from "chess.js";
import { ChessMatch, replayLine, type Outcome } from "./game";

export const importLabel = "PGN / FEN";

type Result = "1-0" | "0-1" | "1/2-1/2" | "*";
const titles: Record<Result, string> = { "1-0": "白方胜", "0-1": "黑方胜", "1/2-1/2": "和棋", "*": "未结束" };
const tagNames = ["Event", "Site", "Date", "Round", "White", "Black"] as const;
type Tags = Record<string, string>;

export interface ArchiveChess {
  version: 1 | 2;
  game: ChessMatch;
  pgnResult: Result;
  tags: Tags;
}

function outcomeResult(outcome: Outcome | null): Result {
  if (outcome === "white-mate") return "1-0";
  if (outcome === "black-mate") return "0-1";
  return outcome ? "1/2-1/2" : "*";
}

function isResult(value: unknown): value is Result {
  return typeof value === "string" && Object.hasOwn(titles, value);
}

function readTags(input: Record<string, unknown>): Tags {
  const tags: Tags = {};
  for (const key of Object.keys(input).sort()) {
    if (!/^[a-z][a-z0-9_]*$/i.test(key) || ["Result", "SetUp", "FEN"].includes(key)) continue;
    const value = input[key];
    if (typeof value === "string") {
      const text = value.replace(/[\u0000-\u001f\u007f]/g, " ").replaceAll('"', "”").trim().slice(0, 255);
      if (text && text !== "?" && !(key === "Date" && text === "????.??.??")) tags[key] = text;
    }
  }
  return tags;
}

function checkedFen(input: string): string {
  const fen = input.trim().replace(/\s+/g, " ");
  if (fen.split(" ").length !== 6) throw new Error("FEN 需要完整的六个字段");
  let board: Chess;
  try {
    board = new Chess(fen);
  } catch (error) {
    throw new Error(`FEN 无效（${error instanceof Error ? error.message : String(error)}）`);
  }
  const [layout, turn, rights, ep, half, full] = fen.split(" ") as [string, Color, string, string, string, string];
  if (!/^[pnbqrkPNBQRK1-8/]+$/.test(layout) || !/^(?:-|K?Q?k?q?)$/.test(rights) ||
      !/^\d+$/.test(half) || !/^\d+$/.test(full) || !Number.isSafeInteger(Number(half)) ||
      !Number.isSafeInteger(Number(full))) throw new Error("FEN 的棋盘、易位权或计数无效");
  const pieces = board.board().flat().filter(piece => piece !== null);
  const previous = turn === "w" ? "b" : "w";
  const king = pieces.find(piece => piece.color === previous && piece.type === "k");
  if (!king || board.isAttacked(king.square, turn)) throw new Error("FEN 中刚走完的一方不能处于被将军状态");
  for (const color of ["w", "b"]) {
    const own = pieces.filter(piece => piece.color === color);
    if (own.length > 16 || own.filter(piece => piece.type === "p").length > 8) {
      throw new Error("FEN 的棋子数量无效");
    }
  }
  const castle = { K: ["e1", "h1", "w"], Q: ["e1", "a1", "w"], k: ["e8", "h8", "b"], q: ["e8", "a8", "b"] } as const;
  for (const right of [...rights] as (keyof typeof castle | "-")[]) {
    if (right === "-") continue;
    const [kingSquare, rookSquare, color] = castle[right];
    const k = board.get(kingSquare);
    const r = board.get(rookSquare);
    if (k?.type !== "k" || r?.type !== "r" || k.color !== color || r.color !== color) {
      throw new Error("FEN 的易位权缺少对应的王或车");
    }
  }
  if (ep !== "-") {
    const pawn = board.get(`${ep[0]}${turn === "w" ? 5 : 4}` as Square);
    const origin = board.get(`${ep[0]}${turn === "w" ? 7 : 2}` as Square);
    if (pawn?.type !== "p" || pawn.color !== previous || origin || board.get(ep as Square) || Number(half) !== 0) {
      throw new Error("FEN 的吃过路兵信息无效");
    }
  }
  return board.fen({ forceEnpassantSquare: true });
}

function pgnFen(headers: Record<string, string>): string {
  const variant = headers.Variant?.trim().toLowerCase();
  if (variant && variant !== "standard") throw new Error("PGN 只支持标准国际象棋");
  const { SetUp, FEN } = headers;
  if (SetUp === "1" && FEN) return checkedFen(FEN);
  const nonstandardSetup = Object.keys(headers).some(key => /^(?:fen|setup)$/i.test(key) && key !== "FEN" && key !== "SetUp");
  if (FEN || nonstandardSetup || (SetUp !== undefined && SetUp !== "0")) {
    throw new Error('自定义起局需要同时填写 [SetUp "1"] 和 [FEN "..."]');
  }
  return DEFAULT_POSITION;
}

export function importRecord(text: string): string {
  const source = text.trim();
  if (!source) throw new Error("请粘贴一局 PGN 或一个 FEN 局面");
  if (/^[^\s/]+(?:\/[^\s/]+){7}(?=\s|$)/.test(source)) {
    const initialFen = checkedFen(source);
    return saveImported(initialFen, [], outcomeResult(new ChessMatch(initialFen).outcome), {});
  }
  const parsed = new Chess();
  try {
    parsed.loadPgn(source, { strict: true });
  } catch (error) {
    // Headers already parsed by chess.js can identify a bad setup or an unsupported variant.
    pgnFen(parsed.getHeaders());
    const invalid = error instanceof Error ? /^Invalid move in PGN: (.+)$/.exec(error.message) : null;
    if (invalid) throw new Error(`PGN 第 ${parsed.history().length + 1} 手无效（${invalid[1]}）`);
    throw new Error("PGN 无法读取。请粘贴单局棋谱，并使用标准代数记谱");
  }
  const headers = parsed.getHeaders();
  const initialFen = pgnFen(headers);
  const moves = parsed.history({ verbose: true }).map(move => move.lan);
  if (!moves.length && headers.SetUp !== "1") {
    // chess.js drops SetUp/FEN from its headers when the explicit FEN is the standard start.
    const headerBlock = /^(?:\[\w+\s+"(?:[^"\\]|\\.)*"\s*\]\s*)*/.exec(source)?.[0] ?? "";
    if (!/\[SetUp\s+"1"\s*\]/.test(headerBlock)) throw new Error("PGN 没有可复盘的走法");
  }
  const forced = outcomeResult(replayLine(initialFen, moves).outcome);
  const declared = headers.Result ?? "*";
  if (!isResult(declared)) throw new Error("PGN 赛果无效");
  if (forced !== "*" && declared !== "*" && declared !== forced) throw new Error("PGN 赛果与棋盘终局不符");
  const tags = readTags(headers);
  return saveImported(initialFen, moves, declared === "*" ? forced : declared, tags);
}

function saveImported(initialFen: string, moves: string[], result: Result, tags: Tags): string {
  return JSON.stringify({ version: 2, initialFen, moves, result, tags });
}

export function cpuRecord(game: ChessMatch, human: "w" | "b"): string {
  const tags = { Event: "国际象棋人机", White: human === "w" ? "玩家（白）" : "电脑（白）",
    Black: human === "b" ? "玩家（黑）" : "电脑（黑）" };
  return saveImported(game.initialFen, game.moves.map(move => move.lan), outcomeResult(game.outcome), readTags(tags));
}

export function loadRecord(raw: string): ArchiveChess {
  const data = JSON.parse(raw);
  if (data?.version === 1) {
    const game = ChessMatch.load(raw);
    return { version: 1, game, pgnResult: outcomeResult(game.outcome), tags: {} };
  }
  if (data?.version !== 2 || typeof data.initialFen !== "string" || !Array.isArray(data.moves) ||
      !isResult(data.result) || !data.tags || typeof data.tags !== "object" || Array.isArray(data.tags) ||
      Object.values(data.tags).some(value => typeof value !== "string")) {
    throw new Error("无效的国际象棋棋谱");
  }
  const initialFen = checkedFen(data.initialFen);
  const game = replayLine(initialFen, data.moves);
  const forced = outcomeResult(game.outcome);
  if (forced !== "*" && data.result !== forced) throw new Error("棋谱赛果与终局不符");
  return { version: 2, game, pgnResult: data.result, tags: readTags(data.tags) };
}

export function summarizeRecord({ game, pgnResult, tags }: ArchiveChess) {
  const names = [tags.White, tags.Black].filter(Boolean);
  return {
    title: names.length ? names.join(" 对 ") : tags.Event ?? "国际象棋",
    moves: game.moves.length,
    result: titles[pgnResult],
    finished: pgnResult !== "*",
  };
}

export function describeRecord(raw: string) {
  return summarizeRecord(loadRecord(raw));
}

export function canonicalRecord(raw: string): string {
  const { version, game, pgnResult, tags } = loadRecord(raw);
  if (version === 1) {
    game.seek(game.moves.length);
    return game.save();
  }
  return saveImported(game.initialFen, game.moves.map(move => move.lan), pgnResult, tags);
}

export function exportRecord(raw: string): string {
  return exportPgn(loadRecord(raw));
}

export function exportPgn({ game, pgnResult, tags }: ArchiveChess): string {
  // Work from a separate position so PGN generation and headers do not affect the replay.
  const board = new Chess(game.initialFen);
  for (const { from, to, promotion } of game.moves) board.move({ from, to, promotion });
  for (const key of tagNames) board.setHeader(key, tags[key] ?? (key === "Date" ? "????.??.??" : "?"));
  const standardTags: readonly string[] = tagNames;
  for (const [key, value] of Object.entries(tags)) {
    if (!standardTags.includes(key)) board.setHeader(key, value);
  }
  if (game.initialFen !== DEFAULT_POSITION || game.moves.length === 0) {
    board.setHeader("SetUp", "1");
    board.setHeader("FEN", game.initialFen);
  }
  board.setHeader("Result", pgnResult);
  return board.pgn({ maxWidth: 78 }) + "\n";
}
