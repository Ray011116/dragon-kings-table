import { XiangqiGame, afterLegalMove, opening, opposing, restore, type Move, type Result, type Side } from "./rules";

export const importLabel = "ICCS 坐标步";
export const sideText = (side: Side) => side === "red" ? "红方" : "黑方";

export function resultText(result: Result | null): string {
  switch (result?.reason) {
    case "repetition": return "和棋 · 四次重复";
    case "mate": return sideText(result.winner) + "胜 · 将死";
    case "stalemate": return sideText(result.winner) + "胜 · 困毙";
    case "perpetual": return sideText(result.winner) + "胜 · 单方长将";
    case "resignation": return sideText(result.winner) + "胜 · " + sideText(opposing(result.winner)) + "认输";
    default: return "未结束";
  }
}

function readRecord(raw: string): XiangqiGame {
  const game = restore(raw);
  if (!game) throw new Error("中国象棋棋谱无效或版本不受支持。");
  return game;
}

export function describeRecord(raw: string): { title: string; moves: number; result: string; finished: boolean } {
  const { result, history } = readRecord(raw);
  return { title: "中国象棋", moves: history.length, result: resultText(result), finished: result !== null };
}

export function replayRecord(raw: string) {
  const { history, result } = readRecord(raw);
  const positions = [opening()];
  for (const ply of history) positions.push(afterLegalMove(positions.at(-1)!, ply.move));
  return { history, result, positions };
}

export function parseIccs(token: string): Move | null {
  const match = /^([a-i][0-9])-?([a-i][0-9])$/i.exec(token);
  if (!match) return null;
  return [iccsPoint(match[1]!), iccsPoint(match[2]!)];
}

export function iccsPoint(square: string): number {
  return (9 - Number(square[1])) * 9 + square.toLowerCase().charCodeAt(0) - 97;
}

export function formatIccs([from, to]: Move): string {
  const square = (point: number) => String.fromCharCode(97 + point % 9) + (9 - Math.floor(point / 9));
  return square(from) + square(to);
}

export function formatIccsMainline(history: readonly { move: Move }[]): string {
  return history.map(ply => formatIccs(ply.move)).join(" ");
}

export function importRecord(text: string): string {
  const game = new XiangqiGame();
  let awaitingMove = false;
  // Scan in order without splitting the entire input or replaying the validated prefix.
  // The final alternative consumes any unsupported token for a ply-specific error.
  for (const [token] of text.matchAll(/;[^\r\n\u2028\u2029]*|\d+(?:\.[ \t]+\.{2,}|\.+)|[^\s;]+/g)) {
    if (token.startsWith(";")) continue;
    const played = game.history.length;
    const hand = "第 " + (played + 1) + " 手";
    if (game.result) throw new Error(hand + "无法导入：第 " + played + " 手后已终局。");
    if (/^\d+\./.test(token)) {
      const expected = (Math.floor(played / 2) + 1) + (game.position.turn === "red" ? "." : "...");
      if (awaitingMove || token.replace(/\.[ \t]+/, "") !== expected) {
        throw new Error(hand + "的回合编号无效。每手最多一个编号，当前应为 " + expected + "。");
      }
      awaitingMove = true;
      continue;
    }
    const move = parseIccs(token);
    if (!move) throw new Error(hand + "的坐标格式无效，请使用 b2b9 或 b2-b9。");
    if (!game.play(...move)) {
      throw new Error(hand + " (" + sideText(game.position.turn) + " " + token + ") 不是合法着法。");
    }
    awaitingMove = false;
  }
  if (awaitingMove) throw new Error("第 " + (game.history.length + 1) + " 手的回合编号后缺少坐标着法。");
  if (!game.history.length) throw new Error("请输入至少一手 ICCS 坐标步，例如 1. b2b9 a9b9。");
  return game.serialize();
}
