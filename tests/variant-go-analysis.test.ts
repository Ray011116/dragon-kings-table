import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fixtureQuery, localAction, moverDifference, readReplies, restrictActual, visitedCandidate,
} from "../scripts/analysis/go/protocol";

const jsonl = (...lines: unknown[]) => lines.map(line => JSON.stringify(line)).join("\n");
const metrics = { scoreLead: -3, winrate: 0.25, visits: 32 };
const fixture = fixtureQuery(19, 32);
const final = (turnNumber: number, currentPlayer: "B" | "W", move: string, id = fixture.id) => ({
  id, turnNumber, isDuringSearch: false, rootInfo: { ...metrics, currentPlayer },
  moveInfos: [{ ...metrics, visits: 12, move, order: 0, pv: [move, "pass"] }],
});

test("KataGo probe maps table komi, situational superko and GTP coordinates", () => {
  assert.equal(fixture.komi, 7.5);
  assert.equal(fixture.rules.ko, "SITUATIONAL");
  assert.equal(fixture.rules.suicide, false);
  assert.deepEqual(fixture.moves.slice(-2), [["B", "pass"], ["W", "pass"]]);
  assert.deepEqual(localAction("T1", 19), { type: "play", point: 360 });
  assert.deepEqual(localAction("J19", 19), { type: "play", point: 8 });
  assert.throws(() => localAction("I1", 19), /Invalid GTP/);
});

test("KataGo probe matches fake final replies by request and turn, keeping black as the output perspective", () => {
  const request = { ...fixture, analyzeTurns: [0, 1] };
  const first = final(0, "B", "D4");
  const second = final(1, "W", "Q16");
  const replies = readReplies(jsonl(second, { ...first, isDuringSearch: true }, first), [request]);
  const reply = replies.get("opening:1")!;
  assert.deepEqual(reply.root, { scoreLeadBlack: -3, winrateBlack: 0.25, visits: 32 });
  assert.deepEqual(reply.candidates[0]?.pv, ["Q16", "pass"]);
  const actual = { ...reply.candidates[0]!, scoreLeadBlack: 1, winrateBlack: 0.5 };
  assert.deepEqual(moverDifference("W", reply.candidates[0]!, actual), { points: 4, winratePercentagePoints: 25 });
  assert.deepEqual(moverDifference("B", actual, reply.candidates[0]!), { points: 4, winratePercentagePoints: 25 });
});

test("KataGo probe restricts a missing or unvisited actual move at depth one and accepts visited pass", () => {
  const turn = 6;
  const query = { ...fixture, analyzeTurns: [turn] };
  const normal = final(turn, "B", "Q16");
  normal.moveInfos.push({ ...metrics, visits: 0, move: "pass", order: 1, pv: ["pass"] });
  assert.equal(visitedCandidate(readReplies(jsonl(normal), [query]).get("opening:6")!, "pass"), undefined);
  const restricted = restrictActual(fixture, turn);
  assert.deepEqual(restricted.moves, fixture.moves.slice(0, turn));
  assert.deepEqual(restricted.allowMoves, [{ player: "B", moves: ["pass"], untilDepth: 1 }]);
  assert.equal(restricted.maxVisits, query.maxVisits);
  const replies = readReplies(jsonl(final(turn, "B", "pass", restricted.id)), [restricted]);
  assert.equal(visitedCandidate(replies.get("actual-6:6")!, "pass")?.visits, 12);
});

test("KataGo probe rejects protocol warnings, missing finals, and locally illegal candidates", () => {
  const request = { ...fixture, analyzeTurns: [1] };
  assert.throws(() => readReplies(jsonl({ id: fixture.id, warning: "adjusted rules" }), [request]), /adjusted a query/);
  assert.throws(() => readReplies("", [request]), /Missing KataGo final/);
  assert.throws(() => readReplies(jsonl(final(1, "W", "D4")), [request]), /fails local rules/);
});
