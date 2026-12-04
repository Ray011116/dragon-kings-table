import type { CpuDifficulty } from "./cpu";
import { applyAction, black, type Action, type Color, type Game, type Size } from "./rules";

export const gtpColumns = "ABCDEFGHJKLMNOPQRST";
export const coordinateOf = (point: number, size: Size) =>
  gtpColumns.charAt(point % size) + (size - Math.floor(point / size));

type TrialAction = { type: "play"; point: number } | { type: "pass" };
export interface GoRootMetrics { scoreLead: number; winrate: number; visits: number }
export interface Candidate extends GoRootMetrics {
  move: string;
  order: number;
  action: TrialAction;
  variation?: readonly TrialAction[];
}
interface ReviewResult {
  root: GoRootMetrics;
  rootHash: string | null;
  candidates: Candidate[];
  recordedCandidate: Candidate | null;
}
export interface MoveComparison {
  move: string;
  turn: Color;
  best: Candidate | null;
  actual: Candidate | null;
  source: "candidate" | "restricted" | null;
}
interface SearchInput { size: Size; moves: string[] }
export interface GoAnalysisTransport {
  search(input: SearchInput & {
    requestId: string; onlyMove?: string; scanTurns?: number[]; scanMore?: boolean; scanEngineKey?: string; cpuDifficulty?: CpuDifficulty;
  }): Promise<unknown>;
  cancel(requestId: string): Promise<unknown>;
}
type ReviewState =
  | { status: "idle" }
  | { status: "pending"; requestId: string }
  | { status: "ready"; result: ReviewResult; comparison: MoveComparison | null }
  | { status: "error"; message: string };

export function reviewBoundary(game: Game, view: "replay" | "live" = "replay"): string | null {
  const feature = view === "live" ? "分析" : "分析与试走";
  if (game.phase === "review") return `双方停着后进入死子确认，此处暂停${feature}。`;
  if (game.phase !== "play") return view === "live" ? "棋局已结束。可悔棋回到着手阶段后分析。" : "棋局已结束。可回到着手阶段分析与试走。";
  if (game.actions.some(action => action.type === "resume")) {
    return `争议续弈保留本桌的劫历史，KataGo 可能按终局处理之前的两次停着。此处暂停${feature}。`;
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

export function recordedMove(game: Game, next: Action | undefined): string | null {
  if (reviewBoundary(game)) return null;
  if (next?.type === "pass") return "pass";
  return next?.type === "play" ? coordinateOf(next.point, game.size) : null;
}

export function comparisonGap({ turn, best, actual }: MoveComparison) {
  if (!best || !actual) return null;
  const sign = turn === black ? 1 : -1;
  return { points: sign * (best.scoreLead - actual.scoreLead), percentagePoints: sign * (best.winrate - actual.winrate) * 100 };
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

function metrics(value: Record<string, unknown>): GoRootMetrics | null {
  const { scoreLead, winrate, visits } = rootMetrics(value);
  if (scoreLead === null || winrate === null || visits === null) return null;
  return { scoreLead, winrate, visits };
}

function rootMetrics({ scoreLead, winrate, visits }: Record<string, unknown>) {
  return {
    scoreLead: typeof scoreLead === "number" && Number.isFinite(scoreLead) ? scoreLead : null,
    winrate: typeof winrate === "number" && winrate >= 0 && winrate <= 1 ? winrate : null,
    visits: typeof visits === "number" && Number.isSafeInteger(visits) && visits > 0 ? visits : null,
  };
}

function actionAt(move: unknown, size: Size): TrialAction | null {
  if (move === "pass") return { type: "pass" };
  if (typeof move !== "string" || !/^[A-HJ-T][1-9]\d?$/.test(move)) return null;
  const x = gtpColumns.indexOf(move.charAt(0));
  const y = size - Number(move.slice(1));
  if (x < 0 || x >= size || y < 0 || y >= size) return null;
  return { type: "play", point: y * size + x };
}

function variationPrefix(raw: unknown, candidate: Candidate, positionAfterCandidate: Game): TrialAction[] | undefined {
  if (!Array.isArray(raw) || raw[0] !== candidate.move) return;
  const actions = [candidate.action];
  for (const move of raw.slice(1, 8)) {
    if (positionAfterCandidate.phase !== "play") break;
    const action = actionAt(move, positionAfterCandidate.size);
    if (!action || applyAction(positionAfterCandidate, action)) break;
    actions.push(action);
  }
  return actions;
}

export function readReviewResult(raw: unknown, game: Game, recorded?: string): ReviewResult {
  const { moveInfos, rootInfo } = readRoot(raw, game);
  const root = metrics(rootInfo);
  if (!root) throw new Error("KataGo 未返回与当前局面一致的完整分析。");
  const options: { candidate: Candidate; pv: unknown }[] = [];
  for (const rawMove of moveInfos) {
    const item = fields(rawMove);
    if (!item) continue;
    const { move, order } = item;
    const data = metrics(item);
    const action = actionAt(move, game.size);
    if (!data || !action || typeof move !== "string" || typeof order !== "number" ||
        !Number.isSafeInteger(order) || order < 0) continue;
    options.push({ candidate: { ...data, move, order, action }, pv: item.pv });
  }
  options.sort((a, b) => a.candidate.order - b.candidate.order);
  const candidates: Candidate[] = [];
  let recordedCandidate: Candidate | null = null;
  for (const { candidate, pv } of options) {
    if (candidates.length === 5 && candidate.move !== recorded) continue;
    if (candidates.some(item => item.move === candidate.move)) continue;
    const fork = structuredClone(game);
    if (applyAction(fork, candidate.action)) continue;
    if (candidates.length < 5) {
      const variation = variationPrefix(pv, candidate, fork);
      if (variation) candidate.variation = variation;
      candidates.push(candidate);
    }
    if (candidate.move === recorded) recordedCandidate ??= candidate;
    if (candidates.length === 5 && (!recorded || recordedCandidate)) break;
  }
  const rootHash = typeof rootInfo.thisHash === "string" && rootInfo.thisHash.length > 0 ? rootInfo.thisHash : null;
  return { root, candidates, rootHash, recordedCandidate };
}

function readRoot(raw: unknown, game: Pick<Game, "moves" | "turn">) {
  const reply = fields(raw);
  const rootInfo = fields(reply?.rootInfo);
  if (!reply || !rootInfo || reply.error || reply.warning || reply.isDuringSearch !== false ||
      reply.turnNumber !== game.moves || rootInfo.currentPlayer !== (game.turn === black ? "B" : "W") ||
      !Array.isArray(reply.moveInfos)) throw new Error("KataGo 未返回与当前局面一致的完整分析。");
  return { rootInfo, moveInfos: reply.moveInfos as unknown[] };
}

export function readReviewRoot(raw: unknown, game: Pick<Game, "moves" | "turn">) {
  const { scoreLead, winrate, visits } = rootMetrics(readRoot(raw, game).rootInfo);
  if (visits === null || (scoreLead === null && winrate === null)) throw new Error("KataGo 未返回可用的整局评分。");
  return { scoreLead, winrate, visits };
}

/** A cancellation invalidates the callback locally even if the native search already finished. */
export function createReviewAnalysis(transport: GoAnalysisTransport, changed: () => void, nextId = () => crypto.randomUUID()) {
  let state: ReviewState = { status: "idle" };
  function reset() {
    const previous = state;
    state = { status: "idle" };
    if (previous.status === "pending") void transport.cancel(previous.requestId).catch(() => {});
  }

  async function search(game: Game, recorded?: string) {
    if (state.status === "pending") return;
    const input = searchInput(game);
    const pending: ReviewState = { status: "pending", requestId: nextId() };
    state = pending;
    changed();
    try {
      const raw = await transport.search({ ...input, requestId: pending.requestId });
      if (state !== pending) return;
      const result = readReviewResult(raw, game, recorded);
      let comparison: MoveComparison | null = null;
      if (recorded) {
        const best = result.candidates[0] ?? null;
        let actual = result.recordedCandidate;
        let source: MoveComparison["source"] = actual ? "candidate" : null;
        if (!actual && best && result.rootHash) {
          pending.requestId = nextId();
          try {
            const forcedRaw = await transport.search({ ...input, onlyMove: recorded, requestId: pending.requestId });
            if (state !== pending) return;
            const forced = readReviewResult(forcedRaw, game, recorded);
            if (forced.rootHash === result.rootHash && forced.recordedCandidate) {
              actual = forced.recordedCandidate;
              source = "restricted";
            }
          } catch {
            if (state !== pending) return;
          }
        }
        comparison = { move: recorded, turn: game.turn, best, actual, source };
      }
      state = { status: "ready", result, comparison };
    } catch (error) {
      if (state !== pending) return;
      state = { status: "error", message: error instanceof Error ? error.message : String(error) };
    }
    changed();
  }

  return { get state() { return state; }, search, reset };
}
