import { parseIccs } from "./record";
import { XiangqiGame, afterLegalMove, isLegal, legalMoves, restore, type Kind, type Move, type Position, type Side } from "./rules";

export const cpuStorageKey = "dragon-kings-table.cpu.xiangqi";

export interface CpuMatch {
  human: Side;
  game: XiangqiGame;
  waitAfterUndo?: true;
}

export function saveCpu(match: CpuMatch): string {
  return JSON.stringify({
    version: 1, human: match.human, game: match.game.serialize(), waitAfterUndo: match.waitAfterUndo,
  });
}

export function restoreCpu(raw: string): CpuMatch | null {
  try {
    const data = JSON.parse(raw);
    if (data?.version !== 1 || (data.human !== "red" && data.human !== "black") || typeof data.game !== "string") return null;
    const game = restore(data.game);
    if (!game) return null;
    if (data.waitAfterUndo === undefined) return { human: data.human, game };
    if (data.waitAfterUndo !== true || game.result || game.position.turn === data.human) return null;
    return { human: data.human, game, waitAfterUndo: true };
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

export function engineMove(lines: readonly string[], game: XiangqiGame): Move | null {
  if (game.result) return null;
  const response = [...lines].reverse().find(line => line.trimStart().startsWith("bestmove "))?.trim();
  const coordinate = response?.split(/\s+/)[1];
  const move = coordinate ? parseIccs(coordinate) : null;
  return move && isLegal(game.position, ...move) ? move : null;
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

// Two plies: prefer moves whose worst immediate reply leaves the best material score.
export function basicMove(game: XiangqiGame): Move | null {
  if (game.result) return null;
  const side = game.position.turn;
  const win = 100_000;
  let best: Move | null = null;
  let bestScore = -Infinity;
  for (const move of legalMoves(game.position)) {
    const next = game.fork();
    next.play(...move);
    if (next.result?.winner === side) return move;
    let value = next.result ? (next.result.winner === null ? 0 : -win) : Infinity;
    if (!next.result) {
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
