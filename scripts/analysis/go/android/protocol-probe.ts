import { readFileSync } from "node:fs";
import { sizes } from "../../../../src/variants/go/rules";
import { fixtureQuery, readReplies, type Query } from "../protocol";

const queries: Query[] = sizes.flatMap(size => {
  const fixture = fixtureQuery(size, 128);
  // Empty board, White to play, and a later history containing a pass.
  return [0, 1, 7].map(turn => ({
    ...fixture,
    id: `android-${size}-${turn}`,
    moves: fixture.moves.slice(0, turn),
    analyzeTurns: [turn],
  }));
});

const [mode, file, extra] = process.argv.slice(2);
if (mode === "requests" && !file) {
  for (const query of queries) console.log(JSON.stringify(query));
} else if (mode === "check" && file && !extra) {
  const replies = readReplies(readFileSync(file, "utf8"), queries);
  const report = queries.map(query => {
    const [turn] = query.analyzeTurns;
    const { root, candidates } = replies.get(`${query.id}:${turn}`)!;
    const best = candidates.find(candidate => candidate.visits > 0);
    if (!best || root.visits > query.maxVisits) throw new Error(`Unexpected search budget or no visited candidate: ${query.id}`);
    return { id: query.id, turn, root, best };
  });
  console.log(JSON.stringify(report, null, 2));
} else {
  throw new Error("Usage: protocol-probe.ts requests | check <analysis stdout JSON Lines>");
}
