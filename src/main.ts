import { invoke } from "@tauri-apps/api/core";
import { boardHTML } from "./board-ui";
import { BLACK, WHITE, type Color, InitialPositionSFEN, legalMoves, readPosition } from "./shogi";
import "./style.css";

const root = document.querySelector<HTMLDivElement>("#app")!;
root.innerHTML = '<main class="main"><header class="page-heading"><div>' +
  '<h1>竜王の卓</h1><p>Dragon King’s Table · Windows 技术验证</p></div></header>' +
  '<div class="layout"><section id="board"></section><section class="panel">' +
  '<h2>验证项目</h2><button class="button primary" id="engine">运行本地引擎</button> ' +
  '<button class="button" id="flip">翻转棋盘</button><div class="actions">' +
  '<button class="button" id="save">写入存档</button>' +
  '<button class="button" id="read">读取存档</button></div><pre id="result" aria-live="polite"></pre></section></div></main>';

const board = root.querySelector<HTMLElement>("#board")!;
const result = root.querySelector<HTMLElement>("#result")!;
const engine = root.querySelector<HTMLButtonElement>("#engine")!;
const opening = readPosition(InitialPositionSFEN.STANDARD);
let bottom: Color = BLACK;
let revision = 0;

function draw() {
  board.innerHTML = boardHTML({ position: opening, bottom, locked: true });
}
draw();

root.querySelector("#flip")!.addEventListener("click", () => {
  bottom = bottom === BLACK ? WHITE : BLACK;
  draw();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    revision++;
    if (engine.disabled) result.textContent = "窗口进入后台，已忽略本次请求的结果。";
  }
});

engine.addEventListener("click", async () => {
  const request = ++revision;
  engine.disabled = true;
  result.textContent = "引擎计算中，仍可翻转棋盘。";
  try {
    const answer = await invoke<string>("p0_search");
    if (request === revision) result.textContent = answer;
  } catch (error) {
    if (request === revision) result.textContent = String(error);
  } finally {
    engine.disabled = false;
  }
});

for (const [button, command] of [["save", "p0_save"], ["read", "p0_read"]]) {
  root.querySelector("#" + button)!.addEventListener("click", async () => {
    try {
      const output = await invoke<string | null>(command!);
      result.textContent = output || "存档已保存。";
    } catch (error) {
      result.textContent = String(error);
    }
  });
}


void invoke<boolean>("p0_is_ui_check").then(async active => {
  if (!active) return;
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
}).catch(() => {});
