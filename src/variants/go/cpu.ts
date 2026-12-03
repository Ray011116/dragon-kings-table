import { readReviewResult, searchInput } from "./review-analysis";
import { applyAction, black, createGame, restoreGame, saveGame, white, type Action, type Color, type Game } from "./rules";

export const goCpuStorageKey = "dragon-kings-table.variant.go.cpu";

export interface CpuMatch { id: string; human: Color; game: Game }

export function newCpuMatch(human: Color): CpuMatch {
  return { id: crypto.randomUUID(), human, game: createGame(9) };
}

export function saveCpuMatch({ id, human, game }: CpuMatch): string {
  return JSON.stringify({ version: 1, id, human, game: saveGame(game) });
}

export function restoreCpuMatch(raw: string): CpuMatch | null {
  try {
    const data = JSON.parse(raw);
    if (!data || data.version !== 1 || typeof data.id !== "string" || !data.id ||
        (data.human !== black && data.human !== white) || typeof data.game !== "string") return null;
    const game = restoreGame(data.game);
    return game?.size === 9 ? { id: data.id, human: data.human, game } : null;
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
  search(input: ReturnType<typeof searchInput> & { requestId: string }): Promise<unknown>;
  cancel(requestId: string): Promise<unknown>;
}

export type CpuPlayer = (game: Game, requestId: string, signal: AbortSignal) => Promise<Action>;

export function createKataGoPlayer(transport: Transport): CpuPlayer {
  return async (game, requestId, signal) => {
    const cancel = () => { void transport.cancel(requestId).catch(() => {}); };
    signal.throwIfAborted();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const raw = await transport.search({ ...searchInput(game), requestId });
      signal.throwIfAborted();
      const candidate = readReviewResult(raw, game).candidates[0];
      if (!candidate) throw new Error("KataGo 没有返回本桌可走的候选。");
      return candidate.action;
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
    if (!original || !isCpuTurn(original) || state.status !== "idle") return;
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
      const action = await player(original.game, requestId, request.signal);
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
  return { ...match, game };
}
