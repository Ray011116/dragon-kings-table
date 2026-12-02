import { type Mode } from "./game";
import { BLACK, WHITE, afterMove, readPosition, resultNames } from "./shogi";

export const maxArchiveBytes = 32 * 1024 * 1024;

export interface ArchivePreview {
  finished: number;
  active: number;
  progress: number;
  duplicates: number;
  conflicts: { id: string; mode: Mode; reason: "record" | "slot" }[];
}

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const side = (value: unknown) => value === BLACK || value === WHITE;
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const timestamp = (value: unknown) => count(value) && Number(value) <= 8.64e15;

function validateGame(game: unknown) {
  if (!object(game) || !side(game.human) || !side(game.bottom) ||
      typeof game.level !== "string" || !["easy", "normal", "hard"].includes(game.level) || typeof game.timed !== "boolean" ||
      !count(game.revision) || game.revision === Number.MAX_SAFE_INTEGER || !timestamp(game.startedAt) ||
      !object(game.time) || !count(game.time[BLACK]) || !count(game.time[WHITE]) || !count(game.turnLeft) ||
      typeof game.initial !== "string" || !Array.isArray(game.moves) || game.rulesVersion !== 1) {
    throw new Error("对局格式或计时数据无效");
  }
  if (game.result != null && (!object(game.result) || !timestamp(game.finishedAt) ||
      !(game.result.winner === null || side(game.result.winner)) ||
      typeof game.result.reason !== "string" || !Object.hasOwn(resultNames, game.result.reason))) {
    throw new Error("终局数据无效");
  }

  let position = readPosition(game.initial);
  for (const [index, value] of game.moves.entries()) {
    const ply: unknown = value;
    if (!object(ply) || typeof ply.usi !== "string" || typeof ply.label !== "string" || ply.side !== position.color ||
        (ply.elapsedMs !== undefined && !count(ply.elapsedMs))) throw new Error(`第 ${index + 1} 手格式无效`);
    const move = position.createMoveByUSI(ply.usi);
    if (!move || position.board.at(move.to)?.type === "king" || !position.isValidMove(move)) {
      throw new Error(`第 ${index + 1} 手无法重放`);
    }
    position = afterMove(position, move);
    if (ply.position !== position.sfen || ply.check !== position.checked) throw new Error(`第 ${index + 1} 手局面与棋谱不一致`);
  }
}

export function validateArchive(text: string) {
  let archive: unknown;
  try { archive = JSON.parse(text); } catch { throw new Error("文件不是有效的竜王の卓档案"); }
  if (!object(archive) || archive.format !== "dragon-kings-table.archive" || archive.version !== 1 ||
      !Array.isArray(archive.games) || !Array.isArray(archive.progress)) {
    throw new Error("不支持此档案格式或版本");
  }
  for (const [index, game] of archive.games.entries()) {
    try { validateGame(game); } catch (error) {
      throw new Error(`第 ${index + 1} 局：${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
