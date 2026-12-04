import { boardMarkup, createPoints, drawPoints, focusPoint } from "./board";
import { mountCpu } from "./cpu-view";
import { mountDaily } from "./daily-view";
import { watchPikafish } from "./engine-search";
import { liveAnalysisMarkup, mountLiveAnalysis } from "./live-analysis";
import { mountPractice } from "./practice-view";
import { mountRuleLessons } from "./rule-lessons-view";
import { resultText, sideText } from "./record";
import { XiangqiGame, inCheck, legalMoves, nameOf, opposing, restore } from "./rules";
import "./style.css";

export { describeRecord, importLabel, importRecord } from "./record";
export { mountReplay } from "./replay";
export { mountCpu } from "./cpu-view";
export { hasUnfinishedCpu } from "./cpu";

interface Slot { read(): string | null; write(value: string, finished?: boolean): void }

const activities = new Map([
  ["daily", mountDaily], ["practice", mountPractice], ["rules", mountRuleLessons],
  ["cpu", (root, onBack) => mountCpu(root, { onBack })],
]);

export function mount(root: HTMLElement, slot: Slot): () => void {
  const view = document.createElement("section");
  view.className = "xq-table";
  view.innerHTML = `
    <header class="xq-header"><div><p>同屏双人</p><h1>中国象棋</h1></div>
      <div class="xq-table-controls">
        <button type="button" class="xq-command" data-xq-cmd="cpu">人机对弈</button>
        <button type="button" class="xq-command" data-xq-cmd="daily">每日杀局</button>
        <button type="button" class="xq-command" data-xq-cmd="practice">解将与残局练习</button>
        <button type="button" class="xq-command" data-xq-cmd="rules">新手规则</button>
        <button type="button" class="xq-command" data-xq-cmd="undo">悔棋</button>
        <button type="button" class="xq-command" data-xq-cmd="restart">重新开局</button>
      </div></header>
    <div class="xq-notice" role="alert" hidden><span></span>
      <button type="button" class="xq-command" data-xq-cmd="retry">重试</button></div>
    <div class="xq-layout">
      <div class="xq-status" role="status"><span class="xq-seal" aria-hidden="true"></span>
        <div><small class="xq-round"></small><h2></h2></div></div>
      ${boardMarkup(true)}
      <aside class="xq-info">
        <p class="xq-hint" aria-live="polite"></p>
        ${liveAnalysisMarkup}
        <section class="xq-record"><h3>最近着法</h3><ol></ol><p>尚未走子</p></section>
        <details><summary>行棋与裁定</summary>
          <p>红先黑后。点选己方棋子，再点标记处落子。车走直线，炮隔一子吃子。马走日，直行第一步受阻便蹩腿。相、象走田，田心有子便塞眼，且须留在本方河岸。</p>
          <p>将帅在九宫内横走或直走一步，仕士在九宫内斜行一步。兵卒向前一步，过河后也可横走。将帅同列时，中间须有棋子阻隔。被将军须应将，无合法着法的一方负。</p>
          <h4>同屏简化裁定</h4><p>同一棋子布局且轮到同一方，累计第四次出现即结束。自首次至第四次出现，若仅一方每步都将军，该方判负；其余重复局面判和。长捉、长杀及自然限着未单独裁定。</p>
        </details>
      </aside>
    </div>
    <dialog class="xq-dialog" aria-label="重新开局"><h2>重新开局？</h2><p>确认后将覆盖当前中国象棋存档，由红方先行。</p>
      <div><button type="button" class="xq-command" data-xq-cmd="cancel" autofocus>取消</button>
        <button type="button" class="xq-command xq-primary" data-xq-cmd="confirm">覆盖并开局</button></div></dialog>`;
  root.replaceChildren(view);
  const find = <T extends HTMLElement>(selector: string) => view.querySelector<T>(selector)!;
  const points = find(".xq-points");
  const cells = createPoints(points);
  const dialog = find<HTMLDialogElement>(".xq-dialog");
  const notice = find(".xq-notice");
  const record = find<HTMLOListElement>(".xq-record ol");
  let game = new XiangqiGame();
  let selected: number | null = null;
  let cursor = 64;
  let problem: "read" | "invalid" | "write" | null = null;
  let feedback = "";
  let closeExercise: (() => void) | undefined;
  const listeners = new AbortController();
  const engineAvailable = watchPikafish(listeners.signal, render);
  const analysis = mountLiveAnalysis(find(".xq-live-analysis"), engineAvailable, () =>
    view.hidden || dialog.open || problem === "invalid" || problem === "read" ? null : game,
    render, "当前局面暂不可分析。");

  function save(next: XiangqiGame): boolean {
    try {
      slot.write(next.serialize(), next.result !== null);
      problem = null;
      return true;
    } catch {
      return false;
    }
  }

  function load() {
    try {
      const raw = slot.read();
      if (raw === null) {
        game = new XiangqiGame();
        problem = save(game) ? null : "write";
      } else {
        const recovered = restore(raw);
        if (recovered) {
          game = recovered;
          problem = null;
        } else {
          problem = "invalid";
        }
      }
    } catch {
      problem = "read";
    }
  }

  function render() {
    const { position, result, history } = game;
    const { board, turn } = position;
    const blocked = problem === "read" || problem === "invalid";
    const checked = inCheck(board, turn);
    const targets = new Set(selected === null ? [] : Array.from(legalMoves(position, selected), move => move[1]));
    const last = history.at(-1)?.move;
    find<HTMLButtonElement>('[data-xq-cmd="undo"]').disabled = blocked || !last;
    notice.hidden = !problem;
    find(".xq-notice span").textContent = problem === "invalid" ? "存档格式或着法无效，请重新开局以覆盖旧档。" :
      problem === "read" ? "暂时无法读取本局，可重试读取。" : problem === "write" ? "本局尚未保存。离开前请重试。" : "";
    find('[data-xq-cmd="retry"]').hidden = problem === "invalid";
    const sealSide = result?.winner ?? turn;
    const seal = find(".xq-seal");
    seal.dataset.side = sealSide;
    seal.textContent = result?.reason === "repetition" ? "和" : nameOf[sealSide].general;
    find(".xq-round").textContent = result ? "对局结束 · 共 " + history.length + " 手" :
      "第 " + (Math.floor(history.length / 2) + 1) + " 回合";
    const status = result ? resultText(result) : sideText(turn) + (checked ? "应将" : "行棋");
    find(".xq-status h2").textContent = problem === "invalid" ? "存档无法恢复" : blocked ? "等待读取存档" : status;
    const piece = selected === null ? null : board[selected];
    find(".xq-hint").textContent = blocked ? "可在上方处理本局存档。" :
      feedback || (result ? (result.winner ? sideText(opposing(result.winner)) + "负。" : "相同局面已出现四次。") :
        piece ? (targets.size ? "已选" + sideText(turn) + nameOf[turn][piece.kind] + "，点标记处落子。" : "此子无合法着法，请另选棋子。") :
        checked ? "将军！请选择能够解围的着法。" : "点选" + sideText(turn) + "棋子查看可走位置。");
    analysis.render();
    drawPoints(cells, position, { checked, last, recommendation: analysis.recommendation,
      selection: { point: selected, targets }, cursor: blocked || result ? undefined : cursor });
    const recent = history.slice(-6);
    record.replaceChildren(...recent.map((ply, i) => {
      const li = document.createElement("li");
      const n = history.length - recent.length + i;
      li.innerHTML = "<small></small><span></span>";
      li.firstElementChild!.textContent = Math.floor(n / 2) + 1 + " · " + sideText(ply.side);
      li.lastElementChild!.textContent = ply.text + (ply.check ? " 将" : "");
      return li;
    }));
    find(".xq-record p").hidden = recent.length > 0;
  }

  function select(point: number) {
    if (game.result || problem === "invalid" || problem === "read") return;
    cursor = point;
    feedback = "";
    if (selected === point) selected = null;
    else if (game.position.board[point]?.side === game.position.turn) selected = point;
    else if (selected !== null && game.play(selected, point)) {
      analysis.reset();
      selected = null;
      if (!save(game)) problem = "write";
    } else if (selected !== null) feedback = "此步不合法，请点标记处落子或改选棋子。";
    render();
  }

  view.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button) return;
    const command = button.dataset.xqCmd;
    const open = activities.get(command ?? "");
    if (open && !closeExercise) {
      view.hidden = true;
      analysis.reset();
      render();
      closeExercise = open(root, () => {
        closeExercise?.();
        closeExercise = undefined;
        view.hidden = false;
        render();
        button.focus();
      });
    } else if (command === "undo") {
      const previous = game.withoutLastMove();
      if (previous && save(previous)) {
        analysis.reset();
        game = previous;
        selected = null;
        cursor = 64;
        feedback = "已撤回最后一手。";
      } else if (previous) {
        feedback = "悔棋保存失败，棋局仍停在当前一手。请重试。";
      }
      render();
    } else if (command === "restart") {
      analysis.reset();
      dialog.showModal();
      render();
    }
    else if (command === "cancel") dialog.close();
    else if (command === "confirm") {
      const fresh = new XiangqiGame();
      if (save(fresh)) {
        game = fresh;
        selected = null;
        cursor = 64;
        feedback = "";
        dialog.close();
        render();
      } else {
        dialog.querySelector("p")!.textContent = "新局保存失败，原局仍保留。请重试或取消。";
      }
    } else if (command === "retry") {
      if (problem === "read") load();
      else if (problem === "write") save(game);
      render();
    } else if (button.dataset.xqPoint !== undefined) select(Number(button.dataset.xqPoint));
  }, { signal: listeners.signal });
  dialog.addEventListener("close", () => {
    dialog.querySelector("p")!.textContent = "确认后将覆盖当前中国象棋存档，由红方先行。";
    render();
  }, { signal: listeners.signal });
  points.addEventListener("keydown", event => {
    cursor = focusPoint(event, cells, cursor);
  }, { signal: listeners.signal });
  load();
  render();
  return () => {
    listeners.abort();
    analysis.dispose();
    closeExercise?.();
    if (dialog.open) dialog.close();
    view.remove();
  };
}
