import type { Color, Square } from "chess.js";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import license from "chess.js/LICENSE?raw";
import { ChessMatch, type Outcome } from "./game";
import { exportPgn, loadRecord, summarizeRecord, type ArchiveChess } from "./record";
import {
  compareReviewMove, formatPositionScore, parseReviewAnalysis, reviewSearchInput, selectedReviewMove,
  type MoveComparison, type ReviewAnalysis,
} from "./review-analysis";
import { boardCells, moveBoardFocus, names, side } from "./board";
import { openPractice, openRuleLessons } from "./practice-ui";
import { openCpu } from "./cpu-ui";
import { chooseBasicMove, stockfishMove } from "./cpu";
import { PositionAnalysis, renderPositionAnalysis } from "./position-analysis";
import { ReviewBranch } from "./review-branch";
import { checkStockfishAvailability, initialStockfishAvailability, searchStockfish, withStockfish } from "./stockfish";
import "./style.css";

export { canonicalRecord, describeRecord, exportRecord, importLabel, importRecord } from "./record";
export { mountRuleLessons } from "./practice-ui";
export { hasUnfinishedCpu, mountCpu } from "./cpu-ui";

interface Slot {
  read(): string | null;
  write(value: string, finished?: boolean): void;
}

const results: Record<Outcome, string> = {
  "white-mate": "白方将死黑王，白方胜", "black-mate": "黑方将死白王，黑方胜",
  stalemate: "逼和", material: "子力不足，和棋", fivefold: "五次重复局面，和棋",
  "seventy-five": "七十五回合无动兵或吃子，和棋", threefold: "三次重复局面，和棋",
  fifty: "五十回合无动兵或吃子，和棋", agreement: "双方协议和棋",
};

function button(cmd: string, label: string, disabled = false, shortcut?: string) {
  return `<button type="button" data-chess-cmd="${cmd}" ${disabled ? "disabled" : ""}
    ${shortcut ? `aria-keyshortcuts="${shortcut}"` : ""}>${label}</button>`;
}

const replayKeys = new Map([["ArrowLeft", "back"], ["ArrowRight", "next"], ["Home", "first"], ["End", "live"]]);
const engineNames = { stockfish: "Stockfish", basic: "基础电脑" } as const;

function scoreText({ unit, value, bound }: ReviewAnalysis) {
  const signed = value > 0 ? `+${value}` : value;
  return unit === "cp" ? `${bound}${signed} cp` : `${bound}mate ${signed}`;
}

export function mount(root: HTMLElement, slot: Slot): () => void {
  return mountChess(root, { slot });
}

export function mountReplay(root: HTMLElement, raw: string): () => void {
  const record = loadRecord(raw);
  record.game.seek(0);
  return mountChess(root, { record });
}

function mountChess(root: HTMLElement, options: { slot?: Slot; record?: ArchiveChess }): () => void {
  const { slot, record } = options;
  const host = document.createElement("section");
  host.className = "chess-table";
  root.replaceChildren(host);
  const events = new AbortController();
  let game = record?.game ?? new ChessMatch();
  let branch: ReviewBranch | null = null;
  let replayOrientation: Color = "w";
  let trialOrientation: Color | null = null;
  let stockfishAvailable = initialStockfishAvailability;
  const liveAnalysis = new PositionAnalysis();
  const summary = record ? summarizeRecord(record) : null;
  let analysisRevision = 0;
  let analysisPending = false;
  let analysis: ReviewAnalysis | null = null;
  let comparison: MoveComparison | null = null;
  let analysisError = "";
  let unreadable = false;
  let unsaved = false;
  let selected: Square | null = null;
  let focusSquare: Square = "e2";
  let closeCpu: (() => void) | undefined;
  try {
    const raw = slot?.read();
    if (raw != null) game = ChessMatch.load(raw);
  } catch {
    unreadable = true;
  }

  function persist() {
    if (!slot) return;
    try {
      slot.write(game.save(), game.outcome !== null);
      unsaved = false;
    } catch {
      unsaved = true;
    }
  }

  function playing(): ChessMatch | null {
    if (branch) return branch.canPlay ? branch.game : null;
    return !record && game.live && !game.outcome && !unreadable ? game : null;
  }

  function renderAnalysis() {
    const panel = host.querySelector("[data-chess-analysis]");
    if (!panel) return;
    if (!stockfishAvailable) {
      panel.innerHTML = `<h2>局面分析</h2><p class="ch-subtitle">${stockfishAvailable === null ? "正在检查本机 Stockfish…" : "此设备未提供 Stockfish 局面分析。"}</p>`;
      return;
    }
    const current = branch?.game ?? game;
    const disabled = analysisPending || !!branch?.pending || !current.canTryMoves();
    panel.innerHTML = `<h2>局面分析</h2>
      ${button("analyze", analysisPending ? "正在分析…" : "分析当前局面", disabled)}
      ${branch ? "" : button("compare", "比较这一手", analysisPending || game.cursor === 0)}
      <div class="ch-analysis-output" aria-live="polite"></div>`;
    const output = panel.querySelector(".ch-analysis-output")!;
    if (analysisError) {
      const error = document.createElement("p");
      error.className = "ch-analysis-error";
      error.textContent = analysisError;
      output.append(error);
    }
    if (comparison) {
      const { selected: { ply, move }, best, actual, difference } = comparison;
      const delta = difference === null ? "含将杀分数或界值，无法计算精确兵值差。"
        : `兵值差（首选减实走） ${difference > 0 ? "+" : ""}${difference} cp`;
      output.innerHTML = `<div class="ch-comparison" data-comparison-ply="${ply}">
        <p><strong>第 ${ply} 手 ${side(move.color)}视角</strong> · 走前局面</p>
        <p>首选 ${best.san[0]} · ${scoreText(best)}</p>
        <p class="ch-analysis-pv">${best.san.join(" · ")}</p>
        <p>实走 ${move.san} · ${scoreText(actual)}${best === actual ? "（与首选相同）" : ""}</p>
        ${best === actual ? "" : `<p class="ch-analysis-pv">${actual.san.join(" · ")}</p>`}
        <p class="ch-comparison-difference">${delta}</p>
      </div>`;
      return;
    }
    if (!analysis) return;
    const { san } = analysis;
    output.innerHTML = `<p class="ch-analysis-result">${side(current.view().turn())}视角 · ${formatPositionScore(analysis)} · 首选 ${san[0]}</p>
      <p class="ch-analysis-pv">${san.join(" · ")}</p>
      ${branch && branch.human !== null ? "" : button("analysis-line", "试走推荐变化")}`;
  }

  function analyzePosition(compare: boolean) {
    const current = branch?.game ?? game;
    const selectedMove = compare && !branch ? selectedReviewMove(game) : null;
    if (!stockfishAvailable || document.hidden || !record || analysisPending || branch?.pending ||
        (compare ? !selectedMove : !current.canTryMoves())) return;
    const revision = ++analysisRevision;
    const fen = current.view().fen();
    const input = reviewSearchInput(current);
    const isCurrent = () => revision === analysisRevision && !document.hidden;
    analysis = null;
    comparison = null;
    analysisError = "";
    analysisPending = true;
    renderAnalysis();
    void withStockfish(async () => {
      if (!isCurrent()) return;
      try {
        if (selectedMove) {
          const result = await compareReviewMove(selectedMove, searchStockfish, isCurrent);
          if (isCurrent()) comparison = result;
        } else {
          const lines = await searchStockfish(input);
          if (isCurrent()) analysis = parseReviewAnalysis(lines, fen);
        }
      } catch (error) {
        if (isCurrent()) analysisError = error instanceof Error ? error.message : String(error);
      } finally {
        if (!isCurrent()) return;
        analysisPending = false;
        renderAnalysis();
      }
    });
  }

  function paintLiveAnalysis() {
    renderPositionAnalysis(host, liveAnalysis, stockfishAvailable,
      button("live-analyze", liveAnalysis.pending ? "正在分析…" : "分析局势与推荐",
        liveAnalysis.pending || unreadable || (game.live && !!game.outcome)));
  }

  function renderBranch(trial: ReviewBranch): string {
    const { human, engine, game: variation, startPly, cpuTurn, paused, error } = trial;
    const subline = variation.moves.slice(startPly).map(move => move.san).join(" · ");
    return `<section data-chess-variation>
      <h2 class="ch-branch-heading">试走变化</h2>
      <p class="ch-variation">${subline || "请选择棋子开始试走。"}</p>
      <div class="ch-choices" role="group" aria-label="试走方式">
        ${button("branch-both", "双方自走", human === null)}${button("branch-white", "执白对电脑", human === "w")}
        ${button("branch-black", "执黑对电脑", human === "b")}
      </div>
      ${human === null ? "" : `<p class="ch-subtitle">玩家执${side(human).slice(0, 1)} · ${engineNames[engine]}${engine === "basic" ? " · 本机离线" : ""}</p>`}
      <div class="ch-choices">
        ${button("branch-undo", "撤回一步", !trial.canUndo)}
        ${cpuTurn && (paused || error) ? button("branch-resume", paused ? "继续试走" : "重试电脑应手") : ""}
        ${human !== null && stockfishAvailable ? button("branch-engine", engine === "stockfish" ? "改用基础电脑" : "改用 Stockfish") : ""}
      </div><p class="ch-analysis-error" data-chess-branch-error role="alert" ${error ? "" : "hidden"}></p></section>`;
  }

  const orientation = () => trialOrientation ?? branch?.human ?? replayOrientation;

  function renderBoard(board: HTMLElement, position = (branch?.game ?? game).view()) {
    const displayed = branch?.game ?? game;
    const bottom = orientation();
    board.setAttribute("aria-label", `棋盘，${side(bottom)}在下，方向键移动焦点`);
    board.innerHTML = boardCells(position, selected, focusSquare, playing() !== null,
      displayed.moves[displayed.cursor - 1], bottom);
  }

  function render() {
    const displayed = branch?.game ?? game;
    const position = displayed.view();
    const active = playing() !== null;
    const checked = position.isCheck();
    const status = displayed.live && displayed.outcome ? results[displayed.outcome]
      : record && !branch && game.live && summary?.finished ? summary.result
      : branch?.pending ? `${engineNames[branch.engine]}正在思考…`
      : branch?.cpuTurn && branch.paused ? "电脑已暂停，请继续试走"
      : branch?.cpuTurn && branch.error ? "等待电脑应手"
      : `${side(position.turn())}走棋${checked ? " · 被将军" : ""}`;
    const rows = new Map<string, { w?: string; b?: string }>();
    game.moves.forEach((move, index) => {
      const round = move.before.split(" ")[5]!;
      const row = rows.get(round) ?? {};
      const ply = index + 1;
      row[move.color] = `<button type="button" data-chess-ply="${ply}" aria-current="${ply === game.cursor ? "step" : "false"}"
        ${branch ? "disabled" : ""} aria-label="第 ${ply} 手，${side(move.color)} ${move.san}">${move.san}</button>`;
      rows.set(round, row);
    });
    const score = [...rows].map(([round, row]) =>
      `<tr><th scope="row">${round}</th><td>${row.w ?? ""}</td><td>${row.b ?? ""}</td></tr>`).join("");
    const focus = document.activeElement instanceof HTMLButtonElement && host.contains(document.activeElement)
      ? document.activeElement.dataset : undefined;
    const focusInReplayControls = focus && document.activeElement?.closest("[data-chess-replay-controls]");
    const scroll = host.querySelector(".ch-scroll")?.scrollTop ?? 0;
    const rulesOpen = host.querySelector("details")?.open ?? false;
    host.innerHTML = `<header class="ch-heading"><div><h1>${record ? "国际象棋复盘" : "国际象棋"}</h1>
      <p class="ch-subtitle">${record ? "" : "同屏双人 · 标准对局"}</p></div>
      <div class="ch-heading-actions">${button("rule-lessons", "新手规则", branch?.pending)}${button("practice", "离线练习", branch?.pending)}
      ${record ? "" : button("cpu", "人机对弈")}
      ${record ? button("pgn", "查看 PGN", branch?.pending) : button("new", "重新开局")}</div></header>
      ${unreadable ? '<p role="alert" class="ch-warning">本局存档无法读取。可重新开局并确认覆盖。</p>' : ""}
      ${unsaved ? `<p role="alert" class="ch-warning">本局进度保存失败。${button("retry", "重试保存")}</p>` : ""}
      <div class="ch-layout"><section class="ch-play"><div class="ch-status" role="status">
        <span class="ch-disc ch-disc-${position.turn()}" aria-hidden="true"></span>
        <strong>${branch ? "试走 · " : record || !game.live ? "复盘 · " : ""}${status}</strong>
        <span>${branch ? `试走 ${displayed.cursor - branch.startPly} 手` : record || !game.live
          ? (game.cursor === 0 ? "初始局面" : `第 ${game.cursor} 手`)
          : `第 ${position.fen().split(" ")[5]} 回合`}</span></div>
        <div class="ch-board" role="group"></div>
        <div class="ch-under"><span>${branch ? (displayed.outcome ? "试走终局" : "试走仅在这里显示") : record
          ? (game.canTryMoves() ? "主线只读" : "主线只读 · 棋盘已终局") : !game.live ? "正在复盘"
          : game.outcome ? "对局结束" : selected ? `已选 ${selected} · 选择落点` : "选择棋子，查看合法落点"}</span>
        ${record ? `<div class="ch-review-actions">${button("flip", "翻转棋盘")}${button("fen", "当前局面 FEN", branch?.pending)}
          ${branch ? button("mainline", "返回主线") : button("branch", "从此处试走", !game.canTryMoves())}</div>`
          : game.live ? button("draw", "和棋", !active || game.moves.length < 2) : button("live", "返回实战")}</div></section>
        <aside class="ch-panel"><h2>${record ? "主线棋谱" : "本局棋谱"}</h2>
        <div class="ch-nav" ${record ? 'data-chess-replay-controls role="group" aria-label="棋谱复盘控制"' : ""}>
        ${button("first", "开局", !!branch || game.cursor === 0, record && !branch ? "Home" : undefined)}
        ${button("back", "上手", !!branch || game.cursor === 0, record && !branch ? "ArrowLeft" : undefined)}
        ${button("next", "下手", !!branch || game.live, record && !branch ? "ArrowRight" : undefined)}
        ${button("live", record ? "末手" : "最新", !!branch || game.live, record && !branch ? "End" : undefined)}
        ${record ? "" : button("undo", "悔棋一步", unreadable || !game.canUndo())}</div>
        <div class="ch-scroll">${score ? `<table><thead><tr><th>回合</th><th>白方</th><th>黑方</th></tr></thead><tbody>${score}</tbody></table>`
          : `<p class="ch-empty">${record ? "本谱只记录初始局面。" : "白方先行，走棋后在此逐手复盘。"}</p>`}</div>
        ${branch ? renderBranch(branch) : ""}
        ${record ? '<section data-chess-analysis></section>' : '<section data-chess-live-analysis></section>'}
        <details ${rulesOpen ? "open" : ""}><summary>走法与和棋规则</summary>
        <p>易位时选择王，再点横向相隔两格的落点。吃过路兵须在对方兵前进两格后的下一手完成。兵到达底线时可升为后、车、象或马。</p>
        <p>三次重复局面或双方连续五十回合没有动兵、吃子时，行棋方可申请和棋，也可声明将满足条件的下一手。五次重复、七十五回合、逼和及常见子力不足局面自动和棋。</p>
        <p>棋谱使用标准代数记谱。K 王、Q 后、R 车、B 象、N 马，×（x）为吃子，+ 为将军，# 为将死。</p>
        <details><summary>chess.js 许可</summary><pre></pre></details></details></aside></div>`;
    renderBoard(host.querySelector<HTMLElement>(".ch-board")!, position);
    host.querySelector("pre")!.textContent = license;
    if (summary) host.querySelector(".ch-subtitle")!.textContent = `${summary.title} · ${summary.result}`;
    if (branch) host.querySelector("[data-chess-branch-error]")!.textContent = branch.error;
    renderAnalysis();
    paintLiveAnalysis();
    const scrollBox = host.querySelector<HTMLElement>(".ch-scroll")!;
    scrollBox.scrollTop = scroll;
    const marked = scrollBox.querySelector('[aria-current="step"]')?.getBoundingClientRect();
    if (marked) {
      const box = scrollBox.getBoundingClientRect();
      if (marked.top < box.top + 26) scrollBox.scrollTop += marked.top - box.top - 26;
      if (marked.bottom > box.bottom) scrollBox.scrollTop += marked.bottom - box.bottom;
    }
    const focusTarget = focus?.chessSquare ? `[data-chess-square="${focusSquare}"]`
      : focus?.chessPly ? `[data-chess-ply="${focus.chessPly}"]`
      : focus?.chessCmd ? `[data-chess-cmd="${focus.chessCmd}"]:not(:disabled)` : "";
    const restored = focusTarget ? host.querySelector<HTMLElement>(focusTarget) : null;
    const fallback = focusInReplayControls ? host.querySelector<HTMLElement>("[data-chess-replay-controls] button:enabled") : null;
    (restored ?? fallback)?.focus({ preventScroll: true });
  }

  function resetAnalysis() {
    analysisRevision++;
    analysis = null;
    comparison = null;
    analysisError = "";
    analysisPending = false;
    liveAnalysis.reset();
  }

  function runTrial() {
    const trial = branch;
    if (trial && !document.hidden) {
      const engine = trial.engine;
      void trial.reply(async (input, current) => {
        if (engine === "basic") {
          await Promise.resolve();
          return current() ? chooseBasicMove(trial.game.position) : null;
        }
        return withStockfish(async () => {
          if (!current()) return null;
          const lines = await searchStockfish(input);
          return current() ? stockfishMove(lines, trial.game.position) : null;
        });
      }, () => !document.hidden).then(updated => {
        if (updated && branch === trial) changed();
      });
    }
  }

  function changed() {
    selected = null;
    resetAnalysis();
    persist();
    runTrial();
    render();
  }

  function prompt(title: string, content: string) {
    host.querySelector("dialog")?.remove();
    const dialog = document.createElement("dialog");
    dialog.className = "ch-prompt";
    dialog.setAttribute("aria-label", title);
    dialog.innerHTML = `<h2>${title}</h2>${content}<div class="ch-dismiss">${button("cancel", "取消")}</div>`;
    host.append(dialog);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
    return dialog;
  }

  async function exportText(dialog: HTMLDialogElement, content: string, command: "copy-pgn" | "save-pgn" | "copy-fen") {
    const format = command === "copy-fen" ? "FEN" : "PGN";
    const status = dialog.querySelector<HTMLElement>(`[data-chess-${format.toLowerCase()}-status]`)!;
    const controls = dialog.querySelectorAll<HTMLButtonElement>(`[data-chess-cmd="copy-${format.toLowerCase()}"], [data-chess-cmd="save-pgn"]`);
    const copying = command !== "save-pgn";
    controls.forEach(control => { control.disabled = true; });
    status.textContent = copying ? `正在复制 ${format}…` : "正在保存 PGN…";
    let message = copying ? `已复制 ${format}。` : "已保存 PGN。";
    try {
      if (copying) {
        await writeText(content);
      } else {
        const path = await save({
          title: "保存 PGN 主线棋谱", defaultPath: "chess.pgn",
          filters: [{ name: "PGN 棋谱", extensions: ["pgn"] }],
        });
        if (!dialog.isConnected || !dialog.open) return;
        if (path) await writeTextFile(path, content);
        else message = "已取消保存。";
      }
    } catch {
      message = copying ? `无法访问剪贴板。请点击「全选 ${format}」后手动复制。` : "保存 PGN 失败，请重试。";
    }
    if (dialog.isConnected && dialog.open) {
      status.textContent = message;
      controls.forEach(control => { control.disabled = false; });
    }
  }

  function pick(square: Square) {
    focusSquare = square;
    const boardGame = playing();
    if (!boardGame) return;
    if (selected) {
      const choices = boardGame.position.moves({ square: selected, verbose: true }).filter(m => m.to === square);
      if (choices.length > 1) {
        prompt("选择升变棋子", `<div class="ch-choices">${choices.map(m =>
          button("promote-" + m.lan, names[m.promotion!])).join("")}</div>`);
        return;
      }
      if (choices[0] && boardGame.play(choices[0].lan)) {
        changed();
        return;
      }
    }
    selected = selected !== square && boardGame.position.get(square)?.color === boardGame.position.turn() ? square : null;
    render();
  }

  function drawOptions() {
    const current = game.currentClaim();
    const intended = current ? [] : game.intendedClaims();
    const claim = current ? button("claim", current === "threefold" ? "申请三次重复和棋" : "申请五十回合和棋") : "";
    const planned = intended.length ? `<p>声明下一手并申请和棋</p><div class="ch-choices">${intended.map(m =>
      button("claim-" + m.lan, m.san)).join("")}</div>` : "";
    prompt("和棋", `${claim}${planned}<p>双方同意结束本局时，可选择协议和棋。</p>${button("offer", "提议协议和棋")}`);
  }

  host.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target.closest("button") : null;
    if (!target || target.closest(".chess-table") !== host || target.disabled || target.closest(".ch-practice")) return;
    const { chessSquare, chessPly, chessCmd: cmd } = target.dataset;
    if (cmd === "practice" || cmd === "rule-lessons" || cmd === "cpu") {
      resetAnalysis();
      renderAnalysis();
      paintLiveAnalysis();
    }
    if (cmd === "practice") return openPractice(host, target);
    if (cmd === "rule-lessons") return openRuleLessons(host, target);
    if (cmd === "cpu") {
      closeCpu?.();
      closeCpu = openCpu(host, target);
      return;
    }
    if (chessSquare) return pick(chessSquare as Square);
    if (cmd === "flip" && record) {
      const bottom = orientation() === "w" ? "b" : "w";
      if (branch) trialOrientation = bottom;
      else replayOrientation = bottom;
      renderBoard(host.querySelector<HTMLElement>(".ch-board")!);
      return;
    }
    if (chessPly || ["first", "back", "next", "live"].includes(cmd ?? "")) {
      const destinations: Record<string, number> = { first: 0, back: game.cursor - 1, next: game.cursor + 1, live: game.moves.length };
      if (!branch && !unreadable && game.seek(chessPly ? Number(chessPly) : destinations[cmd!]!)) changed();
      return;
    }
    if (cmd === "branch" && record && !branch && game.canTryMoves()) {
      branch = new ReviewBranch(game, stockfishAvailable ? "stockfish" : "basic");
      changed();
      host.querySelector<HTMLElement>("[data-chess-cmd=mainline]")?.focus();
      return;
    }
    if (cmd === "mainline" && branch) {
      branch.cancel();
      branch = null;
      trialOrientation = null;
      changed();
      host.querySelector<HTMLElement>("[data-chess-cmd=branch]")?.focus();
      return;
    }
    if (branch && (cmd === "branch-both" || cmd === "branch-white" || cmd === "branch-black")) {
      trialOrientation = null;
      branch.setHuman(cmd === "branch-both" ? null : cmd === "branch-white" ? "w" : "b");
      return changed();
    }
    if (cmd === "branch-undo" && branch?.undo()) return changed();
    if (cmd === "branch-engine" && branch && stockfishAvailable) {
      branch.setEngine(branch.engine === "stockfish" ? "basic" : "stockfish");
      return changed();
    }
    if (cmd === "branch-resume" && branch?.cpuTurn) {
      branch.resume();
      return changed();
    }
    if (cmd === "analyze" || cmd === "compare") {
      analyzePosition(cmd === "compare");
      return;
    }
    if (cmd === "live-analyze" && !record && stockfishAvailable && !unreadable) {
      void liveAnalysis.request(game, () => !document.hidden).then(updated => { if (updated) paintLiveAnalysis(); });
      paintLiveAnalysis();
      return;
    }
    if (cmd === "analysis-line" && record && analysis && (!branch || branch.human === null)) {
      const trial = branch ??= new ReviewBranch(game, stockfishAvailable ? "stockfish" : "basic");
      for (const lan of analysis.uci) {
        if (!trial.game.play(lan)) break;
      }
      changed();
      host.querySelector<HTMLElement>("[data-chess-cmd=mainline]")?.focus();
      return;
    }
    if (record && (cmd === "pgn" || cmd === "fen")) {
      const fen = cmd === "fen";
      const title = fen ? "当前局面 FEN" : "PGN 主线棋谱";
      const format = fen ? "FEN" : "PGN";
      const dialog = prompt(title,
        `${fen ? "<p>这段 FEN 可用作新局起点。粘贴到棋谱库的「PGN / FEN」导入后，即可从该局面试走。原谱走法与重复局面历史不会随 FEN 带入。</p>" : ""}
        <textarea class="ch-export-text ch-${cmd}" rows="${fen ? 3 : 10}" readonly aria-label="${title}"></textarea>
        <div class="ch-choices">${fen ? "" : button("save-pgn", "保存 .pgn")}${button(`copy-${cmd}`, `复制 ${format}`)}
        ${button(`select-${cmd}`, `全选 ${format}`)}</div><p data-chess-${cmd}-status role="status"></p>`);
      const text = dialog.querySelector<HTMLTextAreaElement>(".ch-export-text")!;
      text.value = fen ? (branch?.game ?? game).view().fen() : exportPgn(record);
      return;
    }
    if (cmd === "save-pgn" || cmd === "copy-pgn" || cmd === "select-pgn" || cmd === "copy-fen" || cmd === "select-fen") {
      const dialog = target.closest("dialog");
      const text = dialog?.querySelector<HTMLTextAreaElement>(".ch-export-text");
      if (!dialog || !text) return;
      if (cmd === "select-pgn" || cmd === "select-fen") {
        text.focus();
        text.select();
      } else void exportText(dialog, text.value, cmd);
      return;
    }
    if (cmd === "new") {
      resetAnalysis();
      paintLiveAnalysis();
      return prompt("重新开局？", `<p>确认后将覆盖本局棋谱，恢复标准初始局面。</p>${button("replace", "确认重新开局")}`);
    }
    if (cmd === "draw") return drawOptions();
    if (cmd === "offer") return prompt("确认协议和棋", `<p>请对方确认是否同意和棋。</p>${button("agree", "同意和棋")}`);
    if (cmd === "cancel") return host.querySelector("dialog")?.close();
    host.querySelector("dialog")?.close();
    if (cmd === "replace") {
      game = new ChessMatch();
      unreadable = false;
      focusSquare = "e2";
      changed();
    } else if (cmd === "undo" && !record && !unreadable && game.undo()) changed();
    else if (cmd === "agree" && !record && game.agree()) changed();
    else if (cmd?.startsWith("promote-") && playing()?.play(cmd.slice(8))) changed();
    else if (!record && (cmd === "claim" || cmd?.startsWith("claim-")) && game.claim(cmd === "claim" ? null : cmd.slice(6))) changed();
    else if (cmd === "retry") { persist(); render(); }
  }, { signal: events.signal });

  host.addEventListener("keydown", event => {
    if (event.target instanceof Element && (event.target.closest(".ch-practice") ||
        event.target.closest(".chess-table") !== host)) return;
    const command = replayKeys.get(event.key);
    if (command && !branch && !event.defaultPrevented && !event.isComposing &&
        !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        event.target instanceof HTMLButtonElement && !event.target.disabled) {
      const controls = event.target.closest("[data-chess-replay-controls]");
      if (controls && !host.querySelector("dialog[open]")) {
        event.preventDefault();
        controls.querySelector<HTMLButtonElement>(`[data-chess-cmd="${command}"]`)?.click();
        return;
      }
    }
    focusSquare = moveBoardFocus(host, event, orientation()) ?? focusSquare;
  }, { signal: events.signal });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      const wasPlaying = branch?.pending;
      resetAnalysis();
      branch?.cancel();
      if (wasPlaying) render();
      else {
        renderAnalysis();
        paintLiveAnalysis();
      }
    } else if (branch?.cpuTurn && !branch.paused && !branch.error) {
      runTrial();
      render();
    }
  }, { signal: events.signal });

  if (stockfishAvailable === null) void checkStockfishAvailability().then(available => {
    if (events.signal.aborted) return;
    stockfishAvailable = available;
    if (available && branch?.human === null) branch.setEngine("stockfish");
    if (branch) render();
    else if (record) renderAnalysis();
    else paintLiveAnalysis();
  });

  render();
  return () => {
    resetAnalysis();
    branch?.cancel();
    events.abort();
    closeCpu?.();
    host.querySelector("dialog")?.close();
    host.remove();
  };
}
