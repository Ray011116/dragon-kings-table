import {
  Move, Record as KifuRecord, RecordMetadataKey, SpecialMoveType, exportKIF,
  getBlackPlayerName, getWhitePlayerName, importKIF, type SpecialMove,
} from "tsshogi";
import type { Replay } from "./replay";
import { BLACK, WHITE, makePly, readPosition, resultLabel, reverseColor, sideName, type Color, type Ply } from "./shogi";

const utf8Header = "KIF version=2.0 encoding=UTF-8";
export const maxKifuBytes = 2 * 1024 * 1024;

export interface ImportedKifu {
  id: string;
  bottom: Color;
  initial: string;
  moves: Ply[];
  text: string;
  title?: string;
  blackName?: string;
  whiteName?: string;
  date?: string;
  timeLimit?: string;
  outcome: string;
}

export function decodeKifu(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("shift_jis", { fatal: true }).decode(bytes);
    } catch {
      throw new Error("无法读取棋谱的文字编码，请使用 UTF-8 或 Shift-JIS");
    }
  }
}

function importedOutcome(summary: string | undefined, end: SpecialMove | undefined, turn: Color): string {
  const declaredWinner = summary?.match(/(先手|下手|後手|上手)の勝ち/u)?.[1];
  const winner = declaredWinner ? (declaredWinner === "先手" || declaredWinner === "下手" ? BLACK : WHITE) : undefined;
  const type = end?.type;
  if (type === SpecialMoveType.RESIGN || type === SpecialMoveType.MATE || type === SpecialMoveType.TIMEOUT ||
      type === SpecialMoveType.FOUL_LOSE || type === SpecialMoveType.LOSE_BY_DEFAULT) {
    const reason = {
      [SpecialMoveType.RESIGN]: "认输", [SpecialMoveType.MATE]: "将死", [SpecialMoveType.TIMEOUT]: "超时",
      [SpecialMoveType.FOUL_LOSE]: "犯规", [SpecialMoveType.LOSE_BY_DEFAULT]: "不战败",
    }[type];
    return `${sideName(winner ?? reverseColor(turn))}胜 · ${reason}`;
  }
  if (type === SpecialMoveType.FOUL_WIN || type === SpecialMoveType.ENTERING_OF_KING ||
      type === SpecialMoveType.WIN_BY_DEFAULT) {
    const reason = type === SpecialMoveType.FOUL_WIN ? "犯规" : type === SpecialMoveType.WIN_BY_DEFAULT ? "不战胜" : "入玉";
    return `${sideName(winner ?? turn)}胜 · ${reason}`;
  }
  if (winner) return `${sideName(winner)}胜`;
  if (type === SpecialMoveType.REPETITION_DRAW || summary?.includes("千日手")) return "和局 · 千日手";
  if (type === SpecialMoveType.IMPASS || summary?.includes("持将棋")) return "和局 · 持将棋";
  if (type === SpecialMoveType.DRAW || type === SpecialMoveType.MAX_MOVES || summary?.includes("引き分け")) return "和局";
  if (type === SpecialMoveType.INTERRUPT || summary?.includes("中断")) return "对局中断";
  if (type === SpecialMoveType.NO_MATE) return "不詰";
  if (type === SpecialMoveType.TRY) return "对局结束 · Try 规则";
  return end?.type === "any" ? `棋谱结果：${end.name}` : "棋谱未注明结果";
}

export function importKifu(input: string): ImportedKifu {
  if (input.length > maxKifuBytes || new TextEncoder().encode(input).length > maxKifuBytes) {
    throw new Error("棋谱超过 2 MiB");
  }
  const body = input.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n").trimEnd();
  if (!body.trim()) throw new Error("请粘贴 KIF 棋谱文本");
  if (body.includes("\0")) throw new Error("文件不是有效的 KIF 棋谱");
  const lines = body.split("\n");
  const handicap = /^手合割[：:]([^\n]+)/mu.exec(body)?.[1]?.trim();
  if (handicap && !/^(平手|香落ち|右香落ち|角落ち|飛車落ち|飛香落ち|[二四六八十]枚落ち)$/u.test(handicap) &&
      lines.filter(line => /^\|.{10,}\|/u.test(line)).length !== 9) {
    throw new Error(`手合割「${handicap}」需要完整的起始局面图`);
  }
  const numbered: string[] = [];
  let summary: string | undefined;
  for (const line of lines) {
    if (numbered.length && /^\s*変化[：:]/u.test(line)) break;
    const number = /^ *([0-9]+) +/u.exec(line);
    if (number) {
      if (Number(number[1]) !== numbered.length + 1) throw new Error(`第 ${numbered.length + 1} 手的编号缺失或重复`);
      numbered.push(line);
    } else if (/^まで/u.test(line)) summary = line;
  }
  if (!numbered.length && !/^(?:手合割[：:]|\|.{10,}\|)/mu.test(body)) throw new Error("未找到 KIF 着法或局面");
  const parsed = importKIF(body);
  if (parsed instanceof Error) throw new Error(`无法读取 KIF 棋谱。${parsed.message}`);
  const nodes = parsed.moves.slice(1);
  if (nodes.length !== numbered.length) throw new Error("KIF 棋谱的正谱与手数不一致");
  const moves: Ply[] = [];
  let end: SpecialMove | undefined;
  for (const [index, node] of nodes.entries()) {
    if (node.move instanceof Move) {
      if (end) throw new Error(`第 ${index + 1} 手出现在终局之后`);
      const ply = makePly(node.move, readPosition(node.sfen));
      if (/\( *[0-9]+:[0-9]{2} *\//u.test(numbered[index]!)) ply.elapsedMs = node.elapsedMs;
      moves.push(ply);
    } else {
      if (end || (node.move.type === "any" && /^[１２３４５６７８９同▲△▼▽0-9]/u.test(node.move.name))) {
        throw new Error(`第 ${index + 1} 手无法读取`);
      }
      end = node.move;
    }
  }
  const metadata = parsed.metadata;
  const original = lines.filter(line => !/^#\s*KIF\s+version=.*\bencoding\s*=/iu.test(line)).join("\r\n");
  return {
    id: crypto.randomUUID(), bottom: BLACK, initial: parsed.first.sfen, moves,
    text: `#${utf8Header}\r\n${original}\r\n`,
    title: metadata.getStandardMetadata(RecordMetadataKey.TITLE),
    blackName: getBlackPlayerName(metadata), whiteName: getWhitePlayerName(metadata),
    date: metadata.getStandardMetadata(RecordMetadataKey.START_DATETIME) ?? metadata.getStandardMetadata(RecordMetadataKey.DATE),
    timeLimit: metadata.getStandardMetadata(RecordMetadataKey.TIME_LIMIT),
    outcome: importedOutcome(summary, end, nodes.at(-1)?.nextColor ?? parsed.first.nextColor),
  };
}

export function exportOriginalKifu(replay: Replay): string {
  const game = replay.record;
  if (!("rulesVersion" in game)) return game.text;
  const record = new KifuRecord(replay.original[0]!.position);
  const metadata = record.metadata;
  metadata.setStandardMetadata(RecordMetadataKey.TITLE, "竜王の卓");
  metadata.setStandardMetadata(RecordMetadataKey.BLACK_NAME, game.mode === "local" ? "先手" : game.human === BLACK ? "対局者" : "CPU");
  metadata.setStandardMetadata(RecordMetadataKey.WHITE_NAME, game.mode === "local" ? "後手" : game.human === WHITE ? "対局者" : "CPU");
  metadata.setStandardMetadata(RecordMetadataKey.START_DATETIME, new Date(game.startedAt).toISOString());
  if (game.finishedAt !== undefined) metadata.setStandardMetadata(RecordMetadataKey.END_DATETIME, new Date(game.finishedAt).toISOString());
  if (game.timed) metadata.setStandardMetadata(RecordMetadataKey.TIME_LIMIT, "10分 + 30秒");
  metadata.setStandardMetadata(RecordMetadataKey.NOTE, resultLabel(game.result));

  for (const frame of replay.original.slice(1)) {
    if (!frame.move || !record.append(frame.move)) throw new Error("无法导出这份棋谱");
    if (frame.ply?.elapsedMs !== undefined) record.current.setElapsedMs(frame.ply.elapsedMs);
  }
  const end = {
    mate: SpecialMoveType.MATE,
    blocked: undefined,
    resign: SpecialMoveType.RESIGN,
    timeout: SpecialMoveType.TIMEOUT,
    repetition: SpecialMoveType.REPETITION_DRAW,
    perpetual: game.result.winner === record.position.color ? SpecialMoveType.FOUL_WIN : SpecialMoveType.FOUL_LOSE,
    declaration: game.result.winner ? SpecialMoveType.ENTERING_OF_KING : SpecialMoveType.DRAW,
    invalidDeclaration: SpecialMoveType.FOUL_LOSE,
    impasse: SpecialMoveType.IMPASS,
  }[game.result.reason];
  if (end) record.append(end);
  return exportKIF(record, { returnCode: "\r\n", comment: utf8Header });
}
