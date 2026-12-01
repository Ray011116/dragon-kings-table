import { invoke } from "@tauri-apps/api/core";
import { InitialPositionSFEN, legalMoves, readPosition } from "./shogi";
export async function runP0Check() {
  const opening = readPosition(InitialPositionSFEN.STANDARD);
  try {
    const background = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
    const workerMove = await new Promise<string>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("Worker timed out")), 5000);
      background.addEventListener("message", (event: MessageEvent<{ value?: string; error?: string }>) => {
        clearTimeout(timer);
        if (event.data.value) resolve(event.data.value);
        else reject(new Error(event.data.error || "Worker returned no move"));
      }, { once: true });
      background.addEventListener("error", event => {
        clearTimeout(timer);
        reject(new Error(event.message));
      }, { once: true });
      background.postMessage({ kind: "cpu", sfen: opening.sfen, level: "easy" });
    }).finally(() => background.terminate());
    const valid = new Set([...legalMoves(opening)].map(move => move.usi));
    if (!valid.has(workerMove)) throw new Error("Invalid Worker reply");
    let searchSettled = false;
    const moveRequest = invoke<string>("p0_search").finally(() => { searchSettled = true; });
    const frontendTimerFired = await new Promise<boolean>(resolve =>
      setTimeout(() => resolve(!searchSettled), 30));
    const engineReport = await moveRequest;
    const bestMove = /(?:^|\n)bestmove (\S+)/.exec(engineReport)?.[1];
    if (!bestMove || !valid.has(bestMove) || !engineReport.includes(" score ")) {
      throw new Error("Missing legal native USI result");
    }
    await invoke("p0_save");
    const saved = await invoke<string>("p0_read");
    if (saved !== "7g7f / 596833 ms") throw new Error("Unexpected save: " + saved);
    await invoke("p0_finish_ui_check", { report: JSON.stringify({
      engineReport, workerMove, frontendTimerFired, saved,
    }) });
  } catch (error) {
    await invoke("p0_finish_ui_check", { report: JSON.stringify({ error: String(error) }) });
  }
}
