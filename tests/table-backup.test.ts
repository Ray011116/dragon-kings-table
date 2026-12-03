import assert from "node:assert/strict";
import { test } from "node:test";
import { applyTables, exportTables, prepareTableBackup, previewTables } from "../src/variants/table-backup";
import { tableSlotKey } from "../src/variants/record-slot";
import type { BackupRow, PreparedRow } from "../src/variants/backup-format";
import { StorageFixture } from "./storage-fixture";

const go = JSON.stringify({ version:1, size:9, actions:[{type:"play",point:40}] });
const other = JSON.stringify({ version:1, size:13, actions:[{type:"play",point:84}] });
const chess = JSON.stringify({ version:1, moves:["e2e4"], decision:null, cursor:0 });
const goKey = tableSlotKey("go"), chessKey = tableSlotKey("chess");

function memoryDb() {
  const saved = new Map<string, PreparedRow>();
  const merge = async (rows: PreparedRow[], apply: boolean, expected: number | null) => {
    const fresh = rows.filter(r => !saved.has(r.variant + r.snapshot));
    if (apply) {
      if (fresh.length !== expected) throw new Error("库已变化");
      for (const row of fresh) saved.set(row.variant + row.snapshot, row);
    }
    return {added:fresh.length, existing:rows.length-fresh.length};
  };
  return {saved, merge};
}

async function prepared() {
  const src = new StorageFixture();
  src.setItem(goKey, go);
  src.setItem(chessKey, chess);
  return prepareTableBackup(await exportTables(src, async () => []));
}

test("pending terminal games travel even before SQLite acknowledges them; stored dates take precedence", async () => {
  const source = new StorageFixture();
  source.setItem(goKey, other);
  source.setItem(goKey + ".pending." + (5000).toString(36) + ".a", go);
  const persisted: BackupRow = {variant:"go",snapshot:go,savedAt:2};
  const archive = await prepareTableBackup(await exportTables(source, async () => [persisted]));
  assert.deepEqual(archive.archive.records, [persisted]);
  assert.equal(archive.archive.slots[0]?.snapshot, other);
  const pendingOnly = await prepareTableBackup(await exportTables(source, async () => []));
  assert.equal(pendingOnly.archive.records[0]?.savedAt, 5);
  assert.equal(source.length, 2);
});

test("preview is read-only, conflicting live games are protected and equal records merge idempotently", async () => {
  const bundle = await prepared(), dest = new StorageFixture(), db = memoryDb();
  dest.setItem(goKey,other);
  const preview = await previewTables(bundle,dest,db.merge);
  assert.deepEqual(preview.counts,{added:2,existing:0});
  assert.equal(dest.getItem(chessKey), null);
  assert.equal(db.saved.size, 0);
  const result = await applyTables(preview,dest,db.merge);
  assert.equal(result.restored,1);
  assert.equal(result.conflicts,1);
  assert.equal(dest.getItem(goKey),other);
  assert.equal(dest.getItem(chessKey),chess); // exact resume cursor, independent of canonical library copy
  assert.equal(db.saved.size,2);
  const retry = await previewTables(bundle,dest,db.merge);
  assert.deepEqual(retry.counts,{added:0,existing:2});
  assert.equal((await applyTables(retry,dest,db.merge)).restored,0);
});

test("stale previews and failed native transactions never populate live slots", async () => {
  const bundle = await prepared(), dest = new StorageFixture(), db = memoryDb();
  const preview = await previewTables(bundle,dest,db.merge);
  dest.setItem(goKey,other);
  await assert.rejects(applyTables(preview,dest,db.merge),/已变化/);
  assert.equal(db.saved.size,0);
  assert.equal(dest.getItem(chessKey),null);
  dest.removeItem(goKey);
  await assert.rejects(applyTables(preview,dest,async () => { throw new Error("disk full"); }),/disk full/);
  assert.equal(dest.length,0);
});

test("quota failures after SQL commit can be retried and a new game created during IPC is kept", async () => {
  const bundle = await prepared(), dest = new StorageFixture(), db = memoryDb();
  const first = await previewTables(bundle,dest,db.merge);
  dest.rejectKey = chessKey;
  const result = await applyTables(first,dest,async (...args) => {
    const counts = await db.merge(...args);
    dest.setItem(goKey,other);
    return counts;
  });
  assert.equal(result.conflicts,1);
  assert.equal(result.failed.length,1);
  assert.equal(db.saved.size,2);
  assert.equal(dest.getItem(goKey),other);
  dest.rejectKey = undefined;
  const retry = await previewTables(bundle,dest,db.merge);
  const resumed = await applyTables(retry,dest,db.merge);
  assert.equal(resumed.restored,1);
  assert.equal(resumed.added,0);
  assert.equal(dest.getItem(chessKey),chess);
});
