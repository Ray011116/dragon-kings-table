import { iccsPoint } from "./record";
import { endgamePairAnswers, endgamePairPosition, playDrawRound, playEndgamePair } from "./endgame-pair";
import { assessCheck, checkingMateMoves } from "./mate-drill";
import { openingLesson, playOpeningStep } from "./opening-lesson";
import { XiangqiGame, afterLegalMove, inCheck, legalMoves, mateInOne, opening, type Move, type Piece, type Position } from "./rules";

export type Exercise = "defend" | "mate" | "three-mate" | "opening" | "endgame-win" | "endgame-draw";
export type Phase = "defend" | "first-check" | "finish" | "attack" | "opening" | "endgame" | "draw-demo" | "solved" | "retry";
export const threeMateLimit = 3;

export const exerciseTitle: Record<Exercise, string> = {
  defend: "解炮将并吃炮",
  mate: "车先将，兵马收官",
  "three-mate": "三步连将 · 兵马逼将",
  opening: "中炮对屏风马",
  "endgame-win": "低兵对单将 · 红先例胜",
  "endgame-draw": "低兵对单将 · 黑先例和",
};

export function isEndgamePair(exercise: Exercise): boolean {
  return exercise === "endgame-win" || exercise === "endgame-draw";
}

export function exercisePosition(exercise: Exercise): Position {
  if (exercise === "opening") return opening();
  if (isEndgamePair(exercise)) return endgamePairPosition(exercise === "endgame-win" ? "red" : "black");
  const board = Array<Piece | null>(90).fill(null);
  if (exercise === "three-mate") {
    board[iccsPoint("d0")] = { side: "red", kind: "general" };
    board[iccsPoint("g5")] = { side: "red", kind: "chariot" };
    board[iccsPoint("g6")] = { side: "red", kind: "horse" };
    board[iccsPoint("f7")] = { side: "red", kind: "soldier" };
    board[iccsPoint("f9")] = { side: "black", kind: "general" };
    board[iccsPoint("d9")] = { side: "black", kind: "advisor" };
    return { board, turn: "red" };
  }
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

export function exerciseAnswers(exercise: Exclude<Exercise, "opening">, position: Position, phase: Phase, remaining = threeMateLimit): Move[] {
  if (isEndgamePair(exercise)) return endgamePairAnswers(position);
  if (exercise === "defend") return [...legalMoves(position)].filter(move => move[1] === iccsPoint("e7"));
  if (exercise === "three-mate") return checkingMateMoves(position, remaining);
  if (phase === "finish") return mateInOne(position);
  return [...legalMoves(position)].filter(move => forcedReply(afterLegalMove(position, move)) !== undefined);
}

export class ExerciseGame {
  readonly game: XiangqiGame;
  phase: Phase;

  constructor(readonly exercise: Exercise) {
    this.game = new XiangqiGame(exercisePosition(exercise));
    this.phase = exercise === "mate" ? "first-check" : exercise === "three-mate" ? "attack" :
      exercise === "opening" || exercise === "defend" ? exercise : "endgame";
  }

  get redMovesLeft(): number {
    return threeMateLimit - Math.ceil(this.game.history.length / 2);
  }

  private defenseName(move: Move): string {
    const trial = this.game.fork();
    trial.play(...move);
    return trial.history.at(-1)!.text;
  }

  private afterAttack(notation: string): string {
    const remaining = this.redMovesLeft;
    const result = assessCheck(this.game.position, remaining);
    if (result.kind === "mate") {
      this.phase = "solved";
      return "答对了！" + notation + "将死黑将。黑方已无合法应手。";
    }
    if (result.kind === "continue") {
      const { defenses } = result;
      const hardest = defenses.reduce((a, b) => b.redMoves > a.redMoves ? b : a);
      const names = defenses.map(reply => this.defenseName(reply.move));
      this.game.play(...hardest.move);
      const played = this.game.history.at(-1)!.text;
      const reply = names.length === 1 ? "黑方只有" + played + "可应。" :
        "黑方可应" + names.join("、") + "。本题自动走杀法所需步数最多的一着：" + played + "。";
      return notation + "将军。" + reply + "红方还可走" + remaining + "步。";
    }
    this.phase = "retry";
    if (result.kind === "quiet") return notation + (this.game.result?.reason === "stalemate" ?
      "造成困毙。本题要求将死，请每步连续将军。" : "未将军，本题要求红方每步都将军。");
    return notation + "将军，但黑方可用" + this.defenseName(result.move) + "应将" +
      (remaining ? "，红方无法在余下" + remaining + "步内连续将死。" : "，此步尚未将死。");
  }

  play(move: Move): { legal: boolean; text: string } {
    if (this.phase === "solved" || this.phase === "retry") return { legal: false, text: "请重试练习。" };
    if (this.phase === "draw-demo") return { legal: false, text: "请点击按钮继续固定示范。" };
    if (this.phase === "endgame") {
      const result = playEndgamePair(this.game, move);
      if (this.game.history.length) this.phase = this.exercise === "endgame-win" ? "solved" : "draw-demo";
      return result;
    }
    if (this.phase === "opening") {
      const result = playOpeningStep(this.game, move);
      if (this.game.history.length === openingLesson.length) this.phase = "solved";
      return result;
    }
    if (!this.game.play(...move)) return { legal: false, text: this.phase === "defend" ?
      "此步不合法。红方被将军，必须先解除黑炮的威胁。" : "此步不合法，请选择标记的落点。" };
    const notation = this.game.history.at(-1)!.text;
    if (this.phase === "attack") return { legal: true, text: this.afterAttack(notation) };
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

  continueDraw(): string {
    if (this.phase !== "draw-demo") return "固定示范还未开始。";
    const result = playDrawRound(this.game);
    if (!result.played) this.phase = "retry";
    else if (this.game.result) this.phase = "solved";
    return result.text;
  }
}
