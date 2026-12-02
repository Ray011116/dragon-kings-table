import { boardHTML, escapeHTML, type Source } from "./board-ui";
import { levels, modeNames, type Game, type Mode } from "./game";
import { button, heading, movePanelHTML } from "./match-ui";
import type { FinishedGame, Replay } from "./replay";
import { BLACK, legalMoves, resultLabel, sideName, type Move } from "./shogi";

export type HistoryEntry = Pick<FinishedGame, "id" | "mode" | "human" | "level" | "timed" |
  "startedAt" | "finishedAt" | "result"> & { moveCount: number };

export const historyPageSize = 30;
export interface HistoryView {
  entries: HistoryEntry[];
  mode?: Mode;
  offset: number;
  more: boolean;
  busy: boolean;
  error: string;
}

const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
const endedDate = (game: Pick<Game, "finishedAt" | "startedAt">) => dateFormat.format(game.finishedAt ?? game.startedAt);
const matchDetails = (game: Pick<Game, "mode" | "human" | "level" | "timed">) =>
  (game.mode === "cpu" ? "你执" + sideName(game.human) + " · " + levels[game.level] + " · " : "") +
  (game.timed ? "计时" : "不限时");

export function historyHTML({ entries, mode, offset, more, busy, error }: HistoryView): string {
  const filter = ([undefined, "local", "cpu"] as const).map(value =>
    `<button type="button" class="button${value === mode ? " selected" : ""}" data-action="history-filter"
      data-mode="${value ?? ""}" aria-pressed="${value === mode}">${value ? modeNames[value] : "全部"}</button>`).join("");
  const rows = entries.map(record => `<li><button type="button" class="history-row" data-action="open-record"
    data-id="${escapeHTML(record.id)}"${busy ? " disabled" : ""}>
    <span><strong>${modeNames[record.mode]}</strong><span>${matchDetails(record)}</span></span>
    <span><strong>${resultLabel(record.result)}</strong><span>${endedDate(record)} · ${record.moveCount} 手</span></span>
    <span class="history-arrow" aria-hidden="true">›</span>
    </button></li>`).join("");

  return heading("本机棋谱") + `<div class="history-view"><div class="actions history-filters" aria-label="筛选对弈模式">${filter}</div>
    ${error ? `<div class="notice" role="alert">${escapeHTML(error)}${button("history-refresh", "重新读取")}</div>` : ""}
    ${busy ? '<p class="pending-record" role="status">正在读取棋谱…</p>' : ""}
    ${rows ? `<ul class="history-list" aria-label="已结束的对局">${rows}</ul>`
      : !busy && !error ? '<div class="panel"><p>这里会保存已结束的对局。</p></div>' : ""}
    ${offset || more ? `<div class="actions history-pages">
      ${button("history-prev", "上一页", { disabled: !offset || busy })}
      <span>第 ${Math.floor(offset / historyPageSize) + 1} 页</span>
      ${button("history-next", "下一页", { disabled: !more || busy })}</div>` : ""}
    </div>`;
}

export function reviewHTML(replay: Replay, selected: Source | undefined, moves: Move[], movesExpanded: boolean, exporting: boolean): string {
  const { record, current, first, last, index, variationId } = replay;
  const trying = variationId !== undefined;
  const canTry = !legalMoves(current.position).next().done;
  const go = (target: number, label: string, disabled: boolean, action: string) =>
    `<button type="button" class="button" data-action="${action}" data-ply="${target}"${disabled ? " disabled" : ""}>${label}</button>`;
  const line = (id: number | undefined, label: string) =>
    `<button type="button" class="button${id === variationId ? " selected" : ""}" data-action="review-line"
      data-variation="${id ?? ""}" aria-pressed="${id === variationId}">${label}</button>`;
  const list = replay.frames.map((frame, i) => {
    const number = i + first;
    const ply = i ? frame.ply : undefined;
    const label = ply ? (ply.side === BLACK ? "☗ " : "☖ ") + escapeHTML(ply.label)
      : trying ? "分支起点" : "初始局面";
    return `<li><button type="button" data-action="review-seek" data-ply="${number}"${number === index ? ' aria-current="step"' : ""}>
      <span>${number}</span>${label}</button></li>`;
  }).join("");
  const elapsed = current.ply?.elapsedMs;
  const step = (index ? `第 ${index} 手` : "初始局面") +
    (elapsed === undefined ? "" : " · 用时 " + (elapsed / 1000).toFixed(1) + " 秒");
  const moveList = `<div class="actions review-lines" aria-label="切换正谱与试走">
    ${line(undefined, "正谱")}${replay.variations.map(variation => line(variation.id, "试走 " + variation.id)).join("")}</div>
    ${trying ? "<p class=\"trial-note\">从" + (first ? "第 " + first + " 手" : "初始局面") + "开始。试走保留在本次复盘。</p>" : ""}
    <ol class="review-moves" aria-label="${trying ? "试走着法" : "正谱着法"}">${list}</ol>`;

  return `<header class="page-heading"><h1>复盘</h1><div class="actions">
    ${button("review-export", "导出正谱", { disabled: exporting })}${button("review-back", "返回棋谱")}</div></header>
    <div class="layout"><section class="board-zone" aria-label="复盘棋盘">
      ${boardHTML({ position: current.position, bottom: replay.bottom, last: current.move, selected, moves, locked: !trying || !canTry })}
    </section><aside class="review-side"><section class="panel">
      <div class="review-meta"><h2>${modeNames[record.mode]}</h2><p>${resultLabel(record.result)} · ${record.moves.length} 手</p>
      <p>${endedDate(record)} · ${matchDetails(record)}</p></div>
      <p class="review-position" role="status"><strong>${step}</strong>
        <span>${canTry ? sideName(current.position.color) + "待走" + (current.position.checked ? " · 王手" : "") :
          current.position.checked ? "将死" : "无合法着法"}</span></p>
      <div class="actions review-controls" aria-label="跳转着法">
        ${go(first, "首手", index === first, "review-first")}${go(index - 1, "上一步", index === first, "review-prev")}
        ${go(index + 1, "下一步", index === last, "review-next")}${go(last, "末手", index === last, "review-last")}</div>
      <div class="actions">${!trying ? button("review-try", "从此处试走", { primary: true, disabled: !canTry }) : ""}
        ${button("review-flip", "翻转棋盘")}</div>
    </section>${movePanelHTML("着法", moveList, movesExpanded)}</aside></div><dialog id="choice" aria-labelledby="choice-title"></dialog>`;
}
