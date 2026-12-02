import { BLACK, Color, PieceType, Square, WHITE, handTypes, isPromoted, pieceGlyph, sideName,
  type Move, type Position } from "./shogi";
import { BYOYOMI } from "./game";

export const escapeHTML = (value: string) => value.replace(/[&<>"']/g, character =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);

export const ranks = "一二三四五六七八九";
export type Source = Square | PieceType;

export function pieceHTML(type: PieceType, color: Color, bottom: Color): string {
  return '<span class="piece' + (isPromoted(type) ? ' promoted' : '') +
    (color !== bottom ? ' inverted' : '') + '" aria-hidden="true"><span>' + pieceGlyph(type, color) + '</span></span>';
}

interface BoardOptions {
  position: Position;
  bottom: Color;
  selected?: Source;
  moves?: Move[];
  last?: Move;
  hint?: Move;
  movingTo?: number;
  cpuLanding?: boolean;
  locked?: boolean;
  clock?: (side: Color) => number;
  showTargets?: boolean;
}

export function clockText(ms: number): string {
  const seconds = Math.ceil(Math.max(0, ms) / 1000);
  if (ms <= BYOYOMI) return "读秒 0:" + String(seconds).padStart(2, "0");
  const main = seconds - BYOYOMI / 1000;
  return Math.floor(main / 60) + ":" + String(main % 60).padStart(2, "0");
}

export function boardHTML(options: BoardOptions): string {
  const { position, bottom, selected, moves = [], last, hint, movingTo, cpuLanding, locked, clock, showTargets = true } = options;
  const sides = bottom === BLACK ? [WHITE, BLACK] : [BLACK, WHITE];
  const squares = bottom === BLACK ? Square.all : [...Square.all].reverse();
  const king = position.checked ? position.board.findKing(position.color) : undefined;
  const targets = new Set(moves.map(move => move.to.index));

  function hand(side: Color): string {
    const holdings = handTypes.flatMap(type => {
      const count = position.hand(side).count(type);
      if (!count) return [];
      return '<button type="button" class="hand-piece' + (side === position.color && type === selected ? ' selected' : '') +
        (side === position.color && hint?.from === type ? ' hint' : '') +
        '" data-action="hand" data-side="' + side + '" data-type="' + type + '" aria-label="' +
        sideName(side) + '持驹 ' + pieceGlyph(type, side) + ' ' + count + '枚"' +
        (locked || side !== position.color ? ' disabled' : '') + '>' +
        pieceHTML(type, side, side) + '<span class="piece-count">' + count + '</span></button>';
    }).join("");
    return '<div class="player' + (side === position.color ? ' on-turn' : '') + '"><div class="player-name">' +
      '<span class="side-token" aria-hidden="true">' + (side === BLACK ? '☗' : '☖') + '</span><strong>' + sideName(side) +
      '</strong></div><div class="hand" aria-label="' + sideName(side) + '持驹">' +
      (holdings || '<span class="empty-hand">无持驹</span>') + '</div>' +
      (clock ? '<span class="clock" data-clock="' + side + '">' + clockText(clock(side)) + '</span>' : '') + '</div>';
  }

  const grid = squares.map(square => {
    const piece = position.board.at(square);
    const selectedSquare = selected instanceof Square && square.equals(selected);
    const highlight = last && (square.equals(last.to) || (last.from instanceof Square && square.equals(last.from)));
    const hinted = hint && (square.equals(hint.to) || (hint.from instanceof Square && square.equals(hint.from)));
    const classes = ["square", selectedSquare && "selected", highlight && "last", highlight && cpuLanding && "cpu-landing",
      movingTo === square.index && "moving-to", hinted && "hint", square.equals(king) && "check",
      showTargets && targets.has(square.index) && (piece ? "target capture" : "target")].filter(Boolean).join(" ");
    const description = square.file + ranks[square.rank - 1]! + (piece ? " " + sideName(piece.color) + pieceGlyph(piece.type, piece.color) : "");
    return '<button class="' + classes + '" type="button" data-action="square" data-index="' + square.index +
      '" aria-label="' + description + '"' + (locked ? ' disabled' : '') + '>' +
      (piece ? pieceHTML(piece.type, piece.color, bottom) : '') + '</button>';
  }).join("");
  const files = bottom === BLACK ? [9, 8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const rowLabels = bottom === BLACK ? [...ranks] : [...ranks].reverse();
  const labels = (items: (string | number)[]) => items.map(item => '<span>' + item + '</span>').join("");

  return '<div class="table-board">' + hand(sides[0]!) +
    '<div class="board-frame"><div class="files" aria-hidden="true">' + labels(files) + '</div>' +
    '<div class="ranks" aria-hidden="true">' + labels(rowLabels) + '</div>' +
    '<div class="board" aria-label="九乘九将棋棋盘">' + grid +
    '<i class="star top-left"></i><i class="star top-right"></i><i class="star bottom-left"></i><i class="star bottom-right"></i></div></div>' +
    hand(sides[1]!) + '</div>';
}
