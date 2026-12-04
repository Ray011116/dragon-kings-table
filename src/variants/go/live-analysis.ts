import { android } from "../../platform";
import { goAnalysisTransport } from "./analysis-transport";
import { selectGoCpu } from "./basic-cpu";
import { button } from "./board-ui";
import { createReviewAnalysis, reviewBoundary } from "./review-analysis";
import type { Game } from "./rules";

export function assessment(info: { scoreLead: number; winrate: number; visits: number }): string {
  const lead = info.scoreLead > 0 ? `+${info.scoreLead.toFixed(1)}` : info.scoreLead.toFixed(1);
  return `${lead} 目 · 胜率 ${(info.winrate * 100).toFixed(1)}% · ${info.visits} 次访问`;
}

export function mountLiveAnalysis(panel: HTMLElement, options: {
  game(): Game | null;
  unavailable(): string | null;
  changed(): void;
}) {
  const { game, unavailable, changed } = options;
  const basic = selectGoCpu(android, navigator.userAgent) === "basic";
  const controller = new AbortController();
  const events = { signal: controller.signal };
  const analysis = createReviewAnalysis(goAnalysisTransport, changed);
  panel.innerHTML = `<h2>局面分析</h2><div class="go-actions">
    ${button("live-analyze", "KataGo 分析")}${button("live-cancel-analysis", "取消分析")}</div>
    <div data-go-live-analysis-status role="status"></div>`;
  const analyze = panel.querySelector<HTMLButtonElement>('[data-go-cmd="live-analyze"]')!;
  const cancel = panel.querySelector<HTMLButtonElement>('[data-go-cmd="live-cancel-analysis"]')!;
  const output = panel.querySelector<HTMLElement>("[data-go-live-analysis-status]")!;

  function blocked(position: Game) {
    return reviewBoundary(position, "live") ?? unavailable() ??
      (basic ? "此平台尚无本机 KataGo 分析，可继续使用基础电脑对弈。" : null);
  }
  function render() {
    const position = game();
    panel.hidden = !position;
    if (!position) return;
    const reason = blocked(position);
    const state = analysis.state;
    const pending = state.status === "pending";
    analyze.disabled = !!reason || pending;
    analyze.textContent = pending ? "正在分析…" : "KataGo 分析";
    cancel.hidden = !pending;
    output.replaceChildren();
    const noticeText = reason ?? (state.status === "error" ? `分析失败。${state.message}` : null);
    if (noticeText) {
      const notice = document.createElement("p");
      notice.className = "go-note";
      notice.textContent = noticeText;
      output.append(notice);
    } else if (state.status === "ready") {
      const { root, candidates } = state.result;
      output.innerHTML = `<p class="go-note" data-go-live-analysis-result>黑方视角 · 目差 ${assessment(root)}</p>`;
      if (candidates.length === 0) {
        output.insertAdjacentHTML("beforeend", '<p class="go-note">没有符合本桌规则且有访问数的候选着。</p>');
        return;
      }
      const list = document.createElement("ol");
      list.className = "go-candidates go-live-candidates";
      candidates.forEach(({ move, ...metrics }, index) => {
        const item = document.createElement("li");
        item.dataset.goLiveCandidate = move;
        item.innerHTML = `<b>${index === 0 ? "首选 · " : ""}${move === "pass" ? "停着" : move}</b>
          <span>${assessment(metrics)}</span>`;
        list.append(item);
      });
      output.append(list);
    }
  }

  function recommendations() {
    const position = game();
    const state = analysis.state;
    if (!position || blocked(position) || state.status !== "ready") return;
    const points = new Map<number, number>();
    state.result.candidates.forEach(({ action }, index) => {
      if (action.type === "play") points.set(action.point, index + 1);
    });
    return points;
  }
  function clear() {
    analysis.reset();
    changed();
  }
  analyze.addEventListener("click", () => {
    const position = game();
    if (position && !document.hidden && !blocked(position)) void analysis.search(position);
  }, events);
  cancel.addEventListener("click", () => { clear(); analyze.focus(); }, events);
  window.addEventListener("pagehide", clear, events);
  document.addEventListener("visibilitychange", () => { if (document.hidden) clear(); }, events);
  return {
    render, recommendations, clear, reset: analysis.reset,
    dispose() { analysis.reset(); controller.abort(); },
  };
}
