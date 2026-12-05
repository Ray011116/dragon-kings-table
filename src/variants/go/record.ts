import { applyAction, black, createGame, other, restoreGame, score, white, type Game } from "./rules";

export const names = { [black]: "黑方", [white]: "白方" } as const;
export const isFinished = (game: Game) => game.phase === "scored" || game.phase === "resigned";

export function resignedBy(game: Game) {
  const last = game.actions.at(-1);
  return last?.type === "resign" ? last.color ?? game.turn : game.turn;
}

export function gameResult(game: Game, counted = game.phase === "scored" ? score(game) : undefined): string {
  if (game.phase === "resigned") {
    const loser = resignedBy(game);
    return `${names[other(loser)]}胜（${names[loser]}认输）`;
  }
  if (game.phase === "scored" && counted) return `${names[counted.winner]}胜 ${counted.margin} 子`;
  return game.phase === "review" ? "待确认死子" : "未结束";
}

function readRecord(raw: string): Game {
  const game = restoreGame(raw);
  if (!game) throw new Error("围棋棋谱无效，无法按本桌规则还原。");
  return game;
}

export function describeRecord(raw: string): { title: string; moves: number; result: string; finished: boolean } {
  const game = readRecord(raw);
  return { title: `围棋 · ${game.size} 路`, moves: game.moves, result: gameResult(game), finished: isFinished(game) };
}

/** Seek by recorded operation. Marks, confirmations, and resignation are separate from move numbering. */
export function replayRecord(raw: string) {
  const { size, actions } = readRecord(raw);
  let game = createGame(size);
  return {
    length: actions.length,
    nextAction: (step: number) => actions[step],
    seek(step: number): Game {
      if (!Number.isInteger(step) || step < 0 || step > actions.length) throw new RangeError("围棋复盘位置无效。");
      if (step < game.actions.length) game = createGame(size);
      while (game.actions.length < step) {
        const error = applyAction(game, actions[game.actions.length]!);
        if (error) throw new Error(error);
      }
      return game;
    },
  };
}
