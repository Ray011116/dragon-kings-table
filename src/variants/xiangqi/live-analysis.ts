import { searchPosition, unavailablePikafishNote, type PikafishAvailability } from "./engine-search";
import { resultText } from "./record";
import { reviewCandidates, scoreText } from "./review-analysis";
import type { Move, XiangqiGame } from "./rules";

export const liveAnalysisMarkup = `<section class="xq-live-analysis" aria-label="局势分析">
  <h3>局势分析</h3>
  <div class="xq-live-analysis-controls">
    <button type="button" class="xq-command" data-xq-live-analyze>分析并推荐下一手</button>
    <button type="button" class="xq-command" data-xq-live-cancel hidden>取消分析</button>
  </div>
  <p data-xq-live-status role="status"></p>
  <ol data-xq-live-candidates aria-label="皮卡鱼候选，红方视角"></ol>
</section>`;

export function mountLiveAnalysis(
  panel: HTMLElement,
  engineAvailable: () => PikafishAvailability,
  currentGame: () => XiangqiGame | null,
  repaint: () => void,
  blockedNote: string,
) {
  const analyze = panel.querySelector<HTMLButtonElement>("[data-xq-live-analyze]")!;
  const cancel = panel.querySelector<HTMLButtonElement>("[data-xq-live-cancel]")!;
  const list = panel.querySelector("[data-xq-live-candidates]")!;
  const status = panel.querySelector("[data-xq-live-status]")!;
  let pending: AbortController | null = null;
  let recommended: Move | undefined;
  let note = "";
  let background = false;
  const activeGame = () => background || document.hidden ? null : currentGame();

  function render() {
    const game = activeGame();
    const available = engineAvailable();
    analyze.disabled = !available || !game || !!game.result || pending !== null;
    cancel.hidden = pending === null;
    status.textContent = !available ? unavailablePikafishNote(available) :
      pending ? "皮卡鱼正在分析…" : note ||
      (game?.result ? "对局已结束。" : !game ? blockedNote : "皮卡鱼评估采用红方视角。");
  }

  function reset() {
    const previous = pending;
    pending = null;
    previous?.abort();
    recommended = undefined;
    note = "";
    list.replaceChildren();
  }

  async function start() {
    const game = activeGame();
    if (!engineAvailable() || !game || game.result || pending) return;
    const position = game.position;
    const prefix = game.history.map(ply => ply.move);
    const request = new AbortController();
    const focused = document.activeElement === analyze;
    reset();
    pending = request;
    repaint();
    if (focused) cancel.focus();
    try {
      const lines = await searchPosition(prefix, request.signal);
      if (pending !== request || activeGame()?.position !== position) return;
      const candidates = reviewCandidates(prefix, lines);
      recommended = candidates[0]?.moves[0];
      note = recommended ? "皮卡鱼 · 红方视角。棋盘已标出推荐起点和落点。" :
        "皮卡鱼未返回可按桌规行棋的候选。";
      list.replaceChildren(...candidates.map((candidate, index) => {
        const row = document.createElement("li");
        const move = document.createElement("strong");
        move.textContent = (index === 0 ? "推荐 · " : "") + candidate.notation[0];
        const score = document.createElement("small");
        score.textContent = scoreText(candidate.score) + (candidate.ending ? " · " + resultText(candidate.ending) : "");
        row.append(move, score);
        return row;
      }));
    } catch (error) {
      if (pending === request) note = "皮卡鱼分析不可用。可继续行棋。" + String(error);
    } finally {
      if (pending === request) {
        const focusedCancel = document.activeElement === cancel;
        pending = null;
        repaint();
        if (focusedCancel) analyze.focus();
      }
    }
  }

  const events = new AbortController();
  const options = { signal: events.signal };
  analyze.addEventListener("click", () => { void start(); }, options);
  cancel.addEventListener("click", () => {
    reset();
    note = "已取消分析。";
    repaint();
    analyze.focus();
  }, options);
  function pause() {
    background = true;
    reset();
    repaint();
  }
  function resume() { background = false; repaint(); }
  window.addEventListener("pagehide", pause, options);
  window.addEventListener("pageshow", resume, options);
  window.addEventListener("blur", pause, options);
  window.addEventListener("focus", resume, options);
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); else resume(); }, options);
  return {
    render,
    reset,
    get recommendation() { return recommended; },
    dispose() { events.abort(); reset(); },
  };
}
