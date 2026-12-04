import { isCpuTurn, newCpuMatch, undoCpuMatch, type CpuDifficulty, type CpuMatch } from "./cpu";
import { reviewBoundary, tryReviewMove } from "./review-analysis";
import { undoLastTurn, type Color, type Game } from "./rules";

export type ReplayTrial = { human: null; game: Game } | CpuMatch;

export function startReplayTrial(game: Game, human: Color | null, difficulty: CpuDifficulty = "standard"): ReplayTrial {
  const blocked = reviewBoundary(game);
  if (blocked) throw new Error(blocked);
  const position = structuredClone(game);
  return human === null ? { human, game: position } : { ...newCpuMatch(human, game.size, difficulty), game: position };
}

export function playReplayTrial(trial: ReplayTrial, action: Parameters<typeof tryReviewMove>[1]): ReplayTrial {
  if (trial.human !== null && isCpuTurn(trial)) throw new Error("当前轮到电脑。");
  return { ...trial, game: tryReviewMove(trial.game, action) };
}

export function replayVariation(game: Game, actions: readonly Parameters<typeof tryReviewMove>[1][]) {
  let position = startReplayTrial(game, null);
  const positions = [position];
  for (const action of actions) {
    position = playReplayTrial(position, action);
    positions.push(position);
  }
  return positions;
}

export function undoReplayTrial(trial: ReplayTrial, base: Game): ReplayTrial | null {
  if (trial.game.moves <= base.moves) return null;
  if (trial.human !== null) return undoCpuMatch(trial);
  const game = undoLastTurn(trial.game);
  return game ? { human: null, game } : null;
}
