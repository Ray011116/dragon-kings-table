import { boardHTML, escapeHTML, type Source } from "./board-ui";
import { dailyPuzzleLabel, isPublishedDaily, type DailyChallenge } from "./daily";
import { mistakeId } from "./tsume-mistakes";
import { levels } from "./game";
import tanukiLicense from "./licenses/tanuki-tsume-shogi.txt?raw";
import { button, heading } from "./match-ui";
import { afterMove, enteringKing, moveLabel, sideName, type Move } from "./shogi";
import {
  endgames, lessonTopics, lessons, puzzles, rules, trainingTitles, type Content, type TrainingRoute,
} from "./training-content";
import type { Training } from "./training";

function externalDailySource(challenge: DailyChallenge): string {
  if (isPublishedDaily(challenge)) {
    const id = challenge.puzzle.id.slice("shogigame-".length);
    const href = "https://shogi.numberplace20.com/puzzles/" + id + "?d=" + encodeURIComponent(challenge.date);
    return `<p class="daily-source">题源 <a href="${href}" target="_blank" rel="noopener noreferrer">shogi.numberplace20.com</a></p>`;
  }
  if (!/^tanuki-3-\d+$/.test(challenge.puzzle.id)) return "";
  return `<details class="daily-source">
    <summary>题源　たぬき詰将棋 · MIT</summary>
    <p><a href="https://github.com/tokuhirom/tanuki-tsume-shogi/tree/c48be7c500e9440f9a36933c838741ef33ba4066" target="_blank" rel="noopener noreferrer">查看题库</a></p>
    <pre>${escapeHTML(tanukiLicense)}</pre></details>`;
}

export function dailyHTML(date: string, challenges: DailyChallenge[] | undefined, error: string): string {
  const title = heading("每日诘将棋");
  const notice = error ? `<div class="notice" role="alert">${escapeHTML(error)}
    ${button("daily-load", "重试")}</div>` : "";
  if (!challenges) return title + (notice || '<p class="notice" role="status">正在获取每日题…</p>');

  const groups = new Map<string, DailyChallenge[]>();
  for (const challenge of challenges) {
    const day = groups.get(challenge.date);
    if (day) day.push(challenge);
    else groups.set(challenge.date, [challenge]);
  }
  const days = [...groups].map(([day, items]) => {
    const label = escapeHTML(day);
    const cards = items.map(challenge => {
      const { puzzle, solved, moves } = challenge;
      const action = solved ? "已完成 · 查看" : moves.length ? "继续解题" : "开始解题";
      return `<button type="button" class="card training-card" data-action="daily-start" data-date="${label}"
        data-id="${escapeHTML(puzzle.id)}" data-plies="${puzzle.plies}">
        <strong>${dailyPuzzleLabel(puzzle.plies)}</strong><span>${isPublishedDaily(challenge) ? "" : "此前保存 · "}${action}</span></button>`;
    }).join("");
    return `<section><h2 class="section-title">${day === date ? "今天 · " : ""}<time datetime="${label}">${label}</time>
      <span>${items.filter(item => item.solved).length} / ${items.length} 已完成</span></h2>
      <div class="cards">${cards}</div></section>`;
  }).join("");
  return title + notice + days;
}

function card(training: Training, content: Content, text: string): string {
  const complete = training.completed(content);
  return `<button type="button" class="card training-card" data-action="training-open" data-id="${content.id}">
    <strong>${escapeHTML(content.title)}</strong>${text ? `<span>${escapeHTML(text)}</span>` : ""}
    ${complete ? '<span class="card-meta">已完成</span>' : ""}</button>`;
}

function listHTML(training: Training, route: TrainingRoute): string {
  let body: string;
  if (route === "tsume") {
    if (training.reviewingMistakes) {
      const entries = training.mistakes.entries;
      const group = (mastered: boolean) => {
        const items = entries.filter(item => item.mastered === mastered);
        return `<h2 class="section-title">${mastered ? "已掌握" : "待复练"} <span>${items.length}</span></h2>` +
          (items.length ? `<div class="cards">${items.map(item => `<button type="button" class="card training-card"
            data-action="mistake-open" data-id="${escapeHTML(mistakeId(item))}">
            <strong>${escapeHTML(item.puzzle.title)}</strong><span>${dailyPuzzleLabel(item.puzzle.plies)}
            · ${item.date ? escapeHTML(item.date) + " 每日诘将棋" : "内置题库"}</span></button>`).join("")}</div>`
            : `<p>${mastered ? "独立解出的错题会显示在这里。" : "当前没有待复练的题。答错或查看解答后会自动收录。"}</p>`);
      };
      return heading("错题复练") + `<div class="actions">${button("mistake-exit", "返回诘将棋")}</div>` + group(false) + group(true);
    }
    const pending = training.mistakes.entries.filter(item => !item.mastered).length;
    body = `<div class="actions">${button("mistake-list", pending ? `错题复练 · ${pending}` : "错题复练")}</div>` +
      '<p class="training-intro">你执先。进攻的每一步都要王手，手数包括守方的应手。其余可用的棋子归守方。</p>' +
      ([1, 3, 5] as const).map(plies => {
        const category = puzzles.filter(item => item.plies === plies);
        return `<h2 class="section-title">${dailyPuzzleLabel(plies)} <span>${category.filter(item =>
          training.completed(item)).length} / ${category.length}</span></h2>
          <div class="cards">${category.map(item => card(training, item, "")).join("")}</div>`;
      }).join("");
  } else if (route === "endgame") {
    body = '<div class="cards">' + endgames.map(item => card(training, item, sideName(item.human) + " · " + item.objective)).join("") + '</div>';
  } else if (route === "rules") {
    body = '<div class="cards">' + rules.map(item => card(training, item, item.intro)).join("") + '</div>';
  } else {
    body = Object.entries({ ...lessonTopics, other: "其他课程" }).map(([topic, title]) => {
      const items = lessons.filter(item => (item.topic ?? "other") === topic);
      if (!items.length) return "";
      const complete = items.filter(item => training.completed(item)).length;
      return `<section><h2 class="section-title">${title} <span>${complete} / ${items.length}</span></h2>
        <div class="cards">${items.map(item => card(training, item, item.intro)).join("")}</div></section>`;
    }).join("");
    const saved = training.resumableLesson;
    if (saved) {
      const caption = "继续 " + escapeHTML(saved.content.title) + " · 第 " + (saved.index + 1) + " 步";
      body = '<div class="actions">' + button("training-resume", caption, { primary: true }) + '</div>' + body;
    }
  }
  const error = training.progressError ? `<div class="notice" role="alert">${escapeHTML(training.progressError)}
    ${button("training-load", "重新读取")}</div>` : "";
  return heading(trainingTitles[route]) + error + body;
}

export function trainingHTML(training: Training, route: TrainingRoute | "daily", selected: Source | undefined, targets: Move[]): string {
  const current = training.session;
  const frame = training.frame;
  if (!current || !frame) return route === "daily" ? "" : listHTML(training, route);
  let instruction: string;
  let controls = "";
  let detail = "";
  let message = current.message;
  let attemptReason = "";
  let showTargets = true;
  let displayedMoves = targets;

  if (current.kind === "tsume") {
    const { answer, attempt } = current;
    instruction = answer ? "解答 · 第 " + answer.index + " / " + (answer.frames.length - 1) + " 手" :
      dailyPuzzleLabel(current.content.plies) + (attempt ? " · 试走至第 " + current.used + " 手" :
        " · 已走 " + current.used + " / " + current.content.plies + " 手");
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
      attemptReason = attempt?.reason ?? "";
      if (training.busy && !message) message = training.movingTo !== undefined ? "落子中…" : "正在验证将死路线…";
      controls = (attempt ? button("training-retry-move", "回到错着前", { primary: true, disabled: training.busy }) :
        button("training-hint", "提示", { disabled: !training.playable })) +
        button("training-answer", "查看解答", { disabled: training.busy }) +
        `<button class="button" type="button" data-action="training-guide" aria-pressed="${training.guide}">走法指引 · ${training.guide ? "开" : "关"}</button>`;
      if (current.complete && !current.daily && !current.review) {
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
      if (training.searchingEndgameHint) {
        message = "正在分析下一手…";
        controls = button("training-endgame-hint-cancel", "取消提示");
      } else {
        controls = button("training-endgame-hint", "提示下一手", { disabled: !training.playable });
        if (training.busy) message = "CPU 思考中…";
        else if (training.playable) message = (current.position.checked ? "正被王手。" : "") + (message || "轮到你走。");
        else controls += button("training-continue", "继续 CPU", { primary: true });
      }
      if (training.playable && game.moves.length < 500 && enteringKing(current.position, current.position.color)) {
        controls += button("training-declare", "入玉宣言");
      }
    }
  }

  const daily = current.kind === "tsume" ? current.daily : undefined;
  const review = current.kind === "tsume" ? current.review : undefined;
  const mastery = review && training.mistakes.entries.find(item => mistakeId(item) === mistakeId(review))?.mastered;
  return `<header class="page-heading"><h1>${escapeHTML(current.content.title)}</h1>
  ${button("training-back", review ? "返回错题列表" : daily ? "返回每日诘将棋" : "返回列表", { disabled: training.savingDaily })}</header>
  <div class="layout"><section class="board-zone" aria-label="练习棋盘">
    ${boardHTML({ position: frame.position, bottom: current.bottom, selected, moves: displayedMoves, last: frame.last,
      hint: current.kind === "lesson" ? undefined : current.hint, movingTo: training.movingTo, locked: !training.playable, showTargets })}
  </section><aside><section class="panel training-detail">
    <h2>${escapeHTML(instruction)}</h2>
    ${daily ? `<p><time datetime="${escapeHTML(daily.date)}">${escapeHTML(daily.date)}</time> · 每日诘将棋</p>` : ""}
    ${review ? `<p>错题复练 · ${mastery ? "已掌握" : "待复练"}${review.date ? " · " + escapeHTML(review.date) + " 每日诘将棋" : ""}</p>` : ""}
    ${review && current.kind === "tsume" && current.complete && !mastery ? "<p>重新开始并独立解出，即可标记为已掌握。</p>" : ""}
    ${current.kind === "lesson" ? `<p>${escapeHTML(current.content.intro)}</p>` : ""}
    ${current.kind === "tsume" && current.hint && current.used === 0 ? `<p>${escapeHTML(current.content.theme)}</p>` : ""}
    ${(review ? mastery : daily ? daily.solved : training.completed(current.content)) ? '<p class="training-complete">已完成</p>' : ""}
    ${attemptReason ? `<p>${escapeHTML(attemptReason)}</p>` : ""}
    ${message ? `<p role="status">${escapeHTML(message)}</p>` : ""}
    <div class="actions">${controls}${button("training-retry", "重新开始", { disabled: Boolean(daily && training.busy) })}${button("training-flip", "翻转棋盘")}</div>
    ${daily ? externalDailySource(daily) : ""}
  </section>${detail}</aside></div><dialog id="choice" aria-labelledby="choice-title"></dialog>`;
}
