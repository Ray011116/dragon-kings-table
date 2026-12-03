import { invoke } from "@tauri-apps/api/core";
import { boardMarkup, createPoints, drawPoints, focusPoint } from "./board";
import { formatIccs, replayRecord, resultText, sideText } from "./record";
import { gameAt, reviewCandidates, scoreText, type Candidate } from "./review-analysis";
import { inCheck, legalMoves, nameOf, type Move, type XiangqiGame } from "./rules";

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
        <section class="xq-analysis">
          <h3>Pikafish 局面分析</h3>
          <div class="xq-analysis-controls">
            <button type="button" class="xq-command" data-xq-analyze>分析当前局面</button>
            <button type="button" class="xq-command" data-xq-cancel hidden>取消分析</button>
            <button type="button" class="xq-command" data-xq-branch>自由试走</button>
            <button type="button" class="xq-command" data-xq-return hidden>返回正谱</button>
            <button type="button" class="xq-command" data-xq-branch-next hidden>续走候选</button>
          </div>
          <p data-xq-analysis-status role="status"></p>
          <ol class="xq-candidates" aria-label="候选着法"></ol>
          <p>评分采用红方视角。重复局面的胜负由本桌规则裁定。</p>
        </section>
        <section class="xq-record"><h3>棋谱着法</h3><ol class="xq-replay-moves"></ol><p>尚未走子</p></section>
      </div>
    </div>`;
  const points = view.querySelector<HTMLElement>(".xq-points")!;
  const cells = createPoints(points);
  const board = view.querySelector(".xq-board")!;
  const list = view.querySelector<HTMLOListElement>(".xq-replay-moves")!;
  const controls = [...view.querySelectorAll<HTMLButtonElement>("[data-xq-seek]")];
  const round = view.querySelector(".xq-round")!;
  const seal = view.querySelector<HTMLElement>(".xq-seal")!;
  const status = view.querySelector(".xq-status h2")!;
  const analyzeButton = view.querySelector<HTMLButtonElement>("[data-xq-analyze]")!;
  const cancelButton = view.querySelector<HTMLButtonElement>("[data-xq-cancel]")!;
  const branchButton = view.querySelector<HTMLButtonElement>("[data-xq-branch]")!;
  const returnButton = view.querySelector<HTMLButtonElement>("[data-xq-return]")!;
  const nextButton = view.querySelector<HTMLButtonElement>("[data-xq-branch-next]")!;
  const analysisStatus = view.querySelector("[data-xq-analysis-status]")!;
  const choices = view.querySelector(".xq-candidates")!;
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
  let branch: XiangqiGame | null = null;
  let plan: readonly Move[] = [];
  let selected: number | null = null;
  let cursor = 64;
  let candidates: Candidate[] = [];
  let requestId: string | null = null;
  let analysisNote = "";

  const mainline = () => history.slice(0, index).map(ply => ply.move);
  const endingHere = () => branch ? branch.result : index === history.length ? result : null;

  function renderAnalysis() {
    const ending = endingHere();
    analyzeButton.disabled = requestId !== null || ending !== null;
    cancelButton.hidden = requestId === null;
    branchButton.hidden = branch !== null;
    branchButton.disabled = ending !== null;
    returnButton.hidden = branch === null;
    nextButton.hidden = plan.length === 0;
    analysisStatus.textContent = requestId ? "正在分析当前局面…" :
      analysisNote || (ending ? "本桌规则已裁定终局。" : "");
    choices.replaceChildren(...candidates.map(candidate => {
      const row = document.createElement("li");
      const text = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = candidate.rank + ". " + candidate.notation[0] + " · " + scoreText(candidate.score);
      const variation = document.createElement("p");
      variation.textContent = candidate.notation.join("、") +
        (candidate.ending ? " · 桌规：" + resultText(candidate.ending) : "");
      const start = document.createElement("button");
      start.type = "button";
      start.className = "xq-command";
      start.dataset.xqCandidate = String(candidate.rank);
      start.textContent = "试走";
      start.setAttribute("aria-label", "试走 " + candidate.notation[0]);
      text.append(name, variation);
      if (candidate.depth !== null) {
        const depth = document.createElement("small");
        depth.textContent = "深度 " + candidate.depth;
        text.append(depth);
      }
      row.append(text, start);
      return row;
    }));
  }

  function renderBoard() {
    const position = branch?.position ?? positions[index]!;
    const ending = endingHere();
    const last = branch ? branch.history.at(-1) : history[index - 1];
    const checked = inCheck(position.board, position.turn);
    const side = ending?.winner ?? position.turn;
    seal.dataset.side = side;
    seal.textContent = ending?.reason === "repetition" ? "和" : nameOf[side].general;
    const branchLength = branch ? branch.history.length - index : 0;
    round.textContent = branch ? "试走 · 第 " + index + " 手后" +
      (branchLength && last ? " · +" + branchLength + " 手 " + sideText(last.side) + last.text : "") :
      "第 " + index + " / " + history.length + " 手" + (last ? " · " + sideText(last.side) + last.text : " · 初始局面");
    status.textContent = ending ? resultText(ending) : sideText(position.turn) + (checked ? "应将" : "行棋");
    const interactive = branch !== null && ending === null;
    const targets = new Set(selected === null || !interactive ? [] :
      Array.from(legalMoves(position, selected), move => move[1]));
    board.setAttribute("aria-label", branch ? "中国象棋试走局面" + (interactive ? "，方向键选择交点" : "，已终局") :
      "中国象棋棋谱局面，红方在下");
    drawPoints(cells, position, {
      checked, last: last?.move, cursor: interactive ? cursor : undefined,
      selection: interactive ? { point: selected, targets } : undefined,
    });
  }

  function resetAnalysis() {
    const previous = requestId;
    requestId = null;
    if (previous) void invoke("cancel_table_analysis", { requestId: previous }).catch(() => {});
    candidates = [];
    analysisNote = "";
  }

  async function analyzePosition() {
    if (requestId || endingHere()) return;
    const prefix = branch?.history.map(ply => ply.move) ?? mainline();
    const id = crypto.randomUUID();
    resetAnalysis();
    requestId = id;
    const focus = document.activeElement === analyzeButton;
    renderAnalysis();
    if (focus) cancelButton.focus();
    try {
      const lines = await invoke<string[]>("xiangqi_review_search", { moves: prefix.map(formatIccs), requestId: id });
      if (requestId !== id) return;
      candidates = reviewCandidates(prefix, lines);
      if (!candidates.length) analysisNote = "Pikafish 未返回可按桌规试走的候选。";
    } catch (error) {
      if (requestId === id) analysisNote = "Pikafish 分析失败。" + String(error);
    } finally {
      if (requestId === id) {
        const focusedCancel = document.activeElement === cancelButton;
        requestId = null;
        renderAnalysis();
        if (focusedCancel) analyzeButton.focus();
      }
    }
  }

  function show(step: number) {
    index = Math.min(history.length, Math.max(0, step));
    branch = null;
    plan = [];
    selected = null;
    resetAnalysis();
    renderBoard();
    renderAnalysis();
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

  function playBranch(move: Move, rest: readonly Move[] = []) {
    const game = branch ?? gameAt(mainline());
    if (!game.play(...move)) { renderBoard(); return; }
    branch = game;
    plan = game.result ? [] : rest;
    selected = null;
    cursor = move[1];
    resetAnalysis();
    renderBoard();
    renderAnalysis();
  }

  function selectPoint(point: number) {
    if (!branch || branch.result) return;
    cursor = point;
    if (selected === point) selected = null;
    else if (branch.position.board[point]?.side === branch.position.turn) selected = point;
    else if (selected !== null) {
      playBranch([selected, point]);
      return;
    }
    renderBoard();
  }

  const listeners = new AbortController();
  view.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button || button.disabled) return;
    if (button === analyzeButton) { void analyzePosition(); return; }
    if (button === cancelButton) {
      resetAnalysis();
      analysisNote = "已取消分析。";
      renderAnalysis();
      analyzeButton.focus();
      return;
    }
    if (button === branchButton) {
      branch = gameAt(mainline());
      renderBoard();
      renderAnalysis();
      cells[cursor]!.focus();
      return;
    }
    if (button === returnButton) { show(index); branchButton.focus(); return; }
    if (button === nextButton && plan[0]) {
      playBranch(plan[0], plan.slice(1));
      (nextButton.hidden ? returnButton : nextButton).focus();
      return;
    }
    if (button.dataset.xqCandidate) {
      const candidate = candidates.find(line => String(line.rank) === button.dataset.xqCandidate);
      if (candidate?.moves[0]) {
        playBranch(candidate.moves[0], candidate.moves.slice(1));
        (nextButton.hidden ? returnButton : nextButton).focus();
      }
      return;
    }
    if (button.dataset.xqPoint !== undefined) { selectPoint(Number(button.dataset.xqPoint)); return; }
    if (button.dataset.xqPly) show(Number(button.dataset.xqPly));
    switch (button.dataset.xqSeek) {
      case "first": show(0); break;
      case "prev": show(index - 1); break;
      case "next": show(index + 1); break;
      case "last": show(history.length); break;
    }
  }, { signal: listeners.signal });
  points.addEventListener("keydown", event => {
    cursor = focusPoint(event, cells, cursor);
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
  return () => { resetAnalysis(); listeners.abort(); view.remove(); };
}
