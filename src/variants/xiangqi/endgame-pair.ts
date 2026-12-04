import { iccsPoint, parseIccs } from "./record";
import { afterLegalMove, boardResult, isLegal, legalMoves, type Move, type Piece, type Position, type Side, type XiangqiGame } from "./rules";

const soldier = iccsPoint("d8");
const loop = ["e0f0", "d8d7", "f0e0", "d7d8"].map(iccs => parseIccs(iccs)!);
export const drawConstraint = "本桌累计第四次出现相同棋面及手番才按重复裁定。若只有一方步步将军，则该方长将判负。本例只剩将帅，示范没有将军。";

export function endgamePairPosition(turn: Side): Position {
  const board = Array<Piece | null>(90).fill(null);
  board[iccsPoint("e0")] = { side: "red", kind: "general" };
  board[iccsPoint("d7")] = { side: "black", kind: "general" };
  board[soldier] = { side: "red", kind: "soldier" };
  return { board, turn };
}

export function endgamePairAnswers(position: Position): Move[] {
  return [...legalMoves(position)].filter(move => position.turn === "black" ? move[1] === soldier :
    boardResult(afterLegalMove(position, move))?.reason === "stalemate");
}

export function playEndgamePair(game: XiangqiGame, move: Move): { legal: boolean; text: string } {
  const { position } = game;
  if (!isLegal(position, ...move)) {
    return { legal: false, text: "此步不合法。将帅须留在各自九宫，同列时中间须有棋子隔开。" };
  }
  const trial = game.fork();
  trial.play(...move);
  const notation = trial.history.at(-1)!.text;
  if (position.turn === "red" && trial.result?.reason !== "stalemate") {
    const reply: Move | undefined = legalMoves(trial.position).next().value;
    if (reply) {
      trial.play(...reply);
      return { legal: true, text: notation + "后，黑方还可走" + trial.history.at(-1)!.text + "。要困毙黑将，请控制 d8 并让红帅守住中路。" };
    }
    return { legal: true, text: notation + "没有完成本题的困毙目标。请用兵控制 d8。" };
  }
  game.play(...move);
  return { legal: true, text: position.turn === "red" ?
    notation + "控制 d8，红帅封住 e7。黑将无合法着法，困毙判负。" :
    notation + "吃掉红兵。只剩将帅，棋局仍可走。可用固定示范复现四次重复。" };
}

export function playDrawRound(game: XiangqiGame): { played: boolean; text: string } {
  for (const move of loop) {
    if (!game.play(...move)) return { played: false, text: "示范无法继续，请重试。" };
  }
  const count = 1 + Math.floor((game.history.length - 1) / loop.length);
  const moves = game.history.slice(-loop.length).map(ply => ply.text).join("、");
  return { played: true, text: moves + "。回到相同棋面，仍是红方行棋。第 " + count + " 次出现" +
    (game.result?.reason === "repetition" ? "，本桌判和。" : "，可以继续示范。") };
}
