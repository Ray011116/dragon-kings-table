import { chooseCpuCandidate, type CpuDifficulty, type CpuPlayer } from "./cpu";
import { applyAction, libertiesAt, type Action, type Game } from "./rules";

export function selectGoCpu(nativeAndroid: boolean, userAgent: string): "basic" | "katago" {
  return nativeAndroid || /\bAndroid\b/i.test(userAgent) ? "basic" : "katago";
}

export function chooseBasicMove(game: Game, difficulty: CpuDifficulty = "standard"): Action {
  const { board, turn, size, passes } = game;
  const candidates: { move: Action; value: number }[] = [];
  for (const [point, cell] of board.entries()) {
    if (cell) continue;
    const move: Action = { type: "play", point };
    const trial = structuredClone(game);
    if (applyAction(trial, move)) continue;
    const captured = trial.captured[turn] - game.captured[turn];
    const liberties = libertiesAt(trial, point).size;
    // Accept a pass unless there is an immediate capture. Avoid self-atari without a capture.
    if (!captured && (passes || liberties <= 1)) continue;
    const x = point % size;
    const y = Math.floor(point / size);
    const interior = Math.min(x, size - 1 - x, y, size - 1 - y, 2);
    const value = captured * 100 + Math.min(liberties, 5) * 4 + interior;
    candidates.push({ move, value });
  }
  candidates.sort((a, b) => b.value - a.value);
  return chooseCpuCandidate(candidates.map(candidate => candidate.move), difficulty) ?? { type: "pass" };
}

export const playBasic: CpuPlayer = async (game, _requestId, signal, difficulty) => {
  signal.throwIfAborted();
  // Give the board time to paint while the computer is on turn.
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, 160);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
  signal.throwIfAborted();
  return chooseBasicMove(game, difficulty);
};
