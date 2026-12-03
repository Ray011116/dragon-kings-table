import { invoke } from "@tauri-apps/api/core";
import "./go.css";
import {
  applyAction, black, createGame, other, restoreGame, saveGame, score, sizes, white,
  type Action, type Game, type Size,
} from "./rules";
import { gameResult, isFinished, names, replayRecord } from "./record";
import { coordinateOf as coord, createReviewAnalysis, gtpColumns, reviewBoundary, tryReviewMove } from "./review-analysis";

export { describeRecord } from "./record";
export { importLabel, importRecord } from "./sgf";

interface Slot { read(): string | null; write(value: string, finished?: boolean): void }
const button = (cmd: string, label: string, primary = false) =>
  `<button type="button" class="go-btn${primary ? " go-primary" : ""}" data-go-cmd="${cmd}">${label}</button>`;

function sizeOptions(size: Size) {
  return `<label class="go-select">棋盘大小<select data-go-size>${sizes.map(n =>
    `<option value="${n}"${n === size ? " selected" : ""}>${n} 路</option>`).join("")}</select></label>`;
}

function boardHtml(game: Game, interactive: boolean, cursor: number | null, result?: ReturnType<typeof score>,
  recommendations?: ReadonlyMap<number, number>) {
  const { size } = game;
  const center = (size - 1) / 2;
  const low = size === 9 ? 2 : 3;
  const high = size - 1 - low;
  const cells = game.board.map((cell, point) => {
    const x = point % size, y = Math.floor(point / size);
    const star = ((x === low || x === high) && (y === low || y === high)) ||
      (x === center && y === center) || (size === 19 && ((x === center && (y === low || y === high)) ||
      (y === center && (x === low || x === high))));
    const dead = game.dead.has(point);
    const owner = result?.owner[point];
    const recommendation = recommendations?.get(point);
    const classes = ["go-point", x === 0 && "go-west", x === size - 1 && "go-east",
      y === 0 && "go-north", y === size - 1 && "go-south", star && "go-star"].filter(Boolean).join(" ");
    const name = cell ? (cell === black ? "黑子" : "白子") : "空点";
    const stone = cell ? `<i class="go-stone go-c${cell}${dead ? " go-dead" : ""}${game.last === point ? " go-last" : ""}"></i>` : "";
    const area = !cell && owner ? `<i class="go-area go-c${owner}"></i>` : "";
    const rank = recommendation ? `<i class="go-recommend" aria-hidden="true">${recommendation}</i>` : "";
    return `<button type="button" class="${classes}" data-go-point="${point}" tabindex="${cursor === point || (!interactive && recommendation) ? 0 : -1}"
      aria-label="${coord(point, size)}，${name}${dead ? "，标记死子" : ""}${!cell && owner ? "，" + names[owner] + "地域" : ""}${recommendation ? `，推荐 ${recommendation}` : ""}"
      ${recommendation ? 'data-go-recommendation' : ''} ${(!interactive && !recommendation) || isFinished(game) ? "disabled" : ""}><span>${stone}${area}${rank}</span></button>`;
  }).join("");
  const labels = [...gtpColumns.slice(0, size)].map(c => `<span>${c}</span>`).join("");
  const rows = Array.from({ length: size }, (_, y) => `<span>${size - y}</span>`).join("");
  return `<div class="go-wood go-size-${size}"><div class="go-cols" aria-hidden="true">${labels}</div>
    <div class="go-rows" aria-hidden="true">${rows}</div><div class="go-grid" role="group" aria-label="${size} 路围棋棋盘">${cells}</div></div>`;
}

function counts(game: Game, result: ReturnType<typeof score>) {
  const rows = ([black, white] as const).map(color =>
    `<tr><th scope="row">${names[color]}</th><td>${result.stones[color]}</td><td>${result.territory[color]}</td>
    <td>${color === black ? result.blackTotal : result.whiteTotal}</td></tr>`).join("");
  return `<table class="go-count"><caption>${game.phase === "review" ? "数子预览" : "数子结果"}</caption>
    <thead><tr><th scope="col">执子</th><th scope="col">活子</th><th scope="col">围空</th><th scope="col">贴后</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="go-note">公点 ${result.neutral}，双方均分。黑贴 3¾ 子，归本数 ${game.board.length / 2}。</p>`;
}

const stats = (game: Game) =>
  `<div class="go-stats"><span>已下 <b>${game.moves}</b> 手</span><span>黑提 <b>${game.captured[black]}</b></span><span>白提 <b>${game.captured[white]}</b></span></div>`;

function toggleZoom(view: HTMLElement, target: HTMLButtonElement) {
  const zoom = view.classList.toggle("go-zoom");
  target.textContent = zoom ? "适应宽度" : "放大棋盘";
  target.setAttribute("aria-pressed", String(zoom));
}

function moveBoardFocus(board: HTMLElement, event: KeyboardEvent, size: Size): number | null {
  if (!(event.target instanceof HTMLButtonElement) || event.target.dataset.goPoint === undefined) return null;
  const point = Number(event.target.dataset.goPoint);
  const x = point % size;
  const y = Math.floor(point / size);
  let cursor: number;
  switch (event.key) {
    case "ArrowLeft": cursor = x > 0 ? point - 1 : point; break;
    case "ArrowRight": cursor = x + 1 < size ? point + 1 : point; break;
    case "ArrowUp": cursor = y > 0 ? point - size : point; break;
    case "ArrowDown": cursor = y + 1 < size ? point + size : point; break;
    default: return null;
  }
  event.preventDefault();
  const next = board.querySelector<HTMLButtonElement>(`[data-go-point="${cursor}"]`)!;
  board.querySelector<HTMLButtonElement>('[data-go-point][tabindex="0"]')!.tabIndex = -1;
  next.tabIndex = 0;
  next.focus();
  return cursor;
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
  view.innerHTML = `<header class="go-heading"><h1>围棋</h1><p>同屏双人 · 中国数子法</p></header>
    <div class="go-layout"><div class="go-board-panel">
    <div class="go-board-head"><strong data-go-boardname></strong>${button("zoom", "放大棋盘")}</div>
    <div class="go-scroll"><div data-go-board></div></div></div>
    <aside class="go-panel"><div data-go-controls></div>
    <p class="go-feedback" role="status" aria-live="polite"></p>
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
    get("[data-go-board]").innerHTML = boardHtml(state, !!game, cursor, result);
    let heading = "准备开局";
    let description = "黑方先行，黑贴 3¾ 子。";
    let actions = sizeOptions(selected) + button("start", "开始对弈", true);
    if (game) {
      if (game.phase === "play") {
        heading = `${names[game.turn]}落子`;
        description = game.passes ? `${names[other(game.turn)]}已停着。再次停着将进入死子确认。` :
          game.last !== null ? `上一手 · ${names[other(game.turn)]} ${coord(game.last, game.size)}` : "点击交叉点落子。";
        actions = button("pass", "停着") + button("resign", "认输");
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
    }
    controls.innerHTML = `<div class="go-status" role="status"><h2>${game?.phase === "play" ? `<i class="go-turn go-c${game.turn}"></i>` : ""}${heading}</h2>
      <p>${description}</p></div>
      ${game ? stats(game) : ""}
      ${result ? counts(state, result) : ""}
      <div class="go-actions">${actions}</div>${game ? button("new", "重新开局") : ""}`;
    feedback.textContent = message;
    if (activePoint) view.querySelector<HTMLElement>(`[data-go-point="${cursor}"]:enabled`)?.focus({ preventScroll: true });
    else if (command) view.querySelector<HTMLElement>(`[data-go-cmd="${command}"]`)?.focus({ preventScroll: true });
  }

  function openPrompt(kind: "new" | "resign") {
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
    view.removeEventListener("click", click);
    view.removeEventListener("change", change);
    view.removeEventListener("keydown", keydown);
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

function assessment(info: { scoreLead: number; winrate: number; visits: number }): string {
  const lead = info.scoreLead > 0 ? `+${info.scoreLead.toFixed(1)}` : info.scoreLead.toFixed(1);
  return `${lead} 目 · 胜率 ${(info.winrate * 100).toFixed(1)}% · ${info.visits} 次访问`;
}

export function mountReplay(root: HTMLElement, raw: string): () => void {
  const replay = replayRecord(raw);
  const view = document.createElement("section");
  view.className = "go-table go-replay";
  view.innerHTML = `<header class="go-heading"><h1>围棋复盘</h1><p>只读棋谱</p></header>
    <div class="go-layout"><div class="go-board-panel">
    <div class="go-board-head"><strong>${replay.seek(0).size} 路棋盘</strong>${button("zoom", "放大棋盘")}</div>
    <div class="go-scroll"><div data-go-board></div></div></div>
    <aside class="go-panel"><div class="go-actions" aria-label="复盘操作">
    ${button("first", "开局")}${button("previous", "上一步")}${button("next", "下一步", true)}${button("last", "末尾")}</div>
    <label class="go-timeline"><span data-go-progress></span>
    <input type="range" min="0" max="${replay.length}" value="0" aria-label="复盘进度"></label>
    <div class="go-status" role="status"></div><div data-go-frame></div>
    <section class="go-analysis" data-go-analysis aria-label="KataGo 分析">
    <h2>局面分析</h2><div class="go-actions">
    ${button("analyze", "KataGo 分析")}${button("cancel-analysis", "取消分析")}
    ${button("trial", "开始试走")}${button("trial-pass", "试走停着")}${button("clear-trial", "清空试走")}</div>
    <p class="go-note" data-go-analysis-notice role="status"></p>
    <div data-go-analysis-output aria-live="polite"></div></section></aside></div>`;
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
  const cancel = get<HTMLButtonElement>('[data-go-cmd="cancel-analysis"]');
  const startTrial = get<HTMLButtonElement>('[data-go-cmd="trial"]');
  const trialPass = get<HTMLButtonElement>('[data-go-cmd="trial-pass"]');
  const clearTrial = get<HTMLButtonElement>('[data-go-cmd="clear-trial"]');
  const analysisNotice = get<HTMLElement>("[data-go-analysis-notice]");
  const output = get<HTMLElement>("[data-go-analysis-output]");
  let step = 0;
  let trial: Game | null = null;
  let cursor = Math.floor(replay.seek(0).board.length / 2);
  let feedback = "";
  const analysis = createReviewAnalysis({
    search: input => invoke<unknown>("go_review_search", { ...input }),
    cancel: requestId => invoke("cancel_table_analysis", { requestId }),
  }, render);

  function render() {
    const base = replay.seek(step);
    const game = trial ?? base;
    const result = !trial && (game.phase === "review" || game.phase === "scored") ? score(game) : undefined;
    const label = trial ? `临时试走 · ${game.moves - base.moves} 手` : eventLabel(game);
    const status = game.phase === "play" ? `轮到${names[game.turn]}` : gameResult(game, result);
    const confirmations = !trial && (game.phase === "review" || game.phase === "scored") ?
      `<p class="go-note">${([black, white] as const).map(color => `${names[color]}${game.confirmed.has(color) ? "已确认" : "待确认"}`).join(" · ")}</p>` : "";
    progress.textContent = `操作 ${step} / ${replay.length}`;
    slider.value = String(step);
    slider.setAttribute("aria-valuetext", `${progress.textContent}，${label}`);
    slider.disabled = replay.length === 0;
    first.disabled = previous.disabled = step === 0;
    next.disabled = last.disabled = step === replay.length;
    statusPanel.toggleAttribute("data-go-trial", !!trial);
    statusPanel.innerHTML = `<h2>${label}</h2><p>${status}</p>${confirmations}`;
    frame.innerHTML = stats(game) + (result ? counts(game, result) : "");
    const blocked = reviewBoundary(game);
    const state = analysis.state;
    const pending = state.status === "pending";
    analyze.disabled = pending || blocked !== null;
    analyze.textContent = pending ? "正在分析…" : "KataGo 分析";
    cancel.hidden = !pending;
    startTrial.hidden = !!trial;
    startTrial.disabled = blocked !== null;
    trialPass.hidden = !trial;
    trialPass.disabled = blocked !== null;
    clearTrial.hidden = !trial;
    analysisNotice.textContent = blocked ?? feedback;
    output.replaceChildren();
    const recommendations = new Map<number, number>();
    if (state.status === "error") {
      const error = document.createElement("p");
      error.className = "go-feedback";
      error.textContent = `分析失败。${state.message}`;
      output.append(error);
    } else if (state.status === "ready") {
      const { root, candidates } = state.result;
      output.innerHTML = `<p class="go-note" data-go-analysis-result>黑方视角 · ${assessment(root)}</p>`;
      if (candidates.length) {
        const list = document.createElement("ol");
        list.className = "go-candidates";
        candidates.forEach((candidate, index) => {
          if (candidate.action.type === "play") recommendations.set(candidate.action.point, index + 1);
          const item = document.createElement("li");
          item.innerHTML = `<button type="button" class="go-btn" data-go-candidate="${candidate.move}">
            <b>${candidate.move === "pass" ? "停着" : candidate.move}</b><span>${assessment(candidate)}</span></button>`;
          list.append(item);
        });
        output.append(list);
      } else {
        output.insertAdjacentHTML("beforeend", '<p class="go-note">没有符合本桌规则且有访问数的候选着。</p>');
      }
    }
    const boardFocused = board.contains(document.activeElement);
    board.innerHTML = boardHtml(game, !!trial && !blocked, trial && !blocked ? cursor : null, result, recommendations);
    if (boardFocused) board.querySelector<HTMLButtonElement>(`[data-go-point="${cursor}"]:enabled`)?.focus({ preventScroll: true });
  }

  function seek(position: number) {
    if (position === step) return;
    step = position;
    trial = null;
    feedback = "";
    analysis.reset();
    render();
  }

  function tryMove(action: { type: "play"; point: number } | { type: "pass" }) {
    try {
      const next = tryReviewMove(trial ?? replay.seek(step), action);
      analysis.reset();
      trial = next;
      if (action.type === "play") cursor = action.point;
      feedback = "";
    } catch (error) {
      feedback = error instanceof Error ? error.message : String(error);
    }
    render();
  }

  function click(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const target = event.target.closest<HTMLButtonElement>("button");
    if (!target || target.disabled) return;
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
      case "analyze": feedback = ""; void analysis.search(trial ?? replay.seek(step)); break;
      case "cancel-analysis": analysis.reset(); render(); analyze.focus(); break;
      case "trial":
        trial = structuredClone(replay.seek(step));
        feedback = "";
        render();
        board.querySelector<HTMLButtonElement>('[data-go-point][tabindex="0"]')?.focus({ preventScroll: true });
        break;
      case "trial-pass": tryMove({ type: "pass" }); break;
      case "clear-trial":
        trial = null;
        feedback = "";
        analysis.reset();
        render();
        startTrial.focus();
        break;
    }
  }
  const scrub = () => seek(slider.valueAsNumber);
  const keydown = (event: KeyboardEvent) => {
    if (trial && !reviewBoundary(trial)) cursor = moveBoardFocus(board, event, trial.size) ?? cursor;
  };
  view.addEventListener("click", click);
  board.addEventListener("keydown", keydown);
  slider.addEventListener("input", scrub);
  render();
  root.replaceChildren(view);
  return () => {
    view.removeEventListener("click", click);
    board.removeEventListener("keydown", keydown);
    slider.removeEventListener("input", scrub);
    analysis.reset();
    view.remove();
  };
}
