import { checkKataGo, goAnalysisTransport } from "./analysis-transport";
import { button } from "./board-ui";
import { names } from "./record";
import { createWholeGameScan, keySwings, scanVisits, type ScanScore, type scanPlan } from "./whole-game";

const width = 560;
const height = 188;
const left = 44;
const right = width - 12;
const top = 12;
const bottom = height - 20;

function draw(canvas: HTMLCanvasElement, scores: readonly ScanScore[], selected: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const x = (step: number) => left + (right - left) * step / Math.max(1, scores.length - 1);
  const peak = scores.reduce((maximum, score) => Math.max(maximum, Math.abs(score?.scoreLead ?? 0)), 5);
  const span = Math.ceil(peak / 5) * 5;
  const midpoint = (top + bottom) / 2;
  const y = (lead: number) => midpoint - lead / span * (bottom - top) / 2;
  ctx.clearRect(0, 0, width, height);
  ctx.font = "19px system-ui";
  ctx.strokeStyle = "#6b5d4e";
  ctx.fillStyle = "#ddd0bf";
  ctx.beginPath();
  ctx.moveTo(left, midpoint);
  ctx.lineTo(right, midpoint);
  ctx.stroke();
  ctx.fillText(String(span), 4, top + 6);
  ctx.fillText("0", 17, midpoint + 5);
  ctx.fillText(`−${span}`, 4, bottom + 6);
  ctx.fillText("开局", left, height - 2);
  ctx.fillText("谱尾", right - 38, height - 2);
  ctx.strokeStyle = "#87a8b1";
  ctx.beginPath();
  ctx.moveTo(x(selected), top);
  ctx.lineTo(x(selected), bottom);
  ctx.stroke();
  ctx.fillStyle = ctx.strokeStyle = "#f1be71";
  ctx.lineWidth = 2;
  scores.forEach((score, step) => {
    if (!score) return;
    const previous = scores[step - 1];
    ctx.beginPath();
    if (previous) {
      ctx.moveTo(x(step - 1), y(previous.scoreLead));
      ctx.lineTo(x(step), y(score.scoreLead));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x(step), y(score.scoreLead), step === selected ? 5 : 2.5, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.lineWidth = 1;
}

export function mountWholeGameScan(
  panel: HTMLElement, plan: ReturnType<typeof scanPlan>,
  options: { position(): number; seek(step: number): void; unavailable(): string | null },
) {
  panel.innerHTML = `<h2>整局分析</h2>
    <div class="go-actions">${button("scan-start", "开始整局分析")}${button("scan-stop", "暂停扫描")}</div>
    <p class="go-note" data-go-scan-status role="status"></p>
    <div data-go-scan-output hidden>
      <p class="go-note">黑方视角 · 目差 · 每局面最多 ${scanVisits} 次访问</p>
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
  const range = get<HTMLInputElement>("input");
  const canvas = get<HTMLCanvasElement>("canvas");
  const keys = get("[data-go-scan-keys]");
  const controller = new AbortController();
  const events = { signal: controller.signal };
  const scan = createWholeGameScan(plan, goAnalysisTransport, checkKataGo, render);

  function render() {
    const { done, total, eligible, failures, error } = scan.progress;
    const busy = scan.status === "checking" || scan.status === "running";
    const unavailable = options.unavailable();
    const statusText = {
      idle: eligible ? "" : "该棋谱没有可扫描的着手阶段。",
      checking: "正在检查本机 KataGo…",
      unavailable: "本机 KataGo 或权重不可用。资源就绪后可重新检查。",
      running: "扫描中",
      paused: "已暂停",
      finished: "扫描完成",
    }[scan.status];
    const progress = ["running", "paused", "finished"].includes(scan.status)
      ? ` · 已处理 ${done} / ${eligible} 个可分析局面${total > eligible ? ` · ${total - eligible} 个局面超出分析范围` : ""}${failures ? ` · ${failures} 个未取得评分。最近错误：${error}` : ""}`
      : "";
    status.textContent = (statusText + progress || unavailable) ?? "";
    start.disabled = busy || !eligible || !!unavailable;
    start.textContent = scan.status === "paused" || (scan.status === "unavailable" && done > 0) ? "继续整局分析" :
      scan.status === "finished" ? "重新分析" : scan.status === "unavailable" ? "重新检查并分析" : "开始整局分析";
    stop.hidden = !busy;
    output.hidden = !done && scan.status !== "running";
    if (output.hidden) return;
    const step = options.position();
    const frame = plan.frames[step]!;
    const score = scan.scores[step];
    range.value = String(step);
    range.disabled = plan.frames.length < 2;
    const label = step === 0 ? "开局" : `操作 ${step} · ${frame.moves} 手后`;
    const scoreText = score ? `${score.scoreLead > 0 ? "+" : ""}${score.scoreLead.toFixed(1)} 目 · ${score.visits} 次访问` :
      frame.skip ?? (score === null ? "未取得评分" : "暂未扫描");
    selection.textContent = `${label} · ${scoreText}`;
    range.setAttribute("aria-valuetext", selection.textContent);
    draw(canvas, scan.scores, step);
    const focused = keys.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.goScanKey : undefined;
    keys.replaceChildren();
    for (const frame of keySwings(plan.frames, scan.scores)) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "go-btn";
      item.dataset.goScanKey = String(frame.step);
      item.textContent = `第 ${frame.moves + 1} 手 · ${names[frame.turn]} ${frame.move === "pass" ? "停着" : frame.move} · 估计失 ${frame.loss.toFixed(1)} 目`;
      keys.append(item);
    }
    if (!keys.childElementCount) keys.textContent = "暂无达到 3 目的关键手。";
    if (focused) keys.querySelector<HTMLButtonElement>(`[data-go-scan-key="${focused}"]`)?.focus({ preventScroll: true });
  }

  start.addEventListener("click", () => {
    if (!document.hidden && !options.unavailable()) void scan.start();
  }, events);
  stop.addEventListener("click", () => { scan.stop(); start.focus(); }, events);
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
  return {
    render, pause: scan.stop,
    dispose() { controller.abort(); scan.stop(); },
  };
}
