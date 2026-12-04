import {
  Color, InitialPositionSFEN, JishogiDeclarationResult, JishogiDeclarationRule,
  Move, PieceType, Position, Square, countJishogiPoint, isPromotable, isPromotableRank,
  judgeJishogiDeclaration, reverseColor,
} from "tsshogi";

export { Color, InitialPositionSFEN, PieceType, Position, Square, reverseColor };
export type { Move };
export const BLACK = Color.BLACK;
export const WHITE = Color.WHITE;
export const sideName = (side: Color) => side === BLACK ? "先手" : "后手";
export const handTypes = [
  PieceType.ROOK, PieceType.BISHOP, PieceType.GOLD, PieceType.SILVER,
  PieceType.KNIGHT, PieceType.LANCE, PieceType.PAWN,
];

export const glyphs = {
  pawn: "歩", lance: "香", knight: "桂", silver: "銀", gold: "金", bishop: "角", rook: "飛",
  king: "王", promPawn: "と", promLance: "杏", promKnight: "圭", promSilver: "全", horse: "馬", dragon: "竜",
} satisfies Record<PieceType, string>;

export const isPromoted = (type: PieceType) =>
  type.startsWith("prom") || type === PieceType.HORSE || type === PieceType.DRAGON;
export const pieceGlyph = (type: PieceType, side: Color) =>
  type === PieceType.KING && side === BLACK ? "玉" : glyphs[type];

type Vector = readonly [x: number, y: number, range?: number];
const diagonal: Vector[] = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
const orthogonal: Vector[] = [[0, -1], [0, 1], [-1, 0], [1, 0]];
const gold: Vector[] = [[0, -1], [-1, -1], [1, -1], [-1, 0], [1, 0], [0, 1]];
const slide = (vectors: Vector[]): Vector[] => vectors.map(([x, y]) => [x, y, 8]);
const motion: Record<PieceType, Vector[]> = {
  pawn: [[0, -1]],
  lance: [[0, -1, 8]],
  knight: [[-1, -2], [1, -2]],
  silver: [[0, -1], ...diagonal],
  gold,
  bishop: slide(diagonal),
  rook: slide(orthogonal),
  king: [...orthogonal, ...diagonal],
  promPawn: gold,
  promLance: gold,
  promKnight: gold,
  promSilver: gold,
  horse: [...slide(diagonal), ...orthogonal],
  dragon: [...slide(orthogonal), ...diagonal],
};

export function readPosition(sfen: string): Position {
  const position = Position.newBySFEN(sfen);
  if (!position) throw new Error("无法读取将棋局面");
  return position;
}

export function afterMove(position: Position, move: Move): Position {
  const next = position.clone();
  next.doMove(move, { ignoreValidation: true });
  return next;
}

export function movesFrom(position: Position, from: Square | PieceType): Move[] {
  const result: Move[] = [];
  if (typeof from === "string") {
    if (!position.hand(position.color).count(from)) return result;
    for (const to of Square.all) {
      if (position.board.at(to)) continue;
      const move = position.createMove(from, to);
      if (move && position.isValidMove(move)) result.push(move);
    }
    return result;
  }
  const piece = position.board.at(from);
  if (!piece || piece.color !== position.color) return result;
  const direction = piece.color === BLACK ? 1 : -1;
  for (const [x, y, range = 1] of motion[piece.type]) {
    for (let step = 1; step <= range; step++) {
      const to = from.neighbor(x * direction * step, y * direction * step);
      if (!to.valid) break;
      const target = position.board.at(to);
      if (target?.color === piece.color || target?.type === PieceType.KING) break;
      const move = position.createMove(from, to);
      if (move) {
        if (position.isValidMove(move)) result.push(move);
        if (isPromotable(piece.type) && (
          isPromotableRank(piece.color, from.rank) || isPromotableRank(piece.color, to.rank)
        )) {
          const promoted = move.withPromote();
          if (position.isValidMove(promoted)) result.push(promoted);
        }
      }
      if (target) break;
    }
  }
  return result;
}

export function* legalMoves(position: Position): Generator<Move> {
  for (const from of position.board.listSquaresByColor(position.color)) yield* movesFrom(position, from);
  for (const type of handTypes) yield* movesFrom(position, type);
}

export function playUSI(position: Position, notation: string): boolean {
  const move = position.createMoveByUSI(notation);
  return Boolean(move && position.board.at(move.to)?.type !== PieceType.KING && position.doMove(move));
}

export function moveLabel(move: Move): string {
  const coordinates = String(move.to.file) + "一二三四五六七八九"[move.to.rank - 1];
  return coordinates + pieceGlyph(move.pieceType, move.color) +
    (typeof move.from === "string" ? "打" : move.promote ? "成" : "");
}

export interface Ply {
  usi: string;
  label: string;
  position: string;
  check: boolean;
  side: Color;
  elapsedMs?: number;
}

export type RulePly = Pick<Ply, "position" | "check" | "side">;

export function makePly(move: Move, next: Position): Ply {
  return { usi: move.usi, label: moveLabel(move), position: next.sfen, check: next.checked, side: move.color };
}

export type EndReason = "mate" | "blocked" | "resign" | "timeout" | "repetition" |
  "perpetual" | "declaration" | "invalidDeclaration" | "impasse";
export interface Result { winner: Color | null; reason: EndReason }

export const resultNames: Record<EndReason, string> = {
  mate: "将死", blocked: "无合法着法", resign: "认输", timeout: "时间用尽",
  repetition: "千日手", perpetual: "连续王手千日手", declaration: "入玉宣言",
  invalidDeclaration: "入玉宣言条件不足", impasse: "持将棋",
};

export function resultLabel(result: Result): string {
  return (result.winner ? sideName(result.winner) + "胜" : "无胜负") + " · " + resultNames[result.reason];
}

const positionKey = (sfen: string) => sfen.split(" ").slice(0, 3).join(" ");

export function repetitionResult(initial: string, line: readonly RulePly[], current: string): Result | undefined {
  const currentKey = positionKey(current);
  let appearances = 0;
  for (let index = line.length; index >= 0; index--) {
    if (positionKey(index === 0 ? initial : line[index - 1]!.position) !== currentKey || ++appearances < 4) continue;
    const cycle = line.slice(index);
    for (const side of [BLACK, WHITE]) {
      if (cycle.some(ply => ply.side === side) && cycle.every(ply => ply.side !== side || ply.check)) {
        return { reason: "perpetual", winner: reverseColor(side) };
      }
    }
    return { reason: "repetition", winner: null };
  }
}

export function matchResult(initial: string, line: readonly RulePly[], position: Position): Result | undefined {
  if (legalMoves(position).next().done) {
    return { reason: position.checked ? "mate" : "blocked", winner: reverseColor(position.color) };
  }
  const repetition = repetitionResult(initial, line, position.sfen);
  if (repetition) return repetition;
  if (line.length >= 500 && !position.checked) return { reason: "impasse", winner: null };
}

export function enteringKing(position: Position, side: Color): boolean {
  const king = position.board.findKing(side);
  return Boolean(king && isPromotableRank(side, king.rank));
}

export function canAgreeImpasse(position: Position): boolean {
  return enteringKing(position, BLACK) || enteringKing(position, WHITE);
}

export function declare(position: Position): Result {
  const result = judgeJishogiDeclaration(JishogiDeclarationRule.GENERAL24, position, position.color);
  if (result === JishogiDeclarationResult.LOSE) return { winner: reverseColor(position.color), reason: "invalidDeclaration" };
  return { winner: result === JishogiDeclarationResult.WIN ? position.color : null, reason: "declaration" };
}

export function settleImpasse(position: Position): Result {
  const black = countJishogiPoint(position, BLACK);
  const white = countJishogiPoint(position, WHITE);
  return { winner: black < 24 && white >= 24 ? WHITE : white < 24 && black >= 24 ? BLACK : null, reason: "impasse" };
}
