import assert from "node:assert/strict";
import { test } from "node:test";
import { describeRecord, formatIccsMainline, importLabel, importRecord, replayRecord } from "../src/variants/xiangqi/record";
import { restore } from "../src/variants/xiangqi/rules";

const shuffle = "b9c7 b0c2 c7b9 c2b0";
const repeat = "a3a4 " + [shuffle, shuffle, shuffle].join(" ");

test("ICCS standard start supports two-sided captures and Chinese notation", () => {
  assert.equal(importLabel, "ICCS 坐标步");
  const raw = importRecord("\uFEFF B2-B9\r\n a9b9 ");
  const replay = replayRecord(raw);
  assert.deepEqual(replay.history.map(ply => ply.text), ["炮八进七", "车1平2"]);
  assert.deepEqual(replay.positions.map(p => p.turn), ["red", "black", "red"]);
  assert.deepEqual(replay.positions.map(p => p.board.filter(Boolean).length), [32, 31, 30]);
  assert.deepEqual(replay.positions.map(p => p.board[1]?.kind), ["horse", "cannon", "chariot"]);
  assert.deepEqual(replay.positions.map(p => p.board[1]?.side), ["black", "red", "black"]);
  assert.deepEqual(replay.positions.at(-1), restore(raw)?.position);
  assert.deepEqual(describeRecord(raw), { title: "中国象棋", moves: 2, result: "未结束", finished: false });
});

test("initial and terminal frames with an identical board retain their different history", () => {
  const raw = importRecord(repeat);
  const replay = replayRecord(raw);
  assert.equal(replay.positions.length, 14);
  assert.deepEqual(replay.positions[1], replay.positions[9]);
  assert.deepEqual(replay.positions[1], replay.positions[13]);
  assert.equal(describeRecord(importRecord("a3a4 " + shuffle + " " + shuffle)).finished, false);
  assert.deepEqual(describeRecord(raw), { title: "中国象棋", moves: 13, result: "和棋 · 四次重复", finished: true });
  assert.deepEqual(replay.result, { reason: "repetition", winner: null });
});

test("exported ICCS contains only canonical coordinates and restores every frame and result", () => {
  for (const input of ["\uFEFF B2-B9\r\n a9b9  ", repeat]) {
    const raw = importRecord(input);
    const record = replayRecord(raw);
    const text = formatIccsMainline(record.history);
    assert.match(text, /^[a-i]\d[a-i]\d(?: [a-i]\d[a-i]\d)*$/);
    assert.equal(importRecord(text), raw);
    assert.deepEqual(replayRecord(importRecord(text)), record);
  }
  assert.equal(formatIccsMainline(replayRecord('{"version":1,"moves":[]}').history), "");
});

test("ICCS reports the first illegal or malformed ply, including moves after a terminal position", () => {
  assert.throws(() => importRecord(" 	"), /至少一手/);
  assert.throws(() => importRecord("a6a5"), /第 1 手.*红方.*合法着法/);
  assert.throws(() => importRecord("b2b9 b0c2"), /第 2 手.*黑方.*合法着法/);
  assert.throws(() => importRecord("b2b9 a9b9 j0i0"), /第 3 手的坐标格式无效/);
  assert.throws(() => importRecord(repeat + " a6a5"), /第 14 手无法导入.*第 13 手后已终局/);
});

test("ICCS accepts numbered mainline text with blank lines and semicolon comments", () => {
  const bare = "h2e2 b9c7 h0g2 h9g7 i0h0 i9h9";
  const numbered = "\uFEFF ; 标准开局\r\n1. H2-E2 B9-C7\r\n\r\n2.H0-G2; 红方跳马\r\n"
    + "\t2. ... H9-G7\n3. I0-H0 3...I9-H9 ; 到此为止\n";
  assert.equal(importRecord(numbered), importRecord(bare));
  assert.equal(importRecord("h2e2 1...b9c7 2.h0g2 h9g7 i0h0 i9h9"), importRecord(bare));
});

test("ICCS rejects misplaced numbering and other formats at the actual ply", () => {
  for (const token of ["3. b0c2", "2... b0c2", "02. b0c2", "2.. b0c2", "2. 2. b0c2"]) {
    assert.throws(() => importRecord("1. b2b9 a9b9 ; 起始两手\n\n" + token), /第 3 手的回合编号无效/);
  }
  for (const token of ["j0i0", '［FEN］', '[Format "ICCS"]', "(b0c2)", "{评注}", "1-0", "*", "$1", "马八进七", "b0c2!"]) {
    assert.throws(() => importRecord("1. b2b9 1...a9b9\n2. " + token), /第 3 手的坐标格式无效/);
  }
  assert.throws(() => importRecord("1. b2b9 \n1... b0c2"), /第 2 手.*黑方.*合法着法/);
  assert.throws(() => importRecord("1. b2b9 a9b9\n2. ; 无下一手"), /第 3 手.*缺少坐标着法/);
  assert.throws(() => importRecord("; 只有注释\n \r\n ; 还是注释"), /至少一手/);
});

test("ICCS numbered repetition ends on ply 13 and rejects a subsequent ply", () => {
  const numbered = "1. a3a4 b9c7\n2. b0c2 c7b9\n3. c2b0 b9c7\n4. b0c2 c7b9\n"
    + "5. c2b0 b9c7\n6. b0c2 c7b9\n7. c2b0 ; 四次重复\n; 主线结束";
  assert.equal(importRecord(numbered), importRecord(repeat));
  assert.throws(() => importRecord(numbered + "\n7... a6a5"), /第 14 手无法导入.*第 13 手后已终局/);
});

test("ICCS skips comments in a file at the library's 4 MiB input limit", () => {
  const moves = "1. B2-B9\n1... A9-B9\n";
  const extraLine = "; padding\n";
  const limit = 4 * 1024 * 1024;
  const lines = Math.floor((limit - moves.length - 1) / extraLine.length);
  const input = extraLine.repeat(lines) + moves + ";" + " ".repeat(limit - lines * extraLine.length - moves.length - 1);
  assert.equal(Buffer.byteLength(input), limit);
  assert.equal(importRecord(input), importRecord("b2b9 a9b9"));
});

test("archive opening validates the raw version, move sequence and terminal boundary", () => {
  const raw = '{"version":1,"moves":[]}';
  assert.deepEqual(describeRecord(raw), { title: "中国象棋", moves: 0, result: "未结束", finished: false });
  assert.equal(replayRecord(raw).positions.length, 1);
  for (const value of ["}", '{"version":2,"moves":[]}', '{"version":1,"moves":[[0,1]]}']) {
    assert.throws(() => describeRecord(value), /棋谱无效/);
    assert.throws(() => replayRecord(value), /棋谱无效/);
  }
  const overrun = JSON.parse(importRecord(repeat));
  overrun.moves.push([27, 36]);
  assert.throws(() => describeRecord(JSON.stringify(overrun)), /棋谱无效/);
});
