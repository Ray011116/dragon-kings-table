import { isTable, tables, type TableId } from "./catalog";
import type { RecordInfo } from "./record-slot";

export type BackupRow = { variant: TableId; savedAt: number; snapshot: string };
export type BackupSlot = { variant: TableId; snapshot: string };
export type TableBackup = {
  kind: "dragon-kings-table/variant-backup";
  version: 1;
  createdAt: number;
  records: BackupRow[];
  slots: BackupSlot[];
};
export type PreparedRow = BackupRow & { info: RecordInfo };

const kind = "dragon-kings-table/variant-backup";
const maxBackupBytes = 32 * 1024 * 1024;
const maxSnapshotBytes = 4 * 1024 * 1024;
const encoder = new TextEncoder();
const unpairedSurrogate = /[\uD800-\uDFFF]/u;

type SnapshotReader = {
  describeRecord(raw: string): RecordInfo;
  canonicalRecord(raw: string): string;
};

function restoreAndSave<T>(restore: (raw: string) => T | null, save: (game: T) => string) {
  return (raw: string): string => {
    const game = restore(raw);
    if (game === null) throw new Error("存档格式或走法无效");
    return save(game);
  };
}

const loadReader: Record<TableId, () => Promise<SnapshotReader>> = {
  chess: () => import("./chess/record"),
  go: async () => {
    const [{ describeRecord }, { restoreGame, saveGame }] = await Promise.all([import("./go/record"), import("./go/rules")]);
    return { describeRecord, canonicalRecord: restoreAndSave(restoreGame, saveGame) };
  },
  xiangqi: async () => {
    const [{ describeRecord }, { restore }] = await Promise.all([import("./xiangqi/record"), import("./xiangqi/rules")]);
    return { describeRecord, canonicalRecord: restoreAndSave(restore, game => game.serialize()) };
  },
  mahjong: async () => {
    const [{ describeRecord }, { Round }] = await Promise.all([import("./mahjong/replay"), import("./mahjong/round")]);
    return { describeRecord, canonicalRecord: restoreAndSave(Round.restore, round => round.serialize()) };
  },
};

// Top-level fields for the snapshots emitted by the live serializers. In particular,
// an empty chess v1 move list also fits xiangqi's permissive restore() without this check.
const liveFields: Record<TableId, readonly string[]> = {
  chess: ["version", "moves", "decision", "cursor"],
  go: ["version", "size", "actions"],
  xiangqi: ["version", "moves"],
  mahjong: ["version", "wall", "turns"],
};
const importedChessFields = ["version", "initialFen", "moves", "result", "tags"];
const mahjongMatchFields = ["version", "mode", "hands", "finished"];
const mahjongSeatedFields = [...mahjongMatchFields, "initialSeat"];

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
  return Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function epochSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function overBytes(text: string, limit: number): boolean {
  return text.length > limit || encoder.encode(text).length > limit;
}

function labelOf(list: "棋谱" | "续局槽位", index: number, variant: unknown): string {
  const title = typeof variant === "string" && isTable(variant) ? tables[variant].title : "未知玩法";
  return `备份${list}第 ${index + 1} 项（${title}）`;
}

function readEntry(value: unknown, list: "棋谱" | "续局槽位", index: number, fields: readonly string[]): BackupSlot {
  const variant = object(value) ? value.variant : undefined;
  const label = labelOf(list, index, variant);
  if (typeof variant !== "string" || !isTable(variant)) throw new Error(`${label}的玩法无效。`);
  if (!object(value) || !hasExactFields(value, fields) || typeof value.snapshot !== "string") {
    throw new Error(`${label}的字段无效。`);
  }
  if (overBytes(value.snapshot, maxSnapshotBytes)) throw new Error(`${label}超过 4 MiB。`);
  return { variant, snapshot: value.snapshot };
}

function parseBackup(text: string): TableBackup {
  if (overBytes(text, maxBackupBytes)) throw new Error("备份文件超过 32 MiB。");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("备份内容不是有效的 JSON。");
  }
  if (object(data) && data.format === "dragon-kings-table.archive") {
    throw new Error("这是将棋备份，请在「将棋跨设备备份」中点击「选择档案导入」。");
  }
  if (!object(data) || !hasExactFields(data, ["kind", "version", "createdAt", "records", "slots"]) ||
      data.kind !== kind || data.version !== 1 || !Array.isArray(data.records) || !Array.isArray(data.slots)) {
    throw new Error("四桌备份格式无效或版本不受支持。");
  }
  if (!epochSeconds(data.createdAt)) throw new Error("备份创建时间无效，应为 Unix 时间戳秒数。");
  const records = data.records.map((value, index): BackupRow => {
    const row = readEntry(value, "棋谱", index, ["variant", "savedAt", "snapshot"]);
    const savedAt = (value as Record<string, unknown>).savedAt;
    if (!epochSeconds(savedAt)) throw new Error(`${labelOf("棋谱", index, row.variant)}的保存时间无效，应为 Unix 时间戳秒数。`);
    return { variant: row.variant, savedAt, snapshot: row.snapshot };
  });
  const seen = new Set<TableId>();
  const slots = data.slots.map((value, index): BackupSlot => {
    const row = readEntry(value, "续局槽位", index, ["variant", "snapshot"]);
    if (seen.has(row.variant)) throw new Error(`${labelOf("续局槽位", index, row.variant)}重复，每桌只能有一份续局。`);
    seen.add(row.variant);
    return row;
  });
  return { kind, version: 1, createdAt: data.createdAt, records, slots };
}

function parseSnapshot(raw: string): unknown {
  return JSON.parse(raw, (key: string, value: unknown) => {
    if (unpairedSurrogate.test(key) || (typeof value === "string" && unpairedSurrogate.test(value))) {
      throw new Error("存档包含无效的 Unicode 字符");
    }
    return value;
  });
}

function validateSnapshot(row: BackupSlot, reader: SnapshotReader, slot: boolean, index: number) {
  const label = labelOf(slot ? "续局槽位" : "棋谱", index, row.variant);
  try {
    const value = parseSnapshot(row.snapshot);
    if (!object(value)) throw new Error("存档应为 JSON 对象");
    const importedChess = row.variant === "chess" && value.version === 2;
    if (slot && importedChess) throw new Error("国际象棋续局需要 v1 存档");
    const mahjongMatch = row.variant === "mahjong" && (value.version === 2 || value.version === 3);
    const matchFields = value.version === 3 ? mahjongSeatedFields : mahjongMatchFields;
    const fields = importedChess ? importedChessFields : mahjongMatch ? matchFields : liveFields[row.variant];
    if (!hasExactFields(value, fields) || (value.version !== 1 && !importedChess && !mahjongMatch)) {
      throw new Error("棋桌存档格式或版本无效");
    }
    // For live formats these readers restore using the same rules and loaders as the live tables.
    const snapshot = reader.canonicalRecord(row.snapshot);
    if (overBytes(snapshot, maxSnapshotBytes)) throw new Error("归一化棋谱超过 4 MiB");
    if (importedChess && snapshot !== row.snapshot) parseSnapshot(snapshot);
    const info = reader.describeRecord(snapshot);
    if (!info.title.trim() || overBytes(info.title, 1024) || overBytes(info.result, 1024)) {
      throw new Error("棋谱摘要超过棋谱库格式限制");
    }
    return { snapshot, info };
  } catch (cause) {
    const reason = cause instanceof SyntaxError ? "存档不是有效的 JSON" : cause instanceof Error ? cause.message : String(cause);
    throw new Error(`${label}无法还原：${reason}`);
  }
}

export async function prepareTableBackup(text: string): Promise<{ archive: TableBackup; records: PreparedRow[] }> {
  const archive = parseBackup(text);
  const variants = new Set([...archive.records, ...archive.slots].map(row => row.variant));
  const readers = new Map(await Promise.all([...variants].map(async variant => [variant, await loadReader[variant]()] as const)));
  const prepared = new Map<string, PreparedRow>();
  const checked = new Map<string, ReturnType<typeof validateSnapshot>>();

  function add(row: BackupSlot, savedAt: number, slot: boolean, index: number) {
    // Keep live validation separate even when an identical archive record was checked.
    const rawKey = `${slot}:${row.variant}:${row.snapshot}`;
    const result = checked.get(rawKey) ?? validateSnapshot(row, readers.get(row.variant)!, slot, index);
    checked.set(rawKey, result);
    const { snapshot, info } = result;
    const key = row.variant + "\0" + snapshot;
    const previous = prepared.get(key);
    if (!previous || (!slot && savedAt < previous.savedAt)) {
      prepared.set(key, { variant: row.variant, savedAt, snapshot, info });
    }
  }

  archive.records.forEach((row, index) => add(row, row.savedAt, false, index));
  // Protect every current game in the library too, preserving the archived date for matches.
  archive.slots.forEach((row, index) => add(row, archive.createdAt, true, index));
  const records = [...prepared.values()];
  // Mirror the native budget: array punctuation plus compact BackupRow JSON, without its computed summary.
  let bytes = 2;
  for (const [index, { variant, savedAt, snapshot }] of records.entries()) {
    bytes += Number(index > 0) + encoder.encode(JSON.stringify({ variant, savedAt, snapshot })).length;
    if (bytes > maxBackupBytes) throw new Error("归一化与保护续局后的棋谱超过 32 MiB，无法合并。");
  }
  return { archive, records };
}
