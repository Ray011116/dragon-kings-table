import { readReviewResult, searchInput } from "./review-analysis";
import { applyAction, black, createGame, restoreGame, saveGame, undoLastTurn, white, type Action, type Color, type Game, type Size } from "./rules";

export const goCpuStorageKey = "dragon-kings-table.variant.go.cpu";

export const cpuDifficultyNames = { beginner: "入门", standard: "标准" } as const;
export const kataGoCpuVisits = { beginner: 64, standard: 128 } as const;
export const kataGoCpuBudgetNote = `KataGo 每手最多访问：入门 ${kataGoCpuVisits.beginner} 次，标准 ${kataGoCpuVisits.standard} 次。实际 CPU 占用随设备和局面变化。`;
export type CpuDifficulty = keyof typeof cpuDifficultyNames;
export interface CpuMatch { id: string; human: Color; difficulty: CpuDifficulty; game: Game; paused: boolean }

export function newCpuMatch(human: Color, size: Size = 9, difficulty: CpuDifficulty = "standard"): CpuMatch {
  return { id: crypto.randomUUID(), human, difficulty, game: createGame(size), paused: false };
}

export function saveCpuMatch({ id, human, difficulty, game, paused }: CpuMatch): string {
  return JSON.stringify({ version: 2, id, human, difficulty, game: saveGame(game), paused });
}

export function restoreCpuMatch(raw: string): CpuMatch | null {
  try {
    const data = JSON.parse(raw);
    if (!data || (data.version !== 1 && data.version !== 2) || typeof data.id !== "string" || !data.id ||
        (data.human !== black && data.human !== white) || typeof data.game !== "string") return null;
    const game = restoreGame(data.game);
    if (!game || (data.version === 1 && game.size !== 9)) return null;
    const difficulty = data.version === 1 ? "standard" : data.difficulty;
    if (difficulty !== "standard" && difficulty !== "beginner") return null;
    const paused = data.version === 1 || data.paused === undefined ? false : data.paused;
    if (typeof paused !== "boolean" || (paused && (game.phase !== "play" || game.turn === data.human))) return null;
    return { id: data.id, human: data.human, difficulty, game, paused };
  } catch {
    return null;
  }
}

export function hasUnfinishedCpu(storage?: Pick<Storage, "getItem">): boolean {
  try {
    const raw = (storage ?? localStorage).getItem(goCpuStorageKey);
    const phase = raw === null ? undefined : restoreCpuMatch(raw)?.game.phase;
    return phase === "play" || phase === "review";
  } catch {
    return false;
  }
}

export const isCpuTurn = (match: CpuMatch | null) => match !== null &&
  match.game.phase === "play" && match.game.turn !== match.human;

interface Transport {
  search(input: ReturnType<typeof searchInput> & { requestId: string; cpuDifficulty: CpuDifficulty }): Promise<unknown>;
  cancel(requestId: string): Promise<unknown>;
}

export type CpuPlayer = (game: Game, requestId: string, signal: AbortSignal, difficulty?: CpuDifficulty) => Promise<Action>;

export function chooseCpuCandidate(ordered: readonly Action[], difficulty: CpuDifficulty): Action | undefined {
  const first = ordered[0];
  if (difficulty === "standard" || first?.type !== "play") return first;
  const placements = ordered.filter(action => action.type === "play");
  return placements[Math.min(2, placements.length - 1)];
}

export function createKataGoPlayer(transport: Transport): CpuPlayer {
  return async (game, requestId, signal, difficulty = "standard") => {
    const cancel = () => { void transport.cancel(requestId).catch(() => {}); };
    signal.throwIfAborted();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const raw = await transport.search({ ...searchInput(game), requestId, cpuDifficulty: difficulty });
      signal.throwIfAborted();
      const actions = readReviewResult(raw, game).candidates.map(candidate => candidate.action);
      const action = chooseCpuCandidate(actions, difficulty);
      if (!action) throw new Error("KataGo 没有返回本桌可走的候选。");
      return action;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  };
}

type CpuState = { status: "idle" } | { status: "thinking" } | { status: "error"; message: string };

export function createCpuOpponent(options: {
  match(): CpuMatch | null;
  player: CpuPlayer;
  commit(match: CpuMatch): void;
  changed(): void;
  nextId?: () => string;
}) {
  const { match, player, commit, changed, nextId = () => crypto.randomUUID() } = options;
  let state: CpuState = { status: "idle" };
  let pending: AbortController | null = null;

  function reset() {
    const previous = pending;
    pending = null;
    state = { status: "idle" };
    previous?.abort();
  }

  async function play() {
    const original = match();
    if (!original || original.paused || !isCpuTurn(original) || state.status !== "idle") return;
    const { id, game: { moves, turn } } = original;
    const requestId = nextId();
    const request = pending = new AbortController();
    state = { status: "thinking" };
    changed();
    const current = () => {
      const active = match();
      return pending === request && active === original && active.id === id &&
        active.game.moves === moves && active.game.turn === turn && isCpuTurn(active) ? active : null;
    };
    try {
      const action = await player(original.game, requestId, request.signal, original.difficulty);
      const active = current();
      if (!active) return;
      commit(advanceCpuMatch(active, action));
      state = { status: "idle" };
    } catch (error) {
      if (!current()) return;
      state = { status: "error", message: error instanceof Error ? error.message : String(error) };
    } finally {
      if (pending === request) {
        pending = null;
        if (state.status === "thinking") state = { status: "idle" };
        changed();
      }
    }
  }
  return { get state() { return state; }, play, reset };
}

export function advanceCpuMatch(match: CpuMatch, ...actions: Action[]): CpuMatch {
  const game = structuredClone(match.game);
  for (const action of actions) {
    const error = applyAction(game, action);
    if (error) throw new Error(error);
  }
  return { ...match, game, paused: false };
}

export function undoCpuMatch(match: CpuMatch): CpuMatch | null {
  const game = undoLastTurn(match.game);
  return game ? { ...match, game, paused: game.phase === "play" && game.turn !== match.human } : null;
}
