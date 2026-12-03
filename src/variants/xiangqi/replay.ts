import { boardMarkup, createPoints, drawPoints } from "./board";
import { replayRecord, resultText, sideText } from "./record";
import { inCheck, nameOf } from "./rules";

export function mountReplay(root: HTMLElement, raw: string): () => void {
  const { history, result, positions } = replayRecord(raw);
  const view = document.createElement("section");
  view.className = "xq-table xq-replay";
  view.innerHTML = `
    <header class="xq-header"><h1>中国象棋棋谱</h1></header>
    <div class="xq-layout">
      <div class="xq-status" role="status" aria-atomic="true">
        <span class="xq-seal" aria-hidden="true"></span>
        <div><small class="xq-round"></small><h2></h2></div>
      </div>
      ${boardMarkup(false)}
      <div class="xq-info">
        <div class="xq-replay-controls" role="group" aria-label="棋谱回看操作">
          <button type="button" class="xq-command" data-xq-seek="first">首局面</button>
          <button type="button" class="xq-command" data-xq-seek="prev">上一手</button>
          <button type="button" class="xq-command" data-xq-seek="next">下一手</button>
          <button type="button" class="xq-command" data-xq-seek="last">末局面</button>
        </div>
        <section class="xq-record"><h3>棋谱着法</h3><ol class="xq-replay-moves"></ol><p>尚未走子</p></section>
      </div>
    </div>`;
  const cells = createPoints(view.querySelector<HTMLElement>(".xq-points")!);
  const list = view.querySelector<HTMLOListElement>(".xq-replay-moves")!;
  const controls = [...view.querySelectorAll<HTMLButtonElement>("[data-xq-seek]")];
  const round = view.querySelector(".xq-round")!;
  const seal = view.querySelector<HTMLElement>(".xq-seal")!;
  const status = view.querySelector(".xq-status h2")!;
  const steps = history.map((ply, i) => {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.xqPly = String(i + 1);
    const label = document.createElement("small");
    label.textContent = (i + 1) + " · " + sideText(ply.side);
    const move = document.createElement("span");
    move.textContent = ply.text + (ply.check ? " 将" : "");
    button.append(label, move);
    row.append(button);
    list.append(row);
    return button;
  });
  list.hidden = !steps.length;
  view.querySelector<HTMLElement>(".xq-record p")!.hidden = steps.length > 0;

  let index = 0;
  let active: HTMLButtonElement | undefined;
  function show(step: number) {
    index = Math.min(history.length, Math.max(0, step));
    const position = positions[index]!;
    const ply = history[index - 1];
    const ending = index === history.length ? result : null;
    const checked = inCheck(position.board, position.turn);
    const side = ending?.winner ?? position.turn;
    seal.dataset.side = side;
    seal.textContent = ending?.reason === "repetition" ? "和" : nameOf[side].general;
    round.textContent = "第 " + index + " / " + history.length + " 手" +
      (ply ? " · " + sideText(ply.side) + ply.text : " · 初始局面");
    status.textContent = ending ? resultText(ending) : sideText(position.turn) + (checked ? "应将" : "行棋");
    drawPoints(cells, position, { checked, last: ply?.move });
    const focus = document.activeElement;
    controls.forEach((button, i) => { button.disabled = i < 2 ? index === 0 : index === history.length; });
    if (controls.some(button => button === focus && button.disabled)) controls[index === 0 ? 2 : 1]!.focus();
    active?.removeAttribute("aria-current");
    active = steps[index - 1];
    active?.setAttribute("aria-current", "step");
    const row = active?.parentElement;
    if (!active) list.scrollTop = 0;
    else if (row && row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row && row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
    }
  }

  const listeners = new AbortController();
  view.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button || button.disabled) return;
    if (button.dataset.xqPly) show(Number(button.dataset.xqPly));
    switch (button.dataset.xqSeek) {
      case "first": show(0); break;
      case "prev": show(index - 1); break;
      case "next": show(index + 1); break;
      case "last": show(history.length); break;
    }
  }, { signal: listeners.signal });
  view.querySelector(".xq-replay-controls")!.addEventListener("keydown", event => {
    if (!(event instanceof KeyboardEvent) || event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key) {
      case "Home": show(0); break;
      case "ArrowLeft": show(index - 1); break;
      case "ArrowRight": show(index + 1); break;
      case "End": show(history.length); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }, { signal: listeners.signal });
  root.replaceChildren(view);
  show(0);
  return () => { listeners.abort(); view.remove(); };
}
