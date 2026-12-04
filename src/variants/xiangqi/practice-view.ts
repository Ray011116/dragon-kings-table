import { boardMarkup, createPoints, drawPoints, focusPoint } from "./board";
import { ExerciseGame, exerciseAnswers, exerciseTitle, threeMateLimit, type Exercise, type Phase } from "./practice";
import { iccsPoint } from "./record";
import { XiangqiGame, inCheck, legalMoves, type Position } from "./rules";

const objective = {
  defend: "红帅被黑炮将军。请在应将的同时吃掉黑炮。",
  mate: "先将军，并迫使黑方只有一着可走，再一步将死黑将。",
  "three-mate": "红方先行，三步内将死。红方每步都须将军，且黑方无论如何应将都要有杀法。",
};

function reason(phase: Phase, position: Position, remaining: number): string {
  if (phase === "defend") return "黑炮以红兵为炮架。用车或马吃炮都能解除将军。移帅虽然也可解将，但黑炮还在。";
  if (phase === "first-check") return "车进底线封住左右，黑将只能走 e8。车平中路封住 e8，黑将也不能与红帅照面，只能走 f9。";
  if (phase === "attack") {
    if (remaining === threeMateLimit) return "兵四进一和马三进五都能把黑将逼离原位。马将允许黑士在 e8 垫将，也允许黑将横移，两路都要有后续。";
    if (remaining === 1) return "最后一着要同时堵住黑将移动、吃子和垫将的机会。";
    return position.board[iccsPoint("f8")]?.kind === "soldier" ?
      "车三平五直将。黑士可从 d9 到 e8 垫将，红车再吃士，把黑将封在底线。" :
      "马五进七继续将军。黑将可能退到 f9 或进到 e8，留意红车在底线和中路的攻击路线。";
  }
  return position.board[iccsPoint("e8")]?.kind === "general" ?
    "红兵可以进 f8 横将，也可以平 e7 直将。车封住底线，马协助封住退路。" :
    "红兵进 f8 可直将，红马跳到 h8 也能将军。中路的车与兵马合力封住退路。";
}

export function mountPractice(root: HTMLElement, onReturn: () => void): () => void {
  const view = document.createElement("section");
  view.className = "xq-table xq-practice";
  view.innerHTML = `
    <header class="xq-header">
      <div><p>本机练习</p><h1>解将与残局练习</h1></div>
      <button type="button" class="xq-command" data-xq-practice="return">返回对局</button>
    </header>
    <div class="xq-layout">
      <div class="xq-status">
        <span class="xq-seal" data-side="red" aria-hidden="true">帅</span>
        <div><small class="xq-round"></small><h2></h2></div>
      </div>
      ${boardMarkup(true)}
      <div class="xq-info">
        <label class="xq-practice-picker">选择练习
          <select data-xq-exercise>${Object.entries(exerciseTitle).map(([id, title]) =>
            `<option value="${id}">${title}</option>`).join("")}</select>
        </label>
        <p class="xq-hint" role="status"></p>
        <div class="xq-practice-controls">
          <button type="button" class="xq-command" data-xq-practice="retry">重试</button>
          <button type="button" class="xq-command" data-xq-practice="answers" aria-expanded="false">查看答案</button>
        </div>
        <section class="xq-record" hidden><h3>可行着法</h3><p></p><p></p></section>
      </div>
    </div>`;
  const find = <T extends HTMLElement>(selector: string) => view.querySelector<T>(selector)!;
  const points = find(".xq-points");
  const cells = createPoints(points);
  const picker = find<HTMLSelectElement>("[data-xq-exercise]");
  const feedback = find(".xq-hint");
  const answers = find(".xq-record");
  const reveal = find<HTMLButtonElement>('[data-xq-practice="answers"]');
  const retry = find<HTMLButtonElement>('[data-xq-practice="retry"]');
  const listeners = new AbortController();
  let session = new ExerciseGame("defend");
  let answerPosition = session.game.position;
  let answerPhase = session.phase;
  let answerRemaining = session.redMovesLeft;
  let selected: number | null = null;
  let cursor = iccsPoint("e0");

  function draw() {
    const { position, history } = session.game;
    const stopped = session.phase === "solved" || session.phase === "retry";
    const checked = inCheck(position.board, position.turn);
    find("h2").textContent = exerciseTitle[session.exercise];
    find(".xq-round").textContent = session.phase === "solved" ? "练习完成" :
      stopped ? "可重试" : checked ? "红方应将" : session.phase === "attack" ?
      "第 " + (threeMateLimit + 1 - session.redMovesLeft) + " 步 · " + (session.redMovesLeft === 1 ? "一步将死" : "连续将军") :
      session.phase === "finish" ? "第二步 · 一步将死" : "第一步 · 将军";
    const targets = new Set(selected === null ? [] : Array.from(legalMoves(position, selected), move => move[1]));
    drawPoints(cells, position, {
      checked, last: history.at(-1)?.move, cursor: stopped ? undefined : cursor,
      selection: { point: selected, targets },
    });
  }

  function showAnswers(show: boolean) {
    answers.hidden = !show;
    reveal.setAttribute("aria-expanded", String(show));
    reveal.textContent = show ? "收起答案" : "查看答案";
    if (!show) return;
    const names = exerciseAnswers(session.exercise, answerPosition, answerPhase, answerRemaining).map(move => {
      const game = new XiangqiGame(answerPosition);
      game.play(...move);
      return game.history[0]!.text;
    });
    const [moves, explanation] = answers.querySelectorAll("p");
    moves!.textContent = names.join("、");
    explanation!.textContent = reason(answerPhase, answerPosition, answerRemaining);
  }

  function reset(exercise: Exercise) {
    session = new ExerciseGame(exercise);
    answerPosition = session.game.position;
    answerPhase = session.phase;
    answerRemaining = session.redMovesLeft;
    selected = null;
    cursor = iccsPoint(exercise === "defend" ? "e0" : "d0");
    feedback.textContent = objective[exercise];
    showAnswers(false);
    draw();
  }

  function pick(point: number) {
    if (session.phase === "solved" || session.phase === "retry") return;
    cursor = point;
    if (selected === point) selected = null;
    else if (session.game.position.board[point]?.side === "red") selected = point;
    else if (selected !== null) {
      const result = session.play([selected, point]);
      feedback.textContent = result.text;
      if (result.legal) {
        selected = null;
        if (session.phase === "finish" || session.phase === "attack") {
          answerPhase = session.phase;
          answerPosition = session.game.position;
          answerRemaining = session.redMovesLeft;
        }
        showAnswers(false);
      }
      draw();
      if (session.game.history.length && cells[cursor]!.disabled) retry.focus();
      return;
    }
    draw();
  }

  view.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button || button.disabled) return;
    switch (button.dataset.xqPractice) {
      case "return": onReturn(); return;
      case "retry": reset(session.exercise); cells[cursor]!.focus(); return;
      case "answers": showAnswers(answers.hidden); return;
    }
    if (button.dataset.xqPoint !== undefined) pick(Number(button.dataset.xqPoint));
  }, { signal: listeners.signal });
  picker.addEventListener("change", () => reset(picker.value === "three-mate" ? "three-mate" :
    picker.value === "mate" ? "mate" : "defend"), { signal: listeners.signal });
  points.addEventListener("keydown", event => {
    cursor = focusPoint(event, cells, cursor);
  }, { signal: listeners.signal });
  root.append(view);
  reset("defend");
  picker.focus();
  return () => { listeners.abort(); view.remove(); };
}
