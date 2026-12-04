import { Chess, type Move, type Square } from "chess.js";
import { boardCells, moveBoardFocus, names, side } from "./board";
import { exercises, Practice, solutions, type Exercise } from "./practice";
import { ruleLessons } from "./rule-lessons";

export function openPractice(host: HTMLElement, opener: HTMLButtonElement | (() => void)) {
  return openExerciseDialog(host, opener, "离线练习", exercises);
}

export function openRuleLessons(host: HTMLElement, opener: HTMLButtonElement) {
  openExerciseDialog(host, opener, "新手规则", ruleLessons);
}

export function mountRuleLessons(root: HTMLElement, onExit: () => void): () => void {
  const shell = document.createElement("section");
  shell.className = "chess-table";
  const view = document.createElement("section");
  view.className = "ch-practice";
  view.setAttribute("aria-labelledby", "ch-practice-title");
  shell.append(view);
  root.replaceChildren(shell);
  const dispose = mountExercises(view, "新手规则", ruleLessons, onExit);
  view.querySelector<HTMLSelectElement>("[data-practice-exercise]")?.focus();
  return () => { dispose(); shell.remove(); };
}

function openExerciseDialog(host: HTMLElement, opener: HTMLButtonElement | (() => void), title: string, collection: readonly Exercise[]) {
  const dialog = document.createElement("dialog");
  dialog.className = "ch-practice";
  dialog.setAttribute("aria-labelledby", "ch-practice-title");
  const dispose = mountExercises(dialog, title, collection, () => dialog.close());
  dialog.addEventListener("close", () => {
    dispose();
    dialog.remove();
    if (typeof opener === "function") {
      if (host.isConnected) opener();
    } else if (opener.isConnected) opener.focus();
  }, { once: true });
  host.append(dialog);
  dialog.showModal();
  dialog.querySelector<HTMLSelectElement>("[data-practice-exercise]")!.focus();
  return () => { dispose(); dialog.remove(); };
}

function mountExercises(dialog: HTMLElement, title: string, collection: readonly Exercise[], onExit: () => void) {
  const events = new AbortController();
  const options = { signal: events.signal };
  let index = 0;
  let practice = new Practice(collection[index]!);
  let selected: Square | null = null;
  let focusSquare: Square = "a2";
  let promotion: Move[] = [];
  let hint = false;
  let revealed = false;
  let blockedFeedback = "";
  let demonstrationPly: number | null = null;

  function render(focus?: string) {
    const { exercise, attempt } = practice;
    const demo = demonstrationPly !== null && exercise.goal === "king-pawn" ? exercise.demonstration : null;
    const ply = demonstrationPly ?? 0;
    const lastMove = demo ? practice.demonstration[ply - 1] : attempt?.move;
    const position = demo ? new Chess(lastMove?.after ?? exercise.fen) : practice.position;
    const demoFinished = ply === practice.demonstration.length;
    const feedback = demo ? (lastMove ? `示范第 ${ply} 手 · ${lastMove.san}` : `示范起始局面 · ${side(position.turn())}先走`)
      : attempt ? `${attempt.move.san} · ${attempt.feedback}`
        : promotion.length ? "请选择升变棋子。" : blockedFeedback || `${side(position.turn())}行棋${position.isCheck() ? " · 被将军" : ""}`;
    dialog.innerHTML = `<header class="ch-heading">
      <h2 id="ch-practice-title">${title}</h2>
      <button type="button" data-practice="close">返回棋桌</button></header>
      <div class="ch-layout"><div>
        <div class="ch-board" role="group" aria-label="练习棋盘，白方在下，方向键移动焦点">
          ${boardCells(position, demo ? null : selected, focusSquare, !demo && !attempt && !promotion.length, lastMove)}
        </div>
        ${!demo && promotion.length ? `<div class="ch-choices" role="group" aria-label="选择升变棋子">
          ${promotion.map(move => `<button type="button" data-promote="${move.lan}">${names[move.promotion!]}</button>`).join("")}
          <button type="button" data-practice="cancel-promotion">取消升变</button></div>` : ""}
      </div><section class="ch-panel">
        <label>${exercise.rule ? "选择课程" : "选择例题"}<select data-practice-exercise>${collection.map((item, i) =>
          `<option value="${i}" ${i === index ? "selected" : ""}>${item.title}</option>`).join("")}</select></label>
        ${exercise.rule ? `<p class="ch-lesson-rule">${exercise.rule}</p>` : ""}
        <p>${demo ? "固定示范，双方都按选定的变化落子。" : exercise.instruction}</p>
        <p data-practice-feedback role="status">${feedback}</p>
        ${demo ? `<section data-practice-demonstration aria-label="固定示范">
          <div class="ch-choices">
            <button type="button" data-practice="demo-prev" ${ply === 0 ? "disabled" : ""}>上一步</button>
            <button type="button" data-practice="demo-next" ${demoFinished ? "disabled" : ""}>下一步</button>
            <button type="button" data-practice="demo-exit">返回答题</button></div>
          <p aria-live="polite" ${demoFinished ? "data-practice-demo-conclusion" : ""}>${demoFinished ? demo.conclusion : demo.guide}</p>
        </section>` : `<div class="ch-choices">
          <button type="button" data-practice="hint" ${hint ? "disabled" : ""}>提示</button>
          <button type="button" data-practice="solution" ${revealed ? "disabled" : ""}>查看答案</button>
          <button type="button" data-practice="retry">重试</button>
          ${exercise.goal === "king-pawn" ? '<button type="button" data-practice="demo">观看固定示范</button>' : ""}</div>
        ${hint ? `<p data-practice-hint>${exercise.hint}</p>` : ""}
        ${revealed || attempt?.solved ? `<div data-practice-answer>${revealed ? `<p>答案 ${solutions(exercise).join("、")}</p>` : ""}
          <p>${exercise.explanation}</p></div>` : ""}`}
      </section></div>`;
    if (focus) dialog.querySelector<HTMLElement>(focus)?.focus();
  }

  function reset() {
    practice.retry();
    selected = null;
    promotion = [];
    hint = false;
    revealed = false;
    blockedFeedback = "";
    demonstrationPly = null;
  }

  function play(move: Move) {
    if (!practice.play(move)) return;
    selected = null;
    promotion = [];
    render('[data-practice="retry"]');
  }

  function pick(square: Square) {
    if (demonstrationPly !== null || practice.attempt || promotion.length) return;
    focusSquare = square;
    blockedFeedback = "";
    if (selected) {
      const moves = practice.position.moves({ square: selected, verbose: true }).filter(move => move.to === square);
      if (moves.length > 1) {
        promotion = moves;
        return render("[data-promote]");
      }
      if (moves[0]) return play(moves[0]);
      const blocked = practice.exercise.blocked;
      if (blocked?.from === selected && blocked.to === square) {
        blockedFeedback = blocked.feedback;
        return render(`[data-chess-square="${square}"]`);
      }
    }
    selected = selected !== square && practice.position.get(square)?.color === practice.position.turn() ? square : null;
    render(`[data-chess-square="${square}"]`);
  }

  dialog.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button || button.disabled) return;
    const { chessSquare, practice: action, promote } = button.dataset;
    if (chessSquare) return pick(chessSquare as Square);
    if (promote) {
      const choice = promotion.find(move => move.lan === promote);
      if (choice) play(choice);
      return;
    }
    if (action === "close") return onExit();
    if (action === "demo" && practice.demonstration.length) {
      demonstrationPly = 0;
      return render('[data-practice="demo-next"]');
    }
    if (action === "demo-exit") {
      demonstrationPly = null;
      return render('[data-practice="demo"]');
    }
    if (demonstrationPly !== null && (action === "demo-prev" || action === "demo-next")) {
      demonstrationPly += action === "demo-prev" ? -1 : 1;
      const focusAction = demonstrationPly === 0 ? "demo-next" :
        demonstrationPly === practice.demonstration.length ? "demo-prev" : action;
      return render(`[data-practice="${focusAction}"]`);
    }
    if (action === "retry") {
      reset();
      return render(`[data-chess-square="${focusSquare}"]`);
    }
    if (action === "cancel-promotion") {
      promotion = [];
      return render(`[data-chess-square="${focusSquare}"]`);
    }
    if (action === "hint") hint = true;
    if (action === "solution") revealed = true;
    render('[data-practice="retry"]');
  }, options);
  dialog.addEventListener("change", event => {
    if (!(event.target instanceof HTMLSelectElement)) return;
    index = Number(event.target.value);
    practice = new Practice(collection[index]!);
    reset();
    render("[data-practice-exercise]");
  }, options);
  dialog.addEventListener("keydown", event => {
    focusSquare = moveBoardFocus(dialog, event) ?? focusSquare;
  }, options);
  render();
  return () => events.abort();
}
