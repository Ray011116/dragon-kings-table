import type { Color, Square } from "chess.js";
import type { LanBoard, LanSide } from "../../lan/board";
import { boardCells, moveBoardFocus, names, side } from "./board";
import { ChessMatch, type Outcome } from "./game";
import "./style.css";

const color = (seat: LanSide): Color => seat === "first" ? "w" : "b";
const conclusions: Record<Outcome, string> = {
  "white-mate": "白方将死黑王，白方胜", "black-mate": "黑方将死白王，黑方胜",
  stalemate: "逼和", material: "子力不足，和棋", fivefold: "五次重复局面，和棋",
  "seventy-five": "七十五回合无动兵或吃子，和棋", threefold: "三次重复局面，和棋",
  fifty: "五十回合无动兵或吃子，和棋", agreement: "双方协议和棋",
};

export function createLanBoard(): LanBoard {
  let game = new ChessMatch();
  let selected: Square | null = null;
  let focus: Square = "e2";
  let promotion: string[] = [];

  return {
    reset() { game = new ChessMatch(); selected = null; promotion = []; },
    apply(seat, action) {
      if (game.position.turn() !== color(seat)) return false;
      const accepted = action === "claim" ? game.claim(null) : game.play(action);
      if (accepted) { selected = null; promotion = []; }
      return accepted;
    },
    status() {
      const outcome = game.outcome;
      return {
        ended: outcome !== null,
        text: outcome ? conclusions[outcome] :
          side(game.position.turn()) + (game.position.isCheck() ? "被将军" : "走棋"),
      };
    },
    render(root, seat, interactive, play) {
      const orientation = color(seat);
      const active = interactive && !game.outcome && orientation === game.position.turn();
      if (!active) { selected = null; promotion = []; }
      const paint = () => {
        root.innerHTML = `<div class="chess-table"><div class="ch-board" role="group" aria-label="国际象棋棋盘">
          ${boardCells(game.position, selected, focus, active, game.moves.at(-1), orientation)}</div>
          ${promotion.length ? `<div class="actions" aria-label="选择升变棋子">${promotion.map(move =>
            `<button type="button" class="button" data-lan-promotion="${move}">升变为${names[move[4] as "q" | "r" | "b" | "n"]}</button>`
          ).join("")}<button type="button" class="button" data-lan-promote-cancel>取消</button></div>` : ""}
          ${active && game.currentClaim() ? '<button type="button" class="button" data-lan-claim>请求规则和棋</button>' : ""}</div>`;
      };
      paint();
      root.onkeydown = event => { focus = moveBoardFocus(root, event, orientation) ?? focus; };
      root.onclick = event => {
        if (!active || !(event.target instanceof Element)) return;
        const button = event.target.closest<HTMLButtonElement>("button");
        if (!button) return;
        if (button.dataset.lanPromotion && promotion.includes(button.dataset.lanPromotion)) {
          play(button.dataset.lanPromotion);
        } else if (button.hasAttribute("data-lan-promote-cancel")) {
          promotion = [];
          paint();
        } else if (button.hasAttribute("data-lan-claim")) {
          play("claim");
        } else if (button.dataset.chessSquare && !promotion.length) {
          const square = focus = button.dataset.chessSquare as Square;
          const moves = selected ? game.position.moves({ square: selected, verbose: true }).filter(move => move.to === square) : [];
          if (moves.length === 1) return play(moves[0]!.lan);
          if (moves.length > 1) promotion = moves.map(move => move.lan);
          else selected = game.position.get(square)?.color === orientation && selected !== square ? square : null;
          paint();
          root.querySelector<HTMLElement>(promotion.length ? "[data-lan-promotion]" : `[data-chess-square="${focus}"]`)?.focus({ preventScroll: true });
        }
      };
    },
    snapshot(_id, resigned) {
      const result = resigned === "first" || game.outcome === "black-mate" ? "0-1" :
        resigned === "second" || game.outcome === "white-mate" ? "1-0" : game.outcome ? "1/2-1/2" : "*";
      return JSON.stringify({ version: 2, initialFen: game.initialFen, moves: game.moves.map(move => move.lan),
        result, tags: { Event: "好友联机" } });
    },
  };
}
