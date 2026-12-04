import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseBasicMove, playBasic, selectGoCpu } from "../src/variants/go/basic-cpu";
import { advanceCpuMatch, createCpuOpponent, createKataGoPlayer, goCpuStorageKey, hasUnfinishedCpu, isCpuTurn, kataGoCpuVisits, newCpuMatch, restoreCpuMatch, saveCpuMatch, undoCpuMatch, type CpuMatch } from "../src/variants/go/cpu";
import { applyAction, black, saveGame, score, sizes, white, type Action } from "../src/variants/go/rules";

const frame = (match: CpuMatch, moves: string[]) => ({
  isDuringSearch: false, turnNumber: match.game.moves,
  rootInfo: { currentPlayer: match.game.turn === black ? "B" : "W", scoreLead: 0, winrate: 0.5, visits: kataGoCpuVisits[match.difficulty] },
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

test("Go CPU migrates v1, round-trips all setup options, and rejects invalid settings", () => {
  const old = advanceCpuMatch(newCpuMatch(white), { type: "play", point: 80 });
  const v1 = (match: CpuMatch) => JSON.stringify({
    version: 1, id: match.id, human: match.human, game: saveGame(match.game),
  });
  assert.deepEqual(restoreCpuMatch(v1(old)), old);
  assert.equal(restoreCpuMatch(v1(newCpuMatch(white, 13))), null);
  for (const size of sizes) {
    for (const human of [black, white] as const) {
      for (const difficulty of ["beginner", "standard"] as const) {
        const match = advanceCpuMatch(newCpuMatch(human, size, difficulty), { type: "play", point: size ** 2 - 1 });
        assert.deepEqual(restoreCpuMatch(saveCpuMatch(match)), match);
        assert.equal(isCpuTurn(match), human === black);
        const finish = advanceCpuMatch(match, { type: "pass" }, { type: "pass" },
          { type: "confirm", color: black }, { type: "confirm", color: white });
        assert.equal(score(finish.game).blackTotal, size ** 2 - 3.75);
        assert.equal(score(finish.game).whiteTotal, 3.75);
      }
    }
  }
  assert.equal(restoreCpuMatch(saveCpuMatch(old).replace('"standard"', '"unknown"')), null);
});

test("Go CPU difficulty selects after legality filtering and never substitutes a lower-ranked pass", async () => {
  for (const [size, edge] of [[9, "J1"], [13, "N1"], [19, "T1"]] as const) {
    const match = advanceCpuMatch(newCpuMatch(black, size, "beginner"), { type: "play", point: 0 });
    const controller = new AbortController();
    const player = createKataGoPlayer({
      search: async input => {
        assert.deepEqual(input, { requestId: "difficulty", size, moves: ["A" + size], cpuDifficulty: "beginner" });
        return frame(match, ["A" + size, "pass", edge, "B1", "C1"]);
      },
      cancel: async () => {},
    });
    // An engine-recommended pass still takes priority at either difficulty.
    assert.deepEqual(await player(match.game, "difficulty", controller.signal, "beginner"), { type: "pass" });
    let current = match;
    const opponent = createCpuOpponent({
      match: () => current,
      player: createKataGoPlayer({
        search: async () => frame(match, ["A" + size, edge, "pass", "B1", "C1"]),
        cancel: async () => {},
      }),
      commit: next => { current = next; },
      changed: () => {},
    });
    await opponent.play();
    assert.equal(current.game.board[size * (size - 1) + 2], white);
    assert.equal(current.game.passes, 0);
    assert.notDeepEqual(chooseBasicMove(match.game, "standard"), chooseBasicMove(match.game, "beginner"));
    assert.equal(advanceCpuMatch(match, chooseBasicMove(match.game, "beginner")).game.moves, 2);
  }
});

test("Go CPU dispatches the saved difficulty for v2 on every size and standard for a v1 game", async () => {
  const legacy = newCpuMatch(white);
  const saved = [
    JSON.stringify({ version: 1, id: legacy.id, human: legacy.human, game: saveGame(legacy.game) }),
    ...sizes.flatMap(size => (["beginner", "standard"] as const).map(difficulty =>
      saveCpuMatch(newCpuMatch(white, size, difficulty)))),
  ];
  const modes: string[] = [];
  for (const raw of saved) {
    let match = restoreCpuMatch(raw)!;
    const opponent = createCpuOpponent({
      match: () => match,
      player: createKataGoPlayer({
        search: async ({ size, moves, cpuDifficulty }) => {
          assert.equal(size, match.game.size);
          assert.deepEqual(moves, []);
          modes.push(cpuDifficulty);
          return frame(match, ["D4", "C3", "E5"]);
        },
        cancel: async () => {},
      }),
      commit: next => { match = next; },
      changed: () => {},
    });
    await opponent.play();
    assert.equal(match.game.moves, 1);
    assert.equal(match.game.turn, white);
  }
  assert.deepEqual(modes, ["standard", "beginner", "standard", "beginner", "standard", "beginner", "standard"]);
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

test("Go CPU undo removes one turn, cancels a pending reply, and persists pause after undoing a CPU turn", async () => {
  let match = advanceCpuMatch(newCpuMatch(black, 19, "beginner"), { type: "play", point: 360 });
  const original = match;
  const queue: ((result: unknown) => void)[] = [];
  const cancelled: string[] = [];
  let id = 0;
  const ai = createCpuOpponent({
    match: () => match,
    player: createKataGoPlayer({
      search: () => new Promise(resolve => queue.push(resolve)),
      cancel: async requestId => { cancelled.push(requestId); },
    }),
    commit: next => { match = next; },
    changed: () => {},
    nextId: () => "undo-" + ++id,
  });
  const late = ai.play();
  match = undoCpuMatch(match)!;
  ai.reset();
  queue[0]!(frame(original, ["A19"]));
  await late;
  assert.deepEqual(cancelled, ["undo-1"]);
  assert.equal(match.game.moves, 0);
  assert.equal(match.paused, false);

  match = undoCpuMatch(advanceCpuMatch(original, { type: "play", point: 0 }))!;
  assert.equal(match.paused, true);
  assert.deepEqual(match.game, original.game);
  match = restoreCpuMatch(saveCpuMatch(match))!;
  assert.equal(match.paused, true);
  assert.equal(match.id, original.id);
  assert.equal(match.difficulty, original.difficulty);
  await ai.play();
  assert.equal(queue.length, 1);
  match = { ...match, paused: false };
  const resumed = ai.play();
  queue[1]!(frame(match, ["B19"]));
  await resumed;
  assert.equal(match.game.moves, 2);
  assert.equal(match.game.board[1], white);
});

test("Go CPU pause is optional for old v2 saves and only valid on a CPU turn", () => {
  const match = newCpuMatch(black, 13);
  const withoutPause = JSON.parse(saveCpuMatch(match));
  delete withoutPause.paused;
  assert.deepEqual(restoreCpuMatch(JSON.stringify(withoutPause)), match);
  assert.equal(restoreCpuMatch(JSON.stringify({ ...withoutPause, paused: true })), null);
  assert.equal(restoreCpuMatch(JSON.stringify({ ...withoutPause, paused: "true" })), null);
  const scored = advanceCpuMatch(match, { type: "pass" }, { type: "pass" },
    { type: "confirm", color: black }, { type: "confirm", color: white });
  const undone = undoCpuMatch(scored)!;
  assert.equal(undone.game.passes, 1);
  assert.equal(undone.paused, true);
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
