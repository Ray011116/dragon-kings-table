import { boardHTML, escapeHTML, ranks, type Source } from "./board-ui";
import type { MatchAdvice } from "./cpu";
import type { Evaluation } from "./engine";
import { findLegalMove, levels, modeNames, movesSinceStart, type Game, type Mode } from "./game";
import { trainingTitles, type TrainingRoute } from "./training-content";
import { isTable, tables, type TableId } from "./variants/catalog";
import {
  BLACK, WHITE, canAgreeImpasse, moveLabel, readPosition, resultLabel, reverseColor, sideName,
  type Color, type Move, type Position,
} from "./shogi";

export type VariantPlayRoute = "variant-play" | "variant-cpu";
export type VariantPracticeRoute = "variant-practice" | "variant-practice-extra" | "variant-rules";
export type VariantRoute = VariantPlayRoute | VariantPracticeRoute | "variant-records";
export type Route = "home" | "practice" | "history" | "settings" | "archive" | "daily" | "lan" | Mode | TrainingRoute | VariantRoute;
export const button = (action: string, label: string, options: { primary?: boolean; disabled?: boolean; pressed?: boolean } = {}) =>
  '<button class="button' + (options.primary ? ' primary' : '') + '" type="button" data-action="' +
  action + '"' + (options.disabled ? ' disabled' : '') +
  (options.pressed === undefined ? '' : ' aria-pressed="' + options.pressed + '"') + '>' + label + '</button>';

export const heading = (title: string) => `<header class="page-heading"><h1>${title}</h1></header>`;

export function movePanelHTML(title: string, body: string, expanded: boolean): string {
  return `<section class="panel move-panel"><h2 class="move-panel-heading">${title}</h2>
    <button class="button move-panel-toggle" type="button" data-action="toggle-moves"
      aria-expanded="${expanded}" aria-controls="move-panel-content">${expanded ? "收起" : "查看"}${title}</button>
    <div id="move-panel-content" class="move-panel-content"${expanded ? " data-expanded" : ""}>${body}</div></section>`;
}

function difficultyOptionsHTML(): string {
  return `<option value="easy">${levels.easy}</option><option value="normal" selected>${levels.normal}</option>
    <option value="hard">${levels.hard}</option>`;
}

function gameOptionsHTML(mode: Mode, human: Color = BLACK): string {
  return `${mode === "cpu" ? `<label class="field">执棋<select name="human">
      <option value="${BLACK}"${human === BLACK ? " selected" : ""}>先手</option>
      <option value="${WHITE}"${human === WHITE ? " selected" : ""}>后手</option></select></label>
      <label class="field">CPU 难度<select name="level">${difficultyOptionsHTML()}</select></label>` : ""}
    <label class="field">计时<select name="timed">
    <option value="no">不限时</option><option value="yes">每方 10 分钟＋30 秒读秒</option></select></label>`;
}

export function setupHTML(mode: Mode, active: Game | undefined, disabled: boolean): string {
  if (active) return heading(modeNames[mode]) + `<section class="panel setup">
    <h2>未完对局</h2><p>已走 ${movesSinceStart(active)} 手 · ${sideName(readPosition(active.moves.at(-1)?.position ?? active.initial).color)}待落子</p>
    ${mode === "cpu" ? `<p>你执${sideName(active.human)} · ${levels[active.level]}</p>` : ""}
    ${button("open-save", "查看并继续", { primary: true, disabled })}</section>`;

  return heading(modeNames[mode]) + `<form class="panel setup" id="new-game">
    <h2>新对局</h2>
    ${gameOptionsHTML(mode)}
    <button class="button primary" type="submit"${disabled ? " disabled" : ""}>开始对局</button>
    </form>`;
}

export function reviewContinueHTML(turn: Color, hasActive: boolean): string {
  const title = '<h2 id="choice-title">从此局面续弈</h2>';
  const cancel = '<button type="button" class="button" data-action="cancel-choice" autofocus>取消</button>';
  if (hasActive) return title + `<p>已有一局未完的人机对弈。结束现有对局后即可从复盘另开一局。</p>
    <div class="actions">${cancel}${button("review-open-active", "查看未完对局", { primary: true })}</div>`;
  return title + `<p>${sideName(turn)}待走。续弈保留此前着法，计时重新开始。悔棋最远退到续弈起点。</p>
    <form id="review-continue-form">${gameOptionsHTML("cpu", turn)}
    <div class="actions">${cancel}<button class="button primary" type="submit">开始对局</button></div></form>`;
}

export function reviewPracticeHTML(ply: number, canStartBefore: boolean, canStartAfter: boolean, hasActiveCpu: boolean): string {
  return `<h2 id="choice-title">复练第 ${ply} 手</h2>
    <form id="review-practice-form" data-ply="${ply}">
      <label class="field">起点<select name="start">
        <option value="before"${canStartBefore ? "" : " disabled"}>落子前 · 找更好的走法</option>
        <option value="after"${canStartAfter ? "" : " disabled"}>落子后 · 练防守或兑现优势</option>
      </select></label>
      <label class="field">对弈方式<select name="opponent">
        <option value="manual">双方手动试走</option>
        <option value="black"${hasActiveCpu ? " disabled" : ""}>我执先手，CPU 执后手</option>
        <option value="white"${hasActiveCpu ? " disabled" : ""}>我执后手，CPU 执先手</option>
      </select></label>
      ${hasActiveCpu ? "<p>已有一局未完的人机对弈。结束该局后可选 CPU。</p>" :
        `<label class="field" data-practice-difficulty hidden>CPU 难度<select name="level">${difficultyOptionsHTML()}</select></label>`}
      <div class="actions">${button("cancel-choice", "取消")}
        <button class="button primary" type="submit">开始复练</button></div>
    </form>`;
}

interface MatchView {
  game: Game;
  position: Position;
  selected?: Source;
  moves: Move[];
  last?: Move;
  running: boolean;
  canPlay: boolean;
  busy: boolean;
  thinking: boolean;
  movingTo?: number;
  cpuLanding: boolean;
  clock?: (side: Color) => number;
  notice: string;
  movesExpanded: boolean;
  advice?: MatchAdvice;
  analyzing: boolean;
  analysisFailed: boolean;
  showEvaluation: boolean;
  showHint: boolean;
  canReturnToReplay: boolean;
}

export function evaluationLabel(evaluation: Evaluation, turn: Color): string {
  if (evaluation.kind === "cp") {
    const score = turn === BLACK ? evaluation.value : -evaluation.value;
    return "形势分（先手视角） " + (score > 0 ? "+" : "") + score;
  }
  const winner = evaluation.winner === "turn" ? turn : reverseColor(turn);
  return sideName(winner) + (evaluation.plies === undefined ? "可强制将死" : "可在 " + evaluation.plies + " 手内将死");
}

export function matchHTML(view: MatchView): string {
  const { game, position, last, selected, moves, running, canPlay, busy, thinking, notice } = view;
  const cpuTurn = game.mode === "cpu" && position.color !== game.human;
  const status = view.movingTo !== undefined ? "落子中" : game.result
    ? resultLabel(game.result)
    : !running ? "已暂停" : cpuTurn ? (thinking ? "CPU 思考中" : "CPU 待落子")
      : sideName(position.color) + "落子" + (position.checked ? " · 王手" : "");
  const played = movesSinceStart(game);
  const score = `<p class="score" role="status"><strong>${status}</strong><span>${played} 手</span></p>`;
  const hint = view.showHint && canPlay && view.advice ? findLegalMove(position, view.advice.usi) : undefined;
  const engine = view.advice?.source === "native" ? "YaneuraOu" : "内置引擎";
  const evaluation = view.advice?.evaluation;
  const evaluationStatus = evaluation ? evaluationLabel(evaluation, position.color) + " · " + engine
    : view.analysisFailed ? "暂时无法评估局面" : view.analyzing ? "正在评估局面…"
      : cpuTurn && running ? "CPU 应手后更新形势" : view.advice ? "引擎未提供形势分" : "等待评估局面";
  const hintStatus = hint ? "建议 · " + moveLabel(hint) + "（" + engine + "）"
    : view.analysisFailed ? "暂时无法提示，可重试" : "正在寻找最佳下一手…";
  const assistance = game.result ? "" : `
    <div class="actions">
      ${button("match-evaluation", view.showEvaluation ? "隐藏形势" : "显示形势", { pressed: view.showEvaluation })}
      ${button("match-hint", hint ? "隐藏提示" : "提示下一手", { disabled: !canPlay, pressed: view.showHint && canPlay })}
    </div>
    ${view.showEvaluation ? `<p class="match-evaluation" role="status">${escapeHTML(evaluationStatus)}</p>` : ""}
    ${view.showHint && canPlay ? `<p class="match-hint" role="status">${escapeHTML(hintStatus)}</p>` : ""}`;
  const primaryControls = game.result ? button("review-finished", "复盘本局", { primary: true, disabled: busy }) +
    button("new-setup", "新开一局", { disabled: busy }) +
    (!game.result.winner ? button("rematch", "交换先后手重开", { disabled: busy }) : "")
    : running ? button("pause", "暂停") : button("resume", "继续对局", { primary: true, disabled: busy });
  const secondaryControls = !game.result ? button("match-undo", "悔棋一手", { disabled: busy || !played }) +
      button("resign", "认输", { disabled: !canPlay }) +
      button("declare", "入玉宣言", { disabled: !canPlay || game.moves.length >= 500 }) +
      (canAgreeImpasse(position) ? button("impasse", "合意持将棋", { disabled: !canPlay }) : "") : "";
  const continuationStart = game.continuationStart ?? 0;
  const history = played
    ? `<ol class="match-moves" aria-label="本局着法">${game.moves.slice(continuationStart).map((ply, index) =>
      `<li${index === played - 1 ? ' class="latest"' : ""}><span>${continuationStart + index + 1}</span>
      ${ply.side === BLACK ? "☗" : "☖"} ${escapeHTML(ply.label)}</li>`).join("")}</ol>`
    : '<p>棋局尚未落子。</p>';
  return heading(modeNames[game.mode]) + `<div class="layout"><section class="board-zone" aria-label="当前局面">
    ${boardHTML({ position, bottom: game.bottom, selected, moves, last, hint, locked: !canPlay,
      movingTo: view.movingTo, cpuLanding: view.cpuLanding, clock: view.clock })}
    </section><aside><section class="panel">
    ${score}${game.mode === "cpu" ? `<p>你执${sideName(game.human)} · ${levels[game.level]}</p>` : ""}
    ${continuationStart ? `<p>续弈起点 · 第 ${continuationStart} 手后</p>` : ""}
    ${notice ? `<p role="status">${escapeHTML(notice)}</p>` : ""}
    <div class="actions match-primary-controls">${primaryControls}</div>
    <div class="actions">${secondaryControls}${button("flip", "翻转棋盘", { disabled: busy })}
      ${view.canReturnToReplay ? button("return-to-replay", "返回原复盘", { disabled: busy }) : ""}</div>
    ${assistance}
    </section>${movePanelHTML("本局着法", history, view.movesExpanded)}
    </aside></div><dialog id="choice" aria-labelledby="choice-title"></dialog>`;
}

export function promotionHTML(file: number, rank: number): string {
  return `<h2 id="choice-title">${file}${ranks[rank - 1]} · 选择升变</h2><div class="actions">
    ${button("promote", "升变", { primary: true })}${button("keep", "不升变")}${button("cancel-choice", "取消")}</div>`;
}

export function confirmHTML(title: string, explanation: string, action: string): string {
  return `<h2 id="choice-title">${escapeHTML(title)}</h2><p>${escapeHTML(explanation)}</p><div class="actions">
    ${button(action, "确认", { primary: true })}${button("cancel-choice", "取消")}</div>`;
}
