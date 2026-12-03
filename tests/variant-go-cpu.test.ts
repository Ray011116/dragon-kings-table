import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseBasicMove, playBasic, selectGoCpu } from "../src/variants/go/basic-cpu";
import { advanceCpuMatch, createCpuOpponent, createKataGoPlayer, goCpuStorageKey, hasUnfinishedCpu, isCpuTurn, newCpuMatch, restoreCpuMatch, saveCpuMatch, type CpuMatch } from "../src/variants/go/cpu";
import { applyAction, black, white, type Action } from "../src/variants/go/rules";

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
    player: createKataGoPlayer({
      search: async ({ moves }) => {
        searches++;
        assert.deepEqual(moves, ["A9"]);
        return frame(match, ["A9", "J1"]);
      },
      cancel: async () => {},
    }),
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
    player: createKataGoPlayer({
      search: () => new Promise(resolve => queue.push(resolve)),
      cancel: async requestId => { cancelled.push(requestId); },
    }),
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
    player: createKataGoPlayer({
      search: async ({ moves }) => {
        assert.deepEqual(moves, ["pass"]);
        if (++attempts === 1) throw new Error("缺少引擎");
        return frame(match, ["pass"]);
      },
      cancel: async () => {},
    }),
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

test("Go CPU uses the local player for Android and keeps KataGo elsewhere", () => {
  assert.equal(selectGoCpu(true, ""), "basic");
  assert.equal(selectGoCpu(false, "Mozilla/5.0 (Linux; Android 14; Mobile)"), "basic");
  assert.equal(selectGoCpu(false, "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), "katago");
});

test("Go basic chooses deterministic legal points, captures even after a pass, and observes ko", () => {
  const move = (point: number): Action => ({ type: "play", point });
  const initial = newCpuMatch(white);
  const opening = chooseBasicMove(initial.game);
  assert.equal(opening.type, "play");
  assert.deepEqual(chooseBasicMove(initial.game), opening);
  assert.equal(initial.game.moves, 0);

  const tactical = advanceCpuMatch(initial, ...[1, 0, 80].map(move), { type: "pass" });
  const tacticalBefore = saveCpuMatch(tactical);
  assert.deepEqual(chooseBasicMove(tactical.game), move(9));
  assert.equal(saveCpuMatch(tactical), tacticalBefore);
  assert.equal(advanceCpuMatch(tactical, move(9)).game.captured[black], 1);

  const ko = advanceCpuMatch(initial, ...[19, 20, 11, 28, 21, 30, 80, 38, 29].map(move));
  assert.match(applyAction(ko.game, move(20)) ?? "", /劫/);
  const reply = chooseBasicMove(ko.game);
  assert.notDeepEqual(reply, move(20));
  assert.equal(advanceCpuMatch(ko, reply).game.moves, ko.game.moves + 1);
});

test("Go basic can be cancelled, and a non-tactical pass enters local review", async () => {
  const initial = newCpuMatch(black);
  const waiting = advanceCpuMatch(initial, { type: "pass" });
  const cancelled = new AbortController();
  const pending = playBasic(waiting.game, "cancelled", cancelled.signal);
  cancelled.abort();
  await assert.rejects(pending, { name: "AbortError" });
  const action = await playBasic(waiting.game, "fresh", new AbortController().signal);
  assert.deepEqual(action, { type: "pass" });
  assert.equal(advanceCpuMatch(waiting, action).game.phase, "review");
});

test("Go CPU continuation checks only the isolated unfinished slot", () => {
  const source = newCpuMatch(white);
  const review = advanceCpuMatch(source, { type: "pass" }, { type: "pass" });
  const finished = advanceCpuMatch(review, { type: "confirm", color: black }, { type: "confirm", color: white });
  const check = (raw: string | null) => hasUnfinishedCpu({ getItem: key => {
    assert.equal(key, goCpuStorageKey);
    return raw;
  } });
  assert.equal(check(null), false);
  assert.equal(check("{"), false);
  assert.equal(check(saveCpuMatch(source)), true);
  assert.equal(check(saveCpuMatch(review)), true);
  assert.equal(check(saveCpuMatch(finished)), false);
  assert.equal(hasUnfinishedCpu({ getItem: () => { throw new Error("unavailable"); } }), false);
});
