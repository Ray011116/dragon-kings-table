import assert from "node:assert/strict";
import test from "node:test";
import { latencyQueries } from "../scripts/analysis/go/scan-latency";
import { localAction } from "../scripts/analysis/go/protocol";
import { applyAction, black, createGame } from "../src/variants/go/rules";

for (const size of [9, 19] as const) {
  test(`KataGo latency fixture scans the same legal ${size}×${size} history in four batches`, () => {
    const queries = latencyQueries(size);
    assert.equal(queries.length, 4);
    const history = queries[3]!.moves;
    assert.equal(history.length, 23);
    assert.equal(history.filter(([, move]) => move === "pass").length, 1);
    const game = createGame(size);
    for (const [player, move] of history) {
      assert.equal(player, game.turn === black ? "B" : "W");
      assert.equal(applyAction(game, localAction(move, size)), null);
      assert.equal(game.phase, "play");
    }
    for (const [index, query] of queries.entries()) {
      const start = 6 * index;
      assert.deepEqual(query.analyzeTurns, [start, start + 1, start + 2, start + 3, start + 4, start + 5]);
      assert.deepEqual(query.moves, history.slice(0, start + 5));
      assert.equal(query.boardXSize, size);
      assert.equal(query.boardYSize, size);
      assert.equal(query.komi, 7.5);
      assert.equal(query.rules.ko, "SITUATIONAL");
      assert.equal(query.maxVisits, 32);
    }
  });
}
