import { type Color, type PieceSymbol, type Square } from "chess.js";
import license from "chess.js/LICENSE?raw";
import { ChessMatch, type Outcome } from "./game";
import "./style.css";

interface Slot {
  read(): string | null;
  write(value: string): void;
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
  const host = document.createElement("section");
  host.className = "chess-table";
  root.replaceChildren(host);
  const events = new AbortController();
  let game = new ChessMatch();
  let unreadable = false;
  let unsaved = false;
  let selected: Square | null = null;
  let focusSquare: Square = "e2";
  try {
    const raw = slot.read();
    if (raw !== null) game = ChessMatch.load(raw);
  } catch {
    unreadable = true;
  }

  function persist() {
    try {
      slot.write(game.save());
      unsaved = false;
    } catch {
      unsaved = true;
    }
  }

  function render() {
    const position = game.view();
    const active = game.live && !game.outcome && !unreadable;
    const previous = game.moves[game.cursor - 1];
    const checked = position.isCheck();
    const targets = selected && active ? position.moves({ square: selected, verbose: true }) : [];
    const status = game.live && game.outcome ? results[game.outcome]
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
    const rows: string[] = [];
    for (let index = 0; index < game.moves.length; index += 2) {
      const cells = game.moves.slice(index, index + 2).map((move, offset) => {
        const ply = index + offset + 1;
        return `<td><button type="button" data-chess-ply="${ply}" aria-current="${ply === game.cursor ? "step" : "false"}"
          aria-label="第 ${ply} 手，${side(move.color)} ${move.san}">${move.san}</button></td>`;
      });
      rows.push(`<tr><th scope="row">${index / 2 + 1}</th>${cells.join("")}${cells.length === 1 ? "<td></td>" : ""}</tr>`);
    }
    const focus = document.activeElement instanceof HTMLButtonElement && host.contains(document.activeElement)
      ? document.activeElement.dataset : undefined;
    const scroll = host.querySelector(".ch-scroll")?.scrollTop ?? 0;
    const rulesOpen = host.querySelector("details")?.open ?? false;
    host.innerHTML = `<header class="ch-heading"><div><h1>国际象棋</h1><p>同屏双人 · 标准对局</p></div>
      ${button("new", "重新开局")}</header>
      ${unreadable ? '<p role="alert" class="ch-warning">本局存档无法读取。可重新开局并确认覆盖。</p>' : ""}
      ${unsaved ? `<p role="alert" class="ch-warning">本局进度保存失败。${button("retry", "重试保存")}</p>` : ""}
      <div class="ch-layout"><section class="ch-play"><div class="ch-status" role="status">
        <span class="ch-disc ch-disc-${position.turn()}" aria-hidden="true"></span>
        <strong>${game.live ? "" : "复盘 · "}${status}</strong>
        <span>${game.live ? `第 ${Math.floor(game.cursor / 2) + 1} 回合` : `第 ${game.cursor} 手`}</span></div>
        <div class="ch-board" role="group" aria-label="棋盘，白方在下，方向键移动焦点">${board}</div>
        <div class="ch-under"><span>${!game.live ? "正在复盘" : game.outcome ? "对局结束" : selected
          ? `已选 ${selected} · 选择落点` : "选择棋子，查看合法落点"}</span>
        ${game.live ? button("draw", "和棋", !active || game.moves.length < 2) : button("live", "返回实战")}</div></section>
        <aside class="ch-panel"><h2>本局棋谱</h2>
        <div class="ch-nav">${button("first", "开局", game.cursor === 0)}${button("back", "上手", game.cursor === 0)}
        ${button("next", "下手", game.live)}${button("live", "最新", game.live)}</div>
        <div class="ch-scroll">${rows.length ? `<table><thead><tr><th>回合</th><th>白方</th><th>黑方</th></tr></thead><tbody>${rows.join("")}</tbody></table>`
          : '<p class="ch-empty">白方先行，走棋后在此逐手复盘。</p>'}</div>
        <details ${rulesOpen ? "open" : ""}><summary>走法与和棋规则</summary>
        <p>易位时选择王，再点横向相隔两格的落点。吃过路兵须在对方兵前进两格后的下一手完成。兵到达底线时可升为后、车、象或马。</p>
        <p>三次重复局面或双方连续五十回合没有动兵、吃子时，行棋方可申请和棋，也可声明将满足条件的下一手。五次重复、七十五回合、逼和及常见子力不足局面自动和棋。</p>
        <p>棋谱使用标准代数记谱。K 王、Q 后、R 车、B 象、N 马，×（x）为吃子，+ 为将军，# 为将死。</p>
        <details><summary>chess.js 许可</summary><pre></pre></details></details></aside></div>`;
    host.querySelector("pre")!.textContent = license;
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
    if (!game.live || game.outcome || unreadable) return;
    if (selected) {
      const choices = game.position.moves({ square: selected, verbose: true }).filter(m => m.to === square);
      if (choices.length > 1) {
        prompt("选择升变棋子", `<div class="ch-choices">${choices.map(m =>
          button("promote-" + m.lan, names[m.promotion!])).join("")}</div>`);
        return;
      }
      if (choices[0] && game.play(choices[0].lan)) {
        changed();
        return;
      }
    }
    selected = selected !== square && game.position.get(square)?.color === game.position.turn() ? square : null;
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
      if (!unreadable && game.seek(chessPly ? Number(chessPly) : destinations[cmd!]!)) changed();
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
    } else if (cmd === "agree" && game.agree()) changed();
    else if (cmd?.startsWith("promote-") && game.play(cmd.slice(8))) changed();
    else if ((cmd === "claim" || cmd?.startsWith("claim-")) && game.claim(cmd === "claim" ? null : cmd.slice(6))) changed();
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
    events.abort();
    host.querySelector("dialog")?.close();
    host.remove();
  };
}
