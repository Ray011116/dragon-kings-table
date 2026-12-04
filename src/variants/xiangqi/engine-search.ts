import { invoke } from "@tauri-apps/api/core";
import { formatIccs } from "./record";
import type { Move } from "./rules";

export async function searchPosition(prefix: readonly Move[], signal: AbortSignal): Promise<string[]> {
  signal.throwIfAborted();
  const requestId = crypto.randomUUID();
  const cancel = () => { void invoke("cancel_table_analysis", { requestId }).catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await invoke<string[]>("xiangqi_review_search", { moves: prefix.map(formatIccs), requestId });
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
