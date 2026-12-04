import { invoke } from "@tauri-apps/api/core";
import { android } from "../../platform";
import { goAnalysisTransport, kataGoUnavailable, watchKataGo } from "./analysis-transport";
import { playBasic } from "./basic-cpu";
import { boardHtml, button, counts, moveBoardFocus, stats, toggleZoom } from "./board-ui";
import { advanceCpuMatch, cpuDifficultyNames, createCpuOpponent, createKataGoPlayer, goCpuStorageKey, isCpuTurn, kataGoCpuBudgetNote, kataGoCpuVisits,
  newCpuMatch, restoreCpuMatch, saveCpuMatch, undoCpuMatch, type CpuDifficulty, type CpuMatch } from "./cpu";
import { mountLiveAnalysis } from "./live-analysis";
import { describeRecord, gameResult, names } from "./record";
import { coordinateOf } from "./review-analysis";
import { black, canUndoTurn, createGame, saveGame, score, sizes, white, type Action, type Color, type Size } from "./rules";

export interface GoCpuOptions {
  onBack?: () => void;
  storage?: Pick<Storage, "getItem" | "setItem">;
  saveRecord?: (snapshot: string) => Promise<unknown>;
}

interface Setup { size: Size; human: Color; difficulty: CpuDifficulty }

function setupFields({ size, human, difficulty }: Setup) {
  const option = (value: string | number, label: string, selected: boolean) =>
    `<option value="${value}"${selected ? " selected" : ""}>${label}</option>`;
  return `<div class="go-cpu-setup">
    <label class="go-select">棋盘<select data-go-cpu-size>${sizes.map(value => option(value, value + " 路", value === size)).join("")}</select></label>
    <label class="go-select">执子<select data-go-cpu-seat>${option(black, "执黑 · 先行", human === black)}
      ${option(white, "执白 · 后行", human === white)}</select></label>
    <label class="go-select">难度<select data-go-cpu-difficulty>
      ${option("beginner", cpuDifficultyNames.beginner, difficulty === "beginner")}
      ${option("standard", cpuDifficultyNames.standard, difficulty === "standard")}</select></label>
    <p class="go-note">入门会在有多个候选时选择靠后的落点，标准优先选择首选着。${kataGoCpuBudgetNote}</p>
    </div>`;
}

function readSetup(container: HTMLElement): Setup {
  const value = (field: string) => container.querySelector<HTMLSelectElement>(`[data-go-cpu-${field}]`)!.value;
  return {
    size: sizes.find(size => String(size) === value("size")) ?? 9,
    human: value("seat") === String(white) ? white : black,
    difficulty: value("difficulty") === "beginner" ? "beginner" : "standard",
  };
}

const center = (size: Size) => (size * size - 1) / 2;
const archive = (snapshot: string) => invoke<number>("store_table_record", {
  variant: "go", snapshot, info: describeRecord(snapshot),
});

export function mountCpu(root: HTMLElement, options: GoCpuOptions = {}): () => void {
  const storage = options.storage ?? localStorage;
  const view = document.createElement("section");
  view.className = "go-table go-cpu";
  view.innerHTML = `<header class="go-heading"><h1>围棋人机对弈</h1><p data-go-cpu-summary></p>
    <p data-go-cpu-budget hidden></p>
    ${options.onBack ? button("leave-cpu", "返回同屏对弈") : ""}</header>
    <div class="go-layout"><div class="go-board-panel"><div class="go-board-head"><strong data-go-cpu-board-name></strong>
    ${button("zoom", "放大棋盘")}</div><div class="go-scroll"><div data-go-cpu-board></div></div></div>
    <aside class="go-panel"><div data-go-cpu-controls></div><p class="go-feedback" data-go-cpu-feedback role="status"></p>
    <section class="go-analysis" data-go-live-analysis aria-label="KataGo 分析"></section></aside></div>
    <dialog class="go-dialog"></dialog>`;
  const get = <T extends HTMLElement>(selector: string) => view.querySelector<T>(selector)!;
  const board = get("[data-go-cpu-board]");
  const controls = get("[data-go-cpu-controls]");
  const notice = get("[data-go-cpu-feedback]");
  const dialog = get<HTMLDialogElement>("dialog");
  let match: CpuMatch | null = null;
  let existing = false;
  let message = "";
  let engineFailed = false;
  let saving = false;
  let disposed = false;
  let setup: Setup = { size: 9, human: black, difficulty: "standard" };
  let empty = createGame(setup.size);
  try {
    const raw = storage.getItem(goCpuStorageKey);
    existing = raw !== null;
    if (raw !== null) {
      match = restoreCpuMatch(raw);
      if (!match) message = "无法恢复人机存档，重新开局前会确认覆盖。";
    }
  } catch {
    existing = true;
    message = "读取人机存档失败，重新开局前会确认覆盖。";
  }
  let cursor = match?.game.last ?? center(match?.game.size ?? setup.size);
  const controller = new AbortController();
  const available = watchKataGo(controller.signal, () => {
    render();
    maybePlay();
  });
  const analysis = mountLiveAnalysis(get("[data-go-live-analysis]"), {
    game: () => match?.game ?? null,
    unavailable: () => kataGoUnavailable(available()) ?? (isCpuTurn(match) ? "请在自己的回合分析局面。" : null),
    changed: render,
  });

  function persist(next: CpuMatch) {
    try { storage.setItem(goCpuStorageKey, saveCpuMatch(next)); }
    catch { throw new Error("保存人机对局失败，本手未提交。请重试。"); }
    analysis.reset();
    match = next;
    existing = true;
    message = engineFailed ? "本机 KataGo 未完成搜索，已切换到基础电脑。" : "";
  }
  const kataGo = createKataGoPlayer(goAnalysisTransport);
  const opponent = createCpuOpponent({
    match: () => disposed ? null : match,
    async player(...args) {
      if (!available() || engineFailed) return playBasic(...args);
      try { return await kataGo(...args); }
      catch (error) {
        if (!android || args[2].aborted) throw error;
        engineFailed = true;
        return playBasic(...args);
      }
    },
    commit: persist,
    changed: render,
  });
  function maybePlay() {
    if (!disposed && available() !== null && !dialog.open && !document.hidden) void opponent.play();
  }

  function drawBoard() {
    const game = match?.game ?? empty;
    const evaluated = game.phase === "review" || game.phase === "scored" ? score(game) : undefined;
    const native = available() && !engineFailed;
    const difficulty = match?.difficulty ?? setup.difficulty;
    get("[data-go-cpu-summary]").textContent =
      `${game.size} 路 · ${available() === null ? "正在检查引擎" : native ? "本机 KataGo" : "基础电脑"} · ${cpuDifficultyNames[difficulty]}`;
    const budget = get("[data-go-cpu-budget]");
    budget.hidden = !match || !native;
    budget.textContent = `电脑每手最多 ${kataGoCpuVisits[difficulty]} 次访问`;
    get("[data-go-cpu-board-name]").textContent = `${game.size} 路棋盘`;
    board.innerHTML = boardHtml(game, !!match && !isCpuTurn(match), cursor, evaluated, analysis.recommendations());
    return evaluated;
  }

  function render() {
    const active = document.activeElement;
    const pointFocused = board.contains(active);
    const command = active instanceof HTMLElement && controls.contains(active) ? active.dataset.goCmd : undefined;
    const game = match?.game ?? empty;
    const review = game.phase === "review";
    const evaluated = drawBoard();
    const computer = isCpuTurn(match);
    const state = opponent.state;
    let heading = "准备人机对弈";
    let description = "黑方先行。黑贴 3¾ 子（白贴 7.5 目）。";
    let actions = button("start-cpu", "开始对弈", true);
    if (match) {
      heading = review ? "确认死子" : game.phase !== "play" ? gameResult(game, evaluated) :
        match.paused ? "电脑落子已暂停" :
        computer ? (state.status === "thinking" ? "电脑思考中…" : "轮到电脑") : `轮到你 · ${names[match.human]}`;
      description = `你执${match.human === black ? "黑" : "白"}。 ` +
        (match.paused ? "轮到电脑。请选择继续对弈。" :
          review ? "双方已停着。请标记死子后确认数子，电脑不独立判定死活。" :
          game.phase === "play" && game.passes ? `${names[game.turn === black ? white : black]}已停着。` :
          game.phase === "play" && game.last !== null ? "上一手 " + coordinateOf(game.last, game.size) + "。" : "") +
        " 黑贴 3¾ 子（白贴 7.5 目）。";
      actions = review ? button("score-cpu", "确认数子", true) :
        game.phase !== "play" ? "" :
        match.paused ? button("continue-cpu", "继续对弈", true) :
        computer ? (state.status === "error" ? button("retry-cpu", "重试电脑落子", true) : "") :
        button("pass-cpu", "停着") + button("resign-cpu", "认输");
      if (canUndoTurn(game)) actions += button("undo-cpu", "悔棋一手");
      actions += button("save-cpu", saving ? "正在保存…" : "保存人机棋谱") + button("new-cpu", "重新开局");
    }
    controls.innerHTML = `<div class="go-status" role="status"><h2>${heading}</h2><p>${description}</p></div>
      ${match ? stats(game) : setupFields(setup)}${evaluated ? counts(game, evaluated) : ""}
      <div class="go-actions">${actions}</div>`;
    const save = controls.querySelector<HTMLButtonElement>('[data-go-cmd="save-cpu"]');
    if (save) save.disabled = saving;
    notice.textContent = message || (state.status === "error" ? state.message : "");
    analysis.render();
    if (pointFocused) board.querySelector<HTMLButtonElement>(`[data-go-point="${cursor}"]:enabled`)?.focus({ preventScroll: true });
    else if (command) controls.querySelector<HTMLButtonElement>(`[data-go-cmd="${command}"]:enabled`)?.focus({ preventScroll: true });
  }

  function act(...actions: Action[]) {
    if (!match || isCpuTurn(match)) return;
    try { persist(advanceCpuMatch(match, ...actions)); }
    catch (error) { message = error instanceof Error ? error.message : String(error); }
    render();
    maybePlay();
  }
  function undo() {
    const previous = match && undoCpuMatch(match);
    if (!previous) return;
    try {
      persist(previous);
      opponent.reset();
      cursor = previous.game.last ?? center(previous.game.size);
      message = "已撤回一手。";
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    render();
  }
  function continuePlay() {
    if (!match?.paused) return;
    try { persist({ ...match, paused: false }); }
    catch (error) {
      message = error instanceof Error ? error.message : String(error);
      render();
      return;
    }
    maybePlay();
  }
  function start({ human, size, difficulty }: Setup) {
    try {
      persist(newCpuMatch(human, size, difficulty));
      engineFailed = false;
      message = "";
      cursor = center(size);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    render();
    maybePlay();
  }
  function prompt(kind: "new" | "resign") {
    analysis.reset();
    opponent.reset();
    dialog.innerHTML = kind === "new" ? `<h2>覆盖当前人机对局？</h2>${setupFields(match ? {
      human: match.human, size: match.game.size, difficulty: match.difficulty,
    } : setup)}` : "<h2>确认认输？</h2>";
    dialog.insertAdjacentHTML("beforeend", `<div class="go-actions">${button("cancel", "取消")}
      ${button("accept-" + kind, kind === "new" ? "覆盖并开局" : "确认认输", true)}</div>`);
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('[data-go-cmd="cancel"]')?.focus();
    render();
  }
  async function saveRecord() {
    if (!match || saving) return;
    const snapshot = saveGame(match.game);
    saving = true;
    render();
    try {
      await (options.saveRecord ?? archive)(snapshot);
      message = "人机棋谱已保存到本桌棋谱。";
    } catch (error) {
      message = "保存人机棋谱失败。" + String(error);
    } finally {
      saving = false;
      if (!disposed) render();
    }
  }

  function click(event: MouseEvent) {
    const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button") : null;
    if (!target || target.disabled) return;
    if (target.dataset.goPoint !== undefined) {
      cursor = Number(target.dataset.goPoint);
      act({ type: match?.game.phase === "review" ? "mark" : "play", point: cursor });
      return;
    }
    switch (target.dataset.goCmd) {
      case "leave-cpu": options.onBack?.(); break;
      case "zoom": toggleZoom(view, target); break;
      case "start-cpu": {
        setup = readSetup(controls);
        if (existing) prompt("new"); else start(setup);
        break;
      }
      case "new-cpu": prompt("new"); break;
      case "resign-cpu": prompt("resign"); break;
      case "cancel": dialog.close(); break;
      case "accept-new": {
        const next = readSetup(dialog);
        dialog.close();
        start(next);
        break;
      }
      case "accept-resign": dialog.close(); act({ type: "resign" }); break;
      case "undo-cpu": undo(); break;
      case "continue-cpu": continuePlay(); break;
      case "pass-cpu": act({ type: "pass" }); break;
      case "score-cpu": act({ type: "confirm", color: black }, { type: "confirm", color: white }); break;
      case "retry-cpu": message = ""; opponent.reset(); maybePlay(); break;
      case "save-cpu": void saveRecord(); break;
    }
  }
  const events = { signal: controller.signal };
  view.addEventListener("click", click, events);
  controls.addEventListener("change", () => {
    if (match) return;
    setup = readSetup(controls);
    if (empty.size !== setup.size) {
      empty = createGame(setup.size);
      cursor = center(setup.size);
    }
    drawBoard();
  }, events);
  board.addEventListener("keydown", event => {
    cursor = moveBoardFocus(board, event, match?.game.size ?? empty.size) ?? cursor;
  }, events);
  dialog.addEventListener("close", maybePlay, events);
  window.addEventListener("pagehide", opponent.reset, events);
  window.addEventListener("pageshow", maybePlay, events);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { opponent.reset(); render(); }
    else maybePlay();
  }, events);
  root.append(view);
  render();
  maybePlay();
  return () => {
    disposed = true;
    analysis.dispose();
    opponent.reset();
    controller.abort();
    if (dialog.open) dialog.close();
    view.remove();
  };
}
