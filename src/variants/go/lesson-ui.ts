import { boardHtml, button, moveBoardFocus, toggleZoom } from "./board-ui";
import { answerGuidedLesson, answerLesson, lessons, type Lesson, type LessonMove } from "./lessons";

export function mountLessons(root: HTMLElement, leave: () => void): () => void {
  const view = document.createElement("section");
  view.className = "go-table go-lessons";
  view.innerHTML = `<header class="go-heading"><h1>围棋入门与局部练习</h1>${button("leave-lessons", "返回围棋桌")}</header>
    <div class="go-layout"><div class="go-board-panel">
      <div class="go-board-head"><strong>9 路练习棋盘</strong>${button("zoom", "放大棋盘")}</div>
      <p data-go-lesson-prompt></p><div class="go-scroll"><div data-go-lesson-board></div></div>
      <div class="go-actions" data-go-lesson-pass hidden>${button("pass-lesson", "停着", true)}</div>
      <div class="go-actions" data-go-lesson-demo hidden>${button("show-lesson-move", "看下一手", true)}</div>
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
  const prompt = get("[data-go-lesson-prompt]");
  const pass = get("[data-go-lesson-pass]");
  const demo = get("[data-go-lesson-demo]");
  const showMove = get<HTMLButtonElement>('[data-go-cmd="show-lesson-move"]');
  const retry = get<HTMLButtonElement>('[data-go-cmd="retry-lesson"]');
  const next = get<HTMLButtonElement>('[data-go-cmd="next-lesson"]');
  let lesson: Lesson = lessons[0];
  let game = lesson.setup();
  let cursor = 40;
  let done = false;
  let step = 0;

  const currentStep = () => "steps" in lesson ? lesson.steps[step] : undefined;

  function renderExercise() {
    const focused = board.contains(document.activeElement);
    const current = currentStep();
    prompt.textContent = current?.prompt ?? ("prompt" in lesson ? lesson.prompt : "");
    pass.hidden = current?.move.type !== "pass";
    demo.hidden = !(current && "demonstrate" in current && current.demonstrate);
    const interactive = !done && demo.hidden;
    board.innerHTML = boardHtml(game, interactive, interactive ? cursor : null);
    if (focused && interactive) board.querySelector<HTMLButtonElement>(`[data-go-point="${cursor}"]`)?.focus({ preventScroll: true });
  }

  function choose(index: number) {
    lesson = lessons[index]!;
    picker.selectedIndex = index;
    game = lesson.setup();
    cursor = 40;
    done = false;
    step = 0;
    get("[data-go-lesson-title]").textContent = lesson.title;
    get("[data-go-lesson-explanation]").textContent = lesson.explanation;
    notice.textContent = "";
    delete notice.dataset.solved;
    next.disabled = index === lessons.length - 1;
    renderExercise();
  }

  function attempt(move: LessonMove) {
    if (done) return;
    const wasDemonstrating = !demo.hidden;
    const outcome = "steps" in lesson ? answerGuidedLesson(lesson, game, step, move) :
      move.type === "play" ? answerLesson(lesson, game, move.point) : null;
    if (!outcome) return;
    notice.textContent = outcome.feedback;
    if (!outcome.correct) {
      notice.dataset.solved = "false";
      return;
    }
    game = outcome.board;
    if (wasDemonstrating && move.type === "play") cursor = move.point;
    step++;
    done = !("steps" in lesson) || step === lesson.steps.length;
    if (done) notice.dataset.solved = "true";
    else delete notice.dataset.solved;
    renderExercise();
    if (done) (next.disabled ? retry : next).focus({ preventScroll: true });
    else if (!demo.hidden) showMove.focus({ preventScroll: true });
    else if (wasDemonstrating) {
      board.querySelector<HTMLButtonElement>(`[data-go-point="${cursor}"]`)?.focus({ preventScroll: true });
    }
  }

  const controller = new AbortController();
  const options = { signal: controller.signal };
  view.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button") : null;
    if (!target || target.disabled) return;
    if (target.dataset.goPoint !== undefined && !done && demo.hidden) {
      cursor = Number(target.dataset.goPoint);
      attempt({ type: "play", point: cursor });
      return;
    }
    switch (target.dataset.goCmd) {
      case "leave-lessons": leave(); break;
      case "zoom": toggleZoom(view, target); break;
      case "pass-lesson": attempt({ type: "pass" }); break;
      case "show-lesson-move": {
        const current = currentStep();
        if (!demo.hidden && current) attempt(current.move);
        break;
      }
      case "retry-lesson": choose(picker.selectedIndex); break;
      case "next-lesson": choose(picker.selectedIndex + 1); break;
    }
  }, options);
  picker.addEventListener("change", () => choose(picker.selectedIndex), options);
  board.addEventListener("keydown", event => {
    if (!done && demo.hidden) cursor = moveBoardFocus(board, event, 9) ?? cursor;
  }, options);
  choose(0);
  root.append(view);
  picker.focus({ preventScroll: true });
  return () => {
    controller.abort();
    view.remove();
  };
}
