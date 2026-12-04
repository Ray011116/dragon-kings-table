import "./go.css";
import { goAnalysisTransport, kataGoUnavailable, watchKataGo } from "./analysis-transport";
import { playBasic } from "./basic-cpu";
import { boardHtml, button, counts, moveBoardFocus, stats, toggleZoom } from "./board-ui";
import { cpuDifficultyNames, createCpuOpponent, createKataGoPlayer, isCpuTurn, kataGoCpuBudgetNote, kataGoCpuVisits } from "./cpu";
import { mountLessons } from "./lesson-ui";
import { mountCpu } from "./cpu-ui";
import { assessment, mountLiveAnalysis } from "./live-analysis";
import {
  applyAction, black, canUndoTurn, createGame, other, restoreGame, saveGame, score, sizes, undoLastTurn, white,
  type Action, type Game, type Size,
} from "./rules";
import { gameResult, isFinished, names, replayRecord } from "./record";
import { playReplayTrial, replayVariation, startReplayTrial, undoReplayTrial, type ReplayTrial } from "./replay-trial";
import { comparisonGap, coordinateOf as coord, createReviewAnalysis, recordedMove, reviewBoundary, type MoveComparison } from "./review-analysis";
import { scanPlan } from "./whole-game";
import { mountWholeGameScan } from "./whole-game-ui";

export { describeRecord } from "./record";
export { importLabel, importRecord } from "./sgf";
export { mountCpu, type GoCpuOptions } from "./cpu-ui";
export { goCpuStorageKey, hasUnfinishedCpu, restoreCpuMatch } from "./cpu";

interface Slot { read(): string | null; write(value: string, finished?: boolean): void }
function sizeOptions(size: Size) {
  return `<label class="go-select">棋盘大小<select data-go-size>${sizes.map(n =>
    `<option value="${n}"${n === size ? " selected" : ""}>${n} 路</option>`).join("")}</select></label>`;
}

export function mount(root: HTMLElement, slot: Slot): () => void {
  const view = document.createElement("section");
  view.className = "go-table";
  root.replaceChildren(view);
  let stored: string | null = null;
  let game: Game | null = null;
  let message = "";
  let loadFailed = false;
  try {
    stored = slot.read();
    if (stored !== null) {
      game = restoreGame(stored);
      if (!game) message = "无法读取这份围棋存档。可重新开局并覆盖旧存档。";
    }
  } catch {
    loadFailed = true;
    message = "读取存档失败。重新开局将尝试覆盖原存档。";
  }
  let selected = game?.size ?? 9;
  let cursor = Math.floor(selected * selected / 2);
  view.innerHTML = `<header class="go-heading"><h1>围棋</h1><p>同屏双人 · 中国数子法</p>
    <div class="go-actions">${button("open-cpu", "人机对弈")}${button("lessons", "九路入门教学")}</div></header>
    <div class="go-layout"><div class="go-board-panel">
    <div class="go-board-head"><strong data-go-boardname></strong>${button("zoom", "放大棋盘")}</div>
    <div class="go-scroll"><div data-go-board></div></div></div>
    <aside class="go-panel"><div data-go-controls></div>
    <p class="go-feedback" role="status" aria-live="polite"></p>
    <section class="go-analysis" data-go-live-analysis aria-label="KataGo 分析"></section>
    <details class="go-rules"><summary>本桌规则</summary>
    <p>黑先白后。棋串只按上下左右相连。落子先提掉对方无气棋串，随后己方棋串必须有气。</p>
    <p>采用情境超级劫。落子后若盘面和下一手方与本局任一历史局面相同，该手禁下。停着豁免，恢复对弈保留劫历史。</p>
    <p>连续两次停着后，点选整串死子。双方分别确认同一标记后数子，有争议可恢复对弈。</p>
    <p>提去死子后，活子和仅邻一方的连通空点归该方，其余空点双方均分。三个尺寸均为黑贴 3¾ 子，贴后超过全盘一半的部分为胜子数。</p></details>
    </aside></div><dialog class="go-dialog"></dialog>`;
  const get = <T extends Element>(selector: string) => view.querySelector<T>(selector)!;
  const dialog = get<HTMLDialogElement>("dialog");
  const controls = get<HTMLElement>("[data-go-controls]");
  const feedback = get<HTMLElement>(".go-feedback");
  const engineCheck = new AbortController();
  const available = watchKataGo(engineCheck.signal, render);
  const analysis = mountLiveAnalysis(get("[data-go-live-analysis]"), {
    game: () => view.hidden ? null : game,
    unavailable: () => kataGoUnavailable(available()),
    changed: render,
  });
  function showMessage(text: string) {
    message = text;
    feedback.textContent = message;
  }
  function render() {
    const active = document.activeElement;
    const activePoint = active instanceof HTMLElement && active.hasAttribute("data-go-point");
    const command = active instanceof HTMLElement ? active.dataset.goCmd : undefined;
    const state = game ?? createGame(selected);
    const result = state.phase === "scored" || state.phase === "review" ? score(state) : undefined;
    get("[data-go-boardname]").textContent = `${state.size} 路棋盘`;
    get("[data-go-board]").innerHTML = boardHtml(state, !!game, cursor, result, analysis.recommendations());
    let heading = "准备开局";
    let description = "黑方先行，黑贴 3¾ 子。";
    let actions = sizeOptions(selected) + button("start", "开始对弈", true);
    if (game) {
      if (game.phase === "play") {
        heading = `${names[game.turn]}落子`;
        description = game.passes ? `${names[other(game.turn)]}已停着。再次停着将进入死子确认。` :
          game.last !== null ? `上一手 · ${names[other(game.turn)]} ${coord(game.last, game.size)}` : "点击交叉点落子。";
        actions = button("pass", "停着");
      } else if (game.phase === "review") {
        heading = "确认死子";
        description = "点击棋串标记或取消死子。修改标记后，双方需重新确认。";
        actions = ([black, white] as const).map(color => game!.confirmed.has(color) ?
          `<span class="go-agreed">${names[color]}已确认</span>` :
          button(`agree-${color}`, `${names[color]}确认`, true)).join("") + button("resume", "恢复对弈");
      } else {
        heading = game.phase === "scored" ? `${names[result!.winner]}胜 ${result!.margin} 子` : `${names[other(game.turn)]}胜`;
        description = game.phase === "scored" ? "双方已确认死子，数子完毕。" : `${names[game.turn]}认输，对局结束。`;
        actions = "";
      }
      if (canUndoTurn(game)) actions += button("undo", "悔棋一手");
    }
    controls.innerHTML = `<div class="go-status" role="status"><h2>${game?.phase === "play" ? `<i class="go-turn go-c${game.turn}"></i>` : ""}${heading}</h2>
      <p>${description}</p></div>
      ${game ? stats(game) : ""}
      ${result ? counts(state, result) : ""}
      <div class="go-actions${game && !isFinished(game) ? " go-live-actions" : ""}">${actions}</div>
      ${game?.phase === "play" ? button("resign", "认输") : ""}${game ? button("new", "重新开局") : ""}`;
    feedback.textContent = message;
    analysis.render();
    if (activePoint) view.querySelector<HTMLElement>(`[data-go-point="${cursor}"]:enabled`)?.focus({ preventScroll: true });
    else if (command) view.querySelector<HTMLElement>(`[data-go-cmd="${command}"]`)?.focus({ preventScroll: true });
  }

  function openPrompt(kind: "new" | "resign") {
    analysis.clear();
    dialog.innerHTML = kind === "new" ?
      `<h2>覆盖存档并开局？</h2><p>新棋局会替换当前围棋存档。</p>${sizeOptions(selected)}` :
      `<h2>${names[game!.turn]}确认认输？</h2><p>认输后，对方获胜，本局结束。</p>`;
    dialog.setAttribute("aria-label", kind === "new" ? "确认覆盖存档" : "确认认输");
    dialog.insertAdjacentHTML("beforeend", `<div class="go-actions">${button("cancel", "取消")}${button("accept-" + kind, kind === "new" ? "覆盖并开局" : "确认认输", true)}</div>`);
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('[data-go-cmd="cancel"]')!.focus();
  }

  function persist(next: Game): boolean {
    const value = saveGame(next);
    try { slot.write(value, isFinished(next)); }
    catch { showMessage("保存失败，本次操作未生效。请重试。"); return false; }
    analysis.reset();
    stored = value;
    loadFailed = false;
    game = next;
    message = "";
    return true;
  }
  function start(size: Size) {
    if (persist(createGame(size))) {
      selected = size;
      cursor = Math.floor(size * size / 2);
    }
    render();
  }
  function act(action: Action) {
    if (!game) return;
    const error = applyAction(game, action);
    if (error) { showMessage(error); return; }
    if (!persist(game)) game = restoreGame(stored!);
    render();
  }
  function undo() {
    const previous = game && undoLastTurn(game);
    if (!previous) return;
    if (persist(previous)) {
      cursor = previous.last ?? Math.floor(previous.size * previous.size / 2);
      message = "已撤回一手。";
    }
    render();
  }
  let closeLessons: (() => void) | undefined;
  let closeCpu: (() => void) | undefined;
  function openCpu() {
    if (closeCpu) return;
    view.hidden = true;
    analysis.clear();
    closeCpu = mountCpu(root, { onBack: () => {
      closeCpu?.();
      closeCpu = undefined;
      view.hidden = false;
      render();
      get<HTMLButtonElement>('[data-go-cmd="open-cpu"]').focus();
    } });
  }
  function openLessons() {
    if (closeLessons) return;
    view.hidden = true;
    analysis.clear();
    closeLessons = mountLessons(root, () => {
      closeLessons?.();
      closeLessons = undefined;
      view.hidden = false;
      render();
      get<HTMLButtonElement>('[data-go-cmd="lessons"]').focus();
    });
  }

  function click(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const target = event.target.closest<HTMLButtonElement>("button");
    if (!target || target.disabled) return;
    if (target.dataset.goPoint !== undefined && game) {
      cursor = Number(target.dataset.goPoint);
      act({ type: game.phase === "review" ? "mark" : "play", point: cursor });
      return;
    }
    switch (target.dataset.goCmd) {
      case "open-cpu": openCpu(); break;
      case "lessons": openLessons(); break;
      case "start": if (stored !== null || loadFailed) openPrompt("new"); else start(selected); break;
      case "new": openPrompt("new"); break;
      case "resign": openPrompt("resign"); break;
      case "cancel": dialog.close(); break;
      case "accept-new": {
        const size = Number(dialog.querySelector<HTMLSelectElement>("select")!.value) as Size;
        dialog.close();
        start(size);
        break;
      }
      case "accept-resign": dialog.close(); act({ type: "resign" }); break;
      case "undo": undo(); break;
      case "pass": case "resume": act({ type: target.dataset.goCmd }); break;
      case "agree-1": case "agree-2": act({ type: "confirm", color: target.dataset.goCmd === "agree-1" ? black : white }); break;
      case "zoom": toggleZoom(view, target); break;
    }
  }
  function change(event: Event) {
    if (event.target instanceof HTMLSelectElement && controls.contains(event.target)) {
      selected = Number(event.target.value) as Size;
      cursor = Math.floor(selected * selected / 2);
      render();
      controls.querySelector<HTMLSelectElement>("select")?.focus();
    }
  }
  function keydown(event: KeyboardEvent) {
    if (game) cursor = moveBoardFocus(view, event, game.size) ?? cursor;
  }
  view.addEventListener("click", click);
  view.addEventListener("change", change);
  view.addEventListener("keydown", keydown);
  render();
  return () => {
    engineCheck.abort();
    view.removeEventListener("click", click);
    view.removeEventListener("change", change);
    view.removeEventListener("keydown", keydown);
    analysis.dispose();
    closeLessons?.();
    closeCpu?.();
    if (dialog.open) dialog.close();
    view.remove();
  };
}

function eventLabel(game: Game): string {
  const action = game.actions.at(-1);
  if (!action) return "空枰开局";
  switch (action.type) {
    case "play": return `第 ${game.moves} 手 · ${names[other(game.turn)]} ${coord(action.point, game.size)}`;
    case "pass": return `第 ${game.moves} 手 · ${names[other(game.turn)]}停着`;
    case "mark": return `${game.dead.has(action.point) ? "标记" : "取消标记"} ${coord(action.point, game.size)} 的棋串`;
    case "confirm": return `${names[action.color]}确认死子`;
    case "resume": return "恢复对弈";
    case "resign": return `${names[game.turn]}认输`;
  }
}

function comparisonHTML(comparison: MoveComparison) {
  const { move, best, actual, source, turn } = comparison;
  const label = (vertex: string) => vertex === "pass" ? "停着" : vertex;
  const gap = comparisonGap(comparison);
  return `<section data-go-comparison>
    <h3>推荐着与正谱下一手</h3>
    <p class="go-note">两着评分均为黑方视角，访问数为该候选的实际访问数。</p>
    <dl class="go-comparison-scores">
      <dt>推荐着${best ? " · " + label(best.move) : ""}</dt>
      <dd>${best ? assessment(best) : "暂无评分"}</dd>
      <dt>正谱下一手 · ${label(move)}</dt>
      <dd data-go-recorded-score>${actual ? assessment(actual) +
        (source === "restricted" ? " · 同预算补搜" : " · 同次搜索候选") : "暂无评分"}</dd>
    </dl>
    <p class="go-note" data-go-comparison-gap>${gap
      ? `${names[turn]}损目 ${gap.points.toFixed(1)} 目 · 胜率下降 ${gap.percentagePoints.toFixed(1)} 个百分点`
      : "当前缺少可比的两着评分。"}</p>
  </section>`;
}

export function mountReplay(root: HTMLElement, raw: string): () => void {
  const replay = replayRecord(raw);
  const view = document.createElement("section");
  view.className = "go-table go-replay";
  view.innerHTML = `<header class="go-heading"><h1>围棋复盘</h1><p>只读棋谱</p></header>
    <div class="go-layout"><div class="go-board-panel">
    <div class="go-board-head"><strong>${replay.seek(0).size} 路棋盘</strong>${button("zoom", "放大棋盘")}</div>
    <div class="go-scroll"><div data-go-board></div></div>
    <section class="go-analysis" data-go-variation aria-label="推荐变化" hidden>
    <p class="go-note" data-go-variation-progress role="status"></p><div class="go-actions">
    ${button("variation-prev", "变化上一步")}${button("variation-next", "变化下一步", true)}
    ${button("variation-return", "返回原谱")}${button("variation-trial", "从这里试走")}
    </div><div data-go-variation-setup></div></section></div>
    <aside class="go-panel"><div class="go-actions" aria-label="复盘操作">
    ${button("first", "开局")}${button("previous", "上一步")}${button("next", "下一步", true)}${button("last", "末尾")}</div>
    <label class="go-timeline"><span data-go-progress></span>
    <input type="range" min="0" max="${replay.length}" value="0" aria-label="复盘进度"></label>
    <div class="go-status" role="status"></div><div data-go-frame></div>
    <section class="go-analysis" data-go-analysis aria-label="KataGo 分析">
    <h2>局面分析</h2><div class="go-actions">
    ${button("analyze", "KataGo 分析")}${button("compare", "比较正谱下一手")}${button("cancel-analysis", "取消分析")}
    </div>
    <p class="go-note" data-go-analysis-notice role="status"></p>
    <p class="go-note" data-go-comparison-hint></p>
    <div data-go-analysis-output aria-live="polite"></div></section>
    <section class="go-analysis" data-go-whole-game aria-label="整局分析"></section>
    <section class="go-analysis" data-go-trial-tools aria-label="临时试走">
    <h2>临时试走</h2>
    <div data-go-trial-setup-home><div class="go-trial-setup" data-go-trial-setup>
      <label class="go-select">方式<select data-go-trial-seat>
        <option value="manual">双方自己下</option><option value="1">我执黑，电脑执白</option>
        <option value="2">我执白，电脑执黑</option></select></label>
      <label class="go-select" data-go-trial-engine-field hidden>电脑<select data-go-trial-engine>
        <option value="katago">本机 KataGo</option>
        <option value="basic">基础电脑</option></select></label>
      <label class="go-select" data-go-trial-difficulty-field hidden>难度<select data-go-trial-difficulty>
        <option value="standard">${cpuDifficultyNames.standard}</option>
        <option value="beginner">${cpuDifficultyNames.beginner}</option></select></label>
      <p class="go-note" data-go-trial-budget hidden>${kataGoCpuBudgetNote}</p>
      <div class="go-actions">${button("trial", "开始试走")}${button("variation-cancel-setup", "取消选择")}</div>
    </div></div><div class="go-actions">
    ${button("trial-pass", "试走停着")}${button("trial-undo", "撤回一手")}
    ${button("trial-continue", "继续试走", true)}${button("trial-retry", "重试电脑落子")}
    ${button("trial-basic", "改用基础电脑")}${button("clear-trial", "返回原谱")}
    </div><p class="go-note" data-go-trial-notice role="status" hidden></p></section></aside></div>`;
  const get = <T extends Element>(selector: string) => view.querySelector<T>(selector)!;
  const slider = get<HTMLInputElement>("input");
  const statusPanel = get<HTMLElement>(".go-status");
  const frame = get<HTMLElement>("[data-go-frame]");
  const progress = get<HTMLElement>("[data-go-progress]");
  const board = get<HTMLElement>("[data-go-board]");
  const first = get<HTMLButtonElement>('[data-go-cmd="first"]');
  const previous = get<HTMLButtonElement>('[data-go-cmd="previous"]');
  const next = get<HTMLButtonElement>('[data-go-cmd="next"]');
  const last = get<HTMLButtonElement>('[data-go-cmd="last"]');
  const analyze = get<HTMLButtonElement>('[data-go-cmd="analyze"]');
  const compare = get<HTMLButtonElement>('[data-go-cmd="compare"]');
  const cancel = get<HTMLButtonElement>('[data-go-cmd="cancel-analysis"]');
  const startTrial = get<HTMLButtonElement>('[data-go-cmd="trial"]');
  const trialPass = get<HTMLButtonElement>('[data-go-cmd="trial-pass"]');
  const trialUndo = get<HTMLButtonElement>('[data-go-cmd="trial-undo"]');
  const trialContinue = get<HTMLButtonElement>('[data-go-cmd="trial-continue"]');
  const trialRetry = get<HTMLButtonElement>('[data-go-cmd="trial-retry"]');
  const trialBasic = get<HTMLButtonElement>('[data-go-cmd="trial-basic"]');
  const clearTrial = get<HTMLButtonElement>('[data-go-cmd="clear-trial"]');
  const trialSetup = get<HTMLElement>("[data-go-trial-setup]");
  const trialSeat = get<HTMLSelectElement>("[data-go-trial-seat]");
  const trialEngine = get<HTMLSelectElement>("[data-go-trial-engine]");
  const trialEngineField = get<HTMLElement>("[data-go-trial-engine-field]");
  const trialDifficulty = get<HTMLSelectElement>("[data-go-trial-difficulty]");
  const trialDifficultyField = get<HTMLElement>("[data-go-trial-difficulty-field]");
  const trialBudget = get<HTMLElement>("[data-go-trial-budget]");
  const trialNotice = get<HTMLElement>("[data-go-trial-notice]");
  const analysisNotice = get<HTMLElement>("[data-go-analysis-notice]");
  const comparisonHint = get<HTMLElement>("[data-go-comparison-hint]");
  const output = get<HTMLElement>("[data-go-analysis-output]");
  const analysisPanel = get<HTMLElement>("[data-go-analysis]");
  const trialTools = get<HTMLElement>("[data-go-trial-tools]");
  const trialSetupHome = get<HTMLElement>("[data-go-trial-setup-home]");
  const variationSetup = get<HTMLElement>("[data-go-variation-setup]");
  const variationPanel = get<HTMLElement>("[data-go-variation]");
  const variationProgress = get<HTMLElement>("[data-go-variation-progress]");
  const variationPrev = get<HTMLButtonElement>('[data-go-cmd="variation-prev"]');
  const variationNext = get<HTMLButtonElement>('[data-go-cmd="variation-next"]');
  const variationReturn = get<HTMLButtonElement>('[data-go-cmd="variation-return"]');
  const variationTrial = get<HTMLButtonElement>('[data-go-cmd="variation-trial"]');
  const variationCancelSetup = get<HTMLButtonElement>('[data-go-cmd="variation-cancel-setup"]');
  let step = 0;
  let trial: ReplayTrial | null = null;
  let variation: {
    move: string;
    positions: ReplayTrial[];
    ply: number;
    setup?: { seat: string; engine: string; difficulty: string };
  } | null = null;
  let engine: "basic" | "katago" = "basic";
  let cursor = Math.floor(replay.seek(0).board.length / 2);
  let feedback = "";
  const analysis = createReviewAnalysis(goAnalysisTransport, render);
  const kataGo = createKataGoPlayer(goAnalysisTransport);
  const cpuTrial = () => trial?.human != null ? trial : null;
  const opponent = createCpuOpponent({
    match: cpuTrial,
    player: (...args) => (engine === "basic" ? playBasic : kataGo)(...args),
    commit(next) { trial = next; analysis.reset(); },
    changed: render,
  });
  const controller = new AbortController();
  const available = watchKataGo(controller.signal, () => {
    updateTrialEngines();
    render();
  });
  const wholeGame = mountWholeGameScan(get("[data-go-whole-game]"), scanPlan(replay), raw, {
    position: () => step,
    seek,
    unavailable: () => trial || variation ? "返回正谱后可扫描整局。" :
      analysis.state.status === "pending" ? "当前正在分析单手。" : null,
  });

  function updateTrialEngines() {
    const kataGoOption = trialEngine.querySelector<HTMLOptionElement>('[value="katago"]')!;
    const canUseKataGo = available() === true;
    kataGoOption.hidden = kataGoOption.disabled = !canUseKataGo;
    if (!trial && (!variation?.setup || !canUseKataGo)) trialEngine.value = canUseKataGo ? "katago" : "basic";
  }

  function maybePlay() {
    if (!document.hidden) void opponent.play();
  }

  function render() {
    const base = replay.seek(step);
    const game = variation?.positions[variation.ply]?.game ?? trial?.game ?? base;
    const onRecord = !trial && !variation;
    const result = onRecord && (game.phase === "review" || game.phase === "scored") ? score(game) : undefined;
    const label = variation ? "推荐变化" : trial ? `临时试走 · ${game.moves - base.moves} 手` : eventLabel(game);
    const activeCpu = cpuTrial();
    const computer = isCpuTurn(activeCpu);
    const cpuState = opponent.state;
    const waiting = computer && !activeCpu?.paused && cpuState.status !== "error";
    const status = game.phase === "play" ? `轮到${names[game.turn]}` : gameResult(game, result);
    const opponentName = engine === "basic" ? "基础电脑" : "本机 KataGo";
    const mode = activeCpu ? `<p>你执${activeCpu.human === black ? "黑" : "白"} · ${opponentName} · ${cpuDifficultyNames[activeCpu.difficulty]}${
      engine === "katago" ? ` · 每手最多 ${kataGoCpuVisits[activeCpu.difficulty]} 次访问` : ""}${
      activeCpu.paused ? " · 电脑落子已暂停" : cpuState.status === "thinking" ? " · 电脑思考中…" : ""}。</p>` : "";
    const confirmations = onRecord && (game.phase === "review" || game.phase === "scored") ?
      `<p class="go-note">${([black, white] as const).map(color => `${names[color]}${game.confirmed.has(color) ? "已确认" : "待确认"}`).join(" · ")}</p>` : "";
    progress.textContent = `${variation ? "正谱 · " : ""}操作 ${step} / ${replay.length}`;
    slider.value = String(step);
    slider.setAttribute("aria-valuetext", `${progress.textContent}，${label}`);
    slider.disabled = replay.length === 0;
    first.disabled = previous.disabled = step === 0;
    next.disabled = last.disabled = step === replay.length;
    statusPanel.toggleAttribute("data-go-trial", !!trial);
    statusPanel.innerHTML = `<h2>${label}</h2><p>${status}</p>${mode}${confirmations}`;
    frame.innerHTML = stats(game) + (result ? counts(game, result) : "");
    const blocked = reviewBoundary(game);
    const choosing = !!variation?.setup;
    const setupHome = choosing ? variationSetup : trialSetupHome;
    if (trialSetup.parentElement !== setupHome) setupHome.append(trialSetup);
    variationPanel.hidden = !variation;
    analysisPanel.hidden = trialTools.hidden = !!variation;
    if (variation) {
      const { ply, positions } = variation;
      const last = game.actions.at(-1);
      const move = last?.type === "play" ? coord(last.point, game.size) : "停着";
      const action = ply ? `${names[positions[ply - 1]!.game.turn]} ${move}` : "正谱起点";
      variationProgress.textContent = `推荐变化 · ${ply} / ${positions.length - 1} · ${action}${blocked ? " · 已进入死子确认" : ""}`;
      variationPrev.disabled = choosing || ply === 0;
      variationNext.disabled = choosing || ply === positions.length - 1;
      variationTrial.disabled = !!blocked;
      variationTrial.hidden = choosing;
    }
    const upcoming = trial ? null : recordedMove(base, replay.nextAction(step));
    const state = analysis.state;
    const pending = state.status === "pending";
    analyze.disabled = !!variation || pending || blocked !== null || waiting || available() !== true;
    analyze.textContent = pending ? "正在分析…" : "KataGo 分析";
    compare.disabled = !!variation || pending || !upcoming || available() !== true;
    comparisonHint.textContent = blocked ? "" : trial ? "返回原谱后可比较正谱下一手。" :
      upcoming ? "" : "此处没有可比较的正谱下一手。";
    cancel.hidden = !pending;
    trialSetup.hidden = !!trial || blocked !== null || (!!variation && !choosing);
    trialEngineField.hidden = trialDifficultyField.hidden = trialSeat.value === "manual";
    trialBudget.hidden = trialEngineField.hidden || trialEngine.value !== "katago";
    startTrial.disabled = trialSetup.hidden;
    variationCancelSetup.hidden = !choosing;
    trialPass.hidden = !trial;
    trialPass.disabled = blocked !== null || computer;
    trialUndo.hidden = !trial;
    trialUndo.disabled = !trial || trial.game.moves <= base.moves;
    trialContinue.hidden = !activeCpu?.paused;
    trialRetry.hidden = !computer || cpuState.status !== "error";
    trialBasic.hidden = trialRetry.hidden || engine === "basic";
    clearTrial.hidden = !trial;
    analysisNotice.textContent = blocked ?? (waiting ? "电脑应手期间暂停分析。" : kataGoUnavailable(available()) ?? feedback);
    trialNotice.textContent = cpuState.status === "error" ? `电脑落子失败。${cpuState.message}` : "";
    trialNotice.hidden = !trialNotice.textContent;
    output.replaceChildren();
    const recommendations = new Map<number, number>();
    if (state.status === "error") {
      const error = document.createElement("p");
      error.className = "go-feedback";
      error.textContent = `分析失败。${state.message}`;
      output.append(error);
    } else if (!variation && state.status === "ready") {
      const { root, candidates } = state.result;
      output.innerHTML = `<p class="go-note" data-go-analysis-result>黑方视角 · ${assessment(root)}</p>`;
      if (candidates.length) {
        const list = document.createElement("ol");
        list.className = "go-candidates";
        candidates.forEach((candidate, index) => {
          if (candidate.action.type === "play") recommendations.set(candidate.action.point, index + 1);
          const item = document.createElement("li");
          item.innerHTML = `<button type="button" class="go-btn" data-go-candidate="${candidate.move}"${computer ? " disabled" : ""}>
            <b>${candidate.move === "pass" ? "停着" : candidate.move}</b><span>${assessment(candidate)}</span></button>`;
          if (onRecord && candidate.variation) {
            item.insertAdjacentHTML("beforeend", `<button type="button" class="go-btn" data-go-variation-open="${candidate.move}"
              aria-label="查看${candidate.move === "pass" ? "停着" : candidate.move}的推荐变化">查看推荐变化</button>`);
          }
          list.append(item);
        });
        output.append(list);
      } else {
        output.insertAdjacentHTML("beforeend", '<p class="go-note">没有符合本桌规则且有访问数的候选着。</p>');
      }
      if (state.comparison) output.insertAdjacentHTML("beforeend", comparisonHTML(state.comparison));
    }
    const boardFocused = board.contains(document.activeElement);
    const interactive = !!trial && !blocked && !computer;
    board.innerHTML = boardHtml(game, interactive, interactive ? cursor : null, result, recommendations, !computer);
    if (boardFocused) board.querySelector<HTMLButtonElement>(`[data-go-point="${cursor}"]:enabled`)?.focus({ preventScroll: true });
    wholeGame.render();
  }

  function seek(position: number) {
    if (position === step && !trial && !variation) return;
    step = position;
    trial = null;
    discardVariationSetup();
    variation = null;
    feedback = "";
    opponent.reset();
    analysis.reset();
    render();
  }

  function tryMove(action: { type: "play"; point: number } | { type: "pass" }) {
    try {
      const next = playReplayTrial(trial ?? startReplayTrial(replay.seek(step), null), action);
      wholeGame.pause();
      analysis.reset();
      trial = next;
      opponent.reset();
      if (action.type === "play") cursor = action.point;
      feedback = "";
    } catch (error) {
      feedback = error instanceof Error ? error.message : String(error);
    }
    render();
    maybePlay();
  }

  function stepVariation(delta: number) {
    if (!variation) return;
    variation.ply += delta;
    render();
    if (variationPrev.disabled) variationNext.focus();
    if (variationNext.disabled) variationPrev.focus();
  }

  function discardVariationSetup() {
    if (!variation?.setup) return;
    const { seat, engine: previousEngine, difficulty } = variation.setup;
    trialSeat.value = seat;
    trialEngine.value = available() ? previousEngine : "basic";
    trialDifficulty.value = difficulty;
    variation.setup = undefined;
  }

  function leaveVariation() {
    if (!variation) return;
    const { move } = variation;
    discardVariationSetup();
    variation = null;
    render();
    output.querySelector<HTMLButtonElement>(`[data-go-variation-open="${move}"]`)?.focus();
  }

  function beginTrial() {
    if (trial || (variation && !variation.setup)) return;
    const game = variation ? variation.positions[variation.ply]!.game : replay.seek(step);
    if (reviewBoundary(game)) return;
    wholeGame.pause();
    analysis.reset();
    engine = available() && trialEngine.value === "katago" ? "katago" : "basic";
    const human = trialSeat.value === "1" ? black : trialSeat.value === "2" ? white : null;
    trial = startReplayTrial(game, human, trialDifficulty.value === "beginner" ? "beginner" : "standard");
    if (variation) cursor = game.last ?? Math.floor(game.board.length / 2);
    variation = null;
    feedback = "";
    render();
    const firstMove = board.querySelector<HTMLButtonElement>('[data-go-point][tabindex="0"]:enabled');
    (firstMove ?? clearTrial).focus({ preventScroll: true });
    maybePlay();
  }

  function undoTrial() {
    if (!trial) return;
    const previous = undoReplayTrial(trial, replay.seek(step));
    if (!previous) return;
    trial = previous;
    cursor = previous.game.last ?? Math.floor(previous.game.board.length / 2);
    opponent.reset();
    analysis.reset();
    feedback = "";
    render();
  }

  function resumeTrial(useBasic = false) {
    if (useBasic) {
      engine = "basic";
      trialEngine.value = engine;
    }
    const active = cpuTrial();
    if (!active) return;
    trial = { ...active, paused: false };
    analysis.reset();
    opponent.reset();
    render();
    maybePlay();
  }

  function click(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const target = event.target.closest<HTMLButtonElement>("button");
    if (!target || target.disabled) return;
    const variationMove = target.dataset.goVariationOpen;
    if (variationMove && !trial && !variation && analysis.state.status === "ready") {
      const candidate = analysis.state.result.candidates.find(item => item.move === variationMove);
      if (!candidate?.variation) return;
      wholeGame.pause();
      feedback = "";
      variation = { move: candidate.move, positions: replayVariation(replay.seek(step), candidate.variation), ply: 1 };
      render();
      variationReturn.focus();
      return;
    }
    if (target.dataset.goPoint !== undefined) {
      tryMove({ type: "play", point: Number(target.dataset.goPoint) });
      return;
    }
    if (target.dataset.goCandidate !== undefined && analysis.state.status === "ready") {
      const candidate = analysis.state.result.candidates.find(item => item.move === target.dataset.goCandidate);
      if (candidate) {
        tryMove(candidate.action);
        board.querySelector<HTMLButtonElement>(`[data-go-point="${cursor}"]:enabled`)?.focus({ preventScroll: true });
      }
      return;
    }
    switch (target.dataset.goCmd) {
      case "first": seek(0); break;
      case "previous": seek(step - 1); break;
      case "next": seek(step + 1); break;
      case "last": seek(replay.length); break;
      case "zoom": toggleZoom(view, target); break;
      case "variation-prev": stepVariation(-1); break;
      case "variation-next": stepVariation(1); break;
      case "variation-return": leaveVariation(); break;
      case "variation-trial":
        if (!variation || variation.setup) return;
        variation.setup = { seat: trialSeat.value, engine: trialEngine.value, difficulty: trialDifficulty.value };
        render();
        trialSeat.focus();
        break;
      case "variation-cancel-setup":
        discardVariationSetup();
        render();
        variationTrial.focus();
        break;
      case "analyze":
        wholeGame.pause();
        feedback = "";
        void analysis.search(trial?.game ?? replay.seek(step));
        break;
      case "compare": {
        const base = replay.seek(step);
        const move = !trial && recordedMove(base, replay.nextAction(step));
        if (move) { wholeGame.pause(); feedback = ""; void analysis.search(base, move); }
        break;
      }
      case "cancel-analysis": analysis.reset(); render(); analyze.focus(); break;
      case "trial": beginTrial(); break;
      case "trial-pass": tryMove({ type: "pass" }); break;
      case "trial-undo": undoTrial(); break;
      case "trial-continue": case "trial-retry": resumeTrial(); break;
      case "trial-basic": resumeTrial(true); break;
      case "clear-trial":
        trial = null;
        feedback = "";
        opponent.reset();
        analysis.reset();
        render();
        startTrial.focus();
        break;
    }
  }
  const scrub = () => seek(slider.valueAsNumber);
  const keydown = (event: KeyboardEvent) => {
    if (trial && !isCpuTurn(cpuTrial()) && !reviewBoundary(trial.game)) cursor = moveBoardFocus(board, event, trial.game.size) ?? cursor;
  };
  function suspend() {
    wholeGame.pause();
    analysis.reset();
    opponent.reset();
    discardVariationSetup();
    variation = null;
    render();
  }
  const events = { signal: controller.signal };
  view.addEventListener("click", click, events);
  board.addEventListener("keydown", keydown, events);
  slider.addEventListener("input", scrub, events);
  trialSeat.addEventListener("change", render, events);
  trialEngine.addEventListener("change", render, events);
  window.addEventListener("pagehide", suspend, events);
  window.addEventListener("pageshow", maybePlay, events);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) suspend();
    else maybePlay();
  }, events);
  updateTrialEngines();
  render();
  root.replaceChildren(view);
  return () => {
    controller.abort();
    wholeGame.dispose();
    opponent.reset();
    analysis.reset();
    view.remove();
  };
}
