import { Chess, type Move, type Square } from "chess.js";

export interface Exercise {
  title: string;
  fen: string;
  goal: "mate" | "promote" | "castle" | "en-passant" | "promotion";
  instruction: string;
  hint: string;
  explanation: string;
  rule?: string;
  blocked?: { from: Square; to: Square; feedback: string };
}

export const exercises: readonly Exercise[] = [
  {
    title: "战术 · 底线一手杀",
    fen: "6k1/5ppp/8/8/8/8/R2R4/6K1 w - - 0 1",
    goal: "mate",
    instruction: "白方走棋，用任意一手合法着法将死黑王。",
    hint: "黑方的兵挡住了王往前走的路。观察两辆车能到达的底线格。",
    explanation: "车登上第八横线后既给将也控制黑王左右的格，黑方自己的兵堵住了其它退路。",
  },
  {
    title: "残局 · 王车收网",
    fen: "k7/8/1K6/8/8/8/7R/8 w - - 0 1",
    goal: "mate",
    instruction: "白方走棋，用王车配合完成一手将死。",
    hint: "白王已守住 a7 和 b7。找一个能给将并控制 b8 的车着。",
    explanation: "白王封住 a7、b7，白车沿第八横线将军并覆盖 b8。两枚棋子各封一条退路。",
  },
  {
    title: "残局 · 升变避免逼和",
    fen: "8/k1P5/2K5/8/8/8/8/8 w - - 0 1",
    goal: "promote",
    instruction: "白方走棋，把兵升为后或车，并让黑方仍有合法着法。",
    hint: "比较升后和升车分别控制哪些格。尤其留意 a6。",
    explanation: "升车后黑王还能走到 a6。升后会额外控制 a6，黑王没有合法着法又没有被将军，因此逼和。",
  },
];

function meetsGoal(exercise: Exercise, move: Move, position: Chess): boolean {
  if (exercise.goal === "mate") return position.isCheckmate();
  if (exercise.goal === "castle") return move.isKingsideCastle() || move.isQueensideCastle();
  if (exercise.goal === "en-passant") return move.isEnPassant();
  if (exercise.goal === "promotion") return move.isPromotion();
  return (move.promotion === "q" || move.promotion === "r") && position.moves().length > 0;
}

export function solutions(exercise: Exercise): string[] {
  return new Chess(exercise.fen).moves({ verbose: true })
    .filter(move => meetsGoal(exercise, move, new Chess(move.after))).map(move => move.san);
}

export class Practice {
  readonly position: Chess;
  attempt: { move: Move; solved: boolean; feedback: string } | null = null;

  constructor(readonly exercise: Exercise) {
    this.position = new Chess(exercise.fen);
  }

  play(move: Move): boolean {
    if (this.attempt) return false;
    const legal = this.position.moves({ square: move.from, verbose: true }).find(candidate => candidate.lan === move.lan);
    if (!legal) return false;
    const played = this.position.move(legal);
    const solved = meetsGoal(this.exercise, played, this.position);
    const feedback = solved ? "达成目标" : this.position.isStalemate()
      ? "这手造成逼和。对方无子可走，且没有被将军。"
      : this.exercise.goal === "mate" ? "这手没有将死。请再检查黑王的退路和应将方式。"
        : this.exercise.goal === "promote" ? "这手没有达成升变目标。请比较后和车控制的格子。"
          : "这手合法。请按上面的目标再试一次。";
    this.attempt = { move: played, solved, feedback };
    return true;
  }

  retry() {
    this.position.load(this.exercise.fen);
    this.attempt = null;
  }
}
