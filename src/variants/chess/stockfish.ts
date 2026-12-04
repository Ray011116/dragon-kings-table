import { invoke } from "@tauri-apps/api/core";
import { android, desktopReviewAnalysis } from "../../platform";
import type { ReviewSearchInput } from "./review-analysis";

let queue = Promise.resolve();
export const initialStockfishAvailability = android ? null : desktopReviewAnalysis;

export async function checkStockfishAvailability(): Promise<boolean> {
  if (!android) return desktopReviewAnalysis;
  try {
    return await invoke<boolean>("chess_stockfish_available") === true;
  } catch {
    return false;
  }
}

// The native Stockfish bridge accepts one request at a time. Callers check that
// their position is current when a queued job begins and when it comes back.
export function withStockfish<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(run);
  queue = result.then(() => {}, () => {});
  return result;
}

export function searchStockfish(input: ReviewSearchInput, searchMove?: string): Promise<string[]> {
  return invoke<string[]>("chess_review_search", { ...input, searchMove });
}
