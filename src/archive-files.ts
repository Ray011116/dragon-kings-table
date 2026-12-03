import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { open as openFile, writeFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { maxArchiveBytes } from "./archive-data";
import { decodeRecord, exportFormats, maxRecordBytes, type RecordExportFormat } from "./record-io";

const archiveFilter = { name: "竜王の卓 JSON 档案", extensions: ["json"] };

async function* fileChunks(path: string, maxBytes: number, limitError: string) {
  const file = await openFile(path, { read: true });
  try {
    const buffer = new Uint8Array(64 * 1024);
    let length = 0;
    for (;;) {
      const read = await file.read(buffer);
      if (!read) break;
      length += read;
      if (length > maxBytes) throw new Error(limitError);
      yield buffer.subarray(0, read);
    }
  } finally {
    await file.close();
  }
}

export async function openArchiveFile(title = "选择本机档案"): Promise<string | undefined> {
  const path = await open({ title, filters: [archiveFilter], pickerMode: "document" });
  if (!path) return;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const text = [];
  for await (const chunk of fileChunks(path, maxArchiveBytes, "档案超过 32 MiB")) {
    text.push(decoder.decode(chunk, { stream: true }));
  }
  text.push(decoder.decode());
  return text.join("");
}

export async function openRecordFile(): Promise<string | undefined> {
  const path = await open({ title: "选择棋谱", filters: [{ name: "KIF 或 CSA 棋谱", extensions: ["kif", "kifu", "csa"] }], pickerMode: "document" });
  if (!path) return;
  const chunks: ArrayBuffer[] = [];
  for await (const chunk of fileChunks(path, maxRecordBytes, "棋谱超过 2 MiB")) chunks.push(chunk.slice().buffer);
  return decodeRecord(await new Blob(chunks).arrayBuffer());
}

export async function saveArchiveFile(text: string, scope?: "tables"): Promise<boolean> {
  const date = new Date().toISOString().slice(0, 10);
  const name = scope === "tables" ? "dragon-kings-table-four-tables" : "dragon-kings-table";
  const path = await save({ title: scope === "tables" ? "导出四桌备份" : "导出本机档案", defaultPath: `${name}-${date}.json`, filters: [archiveFilter] });
  if (!path) return false;
  await writeTextFile(path, text);
  return true;
}

export async function saveRecordFile(text: string, matchId: string, format: RecordExportFormat): Promise<boolean> {
  const extension = format === "csa22" ? "csa" : format;
  const legacy = format === "kif" || format === "csa22";
  const bytes = legacy ? new Uint8Array(await invoke<ArrayBuffer>("encode_shift_jis", { text })) : undefined;
  const path = await save({
    title: extension === "csa" ? "导出 CSA 棋谱" : "导出 KIF 棋谱",
    defaultPath: `shogi-${matchId.slice(0, 8)}.${extension}`,
    filters: [{ name: exportFormats[format], extensions: [extension] }],
  });
  if (!path) return false;
  if (bytes) await writeFile(path, bytes);
  else await writeTextFile(path, text);
  return true;
}
