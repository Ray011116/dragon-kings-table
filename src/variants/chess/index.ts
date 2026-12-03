import { type Color, type PieceSymbol, type Square } from "chess.js";
import { invoke } from "@tauri-apps/api/core";
import license from "chess.js/LICENSE?raw";
import { ChessMatch, type Outcome } from "./game";
import { exportPgn, loadRecord, summarizeRecord, type ArchiveChess } from "./record";
import { parseReviewAnalysis, reviewSearchInput, type ReviewAnalysis } from "./review-analysis";
import "./style.css";

export { canonicalRecord, describeRecord, exportRecord, importLabel, importRecord } from "./record";

interface Slot {
  read(): string | null;
  write(value: string, finished?: boolean): void;
}

const names: Record<PieceSymbol, string> = { p: "兵", n: "马", b: "象", r: "车", q: "后", k: "王" };
const pieces: Record<PieceSymbol, string> = { p: "♟", n: "♞", b: "♝", r: "♜", q: "♛", k: "♚" };
const side = (color: Color) => color === "w" ? "白方" : "黑方";
const results: Record<Outcome, string> = {
  "white-mate": "白方将死黑王，白方胜", "black-mate": "黑方将死白王，黑方胜",
  stalemate: "逼和", material: "子力不足，和棋", fivefold: "五次重复局面，和棋",
  "seventy-five": "七十五回合无动兵或吃子，和棋", threefold: "三次重复局面，和棋",
  fifty: "五十回合无动兵或吃子，和棋", agreement: "双方协议和棋",
};

function button(cmd: string, label: string, disabled = false) {
  return `<button type="button" data-chess-cmd="${cmd}" ${disabled ? "disabled" : ""}>${label}</button>`;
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
  let branch: ChessMatch | null = null;
  const summary = record ? summarizeRecord(record) : null;
  let analysisRevision = 0;
  let analysisPending = false;
  let analysis: ReviewAnalysis | null = null;
  let analysisError = "";
  let unreadable = false;
  let unsaved = false;
  let selected: Square | null = null;
  let focusSquare: Square = "e2";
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
    if (branch) return branch.outcome ? null : branch;
    return !record && game.live && !game.outcome && !unreadable ? game : null;
  }

  function renderAnalysis() {
    const panel = host.querySelector("[data-chess-analysis]");
    if (!panel) return;
    const current = branch ?? game;
    const disabled = analysisPending || !current.canTryMoves();
    panel.innerHTML = `<h2>局面分析</h2>
      ${button("analyze", analysisPending ? "正在分析…" : "分析当前局面", disabled)}
      <div class="ch-analysis-output" aria-live="polite"></div>`;
    const output = panel.querySelector(".ch-analysis-output")!;
    if (analysisError) {
      const error = document.createElement("p");
      error.className = "ch-analysis-error";
      error.textContent = analysisError;
      output.append(error);
    }
    if (!analysis) return;
    const { unit, value, bound, san } = analysis;
    const score = unit === "cp" ? `${value > 0 ? "+" : ""}${value} cp`
      : `mate ${value > 0 ? "+" : ""}${value}（${Math.abs(value)} 步${value < 0 ? "被" : ""}将杀）`;
    output.innerHTML = `<p class="ch-analysis-result">${side(current.view().turn())}视角 · ${bound}${score} · 首选 ${san[0]}</p>
      <p class="ch-analysis-pv">${san.join(" · ")}</p>
      ${button("analysis-line", "试走推荐变化")}`;
  }

  async function analyzePosition() {
    const current = branch ?? game;
    if (!record || analysisPending || !current.canTryMoves()) return;
    const revision = ++analysisRevision;
    const fen = current.view().fen();
    analysis = null;
    analysisError = "";
    analysisPending = true;
    renderAnalysis();
    try {
      const lines = await invoke<string[]>("chess_review_search", { ...reviewSearchInput(current) });
      if (revision === analysisRevision) analysis = parseReviewAnalysis(lines, fen);
    } catch (error) {
      if (revision === analysisRevision) analysisError = error instanceof Error ? error.message : String(error);
    } finally {
      if (revision === analysisRevision) {
        analysisPending = false;
        renderAnalysis();
      }
    }
  }

  function render() {
    const displayed = branch ?? game;
    const position = displayed.view();
    const active = playing() !== null;
    const previous = displayed.moves[displayed.cursor - 1];
    const checked = position.isCheck();
    const targets = selected && active ? position.moves({ square: selected, verbose: true }) : [];
    const status = displayed.live && displayed.outcome ? results[displayed.outcome]
      : record && !branch && game.live && summary?.finished ? summary.result
      : `${side(position.turn())}走棋${checked ? " · 被将军" : ""}`;
    const board = position.board().map((rank, row) => rank.map((piece, col) => {
      const file = "abcdefgh"[col];
      const square = `${file}${8 - row}`;
      const target = targets.find(move => move.to === square);
      const isCheckedKing = piece?.type === "k" && piece.color === position.turn() && checked;
      const classes = ["ch-cell", (col + row) % 2 ? "ch-dark" : "ch-light",
        previous && (square === previous.from || square === previous.to) ? "ch-last" : "",
        selected === square ? "ch-selected" : "", target ? (target.captured ? "ch-capture" : "ch-target") : "",
        isCheckedKing ? "ch-check" : ""].join(" ");
      const label = [square, piece ? side(piece.color) + names[piece.type] : "空格",
        target ? "可落子" : "", isCheckedKing ? "被将军" : ""].filter(Boolean).join(" ");
      return `<button type="button" class="${classes}" data-chess-square="${square}" tabindex="${square === focusSquare ? 0 : -1}"
        aria-label="${label}" aria-pressed="${selected === square}" aria-disabled="${!active}">
        ${col === 0 ? `<small class="ch-rank">${8 - row}</small>` : ""}
        ${piece ? `<span aria-hidden="true" class="ch-piece ch-${piece.color}">${pieces[piece.type]}︎</span>` : ""}
        ${row === 7 ? `<small class="ch-file">${file}</small>` : ""}</button>`;
    }).join("")).join("");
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
    const subline = branch?.moves.slice(game.cursor).map(move => move.san).join(" · ");
    const focus = document.activeElement instanceof HTMLButtonElement && host.contains(document.activeElement)
      ? document.activeElement.dataset : undefined;
    const scroll = host.querySelector(".ch-scroll")?.scrollTop ?? 0;
    const rulesOpen = host.querySelector("details")?.open ?? false;
    host.innerHTML = `<header class="ch-heading"><div><h1>${record ? "国际象棋复盘" : "国际象棋"}</h1>
      <p class="ch-subtitle">${record ? "" : "同屏双人 · 标准对局"}</p></div>
      ${record ? button("pgn", "查看 PGN") : button("new", "重新开局")}</header>
      ${unreadable ? '<p role="alert" class="ch-warning">本局存档无法读取。可重新开局并确认覆盖。</p>' : ""}
      ${unsaved ? `<p role="alert" class="ch-warning">本局进度保存失败。${button("retry", "重试保存")}</p>` : ""}
      <div class="ch-layout"><section class="ch-play"><div class="ch-status" role="status">
        <span class="ch-disc ch-disc-${position.turn()}" aria-hidden="true"></span>
        <strong>${branch ? "试走 · " : record || !game.live ? "复盘 · " : ""}${status}</strong>
        <span>${branch ? `试走 ${branch.cursor - game.cursor} 手` : record || !game.live
          ? (game.cursor === 0 ? "初始局面" : `第 ${game.cursor} 手`)
          : `第 ${position.fen().split(" ")[5]} 回合`}</span></div>
        <div class="ch-board" role="group" aria-label="棋盘，白方在下，方向键移动焦点">${board}</div>
        <div class="ch-under"><span>${branch ? (branch.outcome ? "试走终局" : "试走仅在这里显示") : record
          ? (game.canTryMoves() ? "主线只读" : "主线只读 · 棋盘已终局") : !game.live ? "正在复盘"
          : game.outcome ? "对局结束" : selected ? `已选 ${selected} · 选择落点` : "选择棋子，查看合法落点"}</span>
        ${branch ? button("mainline", "返回主线") : record ? button("branch", "从此处试走", !game.canTryMoves())
          : game.live ? button("draw", "和棋", !active || game.moves.length < 2) : button("live", "返回实战")}</div></section>
        <aside class="ch-panel"><h2>${record ? "主线棋谱" : "本局棋谱"}</h2>
        <div class="ch-nav">${button("first", "开局", !!branch || game.cursor === 0)}${button("back", "上手", !!branch || game.cursor === 0)}
        ${button("next", "下手", !!branch || game.live)}${button("live", record ? "末手" : "最新", !!branch || game.live)}</div>
        <div class="ch-scroll">${score ? `<table><thead><tr><th>回合</th><th>白方</th><th>黑方</th></tr></thead><tbody>${score}</tbody></table>`
          : `<p class="ch-empty">${record ? "本谱只记录初始局面。" : "白方先行，走棋后在此逐手复盘。"}</p>`}</div>
        ${branch ? `<h2 class="ch-branch-heading">试走变化</h2><p class="ch-variation">${subline || "请选择棋子开始试走。"}</p>` : ""}
        ${record ? '<section data-chess-analysis></section>' : ""}
        <details ${rulesOpen ? "open" : ""}><summary>走法与和棋规则</summary>
        <p>易位时选择王，再点横向相隔两格的落点。吃过路兵须在对方兵前进两格后的下一手完成。兵到达底线时可升为后、车、象或马。</p>
        <p>三次重复局面或双方连续五十回合没有动兵、吃子时，行棋方可申请和棋，也可声明将满足条件的下一手。五次重复、七十五回合、逼和及常见子力不足局面自动和棋。</p>
        <p>棋谱使用标准代数记谱。K 王、Q 后、R 车、B 象、N 马，×（x）为吃子，+ 为将军，# 为将死。</p>
        <details><summary>chess.js 许可</summary><pre></pre></details></details></aside></div>`;
    host.querySelector("pre")!.textContent = license;
    if (summary) host.querySelector(".ch-subtitle")!.textContent = `${summary.title} · ${summary.result}`;
    renderAnalysis();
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
    if (focusTarget) host.querySelector<HTMLElement>(focusTarget)?.focus({ preventScroll: true });
  }

  function changed() {
    selected = null;
    analysisRevision++;
    analysis = null;
    analysisError = "";
    analysisPending = false;
    persist();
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
    if (!target || !host.contains(target) || target.disabled) return;
    const { chessSquare, chessPly, chessCmd: cmd } = target.dataset;
    if (chessSquare) return pick(chessSquare as Square);
    if (chessPly || ["first", "back", "next", "live"].includes(cmd ?? "")) {
      const destinations: Record<string, number> = { first: 0, back: game.cursor - 1, next: game.cursor + 1, live: game.moves.length };
      if (!branch && !unreadable && game.seek(chessPly ? Number(chessPly) : destinations[cmd!]!)) changed();
      return;
    }
    if (cmd === "branch" && record && !branch && game.canTryMoves()) {
      branch = game.fork();
      changed();
      host.querySelector<HTMLElement>("[data-chess-cmd=mainline]")?.focus();
      return;
    }
    if (cmd === "mainline" && branch) {
      branch = null;
      changed();
      host.querySelector<HTMLElement>("[data-chess-cmd=branch]")?.focus();
      return;
    }
    if (cmd === "analyze") {
      void analyzePosition();
      return;
    }
    if (cmd === "analysis-line" && record && analysis) {
      const trial = branch ??= game.fork();
      for (const lan of analysis.uci) {
        if (!trial.play(lan)) break;
      }
      changed();
      host.querySelector<HTMLElement>("[data-chess-cmd=mainline]")?.focus();
      return;
    }
    if (cmd === "pgn" && record) {
      prompt("PGN 主线棋谱", '<textarea class="ch-pgn" rows="10" readonly aria-label="PGN 主线棋谱"></textarea>' +
        button("select-pgn", "全选 PGN"));
      const text = host.querySelector<HTMLTextAreaElement>(".ch-pgn")!;
      text.value = exportPgn(record);
      return;
    }
    if (cmd === "select-pgn") {
      const text = host.querySelector<HTMLTextAreaElement>(".ch-pgn");
      text?.focus();
      text?.select();
      return;
    }
    if (cmd === "new") return prompt("重新开局？", `<p>确认后将覆盖本局棋谱，恢复标准初始局面。</p>${button("replace", "确认重新开局")}`);
    if (cmd === "draw") return drawOptions();
    if (cmd === "offer") return prompt("确认协议和棋", `<p>请对方确认是否同意和棋。</p>${button("agree", "同意和棋")}`);
    if (cmd === "cancel") return host.querySelector("dialog")?.close();
    host.querySelector("dialog")?.close();
    if (cmd === "replace") {
      game = new ChessMatch();
      unreadable = false;
      focusSquare = "e2";
      changed();
    } else if (cmd === "agree" && !record && game.agree()) changed();
    else if (cmd?.startsWith("promote-") && playing()?.play(cmd.slice(8))) changed();
    else if (!record && (cmd === "claim" || cmd?.startsWith("claim-")) && game.claim(cmd === "claim" ? null : cmd.slice(6))) changed();
    else if (cmd === "retry") { persist(); render(); }
  }, { signal: events.signal });

  host.addEventListener("keydown", event => {
    if (!(event.target instanceof HTMLButtonElement) || !event.target.dataset.chessSquare) return;
    const directions: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
    };
    const delta = directions[event.key];
    if (!delta) return;
    event.preventDefault();
    const square = event.target.dataset.chessSquare;
    const file = Math.max(0, Math.min(7, "abcdefgh".indexOf(square[0]!) + delta[0]));
    const rank = Math.max(1, Math.min(8, Number(square[1]) + delta[1]));
    focusSquare = ("abcdefgh"[file]! + rank) as Square;
    event.target.tabIndex = -1;
    const next = host.querySelector<HTMLButtonElement>(`[data-chess-square="${focusSquare}"]`)!;
    next.tabIndex = 0;
    next.focus();
  }, { signal: events.signal });

  render();
  return () => {
    analysisRevision++;
    events.abort();
    host.querySelector("dialog")?.close();
    host.remove();
  };
}
