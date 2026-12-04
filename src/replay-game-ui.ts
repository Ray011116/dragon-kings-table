import { escapeHTML } from "./board-ui";
import { gameReviewBudgetMs } from "./cpu";
import { button, evaluationLabel } from "./match-ui";
import type { Replay } from "./replay";
import { reviewScoreSeries, reviewTurningPoints, type ReviewGameAnalysis, type ReviewGameRow } from "./replay-game-analysis";
import { moveLabel, sideName } from "./shogi";
import "./replay-game.css";

const signed = (value: number) => value > 0 ? "+" + value : String(value);

function scoreLabel(score: ReviewGameRow["actualScore"], turn: ReviewGameRow["turn"]) {
  if (!score) return "未取得评分";
  const engine = score.source === "native" ? "YaneuraOu" : score.source === "worker" ? "内置引擎" : "规则判定";
  const { evaluation } = score;
  const value = evaluation.kind === "mate" ? evaluationLabel(evaluation, turn)
    : signed(evaluation.value) + (score.source === "native" ? " cp" : " 分");
  return value + " · " + engine + (score.fromReply ? " · 走后估算" : "");
}

function scoreChart(rows: readonly ReviewGameRow[], total: number, current: number) {
  return reviewScoreSeries(rows).map(({ source, points }) => {
    const scale = points.reduce((max, point) =>
      Math.max(max, "value" in point ? Math.ceil(Math.abs(point.value!) / 100) * 100 : 0), 100);
    const x = (ply: number) => 49 + (ply - 1) * 253 / Math.max(total - 1, 1);
    const mid = 55;
    const y = (value: number) => mid - value * 32 / scale;
    let previous = 0;
    const path: string[] = [];
    const markers = points.map(point => {
      const left = x(point.ply);
      if (point.value === undefined) {
        previous = 0;
        const edge = point.mate! > 0 ? 13 : 97;
        return `<circle class="review-mate-point" cx="${left}" cy="${edge}" r="3"><title>第 ${point.ply} 手 · ${point.mate! > 0 ? "先手" : "后手"}可将死</title></circle>`;
      }
      const top = y(point.value);
      path.push(`${point.ply === previous + 1 && previous > 0 ? "L" : "M"}${left.toFixed(2)},${top.toFixed(2)}`);
      previous = point.ply;
      return `<circle cx="${left}" cy="${top}" r="${point.ply === current ? 3.5 : 1.5}" data-score-ply="${point.ply}" data-score-value="${point.value}"><title>第 ${point.ply} 手 · ${signed(point.value)}</title></circle>`;
    }).join("");
    const engine = source === "native" ? "YaneuraOu · cp" : "内置引擎 · 分";
    return `<figure class="review-score-chart" data-score-source="${source}">
      <figcaption>评分曲线 · 先手视角 · ${engine}</figcaption>
      <svg viewBox="0 0 320 114" role="img" aria-label="正谱实走评分，正分先手占优，色点标注将杀">
        <path class="review-score-grid" d="M49,23 H305 M49,55 H305 M49,87 H305"/>
        <text x="42" y="26">+${scale}</text><text x="42" y="58">0</text><text x="42" y="90">−${scale}</text>
        <text class="review-score-first" x="49" y="110">1</text>${total === 1 ? "" : `<text x="305" y="110">${total} 手</text>`}
        <path class="review-score-line" d="${path.join(" ")}"/>${markers}
      </svg>
    </figure>`;
  }).join("");
}

export function replayGameHTML(view: ReviewGameAnalysis, replay: Replay, canContinue: boolean) {
  const { rows, status, total } = view;
  if (!total) return "";
  const jump = (kind: "jump" | "turning", ply: number, label: string) =>
    `<button type="button" class="button" data-action="review-game-${kind}" data-ply="${ply}"${replay.variationId === undefined &&
      replay.index === ply - 1 ? ' aria-current="step"' : ""}>${label}</button>`;
  const points = reviewTurningPoints(rows);
  const turning = points.length ? `<h3>关键手</h3><ul class="review-game-keys">
    ${points.map(({ ply }) => `<li>${jump("turning", ply, `第 ${ply} 手`)}
      <button type="button" class="button" data-action="review-game-continue" data-ply="${ply}"
        aria-label="从第 ${ply} 手前续弈"${canContinue ? "" : " disabled"}>续弈</button></li>`).join("")}</ul>` : "";
  const messages = {
    idle: `正谱共 ${total} 手`, running: `正在分析第 ${Math.min(rows.length + 1, total)} 手`,
    paused: "已暂停，可从当前进度继续", failed: "当前手分析失败，可从此处重试", complete: "正谱分析完成",
  };
  return `<section class="panel review-game" aria-labelledby="review-game-heading" data-status="${status}">
    <h2 id="review-game-heading">整局分析</h2>
    <p>每次搜索预算 ${gameReviewBudgetMs} 毫秒。逐手评分采用行棋方视角，分差为同一引擎的首选减实走。</p>
    <div class="actions">${status === "running" ? button("review-game-cancel", "暂停分析")
      : status === "complete" ? "" : button("review-game-start", status === "idle" ? "分析整局" : "继续分析")}</div>
    <p class="review-game-progress" role="status">${messages[status]}${status === "idle" ? "" : ` · ${rows.length} / ${total} 手`}</p>
    ${status === "running" ? `<progress aria-label="整局分析进度" value="${rows.length}" max="${total}"></progress>` : ""}
    ${scoreChart(rows, total, replay.variationId === undefined ? replay.index : 0)}
    ${turning}${rows.length ? `<ol class="review-game-rows" aria-label="逐手分析，点按跳到走前局面">${rows.map(row => {
      const mate = row.actualScore?.evaluation.kind === "mate" || row.preferredScore.evaluation.kind === "mate";
      const difference = row.difference === undefined ? (mate ? "将杀比较" : "暂无可比分差")
        : "分差 " + signed(row.difference) + (row.preferredScore.source === "native" ? " cp" : " 分");
      return `<li>${jump("jump", row.ply, `<strong>第 ${row.ply} 手 · ${sideName(row.turn)} · ${difference}</strong>
        <span>实走 ${escapeHTML(moveLabel(row.actual))} · ${scoreLabel(row.actualScore, row.turn)}</span>
        <span>首选 ${escapeHTML(moveLabel(row.preferred))} · ${scoreLabel(row.preferredScore, row.turn)}</span>`)}</li>`;
    }).join("")}</ol>` : ""}
    </section>`;
}
