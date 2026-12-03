import type { Chess, Color, Move, PieceSymbol, Square } from "chess.js";

export const names: Record<PieceSymbol, string> = { p: "兵", n: "马", b: "象", r: "车", q: "后", k: "王" };
const pieces: Record<PieceSymbol, string> = { p: "♟", n: "♞", b: "♝", r: "♜", q: "♛", k: "♚" };
export const side = (color: Color) => color === "w" ? "白方" : "黑方";
export function boardCells(position: Chess, selected: Square | null, focusSquare: Square, active: boolean, previous?: Move) {
  const checked = position.isCheck();
  const targets = selected && active ? position.moves({ square: selected, verbose: true }) : [];
  return position.board().map((rank, row) => rank.map((piece, col) => {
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
}

export function moveBoardFocus(root: HTMLElement, event: KeyboardEvent): Square | undefined {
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
  const focusSquare = ("abcdefgh"[file]! + rank) as Square;
  event.target.tabIndex = -1;
  const next = root.querySelector<HTMLButtonElement>(`[data-chess-square="${focusSquare}"]`)!;
  next.tabIndex = 0;
  next.focus();
  return focusSquare;
}
