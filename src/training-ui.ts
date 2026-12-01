import { boardHTML, escapeHTML, type Source } from "./board-ui";
import { levels } from "./game";
import { button, heading } from "./match-ui";
import { afterMove, enteringKing, moveLabel, sideName, type Move } from "./shogi";
import {
  endgames, lessons, puzzles, rules, trainingTitles, type Content, type TrainingRoute,
} from "./training-content";
import type { Training } from "./training";

const puzzleLabels = { 1: "一手诘", 3: "三手诘", 5: "五手诘" };

function card(training: Training, content: Content, text: string): string {
  const complete = training.completed(content);
  return `<button type="button" class="card training-card" data-action="training-open" data-id="${content.id}">
    <strong>${escapeHTML(content.title)}</strong>${text ? `<span>${escapeHTML(text)}</span>` : ""}
    ${complete ? '<span class="card-meta">已完成</span>' : ""}</button>`;
}

function listHTML(training: Training, route: TrainingRoute): string {
  let body: string;
  if (route === "tsume") {
    body = '<p class="training-intro">你执先。进攻的每一步都要王手，手数包括守方的应手。其余可用的棋子归守方。</p>' +
      ([1, 3, 5] as const).map(plies => {
        const category = puzzles.filter(item => item.plies === plies);
        return `<h2 class="section-title">${puzzleLabels[plies]} <span>${category.filter(item =>
          training.completed(item)).length} / ${category.length}</span></h2>
          <div class="cards">${category.map(item => card(training, item, "")).join("")}</div>`;
      }).join("");
  } else if (route === "endgame") {
    body = '<div class="cards">' + endgames.map(item => card(training, item, sideName(item.human) + " · " + item.objective)).join("") + '</div>';
  } else {
    body = '<div class="cards">' + (route === "rules" ? rules : lessons).map(item => card(training, item, item.intro)).join("") + '</div>';
  }
  const error = training.progressError ? `<div class="notice" role="alert">${escapeHTML(training.progressError)}
    ${button("training-load", "重新读取")}</div>` : "";
  return heading(trainingTitles[route]) + error + body;
}

export function trainingHTML(training: Training, route: TrainingRoute, selected: Source | undefined, targets: Move[]): string {
  const current = training.session;
  const frame = training.frame;
  if (!current || !frame) return listHTML(training, route);
  let instruction: string;
  let controls = "";
  let detail = "";
  let message = current.message;
  let showTargets = true;
  let displayedMoves = targets;

  if (current.kind === "tsume") {
    const answer = current.answer;
    instruction = answer ? "解答 · 第 " + answer.index + " / " + (answer.frames.length - 1) + " 手" :
      puzzleLabels[current.content.plies] + " · 已走 " + current.used + " / " + current.content.plies + " 手";
    showTargets = training.guide;
    if (showTargets) displayedMoves = targets.filter(move => afterMove(frame.position, move).checked);
    if (answer) {
      message = "";
      detail = `<section class="panel"><h2>参考解答</h2><ol class="review-moves">
        ${answer.frames.map((entry, index) => `<li><button type="button" data-action="training-seek"
          data-ply="${index}"${index === answer.index ? ' aria-current="step"' : ""}>
          <span>${index}</span>${entry.last ? escapeHTML(moveLabel(entry.last)) : "初始局面"}</button></li>`).join("")}
        </ol></section>`;
      controls = button("training-answer-close", "返回练习", { primary: true });
    } else {
      if (training.busy) message = "正在验证将死路线…";
      controls = button("training-hint", "提示", { disabled: !training.playable }) +
        button("training-answer", "查看解答", { disabled: training.busy }) +
        `<button class="button" type="button" data-action="training-guide" aria-pressed="${training.guide}">走法指引 · ${training.guide ? "开" : "关"}</button>`;
      if (current.complete) {
        const next = puzzles[puzzles.indexOf(current.content) + 1];
        if (next) controls = `<button type="button" class="button primary" data-action="training-open" data-id="${next.id}">下一题</button>` + controls;
      }
    }
  } else if (current.kind === "lesson") {
    const lesson = current.content;
    instruction = "第 " + (current.index + 1) + " / " + lesson.steps.length + " 步";
    detail = `<section class="panel"><h2>动手练习</h2><p>${escapeHTML(lesson.steps[current.index]!.goal)}</p></section>`;
    if (current.passed && current.index + 1 < lesson.steps.length) {
      controls = button("training-step", "下一步", { primary: true });
    }
  } else {
    const { game, content } = current;
    instruction = "你执" + sideName(game.human) + " · " + levels[content.level] + " · " + game.moves.length + " 手";
    detail = `<section class="panel"><h2>练习目标</h2><p>${escapeHTML(content.objective)}</p></section>`;
    if (!game.result) {
      if (training.busy) message = "CPU 思考中…";
      else if (training.playable) message = (current.position.checked ? "正被王手。" : "") + (message || "轮到你走。");
      else controls = button("training-continue", "继续 CPU", { primary: true });
      if (training.playable && game.moves.length < 500 && enteringKing(current.position, current.position.color)) {
        controls += button("training-declare", "入玉宣言");
      }
    }
  }

  return `<header class="page-heading"><h1>${escapeHTML(current.content.title)}</h1>${button("training-back", "返回列表")}</header>
  <div class="layout"><section class="board-zone" aria-label="练习棋盘">
    ${boardHTML({ position: frame.position, bottom: current.bottom, selected, moves: displayedMoves, last: frame.last,
      hint: current.kind === "tsume" ? current.hint : undefined, locked: !training.playable, showTargets })}
  </section><aside><section class="panel training-detail">
    <h2>${escapeHTML(instruction)}</h2>
    ${current.kind === "lesson" ? `<p>${escapeHTML(current.content.intro)}</p>` : ""}
    ${current.kind === "tsume" && current.hint && current.used === 0 ? `<p>${escapeHTML(current.content.theme)}</p>` : ""}
    ${training.completed(current.content) ? '<p class="training-complete">已完成</p>' : ""}
    ${message ? `<p role="status">${escapeHTML(message)}</p>` : ""}
    <div class="actions">${controls}${button("training-retry", "重新开始")}${button("training-flip", "翻转棋盘")}</div>
  </section>${detail}</aside></div><dialog id="choice" aria-labelledby="choice-title"></dialog>`;
}
