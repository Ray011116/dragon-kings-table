import { open, save } from "@tauri-apps/plugin-dialog";
import { open as openFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { maxArchiveBytes } from "./archive-data";
import { decodeKifu, maxKifuBytes } from "./kif";

const archiveFilter = { name: "竜王の卓 JSON 档案", extensions: ["json"] };
const recordFilter = { name: "KIF 棋谱（UTF-8）", extensions: ["kifu"] };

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

export async function openArchiveFile(): Promise<string | undefined> {
  const path = await open({ title: "选择本机档案", filters: [archiveFilter], pickerMode: "document" });
  if (!path) return;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const text = [];
  for await (const chunk of fileChunks(path, maxArchiveBytes, "档案超过 32 MiB")) {
    text.push(decoder.decode(chunk, { stream: true }));
  }
  text.push(decoder.decode());
  return text.join("");
}

export async function openKifuFile(): Promise<string | undefined> {
  const path = await open({ title: "选择 KIF 棋谱", filters: [{ name: "KIF 棋谱", extensions: ["kif", "kifu"] }], pickerMode: "document" });
  if (!path) return;
  const chunks: ArrayBuffer[] = [];
  for await (const chunk of fileChunks(path, maxKifuBytes, "棋谱超过 2 MiB")) chunks.push(chunk.slice().buffer);
  return decodeKifu(await new Blob(chunks).arrayBuffer());
}

export async function saveArchiveFile(text: string): Promise<boolean> {
  const date = new Date().toISOString().slice(0, 10);
  const path = await save({ title: "导出本机档案", defaultPath: `dragon-kings-table-${date}.json`, filters: [archiveFilter] });
  if (!path) return false;
  await writeTextFile(path, text);
  return true;
}

export async function saveRecordFile(text: string, matchId: string): Promise<boolean> {
  const path = await save({ title: "导出 KIF 棋谱", defaultPath: `shogi-${matchId.slice(0, 8)}.kifu`, filters: [recordFilter] });
  if (!path) return false;
  await writeTextFile(path, text);
  return true;
}
