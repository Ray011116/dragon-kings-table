import { invoke } from "@tauri-apps/api/core";
import { android, desktopReviewAnalysis } from "../../platform";
import { formatIccs } from "./record";
import type { Move } from "./rules";

export type PikafishAvailability = boolean | null;

export function watchPikafish(signal: AbortSignal, onChange: () => void): () => PikafishAvailability {
  let available: PikafishAvailability = android ? null : desktopReviewAnalysis;
  if (android) {
    const update = (value: unknown) => {
      if (signal.aborted) return;
      available = value === true;
      onChange();
    };
    void invoke<boolean>("xiangqi_pikafish_available").then(update, () => update(false));
  }
  return () => available;
}

export function unavailablePikafishNote(available: PikafishAvailability): string {
  return available === null ? "正在检查本机皮卡鱼…" : "本机暂无可用的皮卡鱼引擎。";
}

export function searchPosition(prefix: readonly Move[], signal: AbortSignal): Promise<string[]> {
  return runSearch("xiangqi_review_search", prefix, signal);
}

export function searchMoveComparison(prefix: readonly Move[], actual: Move, signal: AbortSignal): Promise<[string[], string[] | null]> {
  return runSearch("xiangqi_compare_move", prefix, signal, formatIccs(actual));
}

async function runSearch<T>(command: string, prefix: readonly Move[], signal: AbortSignal, actual?: string): Promise<T> {
  signal.throwIfAborted();
  const requestId = crypto.randomUUID();
  const cancel = () => { void invoke("cancel_table_analysis", { requestId }).catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await invoke<T>(command, { moves: prefix.map(formatIccs), requestId, actual });
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
