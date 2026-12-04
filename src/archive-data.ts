import { dailyPlies, dailyPosition, isPublishedDaily, validateDailySolution, type DailyChallenge } from "./daily";
import { type Mode } from "./game";
import { BLACK, WHITE, afterMove, readPosition, resultNames } from "./shogi";

export const maxArchiveBytes = 32 * 1024 * 1024;

export interface ArchivePreview {
  finished: number;
  active: number;
  progress: number;
  favorites: number;
  daily: number;
  dailyConflicts: string[];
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
  if (game.continuationStart !== undefined && (!count(game.continuationStart) ||
      Number(game.continuationStart) > game.moves.length)) throw new Error("续弈起点无效");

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
  if (object(archive) && archive.kind === "dragon-kings-table/variant-backup") {
    throw new Error("这是四桌备份，请使用「选择四桌备份」。");
  }
  if (!object(archive) || archive.format !== "dragon-kings-table.archive" ||
      (archive.version !== 1 && archive.version !== 2 && archive.version !== 3 && archive.version !== 4 && archive.version !== 5) ||
      !Array.isArray(archive.games) || !Array.isArray(archive.progress) ||
      (archive.version !== 1 && (archive.version !== 5 || archive.daily !== undefined) && !Array.isArray(archive.daily)) ||
      (archive.version === 1 && archive.daily !== undefined)) {
    throw new Error("不支持此档案格式或版本");
  }
  for (const [index, game] of archive.games.entries()) {
    try { validateGame(game); } catch (error) {
      throw new Error(`第 ${index + 1} 局：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (archive.favorites !== undefined) {
    const finished = new Set(archive.games.filter(game => game.result != null).map(game => game.id));
    if (!Array.isArray(archive.favorites) || (archive.version < 5 && archive.favorites.length !== 0) ||
        !archive.favorites.every(id => typeof id === "string" && finished.delete(id))) {
      throw new Error("档案内有无效或重复的棋谱收藏");
    }
  }
  if (Array.isArray(archive.daily)) {
    const validPlies: readonly number[] = dailyPlies;
    const maxPlies = Math.max(...dailyPlies);
    const keys = new Set<string>();
    for (const challenge of archive.daily) {
      if (!object(challenge) || typeof challenge.date !== "string" || typeof challenge.solved !== "boolean" ||
          !Array.isArray(challenge.moves) || challenge.moves.length > maxPlies ||
          !challenge.moves.every(move => typeof move === "string" && move.length <= 5) || !object(challenge.puzzle) ||
          typeof challenge.puzzle.id !== "string" ||
          typeof challenge.puzzle.initial !== "string" || challenge.puzzle.initial.length > 512 ||
          typeof challenge.puzzle.plies !== "number" || !validPlies.includes(challenge.puzzle.plies) ||
          (challenge.solution !== undefined && (!Array.isArray(challenge.solution) || challenge.solution.length > maxPlies ||
            !challenge.solution.every(move => typeof move === "string" && move.length <= 5)))) {
        throw new Error("档案内有无效的每日题");
      }
      const daily = challenge as unknown as DailyChallenge;
      const published = isPublishedDaily(daily);
      const plies = daily.puzzle.plies;
      const legacy = archive.version < 3;
      if ((legacy && (published || plies > 5)) || (archive.version < 4 && (plies > 9 || (plies === 1 && published)))) {
        throw new Error("档案内每日题手数或来源无效");
      }
      const key = legacy ? daily.date : [daily.date, plies, published].join("/");
      if (keys.has(key)) throw new Error("档案内同一天的每日题重复");
      dailyPosition(daily);
      validateDailySolution(daily);
      keys.add(key);
    }
  }
}
