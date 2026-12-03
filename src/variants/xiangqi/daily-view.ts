import { boardMarkup, createPoints, drawPoints, focusPoint } from "./board";
import { dailyMate, mateAnswers } from "./daily";
import { XiangqiGame, inCheck, legalMoves } from "./rules";

export function mountDaily(root: HTMLElement, onReturn: () => void): () => void {
  const puzzle = dailyMate();
  const view = document.createElement("section");
  view.className = "xq-table xq-daily";
  view.innerHTML = `
    <header class="xq-header">
      <div><p>本机每日题 · <time></time></p><h1>每日杀局</h1></div>
      <button type="button" class="xq-command" data-xq-daily="return">返回对局</button>
    </header>
    <div class="xq-layout">
      <div class="xq-status">
        <span class="xq-seal" data-side="red" aria-hidden="true">帅</span>
        <div><small class="xq-round">红方先行 · 一步将死</small><h2></h2></div>
      </div>
      ${boardMarkup(true)}
      <div class="xq-info">
        <p class="xq-hint" role="status"></p>
        <div class="xq-daily-controls">
          <button type="button" class="xq-command" data-xq-daily="retry">重试</button>
          <button type="button" class="xq-command" data-xq-daily="answers" aria-expanded="false">查看答案</button>
        </div>
        <section class="xq-record" hidden><h3>将死着法</h3><ul></ul></section>
      </div>
    </div>`;
  const find = <T extends HTMLElement>(selector: string) => view.querySelector<T>(selector)!;
  const date = find<HTMLTimeElement>("time");
  date.dateTime = date.textContent = puzzle.dateLabel;
  find("h2").textContent = puzzle.title;
  const points = find(".xq-points");
  const cells = createPoints(points);
  const feedback = find(".xq-hint");
  const answers = find(".xq-record");
  const reveal = find<HTMLButtonElement>('[data-xq-daily="answers"]');
  const retry = find<HTMLButtonElement>('[data-xq-daily="retry"]');
  const listeners = new AbortController();
  let game = new XiangqiGame(puzzle.position);
  let selected: number | null = null;
  let cursor = 84;

  function draw() {
    const { position, history } = game;
    const tried = history.length > 0;
    const targets = new Set(selected === null ? [] : Array.from(legalMoves(position, selected), move => move[1]));
    drawPoints(cells, position, {
      checked: inCheck(position.board, position.turn), last: history[0]?.move,
      cursor: tried ? undefined : cursor, selection: { point: selected, targets },
    });
  }

  function showAnswers(show: boolean) {
    answers.hidden = !show;
    reveal.setAttribute("aria-expanded", String(show));
    reveal.textContent = show ? "收起答案" : "查看答案";
    if (!show) return;
    const list = answers.querySelector("ul")!;
    list.replaceChildren(...mateAnswers(puzzle).map(answer => {
      const row = document.createElement("li");
      const move = document.createElement("strong");
      move.textContent = answer.name;
      const reason = document.createElement("p");
      reason.textContent = answer.explanation;
      row.append(move, reason);
      return row;
    }));
  }

  function reset() {
    game = new XiangqiGame(puzzle.position);
    selected = null;
    cursor = 84;
    feedback.textContent = "请选择能立即将死黑将的一步。";
    showAnswers(false);
    draw();
  }

  function pick(point: number) {
    if (game.history.length) return;
    cursor = point;
    if (selected === point) selected = null;
    else if (game.position.board[point]?.side === "red") selected = point;
    else if (selected !== null) {
      if (!game.play(selected, point)) {
        feedback.textContent = "此步不合法，请选择棋盘上的标记位置。";
        draw();
        return;
      }
      selected = null;
      const name = game.history[0]!.text;
      const solved = game.result?.reason === "mate";
      feedback.textContent = solved ? "答对了！" + name + "将死黑将。" :
        name + "未将死黑将。可重试或查看答案。";
      if (solved) showAnswers(true);
      draw();
      (solved ? reveal : retry).focus();
      return;
    }
    feedback.textContent = selected === null ? "请选择能立即将死黑将的一步。" : "请选择落点。";
    draw();
  }

  view.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button || button.disabled) return;
    switch (button.dataset.xqDaily) {
      case "return": onReturn(); return;
      case "retry": reset(); cells[cursor]!.focus(); return;
      case "answers": showAnswers(answers.hidden); return;
    }
    if (button.dataset.xqPoint !== undefined) pick(Number(button.dataset.xqPoint));
  }, { signal: listeners.signal });
  points.addEventListener("keydown", event => {
    cursor = focusPoint(event, cells, cursor);
  }, { signal: listeners.signal });
  root.append(view);
  reset();
  find('[data-xq-daily="return"]').focus();
  return () => { listeners.abort(); view.remove(); };
}
