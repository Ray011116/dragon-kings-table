import { readNativeCandidates } from "../../../src/cpu";
import type { Evaluation } from "../../../src/engine";
import { findLegalMove } from "../../../src/game";
import { afterMove, legalMoves, readPosition, type Position } from "../../../src/shogi";

export interface ShortRecord {
  name: string;
  initial: string;
  moves: readonly string[];
}

export interface SearchReply {
  lines: string[];
  elapsedMs: number;
}

type Search = (initial: string, prefix: readonly string[], only?: string) => Promise<SearchReply>;

const bestMove = ({ lines }: SearchReply) => lines.at(-1)?.match(/^bestmove (\S+)/)?.[1];

function readSearch(position: Position, reply: SearchReply) {
  const best = bestMove(reply);
  if (!best || !findLegalMove(position, best)) throw new Error("Engine did not return a legal bestmove: " + best);
  const candidate = readNativeCandidates(reply.lines, position)[0];
  const end = candidate?.evaluation.kind === "mate" ? candidate.moves.reduce(afterMove, position) : undefined;
  return {
    usi: best,
    evaluation: candidate?.evaluation ?? null,
    pv: candidate?.moves.map(move => move.usi) ?? [best],
    pvEndsInMate: end ? end.checked && legalMoves(end).next().done === true : undefined,
    elapsedMs: reply.elapsedMs,
  };
}

function previousTurn(evaluation: Evaluation | null): Evaluation | null {
  if (!evaluation) return null;
  if (evaluation.kind === "cp") return { kind: "cp", value: -evaluation.value };
  return { kind: "mate", winner: evaluation.winner === "turn" ? "opponent" : "turn",
    plies: evaluation.plies === undefined ? undefined : evaluation.plies + 1 };
}

async function scoreActual(
  search: Search, initial: string, prefix: readonly string[], position: Position, usi: string,
  next: Position, best: ReturnType<typeof readSearch>,
) {
  if (best.usi === usi) return { ...best, method: "bestmove", elapsedMs: null };
  if (legalMoves(next).next().done) return {
    usi, method: "rules-terminal", pv: [usi], elapsedMs: null, pvEndsInMate: next.checked,
    evaluation: next.checked ? { kind: "mate" as const, winner: "turn" as const, plies: 1 } : null,
  };
  const reply = await search(initial, [...prefix], usi);
  const forced = bestMove(reply) === usi ? readSearch(position, reply) : undefined;
  if (forced?.evaluation) return { ...forced, method: "searchmoves" };

  // Some YaneuraOu mate shortcuts return another bestmove despite searchmoves.
  const fallback = readSearch(next, await search(initial, [...prefix, usi]));
  return {
    ...fallback, usi, method: "after-actual", pv: [usi, ...fallback.pv], evaluation: previousTurn(fallback.evaluation),
    forcedSearch: { returnedMove: bestMove(reply) ?? null, elapsedMs: reply.elapsedMs },
  };
}

function compare(best: Evaluation | null, actual: Evaluation | null) {
  if (!best || !actual) return { kind: "unavailable" as const };
  if (best.kind === "mate" || actual.kind === "mate") return { kind: "mate" as const };
  return { kind: "cp" as const, bestMinusActual: best.value - actual.value };
}

export async function scoreRecord(record: ShortRecord, search: Search) {
  let position = readPosition(record.initial);
  const initial = position.sfen;
  const prefix: string[] = [];
  const plies = [];
  for (const usi of record.moves) {
    const move = findLegalMove(position, usi);
    if (!move) throw new Error(`Illegal recorded move at ply ${prefix.length + 1}: ${usi}`);
    const best = readSearch(position, await search(initial, [...prefix]));
    const next = afterMove(position, move);
    const actual = await scoreActual(search, initial, prefix, position, usi, next, best);
    plies.push({
      ply: prefix.length + 1, turn: position.color, sfen: position.sfen, actual, best,
      comparison: compare(best.evaluation, actual.evaluation),
    });
    position = next;
    prefix.push(usi);
  }
  return { name: record.name, initial, moves: prefix, plies };
}
