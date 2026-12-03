import assert from "node:assert/strict";
import { test } from "node:test";
import { describeRecord, replayRecord } from "../src/variants/go/record";
import { applyAction, black, createGame, restoreGame, saveGame, score, white, type Action } from "../src/variants/go/rules";
import { importRecord } from "../src/variants/go/sgf";

const pass: Action = { type: "pass" };
const move = (point: number): Action => ({ type: "play", point });
const mark = (point: number): Action => ({ type: "mark", point });
const confirm = (color: 1 | 2): Action => ({ type: "confirm", color });

test("Go replay matches live state at every operation, including review, resumption and final scoring", () => {
  const live = createGame(9);
  const actions: Action[] = [
    move(2), move(0), move(9), move(1), move(10), move(80), pass, pass, mark(80),
    confirm(black), mark(80), confirm(white), { type: "resume" },
    move(79), pass, pass, mark(80), confirm(black), confirm(white),
  ];
  const states = [structuredClone(live)];
  for (const action of actions) {
    assert.equal(applyAction(live, action), null);
    states.push(structuredClone(live));
  }
  const raw = saveGame(live);
  const replay = replayRecord(raw);
  for (const [step, state] of states.entries()) {
    assert.deepEqual(replay.seek(step), state, `operation ${step}`);
  }
  for (const step of [9, 0, replay.length]) {
    assert.deepEqual(replay.seek(step), states[step], `operation ${step}`);
  }
  assert.deepEqual(score(replay.seek(replay.length)), score(live));
  assert.equal(raw, saveGame(live));
  assert.deepEqual(describeRecord(raw), { title: "围棋 · 9 路", moves: 11, result: "黑方胜 36.75 子", finished: true });
});

test("Go replay validates saves, reports a one-sided confirmation and distinguishes resignation", () => {
  assert.throws(() => describeRecord('{"version":1,"size":9,"actions":[{"type":"mark","point":1}]}'), /棋谱无效/);
  assert.throws(() => replayRecord("invalid"), /棋谱无效/);
  const live = createGame(19);
  assert.equal(applyAction(live, move(0)), null);
  assert.equal(applyAction(live, { type: "resign" }), null);
  const replay = replayRecord(saveGame(live));
  assert.equal(replay.seek(1).phase, "play");
  assert.equal(replay.seek(2).phase, "resigned");
  assert.throws(() => replay.seek(-1), /复盘位置/);
  assert.throws(() => replay.seek(3), /复盘位置/);
  assert.deepEqual(describeRecord(saveGame(live)), { title: "围棋 · 19 路", moves: 1, result: "黑方胜（白方认输）", finished: true });
  const review = createGame(13);
  for (const action of [pass, pass, confirm(white)]) assert.equal(applyAction(review, action), null);
  assert.deepEqual(describeRecord(saveGame(review)), { title: "围棋 · 13 路", moves: 2, result: "待确认死子", finished: false });
  assert.deepEqual(replayRecord(saveGame(review)).seek(3).confirmed, new Set([white]));
});

test("SGF imports one main line, top-left coordinates, escaping and both forms of pass", () => {
  const raw = importRecord(String.raw`(;FF[4]GM[1]SZ[9]RU[Chinese]KM[7.50]C[escaped \] and (;ZZ[x\]) ]
    ;B[ai];W[ia](;B[];W[tt])(;B[ee]))`);
  const state = restoreGame(raw)!;
  assert.equal(state.size, 9);
  assert.equal(state.board[72], black);
  assert.equal(state.board[8], white);
  assert.equal(state.board[40], 0);
  assert.equal(state.moves, 4);
  assert.equal(state.phase, "review");
  assert.deepEqual(state.actions, [move(72), move(8), pass, pass]);
  assert.equal(describeRecord(raw).finished, false);
  assert.deepEqual(restoreGame(importRecord("(;FF[4]SZ[13];B[mm])"))!.actions, [move(168)]);
  assert.deepEqual(restoreGame(importRecord("(;FF[4];B[ss])"))!.actions, [move(360)]);
});

test("SGF accepts a resignation only when the recorded losing side can resign", () => {
  assert.equal(describeRecord(importRecord("(;FF[4]SZ[9]RE[B+Resign];B[aa])")).result, "黑方胜（白方认输）");
  assert.throws(() => importRecord("(;FF[4]SZ[9]RE[W+R];B[aa])"), /当前行棋方/);
  assert.throws(() => importRecord("(;FF[4]RE[W+R];B[];W[])"), /当前行棋方/);
});

test("SGF refuses incompatible metadata or an unrepresentable result", () => {
  const cases: [string, RegExp][] = [
    ["(;FF[3];B[aa])", /FF\[4\]/], ["(;GM[2];B[aa])", /GM\[1\]/],
    ["(;SZ[9:13];B[aa])", /方形/], ["(;SZ[11];B[aa])", /方形/],
    ["(;RU[Japanese];B[aa])", /RU/], ["(;KM[6.5];B[aa])", /贴目/],
    ["(;HA[2]AB[aa][bb];W[ee])", /让子/], ["(;AB[aa];B[ee])", /摆子/],
    ["(;PL[W];W[ee])", /行棋方/], ["(;RE[W+3.5];B[aa])", /数子/],
    ["(;SZ[9];B[aa];KM[0]W[bb])", /根节点/], ["(;SZ[9];B[aa];TB[aa])", /领地标记/],
  ];
  for (const [sgf, error] of cases) assert.throws(() => importRecord(sgf), error, sgf);
});

test("SGF refuses syntax errors, nonalternation, illegal placements, ko and play after review", () => {
  const cases: [string, RegExp][] = [
    ["(;B[aa])(;B[bb])", /一次只支持一局/], ["(;C[unterminated)", /方括号/],
    ["(;B[aa](;W[bb]);W[cc])", /分支之后/], ["(;B[aa]B[bb])", /重复/],
    ["(;B[aa][bb])", /一个值/], ["(;B[aa]W[bb])", /只能有一着/],
    ["(;SZ[9];W[aa])", /黑先交替/], ["(;SZ[9];B[aa];B[bb])", /节点.*白方/],
    ["(;SZ[9];B[jj])", /超出/], ["(;B[aa];W[aa])", /已有棋子/],
    ["(;SZ[9];B[ab];W[ii];B[ba];W[aa])", /自杀/],
    ["(;SZ[9];B[bc];W[cc];B[cb];W[bd];B[dc];W[dd];B[ii];W[ce];B[cd];W[cc])", /违反劫/],
    ["(;B[];W[];B[aa])", /不能落子/], ["(;B[aa];W[bb]KO[])", /强制劫/],
  ];
  for (const [sgf, error] of cases) assert.throws(() => importRecord(sgf), error, sgf);
});
