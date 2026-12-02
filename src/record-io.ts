import {
  Move, Record as KifuRecord, RecordMetadataKey, SpecialMoveType, exportCSA, exportKIF,
  getBlackPlayerName, getWhitePlayerName, importCSA, importKIF, type SpecialMove,
} from "tsshogi";
import type { Replay } from "./replay";
import { BLACK, WHITE, makePly, readPosition, reverseColor, sideName, type Color, type Ply } from "./shogi";

const utf8Header = "KIF version=2.0 encoding=UTF-8";
const legacyHeader = "KIF version=2.0 encoding=Shift_JIS";
export const maxRecordBytes = 2 * 1024 * 1024;

export const exportFormats = {
  kifu: "KIF (.kifu · UTF-8)",
  kif: "KIF (.kif · Shift-JIS)",
  csa: "CSA (.csa · V3.0 UTF-8)",
  csa22: "CSA (.csa · V2.2 Shift-JIS)",
};
export type RecordExportFormat = keyof typeof exportFormats;

export interface ImportedRecord {
  id: string;
  bottom: Color;
  initial: string;
  moves: Ply[];
  kifText?: string;
  notation: KifuRecord;
  title?: string;
  blackName?: string;
  whiteName?: string;
  date?: string;
  timeLimit?: string;
  outcome: string;
}

export function decodeRecord(bytes: ArrayBuffer): string {
  const prefix = new TextDecoder().decode(bytes.slice(0, 128));
  const legacy = /^(?:'CSA\s+encoding=|#\s*KIF[^\r\n]*\bencoding=)SHIFT[_-]?JIS\b/iu.test(prefix);
  const encodings = legacy ? ["shift_jis", "utf-8"] : ["utf-8", "shift_jis"];
  for (const encoding of encodings) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch { /* Try the other encoding. */ }
  }
  throw new Error("无法读取棋谱的文字编码，请使用 UTF-8 或 Shift-JIS");
}

function recordText(input: string): string {
  if (input.length > maxRecordBytes || new TextEncoder().encode(input).length > maxRecordBytes) {
    throw new Error("棋谱超过 2 MiB");
  }
  const body = input.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n").trimEnd();
  if (!body.trim()) throw new Error("请粘贴 KIF 或 CSA 棋谱文本");
  if (body.includes("\0")) throw new Error("文件不是有效的棋谱");
  return body;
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

export function importKifu(input: string): ImportedRecord {
  const body = recordText(input);
  const lines = body.split("\n");
  const handicap = /^手合割[：:]([^\n]+)/mu.exec(body)?.[1]?.trim();
  if (handicap && !/^(平手|香落ち|右香落ち|角落ち|飛車落ち|飛香落ち|[二四六八十]枚落ち)$/u.test(handicap) &&
      lines.filter(line => /^\|.{10,}\|/u.test(line)).length !== 9) {
    throw new Error(`手合割「${handicap}」需要完整的起始局面图`);
  }
  const times: boolean[] = [];
  let summary: string | undefined;
  for (const line of lines) {
    if (times.length && /^\s*変化[：:]/u.test(line)) break;
    const number = /^ *([0-9]+) +/u.exec(line);
    if (number) {
      if (Number(number[1]) !== times.length + 1) throw new Error(`第 ${times.length + 1} 手的编号缺失或重复`);
      times.push(/\( *[0-9]+:[0-9]{2} *\//u.test(line));
    } else if (/^まで/u.test(line)) summary = line;
  }
  if (!times.length && !/^(?:手合割[：:]|\|.{10,}\|)/mu.test(body)) throw new Error("未找到 KIF 着法或局面");
  const parsed = importKIF(body);
  if (parsed instanceof Error) throw new Error(`无法读取 KIF 棋谱。${parsed.message}`);
  const original = lines.filter(line => !/^#\s*KIF\s+version=.*\bencoding\s*=/iu.test(line)).join("\r\n");
  return fromNotation(parsed, times, summary, original + "\r\n");
}

export function importRecord(input: string): ImportedRecord {
  const body = input.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n");
  if (/^(?:V[123]\.\d|PI(?:[1-9]{2}[A-Z]{2})*(?:,|$)|P[1-9][ +\-]|P[+-][0-9]|[+-][0-9]{4}[A-Z]{2}|'CSA\s+encoding=)/imu.test(body)) {
    return importCsa(body);
  }
  return importKifu(body);
}

export function importCsa(input: string): ImportedRecord {
  const body = recordText(input);
  const sections = body.split(/^\/[ \t]*$/mu);
  if (sections.slice(1).some(part => part.split("\n").some(line => line.trim() && !line.startsWith("'")))) {
    throw new Error("此 CSA 文件含多局棋谱，请选择单局文件");
  }
  const content = sections[0]!.trimEnd();
  const tokens = content.split("\n").flatMap(line => /^[N'$]/u.test(line) ? [line] : line.split(","));
  const boardLine = /^P(?:I(?:[1-9]{2}[A-Z]{2})*|[1-9](?: \* ?|[+-][A-Z]{2}){9}|[+-](?:[0-9]{2}[A-Z]{2})*)$/u;
  let position = false;
  let turn = false;
  const times: boolean[] = [];
  for (const token of tokens) {
    if (token.startsWith("P")) {
      if (turn || !boardLine.test(token)) throw new Error("CSA 起始局面格式无效");
      position = true;
    }
    if (/^[+-]$/u.test(token)) {
      if (turn || !position) throw new Error("CSA 起始手番格式无效");
      turn = true;
    }
    if (/^[+-].|^%/u.test(token)) {
      if (!position || !turn || !/^(?:[+-][0-9]{4}[A-Z]{2}|%[+-]?[A-Z_]+)$/u.test(token)) {
        throw new Error(`第 ${times.length + 1} 手的 CSA 格式无效`);
      }
      times.push(false);
    }
    if (/^T/u.test(token)) {
      if (!times.length || times.at(-1) || !/^T[0-9]+(?:\.[0-9]{1,3})?$/u.test(token)) {
        throw new Error("CSA 用时数据无效");
      }
      times[times.length - 1] = true;
    }
  }
  if (!position || !turn) throw new Error("CSA 棋谱缺少起始局面或手番");
  const parsed = importCSA(content);
  if (parsed instanceof Error) throw new Error(`无法读取 CSA 棋谱。${parsed.message}`);
  const endTime = /^\$END_TIME:([^\n]+)/mu.exec(content)?.[1];
  if (endTime) parsed.metadata.setStandardMetadata(RecordMetadataKey.END_DATETIME, endTime);
  return fromNotation(parsed, times);
}

function fromNotation(parsed: KifuRecord, times: readonly boolean[], summary?: string, kifText?: string): ImportedRecord {
  const nodes = parsed.moves.slice(1);
  if (nodes.length !== times.length) throw new Error("棋谱的正谱与手数不一致");
  const moves: Ply[] = [];
  let end: SpecialMove | undefined;
  for (const [index, node] of nodes.entries()) {
    if (node.move instanceof Move) {
      if (end) throw new Error(`第 ${index + 1} 手出现在终局之后`);
      const ply = makePly(node.move, readPosition(node.sfen));
      if (times[index]) {
        const elapsedMs = Math.round(node.elapsedMs);
        if (!Number.isSafeInteger(elapsedMs) || elapsedMs < 0) throw new Error(`第 ${index + 1} 手的用时无效`);
        ply.elapsedMs = elapsedMs;
        node.setElapsedMs(elapsedMs);
      }
      moves.push(ply);
    } else {
      if (end || (node.move.type === "any" && /^[１２３４５６７８９同▲△▼▽0-9]/u.test(node.move.name))) {
        throw new Error(`第 ${index + 1} 手无法读取`);
      }
      end = node.move;
    }
  }
  const metadata = parsed.metadata;
  return {
    id: crypto.randomUUID(), bottom: BLACK, initial: parsed.first.sfen, moves, kifText, notation: parsed,
    title: metadata.getStandardMetadata(RecordMetadataKey.TITLE),
    blackName: getBlackPlayerName(metadata), whiteName: getWhitePlayerName(metadata),
    date: metadata.getStandardMetadata(RecordMetadataKey.START_DATETIME) ?? metadata.getStandardMetadata(RecordMetadataKey.DATE),
    timeLimit: metadata.getStandardMetadata(RecordMetadataKey.TIME_LIMIT),
    outcome: importedOutcome(summary, end, nodes.at(-1)?.nextColor ?? parsed.first.nextColor),
  };
}

function notationFor(replay: Replay, csa: boolean): KifuRecord {
  const game = replay.record;
  if (!("rulesVersion" in game)) return game.notation;
  const record = new KifuRecord(replay.original[0]!.position);
  const metadata = record.metadata;
  metadata.setStandardMetadata(RecordMetadataKey.TITLE, "竜王の卓");
  metadata.setStandardMetadata(RecordMetadataKey.BLACK_NAME, game.mode === "local" ? "先手" : game.human === BLACK ? "対局者" : "CPU");
  metadata.setStandardMetadata(RecordMetadataKey.WHITE_NAME, game.mode === "local" ? "後手" : game.human === WHITE ? "対局者" : "CPU");
  metadata.setStandardMetadata(RecordMetadataKey.START_DATETIME, new Date(game.startedAt).toISOString());
  if (game.finishedAt !== undefined) metadata.setStandardMetadata(RecordMetadataKey.END_DATETIME, new Date(game.finishedAt).toISOString());
  if (game.timed) metadata.setStandardMetadata(RecordMetadataKey.TIME_LIMIT, csa ? "600+30+0" : "10分 + 30秒");
  const verdict = game.result.winner === BLACK ? "先手勝ち" : game.result.winner === WHITE ? "後手勝ち" : "引き分け";
  const reason = {
    mate: "詰み", blocked: "合法手なし", resign: "投了", timeout: "切れ負け", repetition: "千日手",
    perpetual: "連続王手の千日手", declaration: "入玉宣言", invalidDeclaration: "入玉宣言失敗", impasse: "持将棋",
  }[game.result.reason];
  metadata.setStandardMetadata(RecordMetadataKey.NOTE, `${verdict} (${reason})`);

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
  return record;
}

export function exportOriginalKifu(replay: Replay, format: "kifu" | "kif" = "kifu"): string {
  const header = format === "kif" ? legacyHeader : utf8Header;
  const game = replay.record;
  if (!("rulesVersion" in game) && game.kifText !== undefined) return `#${header}\r\n${game.kifText}`;
  return exportKIF(notationFor(replay, false), { returnCode: "\r\n", comment: header });
}

function csaDate(value: string | undefined): string | undefined {
  const date = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\([^)]*\))?(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/u.exec(value ?? "");
  if (!date) return;
  const [, year, month, day, hour, minute, second] = date;
  const dayText = `${year}/${month!.padStart(2, "0")}/${day!.padStart(2, "0")}`;
  return hour ? `${dayText} ${hour.padStart(2, "0")}:${minute}:${second ?? "00"}` : dayText;
}

export function exportOriginalCsa(replay: Replay, version: "3.0" | "2.2" = "3.0"): string {
  const record = notationFor(replay, true);
  const legacy = version === "2.2";
  const source = exportCSA(record, {
    returnCode: "\r\n", v3: legacy ? undefined : { encoding: "UTF-8", milliseconds: true },
  });
  const metadata = record.metadata;
  const start = csaDate(metadata.getStandardMetadata(RecordMetadataKey.START_DATETIME) ?? metadata.getStandardMetadata(RecordMetadataKey.DATE));
  const finish = csaDate(metadata.getStandardMetadata(RecordMetadataKey.END_DATETIME));
  // The library's CSA formatter currently slices off the date part.
  const dates = (start ? `$START_TIME:${start}\r\n` : "") + (finish ? `$END_TIME:${finish}\r\n` : "");
  const japaneseLimit = /^(\d+)分\s*\+\s*(\d+)秒$/u.exec(metadata.getStandardMetadata(RecordMetadataKey.TIME_LIMIT) ?? "");
  const limit = japaneseLimit ? `$TIME:${Number(japaneseLimit[1]) * 60}+${japaneseLimit[2]}+0\r\n` : "";
  let index = 0;
  const text = source.replace(/^\$(?:START|END)_TIME:[^\r\n]*\r\n/gmu, "")
    .replace(/^V[23]\.[02]\r\n(?:N[+-][^\r\n]*\r\n)*/mu, header => header + dates + limit)
    .replace(/^([+-][0-9]{4}[A-Z]{2}\r\n)(T[0-9.]+\r\n)/gmu, (_all, move: string, time: string) =>
      move + (replay.record.moves[index++]?.elapsedMs === undefined ? "" : time));
  if (!legacy) {
    return text.replace(/^\$TIME_LIMIT:(\d+):([0-5]\d)\+(\d+)$/mu, (_all, hours: string, minutes: string, byoyomi: string) =>
      `$TIME:${Number(hours) * 3600 + Number(minutes) * 60}+${byoyomi}+0`);
  }
  return text.replace(/^\$(TIME[+-]?|MAX_MOVES|JISHOGI|NOTE):([^\r\n]*)/gmu, (line: string, key: string, value: string) => {
    const clock = key === "TIME" ? /^(\d+)\+(\d+)\+0$/u.exec(value) : null;
    if (!clock || Number(clock[1]) % 60) return "' " + line;
    const totalMinutes = Number(clock[1]) / 60;
    const hours = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
    const minutes = String(totalMinutes % 60).padStart(2, "0");
    return `$TIME_LIMIT:${hours}:${minutes}+${clock[2]}`;
  }).replace(/^%MAX_MOVES$/mu, "%HIKIWAKE");
}
