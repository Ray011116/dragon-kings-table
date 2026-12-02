import assert from "node:assert/strict";
import { test } from "node:test";
import { Record as KifuRecord, exportKIF } from "tsshogi";
import { commitMove, createGame, endGame, findLegalMove, positionOf } from "../src/game";
import { decodeRecord, exportOriginalCsa, exportOriginalKifu, importCsa, importKifu, importRecord } from "../src/record-io";
import { Replay } from "../src/replay";
import { BLACK, InitialPositionSFEN, readPosition } from "../src/shogi";

const externalRecord = `表題：研究対局
先手：山田
後手：佐藤
手合割：平手
   1 ７六歩(77)   ( 0:07/00:00:07)
   2 ３四歩(33)
   3 投了
まで2手で後手の勝ち`;

test("KIF import keeps names, per-move time and the recorded winner", () => {
  const replay = new Replay(importKifu(externalRecord), true);
  assert.equal(replay.record.initial, InitialPositionSFEN.STANDARD);
  assert.deepEqual(replay.record.moves.map(ply => [ply.usi, ply.elapsedMs]), [["7g7f", 7000], ["3c3d", undefined]]);
  assert.equal(replay.index, 2);
  assert(!("rulesVersion" in replay.record));
  assert.equal(replay.record.blackName, "山田");
  assert.equal(replay.record.whiteName, "佐藤");
  assert.equal(replay.record.outcome, "后手胜 · 认输");
  assert.equal(importKifu(externalRecord.split("\n").slice(0, -1).join("\n")).outcome, "后手胜 · 认输");
});

test("Shift-JIS and UTF-8 KIF decode to the same game, and copy writes a UTF-8 header", () => {
  // The same synthetic game encoded as Windows Shift-JIS, with a legacy encoding header.
  const legacy = Uint8Array.from(Buffer.from(
    "I0tJRiB2ZXJzaW9uPTIuMCBlbmNvZGluZz1TaGlmdF9KSVMKlVyR6IFGjKSLhpHOi8cKkOaO6IFGjlKTYwqM447ogUaNspOhCo7ojYeKhIFGlb2O6AogICAxIIJWmFqV4Cg3NykgICAoIDA6MDcvMDA6MDA6MDcpCiAgIDIgglKObJXgKDMzKQogICAzIJOKl7kKgtyCxTKO6ILFjOOO6ILMj5+Cvw==", "base64"));
  const decoded = decodeRecord(legacy.buffer);
  assert.equal(decoded, "#KIF version=2.0 encoding=Shift_JIS\n" + externalRecord);
  const utf8 = new TextEncoder().encode("\uFEFF" + externalRecord);
  assert.equal(decodeRecord(utf8.buffer), externalRecord);

  const replay = new Replay(importKifu(decoded));
  replay.startVariation();
  assert(replay.play("2g2f"));
  const copied = exportOriginalKifu(replay);
  assert.equal(copied, "#KIF version=2.0 encoding=UTF-8\r\n" + externalRecord.replaceAll("\n", "\r\n") + "\r\n");
});

test("KIF import uses a nonstandard starting board and handles an unfinished record without inventing a winner", () => {
  const start = readPosition(InitialPositionSFEN.HANDICAP_ROOK);
  const source = new KifuRecord(start);
  const imported = importKifu(exportKIF(source));
  assert.equal(imported.initial, start.sfen);
  assert.equal(imported.bottom, BLACK);
  assert.equal(imported.outcome, "棋谱未注明结果");
  assert.throws(() => importKifu("手合割：三枚落ち"), /需要完整的起始局面图/);
});

test("KIF re-export preserves source comments and variations while replaying the main line", () => {
  const body = externalRecord + "\n\n変化：2手\n   2 ８四歩(83)\n*変化のコメント";
  const replay = new Replay(importKifu(body), true);
  assert.deepEqual(replay.record.moves.map(move => move.usi), ["7g7f", "3c3d"]);
  assert(exportOriginalKifu(replay).endsWith(body.replaceAll("\n", "\r\n") + "\r\n"));
});

test("KIF import rejects invalid text, missing move numbers and illegal play", () => {
  assert.throws(() => importKifu("https://example.test/not-a-record"), /未找到 KIF/);
  assert.throws(() => importKifu(externalRecord.replace("2 ３四", "4 ３四")), /第 2 手的编号/);
  assert.throws(() => new Replay(importKifu("手合割：平手\n1 ７五歩(77)")), /第 1 手无法重放/);
  assert.throws(() => importKifu("手合割：平手\n1 ７六歩"), /第 1 手无法读取/);
});

test("CSA imports compact V2 records and converts dates and recorded clocks to V3", () => {
  const source = [
    "V2.2", "N+山田", "N-佐藤", "$START_TIME:2026/12/02 16:10:32", "$TIME_LIMIT:00:10+30",
    "PI,+,+7776FU,T1,-3334FU", "%TORYO", "$END_TIME:2026/12/02 16:11:35",
  ].join("\r\n");
  const replay = new Replay(importRecord(source), true);
  assert.equal(replay.index, 2);
  assert.deepEqual(replay.record.moves.map(move => [move.usi, move.elapsedMs]), [["7g7f", 1000], ["3c3d", undefined]]);
  assert(!("rulesVersion" in replay.record));
  assert.equal(replay.record.outcome, "后手胜 · 认输");
  const output = exportOriginalCsa(replay);
  assert.match(output, /^'CSA encoding=UTF-8\r\nV3\.0\r\n/u);
  assert.match(output, /^N-佐藤\r\n\$START_TIME:/mu);
  assert.match(output, /\$START_TIME:2026\/12\/02 16:10:32\r\n\$END_TIME:2026\/12\/02 16:11:35\r\n/u);
  assert.match(output, /\$TIME:600\+30\+0/u);
  assert.match(output, /\+7776FU\r\nT1\r\n-3334FU\r\n%TORYO/u);
  assert.deepEqual(importCsa(output).moves, replay.record.moves);
});

test("exporting the local main line keeps CSA milliseconds and prepares Japanese-compatible KIF", () => {
  const game = createGame({ mode: "local", human: BLACK, level: "normal", timed: true }, InitialPositionSFEN.HANDICAP_ROOK);
  const start = positionOf(game);
  const moved = commitMove(game, start, findLegalMove(start, "3c3d")!, 628_765)!;
  const replay = new Replay(endGame(moved, { reason: "timeout", winner: start.color }, 0));
  const csa = exportOriginalCsa(replay);
  assert.match(csa, /-3334FU\r\nT1\.235\r\n%TIME_UP\r\n/u);
  const imported = new Replay(importCsa(csa), true);
  assert.equal(imported.record.initial, start.sfen);
  assert.deepEqual(imported.record.moves, moved.moves);
  assert.equal(importCsa(csa).outcome, "后手胜 · 超时");
  const legacyCsa = exportOriginalCsa(replay, "2.2");
  assert.match(legacyCsa, /^V2\.2\r\nN\+先手\r\nN-後手\r\n/u);
  assert.match(legacyCsa, /\$TIME_LIMIT:00:10\+30\r\n/u);
  assert.match(legacyCsa, /-3334FU\r\nT1\r\n%TIME_UP\r\n/u);
  assert.equal(importCsa(legacyCsa).moves[0]?.elapsedMs, 1000);
  const kif = exportOriginalKifu(replay, "kif");
  assert.match(kif, /^#KIF version=2\.0 encoding=Shift_JIS\r\n/u);
  assert.match(kif, /備考：後手勝ち \(切れ負け\)/u);
});

test("CSA refuses multiple games and malformed or illegal moves without truncating the replay", () => {
  const record = "V2.2\nPI\n+\n+7776FU\n%CHUDAN";
  assert.throws(() => importRecord(record + "\n/\n" + record), /多局棋谱/u);
  assert.throws(() => importRecord("V2.2\nPI\n+\n+7776F\n"), /第 1 手/u);
  assert.throws(() => new Replay(importRecord("V3.0\nPI\n+\n+7775FU")), /第 1 手无法重放/u);
  assert.throws(() => importRecord("V3.0\nPI\n+\n+7776FU,T1.1235"), /用时数据无效/u);
});
