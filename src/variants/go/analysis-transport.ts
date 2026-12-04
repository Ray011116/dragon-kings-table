import { invoke } from "@tauri-apps/api/core";
import type { GoAnalysisTransport } from "./review-analysis";

const cancellations = new Set<Promise<unknown>>();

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
