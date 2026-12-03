import { boardHtml, button, moveBoardFocus, toggleZoom } from "./board-ui";
import { answerLesson, lessons, type Lesson } from "./lessons";

export function mountLessons(root: HTMLElement, leave: () => void): () => void {
  const view = document.createElement("section");
  view.className = "go-table go-lessons";
  view.innerHTML = `<header class="go-heading"><h1>九路入门教学</h1>${button("leave-lessons", "返回围棋桌")}</header>
    <div class="go-layout"><div class="go-board-panel">
      <div class="go-board-head"><strong>9 路练习棋盘</strong>${button("zoom", "放大棋盘")}</div>
      <p data-go-lesson-prompt></p><div class="go-scroll"><div data-go-lesson-board></div></div>
      <p class="go-lesson-feedback" data-go-lesson-feedback role="status"></p>
    </div><aside class="go-panel">
      <label class="go-select">选择练习<select data-go-lesson>${lessons.map((lesson, i) =>
        `<option value="${i}">${lesson.title}</option>`).join("")}</select></label>
      <h2 data-go-lesson-title></h2><p class="go-note" data-go-lesson-explanation></p>
      <div class="go-actions">${button("retry-lesson", "重试本题")}${button("next-lesson", "下一题", true)}</div>
    </aside></div>`;
  const get = <T extends HTMLElement>(selector: string) => view.querySelector<T>(selector)!;
  const board = get("[data-go-lesson-board]");
  const picker = get<HTMLSelectElement>("[data-go-lesson]");
  const notice = get("[data-go-lesson-feedback]");
  const retry = get<HTMLButtonElement>('[data-go-cmd="retry-lesson"]');
  const next = get<HTMLButtonElement>('[data-go-cmd="next-lesson"]');
  let lesson: Lesson = lessons[0];
  let game = lesson.setup();
  let cursor = 40;
  let done = false;

  function choose(index: number) {
    lesson = lessons[index]!;
    picker.selectedIndex = index;
    game = lesson.setup();
    cursor = 40;
    done = false;
    get("[data-go-lesson-title]").textContent = lesson.title;
    get("[data-go-lesson-explanation]").textContent = lesson.explanation;
    get("[data-go-lesson-prompt]").textContent = lesson.prompt;
    notice.textContent = "";
    delete notice.dataset.solved;
    next.disabled = index === lessons.length - 1;
    board.innerHTML = boardHtml(game, true, cursor);
  }

  const controller = new AbortController();
  const options = { signal: controller.signal };
  view.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button") : null;
    if (!target || target.disabled) return;
    if (target.dataset.goPoint !== undefined && !done) {
      cursor = Number(target.dataset.goPoint);
      const outcome = answerLesson(lesson, game, cursor);
      notice.textContent = outcome.feedback;
      notice.dataset.solved = String(outcome.correct);
      if (outcome.correct) {
        done = true;
        board.innerHTML = boardHtml(outcome.board, false, null);
        (next.disabled ? retry : next).focus({ preventScroll: true });
      }
      return;
    }
    switch (target.dataset.goCmd) {
      case "leave-lessons": leave(); break;
      case "zoom": toggleZoom(view, target); break;
      case "retry-lesson": choose(picker.selectedIndex); break;
      case "next-lesson": choose(picker.selectedIndex + 1); break;
    }
  }, options);
  picker.addEventListener("change", () => choose(picker.selectedIndex), options);
  board.addEventListener("keydown", event => {
    if (!done) cursor = moveBoardFocus(board, event, 9) ?? cursor;
  }, options);
  choose(0);
  root.append(view);
  picker.focus({ preventScroll: true });
  return () => {
    controller.abort();
    view.remove();
  };
}
