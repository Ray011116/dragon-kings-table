import { iccsPoint } from "./record";
import { XiangqiGame, afterLegalMove, inCheck, legalMoves, mateInOne, type Move, type Piece, type Position } from "./rules";

export type Exercise = "defend" | "mate";
export type Phase = "defend" | "first-check" | "finish" | "solved" | "retry";

export const exerciseTitle: Record<Exercise, string> = {
  defend: "解炮将并吃炮",
  mate: "车先将，兵马收官",
};

export function exercisePosition(exercise: Exercise): Position {
  const board = Array<Piece | null>(90).fill(null);
  board[iccsPoint(exercise === "defend" ? "d9" : "e9")] = { side: "black", kind: "general" };
  board[iccsPoint("a7")] = { side: "red", kind: "chariot" };
  if (exercise === "defend") {
    board[iccsPoint("e0")] = { side: "red", kind: "general" };
    board[iccsPoint("g8")] = { side: "red", kind: "horse" };
    board[iccsPoint("e3")] = { side: "red", kind: "soldier" };
    board[iccsPoint("e7")] = { side: "black", kind: "cannon" };
  } else {
    board[iccsPoint("d0")] = { side: "red", kind: "general" };
    board[iccsPoint("g6")] = { side: "red", kind: "horse" };
    board[iccsPoint("f7")] = { side: "red", kind: "soldier" };
  }
  return { board, turn: "red" };
}

function forcedReply(position: Position): Move | undefined {
  if (!inCheck(position.board, "black")) return undefined;
  const replies = [...legalMoves(position)];
  if (replies.length !== 1) return undefined;
  const reply = replies[0]!;
  return mateInOne(afterLegalMove(position, reply)).length ? reply : undefined;
}

export function exerciseAnswers(exercise: Exercise, position: Position, phase: Phase): Move[] {
  if (exercise === "defend") return [...legalMoves(position)].filter(move => move[1] === iccsPoint("e7"));
  if (phase === "finish") return mateInOne(position);
  return [...legalMoves(position)].filter(move => forcedReply(afterLegalMove(position, move)) !== undefined);
}

export class ExerciseGame {
  readonly game: XiangqiGame;
  phase: Phase;

  constructor(readonly exercise: Exercise) {
    this.game = new XiangqiGame(exercisePosition(exercise));
    this.phase = exercise === "defend" ? "defend" : "first-check";
  }

  play(move: Move): { legal: boolean; text: string } {
    if (this.phase === "solved" || this.phase === "retry") return { legal: false, text: "请重试练习。" };
    if (!this.game.play(...move)) return { legal: false, text: this.phase === "defend" ?
      "此步不合法。红方被将军，必须先解除黑炮的威胁。" : "此步不合法，请选择标记的落点。" };
    const notation = this.game.history.at(-1)!.text;
    if (this.phase === "defend") {
      if (move[1] === iccsPoint("e7")) {
        this.phase = "solved";
        return { legal: true, text: notation + "，吃掉将军的黑炮，红帅解围。" };
      }
      this.phase = "retry";
      return { legal: true, text: notation + "解除了将军，但黑炮仍在。试着让车或马吃炮。" };
    }
    if (this.phase === "first-check") {
      const reply = forcedReply(this.game.position);
      if (reply && this.game.play(...reply)) {
        this.phase = "finish";
        return { legal: true, text: notation + "将军，黑方只有" + this.game.history.at(-1)!.text + "。现在红方一步将死。" };
      }
      this.phase = "retry";
      return { legal: true, text: notation + "未能做到将军、迫使黑方只有一着可走，并留下红方一步杀。" };
    }
    if (this.game.result?.reason === "mate" && this.game.result.winner === "red") {
      this.phase = "solved";
      return { legal: true, text: "答对了！" + notation + "将死黑将。" };
    }
    this.phase = "retry";
    return { legal: true, text: notation + "未将死黑将。应封住黑将所有退路，再将军。" };
  }
}
