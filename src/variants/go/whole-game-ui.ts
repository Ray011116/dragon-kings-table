import { goAnalysisTransport, readScanEngineKey } from "./analysis-transport";
import { button } from "./board-ui";
import { names } from "./record";
import {
  createScanReportCache, createWholeGameScan, keySwings, scanMetricValue, scanReportKey, scanVisits,
  type ScanMetric, type ScanScore, type scanPlan,
} from "./whole-game";

const width = 560;
const height = 188;
const left = 62;
const right = width - 12;
const top = 12;
const bottom = height - 20;
const recentReports = createScanReportCache();

function draw(canvas: HTMLCanvasElement, scores: readonly ScanScore[], selected: number, metric: ScanMetric) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const winrate = metric === "winrate";
  const x = (step: number) => left + (right - left) * step / Math.max(1, scores.length - 1);
  const values = scores.map(score => scanMetricValue(score, metric));
  const span = winrate ? 50 : Math.ceil(values.reduce<number>((peak, value) =>
    value === null ? peak : Math.max(peak, Math.abs(value)), 5) / 5) * 5;
  const midpoint = (top + bottom) / 2;
  const y = (value: number) => midpoint - (value - (winrate ? 50 : 0)) / span * (bottom - top) / 2;
  ctx.clearRect(0, 0, width, height);
  ctx.font = "19px system-ui";
  ctx.strokeStyle = "#6b5d4e";
  ctx.fillStyle = "#ddd0bf";
  ctx.beginPath();
  ctx.moveTo(left, midpoint);
  ctx.lineTo(right, midpoint);
  ctx.stroke();
  ctx.textAlign = "right";
  ctx.fillText(winrate ? "100%" : String(span), left - 5, top + 6);
  ctx.fillText(winrate ? "50%" : "0", left - 5, midpoint + 5);
  ctx.fillText(winrate ? "0%" : `−${span}`, left - 5, bottom + 6);
  ctx.textAlign = "left";
  ctx.fillText("开局", left, height - 2);
  ctx.fillText("谱尾", right - 38, height - 2);
  ctx.strokeStyle = "#87a8b1";
  ctx.beginPath();
  ctx.moveTo(x(selected), top);
  ctx.lineTo(x(selected), bottom);
  ctx.stroke();
  ctx.fillStyle = ctx.strokeStyle = "#f1be71";
  ctx.lineWidth = 2;
  values.forEach((value, step) => {
    if (value === null) return;
    const previous = values[step - 1];
    ctx.beginPath();
    if (previous != null) {
      ctx.moveTo(x(step - 1), y(previous));
      ctx.lineTo(x(step), y(value));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x(step), y(value), step === selected ? 5 : 2.5, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.lineWidth = 1;
}

export function mountWholeGameScan(
  panel: HTMLElement, plan: ReturnType<typeof scanPlan>, raw: string,
  options: { position(): number; seek(step: number): void; unavailable(): string | null },
) {
  panel.innerHTML = `<h2>整局分析</h2>
    <div class="go-actions">${button("scan-start", "开始整局分析")}${button("scan-stop", "暂停扫描")}</div>
    <p class="go-note" data-go-scan-status role="status"></p>
    <div data-go-scan-output hidden>
      <div class="go-actions" role="group" aria-label="曲线指标">
        <button type="button" class="go-btn" data-go-scan-metric="scoreLead" aria-pressed="true">目差</button>
        <button type="button" class="go-btn" data-go-scan-metric="winrate" aria-pressed="false">胜率</button>
      </div>
      <p class="go-note" data-go-scan-axis></p>
      <canvas width="${width}" height="${height}" aria-hidden="true" data-go-scan-chart></canvas>
      <label class="go-timeline"><span data-go-scan-selection></span>
      <input type="range" min="0" max="${plan.frames.length - 1}" value="0" aria-label="曲线位置"></label>
      <p class="go-note">关键手按相邻局面的估计目差变化选出。可在着前用「比较正谱下一手」复核。</p>
      <div data-go-scan-keys></div>
    </div>`;
  const get = <T extends HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
  const start = get<HTMLButtonElement>('[data-go-cmd="scan-start"]');
  const stop = get<HTMLButtonElement>('[data-go-cmd="scan-stop"]');
  const status = get("[data-go-scan-status]");
  const output = get("[data-go-scan-output]");
  const selection = get("[data-go-scan-selection]");
  const axis = get("[data-go-scan-axis]");
  const range = get<HTMLInputElement>("input");
  const canvas = get<HTMLCanvasElement>("canvas");
  const keys = get("[data-go-scan-keys]");
  const controller = new AbortController();
  const events = { signal: controller.signal };
  const scan = createWholeGameScan(plan, goAnalysisTransport, readScanEngineKey, render);
  const metricButtons = panel.querySelectorAll<HTMLButtonElement>("[data-go-scan-metric]");
  let metric: ScanMetric = "scoreLead";
  let reportKey: string | null = null;
  let checkingReport = true;

  function setMetric(next: ScanMetric) {
    metric = next;
    for (const button of metricButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.goScanMetric === metric));
    }
  }

  async function restoreReport() {
    reportKey = await scanReportKey(raw).catch(() => null);
    if (controller.signal.aborted) return;
    if (reportKey) {
      const cached = recentReports.read(reportKey);
      if (cached) {
        const key = await readScanEngineKey().catch(() => null);
        if (controller.signal.aborted) return;
        if (key === cached.report.engineKey) {
          if (scan.restore(cached.report)) setMetric(cached.metric);
        } else if (key) {
          recentReports.delete(reportKey);
        }
      }
    }
    checkingReport = false;
    render();
  }

  function renderChart(step: number) {
    const frame = plan.frames[step]!;
    const score = scan.scores[step];
    const value = scanMetricValue(score, metric);
    const winrate = metric === "winrate";
    const metricLabel = winrate ? "胜率" : "目差";
    axis.textContent = `黑方视角 · ${metricLabel}（${winrate ? "%" : "目"}） · 每局面最多 ${scanVisits} 次访问`;
    range.value = String(step);
    range.disabled = plan.frames.length < 2;
    range.setAttribute("aria-label", `黑方${metricLabel}曲线位置`);
    const label = step === 0 ? "开局" : `操作 ${step} · ${frame.moves} 手后`;
    const scoreText = score && value !== null ?
      `${!winrate && value > 0 ? "+" : ""}${value.toFixed(1)}${winrate ? "%" : " 目"} · ${score.visits} 次访问` :
      frame.skip ?? (score === undefined ? "暂未扫描" : "未取得评分");
    selection.textContent = `${label} · ${scoreText}`;
    range.setAttribute("aria-valuetext", selection.textContent);
    draw(canvas, scan.scores, step, metric);
  }

  function render() {
    if (controller.signal.aborted) return;
    const { done, total, eligible, failures, error } = scan.progress;
    const busy = scan.status === "checking" || scan.status === "running";
    const unavailable = options.unavailable();
    const statusText = {
      idle: eligible ? "" : "该棋谱没有可扫描的着手阶段。",
      checking: "正在检查本机 KataGo…",
      unavailable: "本机 KataGo 或权重不可用。资源就绪后可重新检查。",
      stale: "KataGo 引擎或权重已变化，请重新分析。",
      running: "扫描中",
      paused: "已暂停",
      finished: "扫描完成",
    }[scan.status];
    const progress = ["running", "paused", "finished"].includes(scan.status)
      ? ` · 已处理 ${done} / ${eligible} 个可分析局面${total > eligible ? ` · ${total - eligible} 个局面超出分析范围` : ""}${failures ? ` · ${failures} 个未取得评分。最近错误：${error}` : ""}`
      : "";
    status.textContent = checkingReport && recentReports.size ? "正在核对上次评分…" : (statusText + progress || unavailable) ?? "";
    if (scan.status === "stale" && reportKey) recentReports.delete(reportKey);
    start.disabled = checkingReport || busy || !eligible || !!unavailable;
    start.textContent = scan.status === "paused" || (scan.status === "unavailable" && done > 0) ? "继续整局分析" :
      scan.status === "finished" ? "重新分析" : scan.status === "unavailable" ? "重新检查并分析" : "开始整局分析";
    stop.hidden = !busy;
    output.hidden = !done && scan.status !== "running";
    if (output.hidden) return;
    const step = options.position();
    renderChart(step);
    const focused = keys.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.goScanKey : undefined;
    keys.replaceChildren();
    for (const frame of keySwings(plan.frames, scan.scores)) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "go-btn";
      item.dataset.goScanKey = String(frame.step);
      if (frame.step === step) item.setAttribute("aria-current", "step");
      item.textContent = `第 ${frame.moves + 1} 手 · ${names[frame.turn]} ${frame.move === "pass" ? "停着" : frame.move} · 估计失 ${frame.loss.toFixed(1)} 目`;
      keys.append(item);
    }
    if (!keys.childElementCount) keys.textContent = "暂无达到 3 目的关键手。";
    if (focused) keys.querySelector<HTMLButtonElement>(`[data-go-scan-key="${focused}"]`)?.focus({ preventScroll: true });
  }

  start.addEventListener("click", () => {
    if (document.hidden || checkingReport || options.unavailable()) return;
    if (scan.status === "finished" && reportKey) recentReports.delete(reportKey);
    void scan.start();
  }, events);
  stop.addEventListener("click", () => { scan.stop(); start.focus(); }, events);
  for (const control of metricButtons) {
    control.addEventListener("click", () => {
      setMetric(control.dataset.goScanMetric === "winrate" ? "winrate" : "scoreLead");
      renderChart(options.position());
    }, events);
  }
  range.addEventListener("input", () => options.seek(range.valueAsNumber), events);
  canvas.addEventListener("click", event => {
    const area = canvas.getBoundingClientRect();
    const x = width * (event.clientX - area.left) / area.width;
    const step = Math.round((plan.frames.length - 1) * (x - left) / (right - left));
    options.seek(Math.max(0, Math.min(plan.frames.length - 1, step)));
  }, events);
  keys.addEventListener("click", event => {
    const key = event.target instanceof HTMLElement ? event.target.dataset.goScanKey : undefined;
    if (key !== undefined) options.seek(Number(key));
  }, events);
  void restoreReport();
  return {
    render, pause: scan.stop,
    dispose() {
      controller.abort();
      scan.stop();
      const report = scan.snapshot();
      if (reportKey && report) recentReports.save(reportKey, report, metric);
    },
  };
}
