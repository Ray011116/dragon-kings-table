import { invoke } from "@tauri-apps/api/core";
import { prepareTableBackup, type BackupRow, type BackupSlot, type TableBackup, type PreparedRow } from "./backup-format";
import { tableIds, tables, type TableId } from "./catalog";
import { tableSlotKey } from "./record-slot";

export interface MergeCounts { added: number; existing: number }
type Prepared = Awaited<ReturnType<typeof prepareTableBackup>>;
type SlotState = "empty" | "same" | "conflict";
export interface TablePreview {
  prepared: Prepared;
  counts: MergeCounts;
  slots: { variant: TableId; state: SlotState }[];
}

type Merge = (records: PreparedRow[], apply: boolean, expectedAdded: number | null) => Promise<MergeCounts>;
const mergeNative: Merge = (records, apply, expectedAdded) =>
  invoke("merge_table_backup_records", { records, apply, expectedAdded });

function readLocal(storage: Storage, createdAt: number) {
  const slots: BackupSlot[] = [];
  const pending: BackupRow[] = [];
  for (const variant of tableIds) {
    const liveKey = tableSlotKey(variant);
    const snapshot = storage.getItem(liveKey);
    if (snapshot !== null) slots.push({ variant, snapshot });
    const prefix = liveKey + ".pending.";
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const raw = storage.getItem(key);
      if (raw === null) continue;
      const millis = Number.parseInt(key.slice(prefix.length).split(".")[0]!, 36);
      const savedAt = Number.isSafeInteger(millis) && millis > 0 ? Math.floor(millis / 1000) : createdAt;
      pending.push({ variant, savedAt, snapshot: raw });
    }
  }
  return { slots, pending };
}

export async function exportTables(storage: Storage,
  readRows = () => invoke<BackupRow[]>("export_table_backup_records")): Promise<string> {
  const createdAt = Math.floor(Date.now() / 1000);
  // A pending write may enter SQLite while it is being read. Capture the queue first
  // and prefer the database's timestamp if the same snapshot appears in both.
  const { slots, pending } = readLocal(storage, createdAt);
  const records = await readRows();
  if (pending.length) {
    const seen = new Set(records.map(row => row.variant + ":" + row.snapshot));
    for (const row of pending) {
      const key = row.variant + ":" + row.snapshot;
      if (!seen.has(key)) { seen.add(key); records.push(row); }
    }
  }
  const archive: TableBackup = { kind: "dragon-kings-table/variant-backup", version: 1, createdAt, slots, records };
  const text = JSON.stringify(archive);
  await prepareTableBackup(text);
  return text;
}

function slotState(storage: Storage, slot: BackupSlot): SlotState {
  const current = storage.getItem(tableSlotKey(slot.variant));
  return current === null ? "empty" : current === slot.snapshot ? "same" : "conflict";
}

export async function previewTables(prepared: Prepared, storage: Storage, merge: Merge = mergeNative): Promise<TablePreview> {
  const counts = await merge(prepared.records, false, null);
  return { prepared, counts, slots: prepared.archive.slots.map(slot => ({ variant: slot.variant, state: slotState(storage, slot) })) };
}

export async function applyTables(preview: TablePreview, storage: Storage, merge: Merge = mergeNative) {
  const { prepared } = preview;
  for (const [i, slot] of prepared.archive.slots.entries()) {
    if (slotState(storage, slot) !== preview.slots[i]?.state) throw new Error("本机续局已变化，请核对更新后的预览。");
  }
  // All incoming slots already have a recovery copy in this transaction. In case of a
  // WebView quota error or shutdown after commit, the file can safely be applied again.
  const counts = await merge(prepared.records, true, preview.counts.added);
  let restored = 0, conflicts = 0, same = 0;
  const failed: string[] = [];
  for (const slot of prepared.archive.slots) {
    try {
      // Re-read after native IPC and fill only an empty slot.
      const state = slotState(storage, slot);
      if (state === "empty") {
        storage.setItem(tableSlotKey(slot.variant), slot.snapshot);
        restored++;
      } else if (state === "same") same++;
      else conflicts++;
    } catch (error) { failed.push(tables[slot.variant].title + "（" + String(error) + "）"); }
  }
  return { ...counts, restored, same, conflicts, failed };
}

export { prepareTableBackup };
