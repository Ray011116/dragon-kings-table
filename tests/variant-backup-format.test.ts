import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureSave } from "../scripts/analysis/mahjong/fixture";
import { prepareTableBackup, type BackupRow, type TableBackup } from "../src/variants/backup-format";
import { tables, type TableId } from "../src/variants/catalog";
import { ChessMatch } from "../src/variants/chess/game";
import { importRecord as importPgn } from "../src/variants/chess/record";
import { applyAction, createGame, saveGame } from "../src/variants/go/rules";
import { importRecord as importIccs } from "../src/variants/xiangqi/record";
import { Round } from "../src/variants/mahjong/round";

const createdAt = 1_800_000_000;
const empty: TableBackup = { kind: "dragon-kings-table/variant-backup", version: 1, createdAt, records: [], slots: [] };
const encode = (changes: Partial<TableBackup> = {}) => JSON.stringify({ ...empty, ...changes });

function samples(): Record<TableId, string> {
  const chess = new ChessMatch();
  for (const move of ["f2f3", "e7e5", "g2g4", "d8h4"]) assert.ok(chess.play(move));
  const go = createGame(9);
  for (const error of [applyAction(go, { type: "play", point: 40 }), applyAction(go, { type: "resign" })]) {
    assert.equal(error, null);
  }
  return { chess: chess.save(), go: saveGame(go), xiangqi: importIccs("b2b9 a9b9"), mahjong: fixtureSave() };
}

test("validates the empty envelope, exact fields, version and transitional shogi guidance", async () => {
  assert.deepEqual(await prepareTableBackup(encode()), { archive: empty, records: [] });
  for (const text of ["nope", "{", "null", "[]", "{}", encode({ version: 2 as 1 }), encode({ records: null! }),
    encode({ slots: {} as [] }), JSON.stringify({ ...empty, info: {} })]) {
    await assert.rejects(prepareTableBackup(text), /JSON|备份格式/);
  }
  await assert.rejects(prepareTableBackup(JSON.stringify({ format: "dragon-kings-table.archive", version: 5 })),
    /将棋跨设备备份.*选择档案导入/);
});

test("recomputes each table summary from an authentic snapshot through Node-safe readers", async () => {
  const sample = samples();
  const entries = (Object.entries(sample) as [TableId, string][]).map(([variant, snapshot], savedAt): BackupRow => ({ variant, snapshot, savedAt }));
  const result = await prepareTableBackup(encode({ records: entries }));
  assert.deepEqual(result.archive.records, entries);
  assert.deepEqual(result.records.map(row => row.snapshot), entries.map(row => row.snapshot));
  assert.deepEqual(result.records.map(row => row.info), [
    { title: "国际象棋", moves: 4, result: "黑方胜", finished: true },
    { title: "围棋 · 9 路", moves: 1, result: "黑方胜（白方认输）", finished: true },
    { title: "中国象棋", moves: 2, result: "未结束", finished: false },
    { title: "东一局", moves: 3, result: "未结算", finished: false },
  ]);
  await assert.rejects(prepareTableBackup(encode({ records: [{ ...entries[0]!, info: { finished: false } } as BackupRow] })),
    /第 1 项（国际象棋）.*字段/);
});

test("all four slot formats get library copies and the exact raw chess cursor is retained", async () => {
  const sample = samples();
  const chess = ChessMatch.load(sample.chess);
  assert.ok(chess.seek(1));
  const chessSlot = " \r\n " + chess.save() + "\t";
  const slots = (Object.entries({ ...sample, chess: chessSlot }) as [TableId, string][])
    .map(([variant, snapshot]) => ({ variant, snapshot }));
  const { archive, records } = await prepareTableBackup(encode({ slots }));
  assert.deepEqual(archive.slots, slots);
  assert.deepEqual(archive.records, []);
  for (const record of records) {
    assert.equal(record.snapshot, sample[record.variant]);
    assert.equal(record.savedAt, createdAt);
  }
  assert.equal(JSON.parse(archive.slots[0]!.snapshot).cursor, 1);
  assert.equal(JSON.parse(records[0]!.snapshot).cursor, 4);
  assert.equal(records.length, 4);
});

test("canonical archive and slot matches collapse while archived dates take precedence", async () => {
  const sample = samples();
  const chess = ChessMatch.load(sample.chess);
  chess.seek(2);
  const go = JSON.stringify(JSON.parse(sample.go), null, 2);
  const records: BackupRow[] = [
    { variant: "chess", savedAt: 30, snapshot: chess.save() },
    { variant: "go", savedAt: 3, snapshot: go },
    { variant: "chess", savedAt: 10, snapshot: sample.chess },
  ];
  const prepared = await prepareTableBackup(encode({
    records, slots: [{ variant: "chess", snapshot: chess.save() }, { variant: "go", snapshot: sample.go }],
  }));
  assert.deepEqual(prepared.records.map(({ variant, savedAt, snapshot }) => ({ variant, savedAt, snapshot })), [
    { variant: "chess", savedAt: 10, snapshot: sample.chess },
    { variant: "go", savedAt: 3, snapshot: sample.go },
  ]);
});

test("PGN v2 archives coexist with v1 live saves and cannot be used as a live slot", async () => {
  const v2 = importPgn('[Event "练习😀"]\n[White "甲"]\n[Black "乙"]\n\n1. f3 e5 2. g4 Qh4# 0-1');
  const chess = samples().chess;
  const result = await prepareTableBackup(encode({
    records: [{ variant: "chess", savedAt: 42, snapshot: v2 }],
    slots: [{ variant: "chess", snapshot: chess }],
  }));
  assert.equal(result.records.length, 2);
  assert.equal(result.records[0]?.snapshot, v2);
  assert.equal(result.records[0]?.info.title, "甲 对 乙");
  assert.equal(result.records[1]?.snapshot, chess);
  await assert.rejects(prepareTableBackup(encode({ slots: [{ variant: "chess", snapshot: v2 }] })),
    /续局槽位第 1 项（国际象棋）.*v1/);
});

test("a mahjong match snapshot is valid in both the library and the backup slot", async () => {
  const snapshot = new Round(undefined, "south").serialize();
  const { archive, records } = await prepareTableBackup(encode({
    records: [{ variant: "mahjong", snapshot: fixtureSave(), savedAt: 42 }],
    slots: [{ variant: "mahjong", snapshot }],
  }));
  assert.equal(archive.slots[0]?.snapshot, snapshot);
  assert.equal(records.find(row => row.snapshot === snapshot)?.info.title, "南风局（半庄）");
});

test("a mahjong v3 starting seat survives backup validation in records and live slots", async () => {
  const snapshot = new Round(undefined, "south", 3).serialize();
  const { archive, records } = await prepareTableBackup(encode({
    records: [{ variant: "mahjong", snapshot, savedAt: 42 }],
    slots: [{ variant: "mahjong", snapshot }],
  }));
  assert.equal(archive.slots[0]?.snapshot, snapshot);
  assert.equal(records[0]?.snapshot, snapshot);
  assert.equal(Round.restore(archive.slots[0]!.snapshot)!.humanSeat, 3);
});

test("checks the shape and legality of both lists and reports the corrupt table and index", async () => {
  const sample = samples();
  const broken: Record<TableId, string> = {
    chess: JSON.stringify({ version: 1, moves: ["e2e5"], cursor: 1, decision: null }),
    go: JSON.stringify({ version: 1, size: 9, actions: [{ type: "play", point: 40 }, { type: "play", point: 40 }] }),
    xiangqi: JSON.stringify({ version: 1, moves: [[0, 1]] }),
    mahjong: JSON.stringify({ ...JSON.parse(sample.mahjong), turns: [["pass", "pass", "pass", "pass"]] }),
  };
  for (const variant of Object.keys(tables) as TableId[]) {
    const valid = { variant, savedAt: 1, snapshot: sample[variant] };
    const invalid = { ...valid, snapshot: broken[variant] };
    const other = variant === "chess" ? "go" : "chess";
    await assert.rejects(prepareTableBackup(encode({ records: [valid, invalid] })),
      new RegExp(`棋谱第 2 项（${tables[variant].title}）无法还原`));
    await assert.rejects(prepareTableBackup(encode({
      records: [valid], slots: [{ variant: other, snapshot: sample[other] }, { variant, snapshot: invalid.snapshot }],
    })), new RegExp(`续局槽位第 2 项（${tables[variant].title}）无法还原`));
  }
  await assert.rejects(prepareTableBackup(encode({ records: [{ variant: "go", savedAt: 3, snapshot: "{" }] })),
    /棋谱第 1 项（围棋）.*JSON/);
});

test("rejects unknown tables and same-version saves from another game, including empty chess as xiangqi", async () => {
  const sample = { ...samples(), chess: new ChessMatch().save() };
  for (const from of Object.keys(tables) as TableId[]) {
    for (const to of Object.keys(tables) as TableId[]) {
      if (from === to) continue;
      await assert.rejects(prepareTableBackup(encode({
        records: [{ variant: to, savedAt: 0, snapshot: sample[from] }],
      })), new RegExp(`棋谱第 1 项（${tables[to].title}）无法还原`));
    }
  }
  await assert.rejects(prepareTableBackup(encode({
    slots: [{ variant: "constructor" as TableId, snapshot: sample.go }],
  })), /续局槽位第 1 项（未知玩法）/);
  await assert.rejects(prepareTableBackup(encode({
    slots: [{ variant: "go", snapshot: sample.go }, { variant: "go", snapshot: sample.go }],
  })), /续局槽位第 2 项（围棋）重复/);
});

test("accepts non-negative safe epoch seconds and rejects fractional, unsafe or non-numeric timestamps", async () => {
  const row: BackupRow = { variant: "go", savedAt: 0, snapshot: samples().go };
  const max = Number.MAX_SAFE_INTEGER;
  const edge = await prepareTableBackup(encode({ createdAt: max, records: [{ ...row, savedAt: max }] }));
  assert.equal(edge.records[0]?.savedAt, max);
  for (const invalid of [-1, 0.25, 2 ** 53, NaN, Infinity, "1", null]) {
    await assert.rejects(prepareTableBackup(encode({ createdAt: invalid as number })), /创建时间无效/);
    await assert.rejects(prepareTableBackup(encode({ records: [row, { ...row, savedAt: invalid as number }] })),
      /棋谱第 2 项（围棋）.*保存时间无效/);
  }
});

test("enforces the exact 4 MiB snapshot limit as UTF-8, across records and live slots", async () => {
  const max = 4 * 1024 * 1024;
  const snapshot = new ChessMatch().save();
  const padded = snapshot.padEnd(max);
  const row: BackupRow = { variant: "chess", savedAt: 0, snapshot: padded };
  const complete = await prepareTableBackup(encode({ records: [row], slots: [{ variant: "chess", snapshot: padded }] }));
  assert.equal(complete.records[0]?.snapshot, snapshot);
  assert.equal(complete.archive.slots[0]?.snapshot, padded);
  await assert.rejects(prepareTableBackup(encode({ records: [{ ...row, snapshot: padded + " " }] })),
    /棋谱第 1 项（国际象棋）超过 4 MiB/);
  const abi = JSON.parse(importPgn("1. e4 *"));
  abi.tags.Event = "棋".repeat(Math.ceil(max / 3));
  await assert.rejects(prepareTableBackup(encode({ slots: [{ variant: "chess", snapshot: JSON.stringify(abi) }] })),
    /续局槽位第 1 项（国际象棋）超过 4 MiB/);
});

test("enforces the exact 32 MiB file limit and rejects an invalid nested Unicode escape", async () => {
  const max = 32 * 1024 * 1024;
  const padded = encode().padEnd(max);
  assert.deepEqual(await prepareTableBackup(padded), { archive: empty, records: [] });
  await assert.rejects(prepareTableBackup(padded + " "), /超过 32 MiB/);
  const manyBytes = "棋".repeat(Math.floor(max / 3) + 1);
  assert.ok(manyBytes.length < max);
  await assert.rejects(prepareTableBackup(manyBytes), /超过 32 MiB/);

  const v2 = JSON.parse(importPgn("1. e4 *"));
  v2.tags.Event = "\ud800";
  await assert.rejects(prepareTableBackup(encode({ records: [{ variant: "chess", savedAt: 0, snapshot: JSON.stringify(v2) }] })),
    /棋谱第 1 项（国际象棋）.*Unicode/);
});

test("rejects a file under 32 MiB when its four protection copies exceed the native compact rows budget", async () => {
  const size = (value: string) => Buffer.byteLength(value, "utf8");
  const variant = "chess";
  const base = JSON.parse(importPgn("1. e4 *"));
  const block = "棋".repeat(255);
  const row = (tags: Record<string, string>): BackupRow => ({ variant, savedAt: 0, snapshot: JSON.stringify({ ...base, tags }) });
  const rowSize = (tags: Record<string, string>) => size(JSON.stringify(row(tags)));
  const slotTime = Number.MAX_SAFE_INTEGER;
  const slots = (Object.entries(samples()) as [TableId, string][]).map(([variant, snapshot]) => ({ variant, snapshot }));

  function makeRow(index: number, bytes: number) {
    const tags: Record<string, string> = { AId: String(index), ZTailA: "X", ZTailB: "X" };
    const initial = rowSize(tags);
    const unit = rowSize({ ...tags, K00000: block }) - initial;
    const blocks = Math.floor((bytes - initial) / unit);
    for (let i = 0; i < blocks; i++) tags["K" + String(i).padStart(5, "0")] = block;
    const missing = bytes - initial - blocks * unit;
    const suffix = (parts: number) => "X" + "棋".repeat(Math.floor(parts / 3)) + "X".repeat(parts % 3);
    tags.ZTailA = suffix(Math.min(750, missing));
    tags.ZTailB = suffix(Math.max(0, missing - 750));
    assert.equal(rowSize(tags), bytes);
    return row(tags);
  }

  const max = 32 * 1024 * 1024;
  const chunk = 4 * 1024 * 1024;
  const fixed = size(encode({ createdAt: slotTime, slots }));
  const records = Array.from({ length: 7 }, (_, index) => makeRow(index, chunk));
  records.push(makeRow(7, max - 1 - fixed - 7 * (chunk + 1)));
  const text = encode({ createdAt: slotTime, records, slots });
  assert.equal(size(text), max - 1);
  const afterCopies = [...records, ...slots.map(slot => ({ ...slot, savedAt: slotTime }))];
  assert.equal(size(JSON.stringify(afterCopies)), max + 1);
  await assert.rejects(prepareTableBackup(text), /保护续局后的棋谱超过 32 MiB/);
});
