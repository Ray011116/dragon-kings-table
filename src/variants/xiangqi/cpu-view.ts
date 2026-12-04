import { invoke } from "@tauri-apps/api/core";
import { RecordSlot } from "../record-slot";
import { boardMarkup, createPoints, drawPoints, focusPoint } from "./board";
import { cpuDifficulties, cpuStorageKey, defaultCpuDifficulty, isCpuDifficulty, restoreCpu, saveCpu, type CpuMatch } from "./cpu";
import { cpuPreference, searchCpu } from "./cpu-search";
import { watchPikafish } from "./engine-search";
import { liveAnalysisMarkup, mountLiveAnalysis } from "./live-analysis";
import { describeRecord, resultText, sideText } from "./record";
import { XiangqiGame, inCheck, legalMoves, type Move, type Side } from "./rules";

interface CpuOptions { onBack?: () => void }
const queuePrefix = cpuStorageKey + ".pending.";
const settings = `<label class="xq-practice-picker">执子<select data-xq-cpu-seat>
    <option value="red">执红 · 先行</option><option value="black">执黑 · 后行</option></select></label>
  <label class="xq-practice-picker">难度<select data-xq-cpu-level>
    ${Object.entries(cpuDifficulties).map(([value, label]) =>
      `<option value="${value}"${value === defaultCpuDifficulty ? " selected" : ""}>${label}</option>`).join("")}</select></label>`;

export function mountCpu(root: HTMLElement, { onBack }: CpuOptions = {}): () => void {
  const view = document.createElement("section");
  view.className = "xq-table xq-cpu";
  view.innerHTML = `
    <header class="xq-header"><h1>中国象棋人机对弈</h1>
      ${onBack ? '<button type="button" class="xq-command" data-xq-cpu="back">返回同屏对弈</button>' : ""}</header>
    <div class="xq-layout">
      <div class="xq-status" role="status"><div><small class="xq-round"></small><h2></h2></div></div>
      ${boardMarkup(true)}
      <div class="xq-info">
        <p class="xq-hint" data-xq-cpu-source></p>
        <div class="xq-cpu-setup">${settings}<button type="button" class="xq-command" data-xq-cpu="start">开始对弈</button></div>
        <div class="xq-cpu-controls">
          <button type="button" class="xq-command" data-xq-cpu="undo" hidden>悔棋</button>
          <button type="button" class="xq-command" data-xq-cpu="continue" hidden>继续电脑落子</button>
          <button type="button" class="xq-command" data-xq-cpu="new" hidden>重新开局</button>
          <button type="button" class="xq-command" data-xq-cpu="save" hidden>保存人机棋谱</button>
          <button type="button" class="xq-command" data-xq-cpu="retry" hidden>重试电脑落子</button>
          <button type="button" class="xq-command" data-xq-cpu="archive-retry" hidden>重试归档</button>
        </div>
        <p class="xq-hint" data-xq-cpu-note role="status"></p>
        ${liveAnalysisMarkup}
      </div>
    </div>
    <dialog class="xq-dialog" aria-label="重新开局">
      <h2>重新开局？</h2><p>将覆盖当前人机续局。</p>${settings}
      <div><button type="button" class="xq-command" data-xq-cpu="cancel" autofocus>取消</button>
        <button type="button" class="xq-command xq-primary" data-xq-cpu="confirm">覆盖并开局</button></div>
    </dialog>`;
  const get = <T extends HTMLElement>(selector: string) => view.querySelector<T>(selector)!;
  const button = (name: string) => get<HTMLButtonElement>('[data-xq-cpu="' + name + '"]');
  const points = get(".xq-points");
  const cells = createPoints(points);
  const dialog = get<HTMLDialogElement>("dialog");
  const setup = get(".xq-cpu-setup");
  const seatField = (container: HTMLElement) => container.querySelector<HTMLSelectElement>("[data-xq-cpu-seat]")!;
  const levelField = (container: HTMLElement) => container.querySelector<HTMLSelectElement>("[data-xq-cpu-level]")!;
  const initial = new XiangqiGame().position;
  let match: CpuMatch | null = null;
  let existing = false;
  let disposed = false;
  let paused = false;
  let pending: AbortController | null = null;
  let cpuFailed = false;
  let archiveFailed = false;
  let saving = false;
  let selected: number | null = null;
  let cursor = 64;
  let note = "";
  let archiveNote = "";
  let source: string | null = null;
  const events = new AbortController();
  const engineAvailable = watchPikafish(events.signal, () => { render(); maybePlay(); });
  const analysis = mountLiveAnalysis(get(".xq-live-analysis"), engineAvailable, () =>
    match && ready() && !pending && match.game.position.turn === match.human ? match.game : null,
    render, "开局后，轮到你时可分析。");

  const records = new RecordSlot("xiangqi", localStorage, { describeRecord },
    (snapshot, info) => invoke("store_table_record", { variant: "xiangqi", snapshot, info }), () => {});
  let archiveTail = Promise.resolve();
  function flushArchive() {
    const drain = async () => {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(queuePrefix)) keys.push(key);
      }
      for (const key of keys) {
        const raw = localStorage.getItem(key);
        if (raw === null) continue;
        await records.save(raw);
        localStorage.removeItem(key);
      }
    };
    const job = archiveTail.then(drain);
    archiveTail = job.catch(() => {});
    return job;
  }

  function retryArchive() {
    void flushArchive().then(() => {
      archiveFailed = false;
      archiveNote = "";
    }, () => {
      archiveFailed = true;
      archiveNote = "终局棋谱尚未归档，可重试。";
    }).finally(() => { if (!disposed) render(); });
  }

  try {
    const raw = localStorage.getItem(cpuStorageKey);
    existing = raw !== null;
    if (raw !== null) {
      match = restoreCpu(raw);
      if (!match) note = "人机存档无法恢复。重新开局前会确认覆盖。";
    }
  } catch {
    existing = true;
    note = "人机存档读取失败。重新开局前会确认覆盖。";
  }

  function render() {
    const position = match?.game.position ?? initial;
    const ending = match?.game.result;
    const checked = inCheck(position.board, position.turn);
    const humanTurn = match && !ending && match.human === position.turn;
    const targets = new Set(humanTurn && selected !== null ? Array.from(legalMoves(position, selected), move => move[1]) : []);
    analysis.render();
    drawPoints(cells, position, {
      checked, last: match?.game.history.at(-1)?.move, selection: { point: selected, targets },
      cursor: humanTurn ? cursor : undefined, recommendation: analysis.recommendation,
    });
    get(".xq-round").textContent = match ? "你执" + sideText(match.human) + " · " +
      cpuDifficulties[match.difficulty] + " · " + match.game.history.length + " 手" : "红方先行";
    get(".xq-status h2").textContent = ending ? resultText(ending) : !match ? "准备开始" :
      humanTurn ? "轮到你" + (checked ? " · 应将" : "") : match.waitAfterUndo ? "等待继续电脑落子" :
      pending ? "电脑思考中…" : paused ? "电脑已暂停" : engineAvailable() === null ? "正在检查皮卡鱼…" : "轮到电脑";
    get("[data-xq-cpu-source]").textContent = "对手 · " + (source ?? cpuPreference(engineAvailable()));
    get("[data-xq-cpu-note]").textContent = [note, archiveNote].filter(Boolean).join(" ");
    setup.hidden = match !== null;
    button("new").hidden = !match;
    button("undo").hidden = !match;
    button("undo").disabled = !match?.game.history.length;
    button("continue").hidden = !match?.waitAfterUndo;
    button("save").hidden = !match;
    button("save").disabled = saving;
    button("retry").hidden = !cpuFailed;
    button("archive-retry").hidden = !archiveFailed;
  }

  function persist(next: CpuMatch) {
    const queued = next.game.result ? queuePrefix + crypto.randomUUID() : null;
    if (queued) localStorage.setItem(queued, next.game.serialize());
    try {
      localStorage.setItem(cpuStorageKey, saveCpu(next));
    } catch (error) {
      if (queued) localStorage.removeItem(queued);
      throw error;
    }
    analysis.reset();
    match = next;
    existing = true;
    note = "";
    if (queued) retryArchive();
  }

  function apply(move: Move): boolean {
    if (!match) return false;
    const game = match.game.fork();
    if (!game.play(...move)) return false;
    try { persist({ ...match, game }); }
    catch { note = "保存人机对局失败，本手未提交。请重试。"; return false; }
    selected = null;
    return true;
  }

  function cancel() {
    const request = pending;
    pending = null;
    request?.abort();
  }

  const ready = () => !disposed && !paused && !document.hidden && !dialog.open;
  function maybePlay() {
    const available = engineAvailable();
    if (!match || match.game.result || match.waitAfterUndo || match.human === match.game.position.turn ||
        pending || cpuFailed || !ready() || available === null) return;
    const current = match;
    const request = new AbortController();
    pending = request;
    source = null;
    render();
    void searchCpu(current.game, request.signal, available, current.difficulty).then(reply => {
      if (!reply || pending !== request || match !== current || !ready()) return;
      pending = null;
      source = reply.source;
      if (!reply.move) {
        note = "没有找到可提交的电脑着法。";
        cpuFailed = true;
      } else if (!apply(reply.move)) cpuFailed = true;
      render();
    });
  }

  function undo() {
    if (!match) return;
    const game = match.game.withoutLastMove();
    if (!game) return;
    try {
      persist({ ...match, game, waitAfterUndo: game.position.turn !== match.human ? true : undefined });
      cancel();
      cpuFailed = false;
      selected = null;
      cursor = 64;
      source = null;
      note = "已撤回最后一手。";
    } catch { note = "悔棋保存失败，棋局仍停在当前一手。请重试。"; }
    render();
  }

  function continueCpu() {
    if (!match?.waitAfterUndo) return;
    try { persist({ ...match, waitAfterUndo: undefined }); }
    catch { note = "保存继续状态失败，请重试。"; }
    render();
    maybePlay();
  }

  function start(container: HTMLElement) {
    cancel();
    const human = seatField(container).value === "black" ? "black" : "red";
    const level = levelField(container).value;
    try {
      persist({ human, difficulty: isCpuDifficulty(level) ? level : defaultCpuDifficulty, game: new XiangqiGame() });
      cpuFailed = false;
      source = null;
      selected = null;
      cursor = 64;
    } catch { note = "人机开局未保存。请重试。"; }
    render();
    maybePlay();
  }

  function confirmNewGame() {
    cancel();
    analysis.reset();
    seatField(dialog).value = match?.human ?? seatField(setup).value;
    levelField(dialog).value = match?.difficulty ?? levelField(setup).value;
    dialog.showModal();
    render();
  }

  async function saveRecord() {
    if (!match || saving) return;
    saving = true;
    render();
    try {
      await records.save(match.game.serialize());
      archiveNote = "人机棋谱已保存到本桌棋谱。";
    } catch {
      archiveNote = "保存人机棋谱失败，请重试。";
    } finally {
      saving = false;
      if (!disposed) render();
    }
  }

  const options = { signal: events.signal };
  view.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target.closest("button") : null;
    if (!target || target.disabled) return;
    if (target.dataset.xqPoint !== undefined) {
      if (!match || match.game.result || match.human !== match.game.position.turn || !ready()) return;
      cursor = Number(target.dataset.xqPoint);
      if (cursor === selected) selected = null;
      else if (match.game.position.board[cursor]?.side === match.human) selected = cursor;
      else if (selected !== null && !apply([selected, cursor]) && !note) note = "此步不合法。";
      render();
      maybePlay();
      return;
    }
    switch (target.dataset.xqCpu) {
      case "back": onBack?.(); break;
      case "start":
        // A corrupted save still requires the same overwrite confirmation.
        if (existing) confirmNewGame(); else start(setup);
        break;
      case "new": confirmNewGame(); break;
      case "confirm": dialog.close(); start(dialog); break;
      case "cancel": dialog.close(); break;
      case "undo": undo(); break;
      case "continue": continueCpu(); break;
      case "save": void saveRecord(); break;
      case "retry": cpuFailed = false; note = ""; maybePlay(); break;
      case "archive-retry": retryArchive(); break;
    }
  }, options);
  points.addEventListener("keydown", event => { cursor = focusPoint(event, cells, cursor); }, options);
  dialog.addEventListener("close", maybePlay, options);
  function pause() { paused = true; cancel(); render(); }
  function resume() { paused = false; render(); maybePlay(); }
  window.addEventListener("pagehide", pause, options);
  window.addEventListener("pageshow", resume, options);
  window.addEventListener("blur", pause, options);
  window.addEventListener("focus", resume, options);
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); else resume(); }, options);
  root.append(view);
  render();
  retryArchive();
  maybePlay();
  return () => {
    disposed = true;
    events.abort();
    analysis.dispose();
    cancel();
    if (dialog.open) dialog.close();
    view.remove();
  };
}
