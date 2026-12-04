import { basicMove, defaultCpuDifficulty, engineMove } from "./cpu";
import { searchPosition, type PikafishAvailability } from "./engine-search";
import type { Move, XiangqiGame } from "./rules";

const basic = "基础电脑";
export function cpuPreference(available: PikafishAvailability): string {
  return available === null ? "正在检查皮卡鱼…" : available ? "皮卡鱼优先" : basic;
}

export async function searchCpu(game: XiangqiGame, signal: AbortSignal, usePikafish: boolean, difficulty = defaultCpuDifficulty):
  Promise<{ move: Move | null; source: string } | null> {
  if (signal.aborted) return null;
  let source = basic;
  if (usePikafish) {
    try {
      const lines = await searchPosition(game.history.map(ply => ply.move), signal);
      if (signal.aborted) return null;
      const move = engineMove(lines, game, difficulty);
      if (move) return { move, source: "皮卡鱼" };
      source = basic + "（皮卡鱼未给出合法应手）";
    } catch {
      source = basic + "（皮卡鱼不可用）";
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
