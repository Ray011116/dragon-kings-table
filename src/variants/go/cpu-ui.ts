import { invoke } from "@tauri-apps/api/core";
import { android } from "../../platform";
import { playBasic, selectGoCpu } from "./basic-cpu";
import { boardHtml, button, counts, moveBoardFocus, stats, toggleZoom } from "./board-ui";
import { advanceCpuMatch, createCpuOpponent, createKataGoPlayer, goCpuStorageKey, isCpuTurn, newCpuMatch, restoreCpuMatch, saveCpuMatch, type CpuMatch } from "./cpu";
import { describeRecord, gameResult, names } from "./record";
import { coordinateOf } from "./review-analysis";
import { black, saveGame, score, white, type Action } from "./rules";

export interface GoCpuOptions {
  onBack?: () => void;
  storage?: Pick<Storage, "getItem" | "setItem">;
  saveRecord?: (snapshot: string) => Promise<unknown>;
}

const seats = '<label class="go-select">执子<select data-go-cpu-seat><option value="1">执黑 · 先行</option><option value="2">执白 · 后行</option></select></label>';
const archive = (snapshot: string) => invoke<number>("store_table_record", {
  variant: "go", snapshot, info: describeRecord(snapshot),
});

export function mountCpu(root: HTMLElement, options: GoCpuOptions = {}): () => void {
  const storage = options.storage ?? localStorage;
  const basic = selectGoCpu(android, navigator.userAgent) === "basic";
  const view = document.createElement("section");
  view.className = "go-table go-cpu";
  view.innerHTML = `<header class="go-heading"><h1>围棋人机对弈</h1><p>九路 · ${basic ? "基础电脑" : "本机 KataGo"}</p>
    ${options.onBack ? button("leave-cpu", "返回同屏对弈") : ""}</header>
    <div class="go-layout"><div class="go-board-panel"><div class="go-board-head"><strong>9 路棋盘</strong>
    ${button("zoom", "放大棋盘")}</div><div class="go-scroll"><div data-go-cpu-board></div></div></div>
    <aside class="go-panel"><div data-go-cpu-controls></div><p class="go-feedback" data-go-cpu-feedback role="status"></p></aside></div>
    <dialog class="go-dialog"></dialog>`;
  const get = <T extends HTMLElement>(selector: string) => view.querySelector<T>(selector)!;
  const board = get("[data-go-cpu-board]");
  const controls = get("[data-go-cpu-controls]");
  const notice = get("[data-go-cpu-feedback]");
  const dialog = get<HTMLDialogElement>("dialog");
  let match: CpuMatch | null = null;
  let existing = false;
  let message = "";
  let saving = false;
  let disposed = false;
  let cursor = 40;
  const empty = newCpuMatch(black).game;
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

  function persist(next: CpuMatch) {
    try { storage.setItem(goCpuStorageKey, saveCpuMatch(next)); }
    catch { throw new Error("保存人机对局失败，本手未提交。请重试。"); }
    match = next;
    existing = true;
    message = "";
  }
  const opponent = createCpuOpponent({
    match: () => disposed ? null : match,
    player: basic ? playBasic : createKataGoPlayer({
      search: input => invoke("go_review_search", { ...input }),
      cancel: requestId => invoke("cancel_table_analysis", { requestId }),
    }),
    commit: persist,
    changed: render,
  });
  function maybePlay() {
    if (!disposed && !dialog.open && !document.hidden) void opponent.play();
  }

  function render() {
    const active = document.activeElement;
    const pointFocused = board.contains(active);
    const command = active instanceof HTMLElement && controls.contains(active) ? active.dataset.goCmd : undefined;
    const game = match?.game ?? empty;
    const review = game.phase === "review";
    const evaluated = review || game.phase === "scored" ? score(game) : undefined;
    const computer = isCpuTurn(match);
    const state = opponent.state;
    board.innerHTML = boardHtml(game, !!match && !computer, cursor, evaluated);
    let heading = "准备人机对弈";
    let description = "黑方先行，黑贴 3¾ 子。";
    let actions = seats + button("start-cpu", "开始对弈", true);
    if (match) {
      heading = review ? "确认死子" : game.phase !== "play" ? gameResult(game, evaluated) :
        computer ? (state.status === "thinking" ? "电脑思考中…" : "轮到电脑") : `轮到你 · ${names[match.human]}`;
      description = `你执${match.human === black ? "黑" : "白"}。 ` +
        (review ? "双方已停着。请标记死子后确认数子，电脑不独立判定死活。" :
          game.phase === "play" && game.passes ? `${names[game.turn === black ? white : black]}已停着。` :
          game.phase === "play" && game.last !== null ? "上一手 " + coordinateOf(game.last, 9) + "。" : "");
      actions = review ? button("score-cpu", "确认数子", true) :
        game.phase !== "play" ? "" :
        computer ? (state.status === "error" ? button("retry-cpu", "重试电脑落子", true) : "") :
        button("pass-cpu", "停着") + button("resign-cpu", "认输");
      actions += button("save-cpu", saving ? "正在保存…" : "保存人机棋谱") + button("new-cpu", "重新开局");
    }
    controls.innerHTML = `<div class="go-status" role="status"><h2>${heading}</h2><p>${description}</p></div>
      ${match ? stats(game) : ""}${evaluated ? counts(game, evaluated) : ""}
      <div class="go-actions">${actions}</div>`;
    const save = controls.querySelector<HTMLButtonElement>('[data-go-cmd="save-cpu"]');
    if (save) save.disabled = saving;
    notice.textContent = message || (state.status === "error" ? state.message : "");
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
  function start(seat: string) {
    try {
      persist(newCpuMatch(seat === "2" ? white : black));
      cursor = 40;
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    render();
    maybePlay();
  }
  function prompt(kind: "new" | "resign") {
    opponent.reset();
    dialog.innerHTML = kind === "new" ? `<h2>覆盖当前人机对局？</h2>${seats}` : "<h2>确认认输？</h2>";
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
      case "start-cpu": if (existing) prompt("new"); else start(get<HTMLSelectElement>("select").value); break;
      case "new-cpu": prompt("new"); break;
      case "resign-cpu": prompt("resign"); break;
      case "cancel": dialog.close(); break;
      case "accept-new": {
        const seat = dialog.querySelector<HTMLSelectElement>("select")!.value;
        dialog.close();
        start(seat);
        break;
      }
      case "accept-resign": dialog.close(); act({ type: "resign" }); break;
      case "pass-cpu": act({ type: "pass" }); break;
      case "score-cpu": act({ type: "confirm", color: black }, { type: "confirm", color: white }); break;
      case "retry-cpu": message = ""; opponent.reset(); maybePlay(); break;
      case "save-cpu": void saveRecord(); break;
    }
  }
  const controller = new AbortController();
  const events = { signal: controller.signal };
  view.addEventListener("click", click, events);
  board.addEventListener("keydown", event => { cursor = moveBoardFocus(board, event, 9) ?? cursor; }, events);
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
    opponent.reset();
    controller.abort();
    if (dialog.open) dialog.close();
    view.remove();
  };
}
