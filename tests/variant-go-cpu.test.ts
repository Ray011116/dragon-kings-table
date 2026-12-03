import assert from "node:assert/strict";
import { test } from "node:test";
import { advanceCpuMatch, createCpuOpponent, isCpuTurn, newCpuMatch, restoreCpuMatch, saveCpuMatch, type CpuMatch } from "../src/variants/go/cpu";
import { black, white } from "../src/variants/go/rules";

const frame = (match: CpuMatch, moves: string[]) => ({
  isDuringSearch: false, turnNumber: match.game.moves,
  rootInfo: { currentPlayer: match.game.turn === black ? "B" : "W", scoreLead: 0, winrate: 0.5, visits: 128 },
  moveInfos: moves.map((move, order) => ({ move, order, scoreLead: 0, winrate: 0.5, visits: 16 })),
});

test("Go CPU snapshots preserve seat, session, nine-line history and the pending side", () => {
  const base = newCpuMatch(black);
  const next = advanceCpuMatch(base, { type: "play", point: 0 });
  assert.equal(base.game.moves, 0);
  assert.deepEqual(restoreCpuMatch(saveCpuMatch(next)), next);
  assert.equal(isCpuTurn(next), true);
  assert.equal(isCpuTurn(newCpuMatch(white)), true);
  assert.equal(restoreCpuMatch(saveCpuMatch(next).replace('"human":1', '"human":0')), null);
  assert.equal(restoreCpuMatch("{"), null);
});

test("Go CPU uses one in-flight request and the first locally legal visited candidate", async () => {
  let match = advanceCpuMatch(newCpuMatch(black), { type: "play", point: 0 });
  let searches = 0;
  let commits = 0;
  const ai = createCpuOpponent({
    match: () => match,
    transport: {
      search: async ({ moves }) => {
        searches++;
        assert.deepEqual(moves, ["A9"]);
        return frame(match, ["A9", "J1"]);
      },
      cancel: async () => {},
    },
    commit: next => { commits++; match = next; },
    changed: () => {},
  });
  await Promise.all([ai.play(), ai.play()]);
  await ai.play();
  assert.equal(searches, 1);
  assert.equal(commits, 1);
  assert.equal(match.game.board[80], white);
  assert.equal(isCpuTurn(match), false);
});

test("Go CPU cancels an old session and refuses an asynchronous answer for another hand or turn", async () => {
  let match = newCpuMatch(white);
  const first = match;
  const queue: ((result: unknown) => void)[] = [];
  const cancelled: string[] = [];
  let id = 0;
  let commits = 0;
  const ai = createCpuOpponent({
    match: () => match,
    transport: {
      search: () => new Promise(resolve => queue.push(resolve)),
      cancel: async requestId => { cancelled.push(requestId); },
    },
    commit: next => { commits++; match = next; },
    changed: () => {},
    nextId: () => "go-cpu-" + ++id,
  });
  const old = ai.play();
  ai.reset();
  match = newCpuMatch(white);
  const fresh = ai.play();
  queue[0]!(frame(first, ["A9"]));
  await old;
  assert.equal(ai.state.status, "thinking");
  const requestPosition = match;
  match = advanceCpuMatch(match, { type: "play", point: 1 });
  queue[1]!(frame(requestPosition, ["A9"]));
  await fresh;
  assert.equal(commits, 0);
  assert.deepEqual(cancelled, ["go-cpu-1"]);
  assert.equal(match.game.board[1], black);
});

test("Go CPU error waits for retry, then a second pass reaches local scoring", async () => {
  let match = advanceCpuMatch(newCpuMatch(black), { type: "pass" });
  let attempts = 0;
  const ai = createCpuOpponent({
    match: () => match,
    transport: {
      search: async ({ moves }) => {
        assert.deepEqual(moves, ["pass"]);
        if (++attempts === 1) throw new Error("缺少引擎");
        return frame(match, ["pass"]);
      },
      cancel: async () => {},
    },
    commit: next => { match = next; },
    changed: () => {},
  });
  await ai.play();
  assert.deepEqual(ai.state, { status: "error", message: "缺少引擎" });
  await ai.play();
  assert.equal(attempts, 1);
  ai.reset();
  await ai.play();
  assert.equal(match.game.phase, "review");
  match = advanceCpuMatch(match, { type: "confirm", color: black }, { type: "confirm", color: white });
  assert.equal(match.game.phase, "scored");
  assert.equal(restoreCpuMatch(saveCpuMatch(match))?.game.phase, "scored");
});
