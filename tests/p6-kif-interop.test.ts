import assert from "node:assert/strict";
import { test } from "node:test";
import { Record as KifuRecord, exportKIF } from "tsshogi";
import { decodeKifu, exportOriginalKifu, importKifu } from "../src/kif";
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
  const decoded = decodeKifu(legacy.buffer);
  assert.equal(decoded, "#KIF version=2.0 encoding=Shift_JIS\n" + externalRecord);
  const utf8 = new TextEncoder().encode("\uFEFF" + externalRecord);
  assert.equal(decodeKifu(utf8.buffer), externalRecord);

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
