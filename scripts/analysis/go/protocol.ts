import { applyAction, createGame, komi, black, type Action, type Size } from "../../../src/variants/go/rules";

export type Player = "B" | "W";
type Move = [Player, string];
export interface Query {
  id: string;
  initialPlayer: Player;
  moves: Move[];
  rules: typeof rules;
  komi: number;
  boardXSize: Size;
  boardYSize: Size;
  analyzeTurns: number[];
  maxVisits: number;
  allowMoves?: { player: Player; moves: string[]; untilDepth: 1 }[];
}

const rules = {
  ko: "SITUATIONAL", scoring: "AREA", tax: "NONE", suicide: false,
  hasButton: false, whiteHandicapBonus: "0", friendlyPassOk: true,
} as const;
const columns = "ABCDEFGHJKLMNOPQRST";

export function localAction(move: string, size: Size): Action {
  if (move === "pass") return { type: "pass" };
  const x = columns.indexOf(move[0] ?? "");
  const row = Number(move.slice(1));
  if (x < 0 || x >= size || !Number.isInteger(row) || row < 1 || row > size || move !== columns.charAt(x) + row) {
    throw new Error(`Invalid GTP move on ${size}×${size}: ${move}`);
  }
  return { type: "play", point: (size - row) * size + x };
}

export function fixtureQuery(size: Size, maxVisits: number): Query {
  const game = createGame(size);
  const moves: Move[] = ["D4", "F6", "C3", "G7", "E4", "A1", "pass", "G3", "F4", "B5", "pass", "pass"]
    .map(vertex => {
      const player = game.turn === black ? "B" : "W";
      const error = applyAction(game, localAction(vertex, size));
      if (error) throw new Error(`Invalid fixture move ${vertex}: ${error}`);
      return [player, vertex];
    });
  if (game.phase !== "review") throw new Error("Fixture must reach dead-stone confirmation");
  return {
    id: "opening", initialPlayer: "B", moves, rules, komi: 2 * komi,
    boardXSize: size, boardYSize: size, analyzeTurns: moves.map((_, turn) => turn), maxVisits,
  };
}

export function restrictActual(query: Query, turn: number): Query {
  const [player, move] = query.moves[turn]!;
  return {
    ...query, id: `actual-${turn}`, moves: query.moves.slice(0, turn), analyzeTurns: [turn],
    allowMoves: [{ player, moves: [move], untilDepth: 1 }],
  };
}

interface Metrics {
  scoreLeadBlack: number;
  winrateBlack: number;
  visits: number;
}
export interface Candidate extends Metrics {
  move: string;
  order: number;
  pv: string[];
}
interface Analysis {
  root: Metrics;
  candidates: Candidate[];
}

function fields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid KataGo response object");
  return value as Record<string, unknown>;
}

function metrics(value: Record<string, unknown>): Metrics {
  const { scoreLead, winrate, visits } = value;
  if (typeof scoreLead !== "number" || !Number.isFinite(scoreLead) || typeof winrate !== "number" ||
    !(winrate >= 0 && winrate <= 1) || typeof visits !== "number" || !Number.isInteger(visits) || visits < 0) {
    throw new Error("Invalid KataGo metrics");
  }
  return { scoreLeadBlack: scoreLead, winrateBlack: winrate, visits };
}

export function readReplies(output: string, queries: Query[]) {
  const pending = new Map<string, { q: Query; turn: number }>();
  for (const q of queries) {
    for (const turn of q.analyzeTurns) pending.set(`${q.id}:${turn}`, { q, turn });
  }
  const results = new Map<string, Analysis>();
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const value = fields(JSON.parse(line));
    if (value.error || value.warning) throw new Error(`KataGo rejected or adjusted a query: ${line}`);
    if (value.isDuringSearch === true) continue;
    const id = `${value.id}:${value.turnNumber}`;
    const request = pending.get(id);
    if (!request || value.isDuringSearch !== false || !Array.isArray(value.moveInfos)) throw new Error(`Unexpected KataGo reply: ${id}`);
    const { q, turn } = request;
    const game = createGame(q.boardXSize);
    for (const [, vertex] of q.moves.slice(0, turn)) {
      const error = applyAction(game, localAction(vertex, game.size));
      if (error) throw new Error(error);
    }
    const player = game.turn === black ? "B" : "W";
    const rootInfo = fields(value.rootInfo);
    const root = metrics(rootInfo);
    if (rootInfo.currentPlayer !== player || root.visits === 0) throw new Error(`Invalid KataGo root: ${id}`);
    const candidates = value.moveInfos.map((item: unknown): Candidate => {
      const candidate = fields(item);
      const { move, order, pv } = candidate;
      if (typeof move !== "string" || typeof order !== "number" || !Number.isInteger(order) || order < 0 ||
        !Array.isArray(pv) || !pv.every(vertex => typeof vertex === "string")) throw new Error(`Invalid KataGo candidate: ${id}`);
      const error = applyAction(structuredClone(game), localAction(move, game.size));
      if (error) throw new Error(`KataGo candidate ${move} fails local rules: ${id}: ${error}`);
      return { ...metrics(candidate), move, order, pv };
    }).sort((a, b) => a.order - b.order);
    results.set(id, { root, candidates });
    pending.delete(id);
  }
  if (pending.size) throw new Error(`Missing KataGo final replies: ${[...pending.keys()].join(", ")}`);
  return results;
}

export function visitedCandidate(analysis: Analysis, move: string) {
  return analysis.candidates.find(candidate => candidate.move === move && candidate.visits > 0);
}

export function moverDifference(player: Player, best: Candidate, actual: Candidate) {
  const sign = player === "B" ? 1 : -1;
  return {
    points: sign * (best.scoreLeadBlack - actual.scoreLeadBlack),
    winratePercentagePoints: sign * (best.winrateBlack - actual.winrateBlack) * 100,
  };
}
