import { invoke } from "@tauri-apps/api/core";
import { desktopReviewAnalysis } from "../../platform";
import { basicMove, defaultCpuDifficulty, engineMove } from "./cpu";
import { formatIccs } from "./record";
import type { Move, XiangqiGame } from "./rules";

const basic = "基础电脑";
export const preferredCpu = desktopReviewAnalysis ? "皮卡鱼优先" : basic;

export async function searchCpu(game: XiangqiGame, signal: AbortSignal, difficulty = defaultCpuDifficulty):
  Promise<{ move: Move | null; source: string } | null> {
  if (signal.aborted) return null;
  let source = basic;
  if (desktopReviewAnalysis) {
    const requestId = crypto.randomUUID();
    const cancel = () => { void invoke("cancel_table_analysis", { requestId }).catch(() => {}); };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const moves = game.history.map(ply => formatIccs(ply.move));
      const lines = await invoke<string[]>("xiangqi_review_search", { moves, requestId });
      if (signal.aborted) return null;
      const move = engineMove(lines, game, difficulty);
      if (move) return { move, source: "皮卡鱼" };
      source = basic + "（皮卡鱼未给出合法应手）";
    } catch {
      source = basic + "（皮卡鱼不可用）";
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  if (signal.aborted) return null;
  return new Promise(resolve => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve({ move: basicMove(game, difficulty), source });
    }, 0);
    function cancel() { window.clearTimeout(timer); resolve(null); }
    signal.addEventListener("abort", cancel, { once: true });
  });
}
