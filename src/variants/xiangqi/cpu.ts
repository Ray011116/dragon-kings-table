import { parseIccs } from "./record";
import { reviewCandidates } from "./review-analysis";
import { XiangqiGame, afterLegalMove, isLegal, legalMoves, restore, type Kind, type Move, type Position, type Side } from "./rules";

export const cpuStorageKey = "dragon-kings-table.cpu.xiangqi";
export const cpuDifficulties = { beginner: "入门", standard: "标准" } as const;
export type CpuDifficulty = keyof typeof cpuDifficulties;
export const defaultCpuDifficulty: CpuDifficulty = "standard";

export function isCpuDifficulty(value: unknown): value is CpuDifficulty {
  return value === "beginner" || value === "standard";
}

export interface CpuMatch {
  human: Side;
  difficulty: CpuDifficulty;
  game: XiangqiGame;
  waitAfterUndo?: true;
}

export function saveCpu(match: CpuMatch): string {
  return JSON.stringify({
    version: 1, human: match.human, difficulty: match.difficulty, game: match.game.serialize(), waitAfterUndo: match.waitAfterUndo,
  });
}

export function restoreCpu(raw: string): CpuMatch | null {
  try {
    const data = JSON.parse(raw);
    if (data?.version !== 1 || (data.human !== "red" && data.human !== "black") || typeof data.game !== "string") return null;
    const difficulty = data.difficulty === undefined ? defaultCpuDifficulty : data.difficulty;
    if (!isCpuDifficulty(difficulty)) return null;
    const game = restore(data.game);
    if (!game) return null;
    if (data.waitAfterUndo === undefined) return { human: data.human, difficulty, game };
    if (data.waitAfterUndo !== true || game.result || game.position.turn === data.human) return null;
    return { human: data.human, difficulty, game, waitAfterUndo: true };
  } catch {
    return null;
  }
}

export function hasUnfinishedCpu(): boolean {
  try {
    const raw = localStorage.getItem(cpuStorageKey);
    const match = raw === null ? null : restoreCpu(raw);
    return match !== null && match.game.result === null;
  } catch {
    return false;
  }
}

export function engineMove(lines: readonly string[], game: XiangqiGame, difficulty = defaultCpuDifficulty): Move | null {
  if (game.result) return null;
  const response = [...lines].reverse().find(line => line.trimStart().startsWith("bestmove "))?.trim();
  const coordinate = response?.split(/\s+/)[1];
  const move = coordinate ? parseIccs(coordinate) : null;
  if (!move || !isLegal(game.position, ...move)) return null;
  if (difficulty === "standard") return move;
  const bestGame = game.fork();
  bestGame.play(...move);
  if (bestGame.result?.winner === game.position.turn) return move;

  // Only compare candidates from the same depth as the engine's actual best move.
  const candidates = reviewCandidates(game.history.map(ply => ply.move), lines);
  const best = candidates.find(candidate => candidate.rank === 1);
  if (!best || best.moves[0]!.some((point, i) => point !== move[i]) ||
      best.score?.unit !== "cp" || best.score.bound !== null) return move;
  for (const candidate of candidates) {
    if (candidate.rank === 1 || candidate.depth !== best.depth ||
        candidate.score?.unit !== "cp" || candidate.score.bound !== null ||
        Math.abs(best.score.value - candidate.score.value) > 100) continue;
    const alternative = candidate.moves[0]!;
    const trial = game.fork();
    if (trial.play(...alternative) && (!trial.result?.winner || trial.result.winner === game.position.turn)) return alternative;
  }
  return move;
}

const material: Record<Kind, number> = {
  general: 0, advisor: 120, elephant: 120, horse: 280, chariot: 550, cannon: 300, soldier: 75,
};
function estimate(position: Position, side: Side): number {
  return position.board.reduce((score, piece, point) => {
    if (!piece) return score;
    const rank = Math.floor(point / 9);
    const advance = piece.side === "red" ? 9 - rank : rank;
    const bonus = piece.kind === "soldier" ? advance * 5 :
      piece.kind === "horse" || piece.kind === "cannon" ? (4 - Math.abs(point % 9 - 4)) * 3 : 0;
    return score + (piece.side === side ? 1 : -1) * (material[piece.kind] + bonus);
  }, 0);
}

export function basicMove(game: XiangqiGame, difficulty = defaultCpuDifficulty): Move | null {
  if (game.result) return null;
  const side = game.position.turn;
  const win = 100_000;
  let best: Move | null = null;
  let bestScore = -Infinity;
  for (const move of legalMoves(game.position)) {
    const next = game.fork();
    next.play(...move);
    if (next.result?.winner === side) return move;
    let value = next.result ? (next.result.winner === null ? 0 : -win) : estimate(next.position, side);
    if (!next.result && difficulty === "standard") {
      // Two plies: prefer moves whose worst immediate reply leaves the best material score.
      value = Infinity;
      for (const reply of legalMoves(next.position)) {
        const position = afterLegalMove(next.position, reply);
        const score = legalMoves(position).next().done ? -win : estimate(position, side);
        value = Math.min(value, score);
        if (value <= bestScore) break;
      }
    }
    if (value > bestScore) { best = move; bestScore = value; }
  }
  return best;
}
