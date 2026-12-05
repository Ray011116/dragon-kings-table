import type { DailyPublicDraw } from "./daily-public-game";
import { dailyPublicGameHTML } from "./daily-public-game-ui";
import { boardHTML, escapeHTML, type Source } from "./board-ui";
import type { ReviewAnalysis } from "./cpu";
import { levels, modeNames, type Game, type Mode } from "./game";
import { exportFormats, maxRecordBytes, type RecordExportFormat } from "./record-io";
import { button, evaluationLabel, heading, movePanelHTML } from "./match-ui";
import type { ReviewGameAnalysis } from "./replay-game-analysis";
import { replayGameHTML } from "./replay-game-ui";
import type { FinishedGame, Replay } from "./replay";
import { BLACK, legalMoves, moveLabel, resultLabel, sideName, type Color, type Move } from "./shogi";

export type HistoryEntry = Pick<FinishedGame, "id" | "mode" | "human" | "level" | "timed" |
  "startedAt" | "finishedAt" | "result"> & { moveCount: number; favorite: boolean };

export const historyPageSize = 30;
export interface HistoryView {
  entries: HistoryEntry[];
  mode?: Mode;
  favoritesOnly: boolean;
  offset: number;
  more: boolean;
  busy: boolean;
  error: string;
}

export interface KifuImportView {
  busy: boolean;
  pasteOpen: boolean;
  draft: string;
  error: string;
}

const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
const endedDate = (game: Pick<Game, "finishedAt" | "startedAt">) => dateFormat.format(game.finishedAt ?? game.startedAt);
const matchDetails = (game: Pick<Game, "mode" | "human" | "level" | "timed">) =>
  (game.mode === "cpu" ? "你执" + sideName(game.human) + " · " + levels[game.level] + " · " : "") +
  (game.timed ? "计时" : "不限时");

export function historyDeleteHTML(record: HistoryEntry): string {
  return `<h2 id="choice-title">删除棋谱</h2>
    <p>${modeNames[record.mode]} · ${endedDate(record)} · ${record.moveCount} 手</p>
    <p>这份本机棋谱将被永久删除。</p><div class="actions">
    <button type="button" class="button" data-action="cancel-choice" autofocus>取消</button>
    <button type="button" class="button danger" data-action="history-delete-confirm" data-id="${escapeHTML(record.id)}">删除棋谱</button>
    </div>`;
}

export function historyHTML({ entries, mode, favoritesOnly, offset, more, busy, error }: HistoryView,
  kifu: KifuImportView, editing: boolean, dailyPublic: DailyPublicDraw): string {
  const disabled = busy || kifu.busy || editing;
  const disabledAttr = disabled ? " disabled" : "";
  const filter = ([undefined, "local", "cpu"] as const).map(value =>
    `<button type="button" class="button${value === mode ? " selected" : ""}" data-action="history-filter"
      data-mode="${value ?? ""}" aria-pressed="${value === mode}"${disabledAttr}>${value ? modeNames[value] : "全部"}</button>`).join("");
  const rows = entries.map(record => {
    const id = escapeHTML(record.id);
    return `<li class="history-item"><button type="button" class="history-row" data-action="open-record"
    data-id="${id}"${disabledAttr}>
    <span><strong>${modeNames[record.mode]}</strong><span>${matchDetails(record)}</span></span>
    <span><strong>${resultLabel(record.result)}</strong><span>${endedDate(record)} · ${record.moveCount} 手</span></span>
    </button><button type="button" class="button record-icon${record.favorite ? " selected" : ""}"
      data-action="history-favorite" data-id="${id}" aria-pressed="${record.favorite}"
      aria-label="${record.favorite ? "取消收藏" : "收藏棋谱"}" title="${record.favorite ? "取消收藏" : "收藏棋谱"}"${disabledAttr}>
      <span aria-hidden="true">${record.favorite ? "★" : "☆"}</span></button>
    <details class="record-menu" name="record-actions"><summary class="button record-icon" data-id="${id}" aria-label="棋谱操作">⋯</summary>
      <div class="record-menu-content"><button type="button" class="button" data-action="history-delete" data-id="${id}"${disabledAttr}>删除棋谱</button></div>
    </details></li>`;
  }).join("");

  return heading("本机棋谱") + `<div class="history-view">
    ${dailyPublicGameHTML(dailyPublic)}
    <section class="panel kifu-import"><h2>导入棋谱</h2>
    <div class="actions">${button("kifu-open", "选择棋谱文件", { disabled })}
    <button class="button" type="button" data-action="kifu-paste" aria-expanded="${kifu.pasteOpen}" aria-controls="kifu-paste-form"${disabledAttr}>粘贴棋谱</button></div>
    <p>支持 UTF-8 和 Shift-JIS 的 .kif、.kifu 和单局 .csa。导入后可在本次打开期间复盘。</p>
    ${kifu.busy ? '<p role="status">正在读取棋谱…</p>' : ""}
    ${kifu.error ? `<p class="notice" role="alert">${escapeHTML(kifu.error)}</p>` : ""}
    <form id="kifu-paste-form"${kifu.pasteOpen ? "" : " hidden"}>
      <label class="field">KIF 或 CSA 棋谱文本<textarea name="kifu" rows="5" maxlength="${maxRecordBytes}" spellcheck="false"${kifu.busy ? " disabled" : ""}>${escapeHTML(kifu.draft)}</textarea></label>
      <button type="submit" class="button primary"${disabledAttr}>打开复盘</button>
    </form></section>
    <div class="actions history-filters" aria-label="棋谱筛选">${filter}
    ${button("history-favorites-only", "仅看收藏", { pressed: favoritesOnly, disabled })}</div>
    ${error ? `<div class="notice" role="alert">${escapeHTML(error)}${button("history-refresh", "重新读取")}</div>` : ""}
    ${busy ? '<p class="pending-record" role="status">正在读取棋谱…</p>' : ""}
    ${rows ? `<ul class="history-list" aria-label="已结束的对局">${rows}</ul>`
      : !busy && !error ? `<div class="panel"><p>${favoritesOnly ? "当前筛选下没有收藏的棋谱。" : "当前筛选下没有已结束的对局。"}</p></div>` : ""}
    ${offset || more ? `<div class="actions history-pages">
      ${button("history-prev", "上一页", { disabled: !offset || disabled })}
      <span>第 ${Math.floor(offset / historyPageSize) + 1} 页</span>
      ${button("history-next", "下一页", { disabled: !more || disabled })}</div>` : ""}
    </div><dialog id="choice" aria-labelledby="choice-title"></dialog>`;
}

export interface ReviewAnalysisView {
  enabled: boolean;
  result?: ReviewAnalysis;
  failed?: boolean;
}

function reviewAnalysisHTML(view: ReviewAnalysisView, color: Color, canTry: boolean): string {
  if (!view.enabled) return "";
  if (!view.result) {
    const message = !canTry ? "当前局面没有可分析的着法。" : view.failed ? "局面分析失败。" : "正在分析当前局面…";
    return `<section class="panel review-analysis"><p role="status">${message}</p>
      ${view.failed ? button("review-analyze-retry", "重试分析") : ""}</section>`;
  }
  const { candidates, source } = view.result;
  const preferred = candidates[0]!;
  return `<section class="panel review-analysis" aria-label="局面分析">
    <p class="review-evaluation" role="status"><strong>${evaluationLabel(preferred.evaluation, color)}</strong>
      <span>${source === "native" ? "YaneuraOu" : "内置引擎"}</span></p>
    <h2>${candidates.length === 1 ? "推荐下一手" : "候选变化"}</h2><ol class="review-candidates">${candidates.map(({ moves, evaluation }, index) => {
      const preview = moves.slice(0, 3).map(move => (move.color === BLACK ? "☗ " : "☖ ") + moveLabel(move)).join("　");
      return `<li><button type="button" class="button" data-action="review-candidate" data-candidate="${index}">
        <strong>${escapeHTML(preview)}${moves.length > 3 ? " …" : ""}</strong>
        <span>${index ? evaluationLabel(evaluation, color) + " · " : ""}试走</span></button></li>`;
    }).join("")}</ol></section>`;
}

export function reviewHTML(replay: Replay, selected: Source | undefined, moves: Move[], movesExpanded: boolean,
  exporting: boolean, format: RecordExportFormat, editing: boolean, canContinue: boolean,
  analysis?: ReviewAnalysisView, gameAnalysis?: ReviewGameAnalysis): string {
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
    (elapsed === undefined ? "" : " · 用时 " + (elapsed / 1000).toFixed(elapsed % 100 ? 3 : 1) + " 秒");
  const meta = !("rulesVersion" in record)
    ? `<h2>${escapeHTML(record.title || "导入棋谱")}</h2><p>${escapeHTML(record.outcome)} · ${record.moves.length} 手</p>
      ${record.blackName || record.whiteName ? `<p>先手 ${escapeHTML(record.blackName || "未注明")} · 后手 ${escapeHTML(record.whiteName || "未注明")}</p>` : ""}
      ${record.date || record.timeLimit ? `<p>${[record.date, record.timeLimit].filter(Boolean).map(value => escapeHTML(value!)).join(" · ")}</p>` : ""}`
    : `<h2>${modeNames[record.mode]}</h2><p>${resultLabel(record.result)} · ${record.moves.length} 手</p>
      ${record.continuationStart ? `<p>续弈起点 · 第 ${record.continuationStart} 手后</p>` : ""}
      <p>${endedDate(record)} · ${matchDetails(record)}</p>`;
  const moveList = `<div class="actions review-lines" aria-label="切换正谱与试走">
    ${line(undefined, "正谱")}${replay.variations.map(variation => line(variation.id, "试走 " + variation.id)).join("")}</div>
    ${trying ? "<p class=\"trial-note\">从" + (first ? "第 " + first + " 手" : "初始局面") + "开始。试走保留在本次复盘。</p>" : ""}
    <ol class="review-moves" aria-label="${trying ? "试走着法" : "正谱着法"}">${list}</ol>`;

  const options = Object.entries(exportFormats).map(([value, label]) =>
    `<option value="${value}"${value === format ? " selected" : ""}>${label}</option>`).join("");

  return `<header class="page-heading review-heading"><h1>复盘</h1><div class="actions">
    ${replay.favorite === undefined ? "" : button("review-favorite", replay.favorite ? "★ 取消收藏" : "☆ 收藏棋谱",
      { pressed: replay.favorite, disabled: editing })}
    ${button("review-copy", "复制 KIF", { disabled: exporting })}
    <select id="record-export-format" aria-label="棋谱导出格式"${exporting ? " disabled" : ""}>${options}</select>
    ${button("review-export", "导出正谱", { disabled: exporting })}${button("review-back", "返回棋谱")}</div></header>
    <div class="layout"><section class="board-zone" aria-label="复盘棋盘">
      ${boardHTML({ position: current.position, bottom: replay.bottom, last: current.move, selected, moves, locked: !trying || !canTry })}
    </section><aside class="review-side"><section class="panel">
      <div class="review-meta">${meta}</div>
      <p class="review-position" role="status"><strong>${step}</strong>
        <span>${canTry ? sideName(current.position.color) + "待走" + (current.position.checked ? " · 王手" : "") :
          current.position.checked ? "将死" : "无合法着法"}</span></p>
      <div class="actions review-controls" aria-label="跳转着法">
        ${go(first, "首手", index === first, "review-first")}${go(index - 1, "上一步", index === first, "review-prev")}
        ${go(index + 1, "下一步", index === last, "review-next")}${go(last, "末手", index === last, "review-last")}</div>
      <div class="actions">${!trying ? button("review-try", "从此处试走", { primary: true, disabled: !canTry }) : ""}
        ${trying ? button("review-undo", "撤回试走一手", { disabled: !replay.canUndoVariationMove }) +
          button("review-show-original", "返回正谱") : ""}
        ${button("review-continue", "从此局面续弈", { disabled: !canContinue || !replay.canContinue })}
        ${button("review-flip", "翻转棋盘")}${analysis ? button("review-analyze", analysis.enabled ? "停止分析" : "分析当前局面",
          { disabled: gameAnalysis?.status === "running" || (!canTry && !analysis.enabled), pressed: analysis.enabled }) : ""}</div>
    </section>${analysis ? reviewAnalysisHTML(analysis, current.position.color, canTry) : ""}
    ${gameAnalysis ? replayGameHTML(gameAnalysis, replay, canContinue) : ""}
    ${movePanelHTML("着法", moveList, movesExpanded)}</aside></div><dialog id="choice" aria-labelledby="choice-title"></dialog>`;
}
