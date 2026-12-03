import { applyAction, black, type Game, type Size } from "./rules";

export const gtpColumns = "ABCDEFGHJKLMNOPQRST";
export const coordinateOf = (point: number, size: Size) =>
  gtpColumns.charAt(point % size) + (size - Math.floor(point / size));

type TrialAction = { type: "play"; point: number } | { type: "pass" };
interface Metrics { scoreLead: number; winrate: number; visits: number }
export interface Candidate extends Metrics {
  move: string;
  order: number;
  action: TrialAction;
}
interface ReviewResult { root: Metrics; candidates: Candidate[] }
interface SearchInput { size: Size; moves: string[] }
interface Transport {
  search(input: SearchInput & { requestId: string }): Promise<unknown>;
  cancel(requestId: string): Promise<unknown>;
}
type ReviewState =
  | { status: "idle" }
  | { status: "pending"; requestId: string }
  | { status: "ready"; result: ReviewResult }
  | { status: "error"; message: string };

export function reviewBoundary(game: Game): string | null {
  if (game.phase === "review") return "双方停着后进入死子确认，此处暂停分析与试走。";
  if (game.phase !== "play") return "棋局已结束。可回到着手阶段分析与试走。";
  if (game.actions.some(action => action.type === "resume")) {
    return "争议续弈保留本桌的劫历史，KataGo 可能按终局处理之前的两次停着。此处暂停分析与试走。";
  }
  return null;
}

export function searchInput(game: Game): SearchInput {
  const boundary = reviewBoundary(game);
  if (boundary) throw new Error(boundary);
  const moves = game.actions.map(action => {
    if (action.type === "play") return coordinateOf(action.point, game.size);
    if (action.type === "pass") return "pass";
    throw new Error("此围棋局面无法转换为 KataGo 着手序列。");
  });
  return { size: game.size, moves };
}

export function tryReviewMove(game: Game, action: TrialAction): Game {
  const boundary = reviewBoundary(game);
  if (boundary) throw new Error(boundary);
  const copy = structuredClone(game);
  const error = applyAction(copy, action);
  if (error) throw new Error(error);
  return copy;
}

function fields(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function metrics(value: Record<string, unknown>): Metrics | null {
  const { scoreLead, winrate, visits } = value;
  if (typeof scoreLead !== "number" || !Number.isFinite(scoreLead) || typeof winrate !== "number" ||
      !(winrate >= 0 && winrate <= 1) || typeof visits !== "number" || !Number.isSafeInteger(visits) || visits <= 0) return null;
  return { scoreLead, winrate, visits };
}

function actionAt(move: unknown, size: Size): TrialAction | null {
  if (move === "pass") return { type: "pass" };
  if (typeof move !== "string" || !/^[A-HJ-T][1-9]\d?$/.test(move)) return null;
  const x = gtpColumns.indexOf(move.charAt(0));
  const y = size - Number(move.slice(1));
  if (x < 0 || x >= size || y < 0 || y >= size) return null;
  return { type: "play", point: y * size + x };
}

export function readReviewResult(raw: unknown, game: Game): ReviewResult {
  const reply = fields(raw);
  const rootInfo = fields(reply?.rootInfo);
  const root = rootInfo && metrics(rootInfo);
  if (!reply || !root || reply.error || reply.warning || reply.isDuringSearch !== false ||
      reply.turnNumber !== game.moves || rootInfo.currentPlayer !== (game.turn === black ? "B" : "W") ||
      !Array.isArray(reply.moveInfos)) throw new Error("KataGo 未返回与当前局面一致的完整分析。");

  const options: Candidate[] = [];
  for (const rawMove of reply.moveInfos) {
    const item = fields(rawMove);
    if (!item) continue;
    const { move, order } = item;
    const data = metrics(item);
    const action = actionAt(move, game.size);
    if (!data || !action || typeof move !== "string" || typeof order !== "number" ||
        !Number.isSafeInteger(order) || order < 0) continue;
    options.push({ ...data, move, order, action });
  }
  options.sort((a, b) => a.order - b.order);
  const candidates: Candidate[] = [];
  for (const candidate of options) {
    if (candidates.some(item => item.move === candidate.move)) continue;
    const fork = structuredClone(game);
    if (applyAction(fork, candidate.action)) continue;
    candidates.push(candidate);
    if (candidates.length === 5) break;
  }
  return { root, candidates };
}

/** A cancellation invalidates the callback locally even if the native search already finished. */
export function createReviewAnalysis(transport: Transport, changed: () => void, nextId = () => crypto.randomUUID()) {
  let state: ReviewState = { status: "idle" };
  function reset() {
    const previous = state;
    state = { status: "idle" };
    if (previous.status === "pending") void transport.cancel(previous.requestId).catch(() => {});
  }

  async function search(game: Game) {
    if (state.status === "pending") return;
    const input = searchInput(game);
    const requestId = nextId();
    const pending: ReviewState = { status: "pending", requestId };
    state = pending;
    changed();
    try {
      const raw = await transport.search({ ...input, requestId });
      if (state !== pending) return;
      state = { status: "ready", result: readReviewResult(raw, game) };
    } catch (error) {
      if (state !== pending) return;
      state = { status: "error", message: error instanceof Error ? error.message : String(error) };
    }
    changed();
  }

  return { get state() { return state; }, search, reset };
}
