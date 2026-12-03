import { iccsPoint } from "./record";
import { afterLegalMove, isLegal, type Piece, type Position } from "./rules";

export interface RuleLesson {
  title: string;
  task: string;
  piece: string;
  from: number;
  position: Position;
  capture: boolean;
  invalid: Readonly<Partial<Record<number, string>>>;
  success: string;
}

function position(redGeneral: string, placements: readonly (readonly [string, Piece])[]): Position {
  const board = Array<Piece | null>(90).fill(null);
  board[iccsPoint(redGeneral)] = { side: "red", kind: "general" };
  board[iccsPoint("e9")] = { side: "black", kind: "general" };
  for (const [square, piece] of placements) board[iccsPoint(square)] = piece;
  return { board, turn: "red" };
}

const facing = "红炮横移后，中路就没有棋子相隔，将帅会照面。沿中路移动红炮可以继续挡在两者之间。";
export const ruleLessons: readonly RuleLesson[] = [
  {
    title: "隔炮架吃子",
    task: "用红炮吃掉一个黑子。找找炮和目标之间恰好隔着一个棋子的路线。",
    piece: "红炮",
    from: iccsPoint("b4"),
    position: position("d0", [
      ["b4", { side: "red", kind: "cannon" }],
      ["c4", { side: "red", kind: "soldier" }],
      ["f4", { side: "black", kind: "chariot" }],
      ["b7", { side: "black", kind: "chariot" }],
      ["h4", { side: "black", kind: "horse" }],
    ]),
    capture: true,
    invalid: {
      [iccsPoint("b7")]: "炮和这辆黑车之间没有炮架。炮走空格时不跳子，吃子时必须恰好隔一个棋子。",
      [iccsPoint("h4")]: "炮和黑马之间隔了红兵、黑车两个棋子。炮吃子只能隔一个炮架。",
    },
    success: "答对了！红炮隔着一个红兵吃掉黑车。这个红兵就是炮架。",
  },
  {
    title: "蹩马腿",
    task: "用红马吃掉一个黑卒。先看马朝哪个方向直走一格，再看斜着落在哪一格。",
    piece: "红马",
    from: iccsPoint("e5"),
    position: position("d0", [
      ["e5", { side: "red", kind: "horse" }],
      ["f5", { side: "red", kind: "soldier" }],
      ["c6", { side: "black", kind: "soldier" }],
      ["g6", { side: "black", kind: "soldier" }],
    ]),
    capture: true,
    invalid: {
      [iccsPoint("g4")]: "往这边走，马要先向右直走一格。那一格被红兵占住，马腿被蹩住了。",
      [iccsPoint("g6")]: "往这边走，马要先向右直走一格。那一格被红兵占住，马腿被蹩住了。",
    },
    success: "答对了！向左直走的第一格是空的，红马可以沿这条路线吃卒。",
  },
  {
    title: "将帅照面",
    task: "走一步红炮，让将和帅之间仍有棋子相隔。",
    piece: "红炮",
    from: iccsPoint("e4"),
    position: position("e0", [["e4", { side: "red", kind: "cannon" }]]),
    capture: false,
    invalid: Object.fromEntries(["a4", "b4", "c4", "d4", "f4", "g4", "h4", "i4"].map(square => [iccsPoint(square), facing])),
    success: "答对了！红炮仍在中路隔开将帅，这步合法。",
  },
];

export function tryRuleMove(lesson: RuleLesson, to: number): { position: Position; text: string } | { text: string } {
  const move = [lesson.from, to] as const;
  if (!isLegal(lesson.position, ...move)) {
    return { text: lesson.invalid[to] ?? "这个落点不合法。再看看棋子的走法和中间有没有棋子。" };
  }
  if (lesson.capture && !lesson.position.board[to]) {
    return { text: "这步合法，但落点是空的。请试着吃掉一个黑子。" };
  }
  return { position: afterLegalMove(lesson.position, move), text: lesson.success };
}
