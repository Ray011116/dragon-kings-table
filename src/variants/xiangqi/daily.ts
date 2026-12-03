import { formatIccs, iccsPoint } from "./record";
import { XiangqiGame, afterLegalMove, boardResult, legalMoves, type Piece, type Position } from "./rules";

interface Puzzle {
  title: string;
  pieces: readonly (readonly [square: string, piece: Piece])[];
  explanations: Readonly<Record<string, string>>;
}

const generals = [["d0", { side: "red", kind: "general" }], ["e9", { side: "black", kind: "general" }]] as const;
const puzzles: readonly Puzzle[] = [
  {
    title: "双车封锁",
    pieces: [...generals, ["a7", { side: "red", kind: "chariot" }], ["i8", { side: "red", kind: "chariot" }]],
    explanations: { a7a9: "左车进到底线横将，右车封住将的退路。黑将横走仍会被左车攻击。" },
  },
  {
    title: "车马两路",
    pieces: [...generals, ["a7", { side: "red", kind: "chariot" }], ["g7", { side: "red", kind: "horse" }],
      ["c8", { side: "red", kind: "soldier" }]],
    explanations: {
      a7a9: "车进到底线横将，封住黑将左右两格。马封住黑将唯一的退路。",
      a7e7: "车平到中路直将，同时封住黑将的退路。黑将走 d9 会与红帅照面，f9 则被红马控制。",
    },
  },
  {
    title: "马车接力",
    pieces: [...generals, ["a7", { side: "red", kind: "chariot" }], ["e7", { side: "red", kind: "horse" }],
      ["f8", { side: "red", kind: "soldier" }]],
    explanations: {
      a7a9: "车在底线横将，红兵横控 e8，堵住黑将唯一的退路。",
      e7c8: "马从 c8 跳将。黑将走 d9 会与红帅照面，e8 和 f9 则被红兵控制。",
    },
  },
];

const firstDay = Date.UTC(2026, 11, 3);
const dayMs = 86_400_000;

export function dailyMate(date = new Date()) {
  const year = date.getFullYear(), month = date.getMonth(), day = date.getDate();
  const days = (Date.UTC(year, month, day) - firstDay) / dayMs;
  const index = ((days % puzzles.length) + puzzles.length) % puzzles.length;
  const puzzle = puzzles[index]!;
  const position: Position = { turn: "red", board: Array<Piece | null>(90).fill(null) };
  for (const [square, piece] of puzzle.pieces) {
    position.board[iccsPoint(square)] = { ...piece };
  }
  const dateLabel = [year, month + 1, day].map(n => String(n).padStart(2, "0")).join("-");
  return { ...puzzle, dateLabel, position };
}

export function mateAnswers(puzzle: ReturnType<typeof dailyMate>) {
  const { position } = puzzle;
  return [...legalMoves(position)]
    .filter(move => boardResult(afterLegalMove(position, move))?.reason === "mate")
    .map(move => {
      const game = new XiangqiGame(position);
      game.play(...move);
      return {
        move,
        name: game.history[0]!.text,
        explanation: puzzle.explanations[formatIccs(move)] ?? "黑将已被将军，且没有合法着法可以应将。",
      };
    });
}
