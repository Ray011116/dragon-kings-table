import { boardMarkup, createPoints, drawPoints, focusPoint } from "./board";
import { ruleLessons, tryRuleMove } from "./rule-lessons";
import { legalMoves, type Move, type Position } from "./rules";

export function mountRuleLessons(root: HTMLElement, onReturn: () => void): () => void {
  const view = document.createElement("section");
  view.className = "xq-table xq-rule-lessons";
  view.innerHTML = `
    <header class="xq-header">
      <h1>新手规则</h1>
      <button type="button" class="xq-command" data-xq-rules="return">返回对局</button>
    </header>
    <div class="xq-layout">
      <div class="xq-status">
        <span class="xq-seal" data-side="red" aria-hidden="true">帅</span>
        <div><small class="xq-round">红方先行</small><h2></h2></div>
      </div>
      ${boardMarkup(true)}
      <div class="xq-info">
        <label class="xq-practice-picker">选择规则
          <select data-xq-rule-lesson></select>
        </label>
        <p class="xq-hint" data-xq-rule-task></p>
        <p class="xq-hint" data-xq-rule-feedback role="status"></p>
        <button type="button" class="xq-command" data-xq-rules="retry">重试</button>
      </div>
    </div>`;
  const find = <T extends HTMLElement>(selector: string) => view.querySelector<T>(selector)!;
  const points = find(".xq-points");
  const cells = createPoints(points);
  const picker = find<HTMLSelectElement>("[data-xq-rule-lesson]");
  const retry = find('[data-xq-rules="retry"]');
  const feedback = find("[data-xq-rule-feedback]");
  const listeners = new AbortController();
  let lesson = ruleLessons[0]!;
  let position: Position = lesson.position;
  let cursor = lesson.from;
  let selected = false;
  let solved: Move | undefined;
  ruleLessons.forEach((entry, index) => picker.add(new Option(entry.title, String(index))));

  function draw() {
    const targets = new Set(selected ? Array.from(legalMoves(position, lesson.from), move => move[1]) : []);
    drawPoints(cells, position, {
      checked: false, last: solved, cursor: solved ? undefined : cursor,
      selection: { point: selected ? lesson.from : null, targets },
    });
  }

  function reset() {
    lesson = ruleLessons[Number(picker.value)]!;
    position = lesson.position;
    cursor = lesson.from;
    selected = false;
    solved = undefined;
    find("h2").textContent = lesson.title;
    find("[data-xq-rule-task]").textContent = lesson.task;
    feedback.textContent = "";
    draw();
  }

  function pick(to: number) {
    if (solved) return;
    cursor = to;
    if (to === lesson.from) {
      selected = !selected;
      feedback.textContent = selected ? "请选择落点。" : "";
    } else if (!selected) {
      feedback.textContent = "请先选中" + lesson.piece + "。";
    } else {
      const result = tryRuleMove(lesson, to);
      feedback.textContent = result.text;
      if ("position" in result) {
        position = result.position;
        solved = [lesson.from, to];
        selected = false;
        retry.focus();
      }
    }
    draw();
  }

  view.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button || button.disabled) return;
    if (button.dataset.xqRules === "return") onReturn();
    else if (button === retry) { reset(); cells[cursor]!.focus(); }
    else if (button.dataset.xqPoint !== undefined) pick(Number(button.dataset.xqPoint));
  }, { signal: listeners.signal });
  picker.addEventListener("change", reset, { signal: listeners.signal });
  points.addEventListener("keydown", event => {
    cursor = focusPoint(event, cells, cursor);
  }, { signal: listeners.signal });
  root.append(view);
  reset();
  picker.focus();
  return () => { listeners.abort(); view.remove(); };
}
