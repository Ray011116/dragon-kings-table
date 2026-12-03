import type { Move, Square } from "chess.js";
import { boardCells, moveBoardFocus, names, side } from "./board";
import { exercises, Practice, solutions } from "./practice";

export function openPractice(host: HTMLElement, opener: HTMLButtonElement | (() => void)) {
  const dialog = document.createElement("dialog");
  dialog.className = "ch-practice";
  dialog.setAttribute("aria-labelledby", "ch-practice-title");
  let index = 0;
  let practice = new Practice(exercises[index]!);
  let selected: Square | null = null;
  let focusSquare: Square = "a2";
  let promotion: Move[] = [];
  let hint = false;
  let revealed = false;

  function render(focus?: string) {
    const { exercise, position, attempt } = practice;
    dialog.innerHTML = `<header class="ch-heading">
      <h2 id="ch-practice-title">离线练习</h2>
      <button type="button" data-practice="close">返回棋桌</button></header>
      <div class="ch-layout"><div>
        <div class="ch-board" role="group" aria-label="练习棋盘，白方在下，方向键移动焦点">
          ${boardCells(position, selected, focusSquare, !attempt && !promotion.length, attempt?.move)}
        </div>
        ${promotion.length ? `<div class="ch-choices" role="group" aria-label="选择升变棋子">
          ${promotion.map(move => `<button type="button" data-promote="${move.lan}">${names[move.promotion!]}</button>`).join("")}
          <button type="button" data-practice="cancel-promotion">取消升变</button></div>` : ""}
      </div><section class="ch-panel">
        <label>选择例题<select data-practice-exercise>${exercises.map((item, i) =>
          `<option value="${i}" ${i === index ? "selected" : ""}>${item.title}</option>`).join("")}</select></label>
        <p>${exercise.instruction}</p>
        <p data-practice-feedback role="status">${attempt ? `${attempt.move.san} · ${attempt.feedback}`
          : promotion.length ? "请选择升变棋子。" : `${side(position.turn())}行棋`}</p>
        <div class="ch-choices">
          <button type="button" data-practice="hint" ${hint ? "disabled" : ""}>提示</button>
          <button type="button" data-practice="solution" ${revealed ? "disabled" : ""}>查看答案</button>
          <button type="button" data-practice="retry">重试</button></div>
        ${hint ? `<p data-practice-hint>${exercise.hint}</p>` : ""}
        ${revealed || attempt?.solved ? `<div data-practice-answer>${revealed ? `<p>答案 ${solutions(exercise).join("、")}</p>` : ""}
          <p>${exercise.explanation}</p></div>` : ""}
      </section></div>`;
    if (focus) dialog.querySelector<HTMLElement>(focus)?.focus();
  }

  function reset() {
    practice.retry();
    selected = null;
    promotion = [];
    hint = false;
    revealed = false;
  }

  function play(move: Move) {
    if (!practice.play(move)) return;
    selected = null;
    promotion = [];
    render('[data-practice="retry"]');
  }

  function pick(square: Square) {
    if (practice.attempt || promotion.length) return;
    focusSquare = square;
    if (selected) {
      const moves = practice.position.moves({ square: selected, verbose: true }).filter(move => move.to === square);
      if (moves.length > 1) {
        promotion = moves;
        return render("[data-promote]");
      }
      if (moves[0]) return play(moves[0]);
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
    if (action === "close") return dialog.close();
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
  });
  dialog.addEventListener("change", event => {
    if (!(event.target instanceof HTMLSelectElement)) return;
    index = Number(event.target.value);
    practice = new Practice(exercises[index]!);
    reset();
    render("[data-practice-exercise]");
  });
  dialog.addEventListener("keydown", event => {
    focusSquare = moveBoardFocus(dialog, event) ?? focusSquare;
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (typeof opener === "function") {
      if (host.isConnected) opener();
    } else if (opener.isConnected) opener.focus();
  }, { once: true });
  render();
  host.append(dialog);
  dialog.showModal();
  dialog.querySelector<HTMLSelectElement>("[data-practice-exercise]")!.focus();
  return () => dialog.remove();
}
