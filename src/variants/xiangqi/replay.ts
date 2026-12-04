import { boardMarkup, createPoints, drawPoints, focusPoint } from "./board";
import { cpuPreference, searchCpu } from "./cpu-search";
import { searchMoveComparison, searchPosition, unavailablePikafishNote, watchPikafish } from "./engine-search";
import { bindIccsExport, iccsExportMarkup } from "./iccs-export";
import { formatIccsMainline, replayRecord, resultText, sideText } from "./record";
import { compareRecordedMove, gameAt, reviewCandidates, scoreText, type Candidate } from "./review-analysis";
import { inCheck, legalMoves, nameOf, type Move, type Side, type XiangqiGame } from "./rules";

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
        ${iccsExportMarkup}
        <section class="xq-analysis" aria-label="棋谱试走">
          <div class="xq-analysis-controls">
            <label class="xq-practice-picker" data-xq-trial-setup>试走方式<select data-xq-trial-seat>
              <option value="both">双方自己走</option>
              <option value="red">我执红，电脑执黑</option>
              <option value="black">我执黑，电脑执红</option>
            </select></label>
            <button type="button" class="xq-command" data-xq-branch>开始试走</button>
            <button type="button" class="xq-command" data-xq-branch-undo hidden>撤回一手</button>
            <button type="button" class="xq-command" data-xq-branch-continue hidden>继续电脑落子</button>
            <button type="button" class="xq-command" data-xq-return hidden>返回正谱</button>
            <button type="button" class="xq-command" data-xq-branch-next hidden>续走候选</button>
          </div>
          <p data-xq-trial-status role="status"></p>
        </section>
        <section class="xq-analysis">
          <h3>Pikafish 局面分析</h3>
          <div class="xq-analysis-controls">
            <button type="button" class="xq-command" data-xq-analyze>分析当前局面</button>
            <button type="button" class="xq-command" data-xq-compare>对比正谱下一手</button>
            <button type="button" class="xq-command" data-xq-cancel hidden>取消分析</button>
          </div>
          <p data-xq-analysis-status role="status"></p>
          <ol class="xq-candidates" aria-label="候选着法"></ol>
          <div data-xq-comparison role="status"></div>
          <p>局面分析采用红方视角，实走对比采用行棋方视角。胜负由本桌规则裁定。</p>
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
  const compareButton = view.querySelector<HTMLButtonElement>("[data-xq-compare]")!;
  const cancelButton = view.querySelector<HTMLButtonElement>("[data-xq-cancel]")!;
  const branchButton = view.querySelector<HTMLButtonElement>("[data-xq-branch]")!;
  const returnButton = view.querySelector<HTMLButtonElement>("[data-xq-return]")!;
  const nextButton = view.querySelector<HTMLButtonElement>("[data-xq-branch-next]")!;
  const undoButton = view.querySelector<HTMLButtonElement>("[data-xq-branch-undo]")!;
  const continueButton = view.querySelector<HTMLButtonElement>("[data-xq-branch-continue]")!;
  const trialSetup = view.querySelector<HTMLElement>("[data-xq-trial-setup]")!;
  const trialSeat = view.querySelector<HTMLSelectElement>("[data-xq-trial-seat]")!;
  const trialStatus = view.querySelector("[data-xq-trial-status]")!;
  const analysisStatus = view.querySelector("[data-xq-analysis-status]")!;
  const choices = view.querySelector(".xq-candidates")!;
  const comparisonPanel = view.querySelector("[data-xq-comparison]")!;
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
  let human: Side | null = null;
  let cpuRequest: AbortController | null = null;
  let cpuWaiting = false;
  let cpuFailed = false;
  let background = false;
  let source: string | null = null;
  let trialNote = "";
  let plan: readonly Move[] = [];
  let selected: number | null = null;
  let cursor = 64;
  let candidates: Candidate[] = [];
  let comparison: ReturnType<typeof compareRecordedMove> | null = null;
  let analysisRequest: AbortController | null = null;
  let analysisMode: "position" | "compare" | null = null;
  let analysisNote = "";
  const listeners = new AbortController();
  bindIccsExport(view.querySelector<HTMLElement>(".xq-iccs-export")!, formatIccsMainline(history), listeners.signal);
  const engineAvailable = watchPikafish(listeners.signal, () => { render(); maybeCpu(); });

  const mainline = () => history.slice(0, index).map(ply => ply.move);
  const recordedMove = () => branch ? undefined : history[index]?.move;
  const endingHere = () => branch ? branch.result : index === history.length ? result : null;
  const computerTurn = () => branch !== null && human !== null && human !== branch.position.turn;
  const ready = () => !background && !document.hidden;

  function renderTrial() {
    const ending = endingHere();
    trialSetup.hidden = branch !== null;
    trialSeat.disabled = ending !== null;
    branchButton.hidden = branch !== null;
    branchButton.disabled = ending !== null;
    returnButton.hidden = branch === null;
    undoButton.hidden = branch === null;
    undoButton.disabled = !branch || branch.history.length === index;
    nextButton.hidden = plan.length === 0;
    continueButton.hidden = !computerTurn() || !!ending || !(cpuWaiting || cpuFailed);
    continueButton.textContent = cpuFailed ? "重试电脑落子" : "继续电脑落子";
    const mode = !branch ? "" : human ? "你执" + sideText(human) + " · 对手 · " +
      (source ?? cpuPreference(engineAvailable())) : "双方自己走";
    trialStatus.textContent = [mode, trialNote].filter(Boolean).join("。");
  }

  function renderAnalysis() {
    const ending = endingHere();
    const available = engineAvailable();
    const disabled = !available || !ready() || analysisRequest !== null || ending !== null || computerTurn();
    analyzeButton.disabled = disabled;
    compareButton.hidden = recordedMove() === undefined;
    compareButton.disabled = disabled || compareButton.hidden;
    cancelButton.hidden = analysisRequest === null;
    analysisStatus.textContent = analysisRequest ? (analysisMode === "compare" ? "正在比较正谱实走和 Pikafish 首选…" : "正在分析当前局面…") :
      analysisNote || (ending ? "本桌规则已裁定终局。" : !available ? unavailablePikafishNote(available) : "");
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
    comparisonPanel.replaceChildren();
    if (comparison) {
      const { side, best, played, reused, difference, notes } = comparison;
      const describe = (label: string, candidate: Candidate | null) => label + " · " + (candidate ?
        candidate.notation[0] + " · " + scoreText(candidate.score, side) +
        (candidate.ending ? " · 桌规：" + resultText(candidate.ending) : "") : "无可用着法");
      const lines = [
        "第 " + (index + 1) + " 手 · " + sideText(side) + "行棋视角",
        describe("正谱实走", played) + (reused ? " · 实走即首选" : ""),
        ...(reused ? [] : [describe("Pikafish 首选", best)]),
        ...(difference === null ? notes : ["首选 − 实走 · " + (difference > 0 ? "+" : "") + difference + " cp"]),
      ];
      for (const line of lines) {
        const row = document.createElement("p");
        row.textContent = line;
        comparisonPanel.append(row);
      }
    }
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
    status.textContent = ending ? resultText(ending) : computerTurn() ?
      cpuRequest ? "电脑思考中…" : cpuWaiting ? "等待继续电脑落子" : !ready() ? "电脑已暂停" : "轮到电脑" :
      sideText(position.turn) + (checked ? "应将" : "行棋");
    const interactive = branch !== null && ending === null && !computerTurn();
    const targets = new Set(selected === null || !interactive ? [] :
      Array.from(legalMoves(position, selected), move => move[1]));
    board.setAttribute("aria-label", branch ? "中国象棋试走局面" + (ending ? "，已终局" : interactive ? "，方向键选择交点" : "") :
      "中国象棋棋谱局面，红方在下");
    drawPoints(cells, position, {
      checked, last: last?.move, cursor: interactive ? cursor : undefined,
      selection: interactive ? { point: selected, targets } : undefined,
    });
  }

  function render() { renderBoard(); renderTrial(); renderAnalysis(); }

  function cancelCpu() {
    const previous = cpuRequest;
    cpuRequest = null;
    previous?.abort();
  }

  function maybeCpu() {
    const available = engineAvailable();
    if (!branch || branch.result || !computerTurn() || cpuRequest || cpuWaiting || cpuFailed || !ready() || available === null) return;
    const game = branch;
    const request = new AbortController();
    cpuRequest = request;
    render();
    void searchCpu(game, request.signal, available).then(reply => {
      if (!reply || cpuRequest !== request || branch !== game || !ready()) return;
      cpuRequest = null;
      source = reply.source;
      if (reply.move) playBranch(reply.move);
      else {
        cpuFailed = true;
        trialNote = "没有找到合法应手，可重试。";
        render();
      }
    });
  }

  function resetAnalysis() {
    const previous = analysisRequest;
    analysisRequest = null;
    analysisMode = null;
    previous?.abort();
    candidates = [];
    comparison = null;
    analysisNote = "";
  }

  async function analyzePosition(mode: "position" | "compare", trigger: HTMLButtonElement) {
    if (!engineAvailable() || analysisRequest || endingHere() || computerTurn() || !ready()) return;
    const actual = mode === "compare" ? recordedMove() : undefined;
    if (mode === "compare" && !actual) return;
    const prefix = branch?.history.map(ply => ply.move) ?? mainline();
    resetAnalysis();
    const request = new AbortController();
    analysisRequest = request;
    analysisMode = mode;
    const focus = document.activeElement === trigger;
    renderAnalysis();
    if (focus) cancelButton.focus();
    try {
      if (actual) {
        const lines = await searchMoveComparison(prefix, actual, request.signal);
        if (analysisRequest !== request) return;
        comparison = compareRecordedMove(prefix, actual, lines);
      } else {
        const lines = await searchPosition(prefix, request.signal);
        if (analysisRequest !== request) return;
        candidates = reviewCandidates(prefix, lines);
        if (!candidates.length) analysisNote = "Pikafish 未返回可按桌规试走的候选。";
      }
    } catch (error) {
      if (analysisRequest === request) analysisNote = (actual ? "Pikafish 对比失败。" : "Pikafish 分析失败。") + String(error);
    } finally {
      if (analysisRequest === request) {
        const focusedCancel = document.activeElement === cancelButton;
        analysisRequest = null;
        renderAnalysis();
        if (focusedCancel) trigger.focus();
      }
    }
  }

  function show(step: number) {
    index = Math.min(history.length, Math.max(0, step));
    cancelCpu();
    branch = null;
    human = null;
    cpuWaiting = false;
    cpuFailed = false;
    source = null;
    trialNote = "";
    plan = [];
    selected = null;
    resetAnalysis();
    render();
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
    if (!game.play(...move)) {
      trialNote = "此步不合法，请选择标记处。";
      renderTrial();
      renderBoard();
      return;
    }
    branch = game;
    plan = game.result || human ? [] : rest;
    trialNote = "";
    selected = null;
    cursor = move[1];
    resetAnalysis();
    render();
    maybeCpu();
  }

  function selectPoint(point: number) {
    if (!branch || branch.result || computerTurn()) return;
    cursor = point;
    if (selected === point) selected = null;
    else if (branch.position.board[point]?.side === branch.position.turn) selected = point;
    else if (selected !== null) {
      playBranch([selected, point]);
      return;
    }
    renderBoard();
  }

  view.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button || button.disabled) return;
    if (button === analyzeButton) { void analyzePosition("position", button); return; }
    if (button === compareButton) { void analyzePosition("compare", button); return; }
    if (button === cancelButton) {
      const trigger = analysisMode === "compare" ? compareButton : analyzeButton;
      resetAnalysis();
      analysisNote = "已取消分析。";
      renderAnalysis();
      trigger.focus();
      return;
    }
    if (button === branchButton) {
      const seat = trialSeat.value;
      human = seat === "red" || seat === "black" ? seat : null;
      branch = gameAt(mainline());
      if (computerTurn() || analysisMode === "compare") resetAnalysis();
      render();
      maybeCpu();
      (computerTurn() ? returnButton : cells[cursor]!).focus();
      return;
    }
    if (button === returnButton) { show(index); branchButton.focus(); return; }
    if (button === undoButton && branch && branch.history.length > index) {
      cancelCpu();
      branch = branch.withoutLastMove();
      cpuFailed = false;
      cpuWaiting = computerTurn();
      trialNote = "已撤回一手";
      plan = [];
      selected = null;
      cursor = branch?.history.at(-1)?.move[1] ?? 64;
      resetAnalysis();
      render();
      (cpuWaiting ? continueButton : undoButton.disabled ? cells[cursor]! : undoButton).focus();
      return;
    }
    if (button === continueButton) {
      cpuWaiting = false;
      cpuFailed = false;
      trialNote = "";
      render();
      maybeCpu();
      returnButton.focus();
      return;
    }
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
  function pause() {
    background = true;
    cancelCpu();
    if (analysisRequest) resetAnalysis();
    render();
  }
  function resume() { background = false; render(); maybeCpu(); }
  const listenerOptions = { signal: listeners.signal };
  window.addEventListener("pagehide", pause, listenerOptions);
  window.addEventListener("pageshow", resume, listenerOptions);
  window.addEventListener("blur", pause, listenerOptions);
  window.addEventListener("focus", resume, listenerOptions);
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); else resume(); }, listenerOptions);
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
  return () => { listeners.abort(); cancelCpu(); resetAnalysis(); view.remove(); };
}
