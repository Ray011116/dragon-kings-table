import type { LanBoard, LanSide } from "../../lan/board";
import { boardHtml, button, counts, moveBoardFocus, stats, toggleZoom } from "./board-ui";
import { gameResult, isFinished, names } from "./record";
import { applyAction, black, createGame, newLiveGameSize, saveGame, score, white, type Action, type Game } from "./rules";
import "./go.css";

const size = newLiveGameSize;
const center = (size * size - 1) / 2;
const seats = { first: black, second: white } as const;
const validSeat = (side: LanSide) => side === "first" || side === "second";

function decode(game: Game, side: LanSide, raw: string): Action | null {
  if (!validSeat(side) || typeof raw !== "string") return null;
  const color = seats[side];
  const turn = game.phase === "play" && color === game.turn;
  const reviewing = game.phase === "review";
  if (raw === "pass") return turn ? { type: "pass" } : null;
  if (raw === "confirm") return reviewing && !game.confirmed.has(color) ? { type: "confirm", color } : null;
  if (raw === "resume") return reviewing ? { type: "resume" } : null;
  const match = /^(play|mark):(0|[1-9][0-9]{0,2})$/.exec(raw);
  if (!match || match[0] !== raw) return null;
  const point = Number(match[2]);
  if (point >= game.board.length) return null;
  if (match[1] === "play" && turn && !game.board[point]) return { type: "play", point };
  if (match[1] === "mark" && reviewing && game.board[point]) return { type: "mark", point };
  return null;
}

export function createLanBoard(): LanBoard {
  let game = createGame(size);
  let cursor = center;

  function status() {
    let text: string;
    if (game.phase === "play") {
      text = `${names[game.turn]}落子${game.passes ? " · 已有一次停着" : ""}`;
    } else if (game.phase === "review") {
      text = `确认死子 · ${game.confirmed.size}/2`;
    } else {
      text = gameResult(game);
    }
    return { text, ended: isFinished(game) };
  }

  return {
    reset() {
      game = createGame(size);
      cursor = center;
    },
    apply(side, raw) {
      const action = decode(game, side, raw);
      return action !== null && applyAction(game, action) === null;
    },
    status,
    snapshot(_id, resigned) {
      if (resigned === undefined || !validSeat(resigned) || isFinished(game)) return saveGame(game);
      const end = structuredClone(game);
      const color = seats[resigned];
      applyAction(end, end.phase === "play" && end.turn === color ? { type: "resign" } : { type: "resign", color });
      return saveGame(end);
    },
    render(root, side, interactive, play) {
      const previous = root.querySelector<HTMLElement>(":scope > .go-lan");
      const previousScroll = previous?.querySelector<HTMLElement>(".go-scroll");
      const scrollLeft = previousScroll?.scrollLeft ?? 0;
      const scrollTop = previousScroll?.scrollTop ?? 0;
      const zoom = previous?.classList.contains("go-zoom") ?? false;
      const active = root.ownerDocument.activeElement;
      const restoreFocus = previous?.contains(active) && active instanceof HTMLElement && active.dataset.goPoint !== undefined;
      const view = root.ownerDocument.createElement("section");
      view.className = zoom ? "go-table go-lan go-zoom" : "go-table go-lan";
      const displayed = game;
      const color = seats[side];
      const canPlay = interactive && game.phase === "play" && color === game.turn;
      const reviewing = game.phase === "review";
      const canReview = interactive && reviewing && validSeat(side);
      const result = reviewing || game.phase === "scored" ? score(game) : undefined;
      const actions = canPlay ? button("pass", "停着") : canReview ?
        (game.confirmed.has(color) ? "" : button("confirm", "确认死子", true)) + button("resume", "恢复对弈") : "";
      const agreements = reviewing ? `<p class="go-note">${([black, white] as const).map(seat =>
        `${names[seat]}${game.confirmed.has(seat) ? "已确认" : "待确认"}`).join(" · ")}</p>` : "";
      view.innerHTML = `<div class="go-layout"><div class="go-board-panel">
        <div class="go-board-head"><strong>${size} 路 · 你执${color === black ? "黑" : "白"}</strong>
        ${button("zoom", zoom ? "适应宽度" : "放大棋盘")}</div>
        <div class="go-scroll">${boardHtml(game, canPlay || canReview, canPlay || canReview ? cursor : null, result)}</div>
      </div><aside class="go-panel"><div class="go-status" role="status"><h2>${status().text}</h2>
        ${reviewing ? "<p>点选棋串标记或取消死子。修改标记后双方需重新确认。</p>" : ""}</div>
        ${stats(game)}${agreements}${result ? counts(game, result) : ""}
        ${actions ? `<div class="go-actions">${actions}</div>` : ""}
        <p class="go-feedback" role="status"></p></aside></div>`;

      const scroll = view.querySelector<HTMLElement>(".go-scroll")!;
      view.querySelector('[data-go-cmd="zoom"]')?.setAttribute("aria-pressed", String(zoom));
      view.addEventListener("click", event => {
        if (view.parentElement !== root || !(event.target instanceof Element)) return;
        const target = event.target.closest<HTMLButtonElement>("button");
        if (!target || target.disabled) return;
        const command = target.dataset.goCmd;
        if (command === "zoom") {
          toggleZoom(view, target);
          return;
        }
        if (!interactive || game !== displayed) return;
        const point = target.dataset.goPoint;
        const raw = point === undefined ? command : `${reviewing ? "mark" : "play"}:${point}`;
        if (raw === undefined) return;
        const action = decode(game, side, raw);
        if (!action) return;
        const rejection = action.type === "play" ? applyAction(structuredClone(game), action) : null;
        view.querySelector(".go-feedback")!.textContent = rejection ?? "";
        if (rejection) return;
        if (point !== undefined) cursor = Number(point);
        play(raw);
      });
      if (canPlay || canReview) {
        scroll.addEventListener("keydown", event => {
          if (view.parentElement === root && game === displayed) cursor = moveBoardFocus(scroll, event, size) ?? cursor;
        });
      }
      root.replaceChildren(view);
      scroll.scrollLeft = scrollLeft;
      scroll.scrollTop = scrollTop;
      if (restoreFocus) scroll.querySelector<HTMLButtonElement>(`[data-go-point="${cursor}"]:enabled`)?.focus({ preventScroll: true });
    },
  };
}
