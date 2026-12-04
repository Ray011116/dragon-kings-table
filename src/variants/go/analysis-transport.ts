import { invoke } from "@tauri-apps/api/core";
import { android } from "../../platform";
import { selectGoCpu } from "./basic-cpu";
import type { GoAnalysisTransport } from "./review-analysis";

const cancellations = new Set<Promise<unknown>>();
export const checkKataGo = () => invoke<boolean>("go_katago_available");
export const readScanEngineKey = () => invoke<string | null>("go_scan_engine_identity");

export function watchKataGo(signal: AbortSignal, onChange: () => void): () => boolean | null {
  let available = android ? null : selectGoCpu(false, navigator.userAgent) === "katago";
  if (android) {
    const update = (value: unknown) => {
      if (signal.aborted) return;
      available = value === true;
      onChange();
    };
    void checkKataGo().then(update, () => update(false));
  }
  return () => available;
}

export function kataGoUnavailable(available: boolean | null): string | null {
  if (available === null) return "正在检查本机 KataGo…";
  return available ? null : "尚无本机 KataGo 分析，可继续使用基础电脑对弈。";
}

/** Give the native Go worker the cancellation before an analysis or CPU reply queues another search. */
export const goAnalysisTransport: GoAnalysisTransport = {
  async search(input) {
    if (cancellations.size) await Promise.allSettled(cancellations);
    return invoke<unknown>("go_review_search", { ...input });
  },
  cancel(requestId) {
    const request = invoke("cancel_table_analysis", { requestId });
    cancellations.add(request);
    return request.finally(() => cancellations.delete(request));
  },
};
