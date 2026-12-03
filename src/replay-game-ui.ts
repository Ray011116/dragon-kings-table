import { escapeHTML } from "./board-ui";
import { reviewSearchBudgetMs } from "./cpu";
import { button, evaluationLabel } from "./match-ui";
import { reviewTurningPoints, type ReviewGameAnalysis, type ReviewGameRow } from "./replay-game-analysis";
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

export function replayGameHTML(view: ReviewGameAnalysis) {
  const { rows, status, total, replay } = view;
  if (!total) return "";
  const jump = (kind: "jump" | "turning", ply: number, label: string) =>
    `<button type="button" class="button" data-action="review-game-${kind}" data-ply="${ply}"${replay.variationId === undefined &&
      replay.index === ply - 1 ? ' aria-current="step"' : ""}>${label}</button>`;
  const points = reviewTurningPoints(rows);
  const turning = points.length ? `<h3>候选转折手</h3><div class="actions">
    ${points.map(({ ply }) => jump("turning", ply, `第 ${ply} 手`)).join("")}</div>` : "";
  const messages = {
    idle: `正谱共 ${total} 手`, running: `正在分析第 ${Math.min(rows.length + 1, total)} 手`,
    paused: "已暂停，可从当前进度继续", failed: "当前手分析失败，可从此处重试", complete: "正谱分析完成",
  };
  return `<section class="panel review-game" aria-labelledby="review-game-heading" data-status="${status}">
    <h2 id="review-game-heading">整局分析</h2>
    <p>按正谱顺序分析。每次搜索预算 ${reviewSearchBudgetMs} 毫秒。分数采用行棋方视角，分差为同一引擎的首选减实走。</p>
    <div class="actions">${status === "running" ? button("review-game-cancel", "取消分析")
      : status === "complete" ? "" : button("review-game-start", status === "idle" ? "分析整局" : "继续分析")}</div>
    <p class="review-game-progress" role="status">${messages[status]}${status === "idle" ? "" : ` · ${rows.length} / ${total} 手`}</p>
    ${status === "running" ? `<progress aria-label="整局分析进度" value="${rows.length}" max="${total}"></progress>` : ""}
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
