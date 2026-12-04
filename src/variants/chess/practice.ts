import { Chess, type Move, type Square } from "chess.js";

interface ExerciseText {
  title: string;
  fen: string;
  instruction: string;
  hint: string;
  explanation: string;
  rule?: string;
  blocked?: { from: Square; to: Square; feedback: string };
  misses?: Readonly<Partial<Record<string, string>>>;
}

interface Demonstration {
  moves: readonly string[];
  guide: string;
  conclusion: string;
}

export type Exercise = ExerciseText & (
  { goal: "mate" | "promote" | "castle" | "en-passant" | "promotion" } |
  { goal: "fork" | "pin"; target: Square } |
  { goal: "skewer"; target: Square; demonstration: Demonstration } |
  { goal: "king-pawn"; answers: readonly string[]; demonstration: Demonstration }
);

const kingPawnLayout = "4k3/8/8/4K3/4P3/8/8/8";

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
  {
    title: "战术 · 马叉黑王与黑后",
    fen: "1q3k2/8/1N3N2/8/8/8/8/4K3 w - - 0 1",
    goal: "fork",
    target: "b8",
    instruction: "白方走棋，用白马同时将军和攻击黑后，让黑方无论怎样应将，下一手都能吃后。",
    hint: "找一个马能同时攻击 f8 黑王和 b8 黑后的格子。两匹白马都可能到那里。",
    explanation: "任一匹白马跳到 d7 都会同时攻击 f8 黑王和 b8 黑后。黑方得先应将，所有合法应将都留下马吃 b8 后的机会。",
    misses: { f6h7: "跳到 h7 确实将军，但白马没有攻击 b8 的黑后。黑王可走 g8，白方吃不了后。" },
  },
  {
    title: "战术 · 车牵制黑马",
    fen: "4k3/4n3/8/8/8/8/6K1/R6R w - - 0 1",
    goal: "pin",
    target: "e7",
    instruction: "白方走棋，用白车把 e7 黑马牵制在黑王前，让马不能离开原格。",
    hint: "站在 e8 的黑王和它前方的黑马在同一条线上。哪辆白车能沿这条线施压？",
    explanation: "任一辆白车走到 e1，都会把 e7 黑马夹在白车和 e8 黑王之间。黑马跳开会暴露黑王，所以任何马着都不合法。",
    misses: { a1a7: "白车在 a7 攻击黑马，但黑王在 e8。车、马、王没有排成一线，黑马可以跳到 c6。" },
  },
  {
    title: "战术 · 车串击黑王与黑后",
    fen: "4q3/8/8/4k3/8/8/8/R5K1 w - - 0 1",
    goal: "skewer",
    target: "e8",
    instruction: "白方先走。用车沿同一条线将军，赶开 e5 黑王，再吃它身后的 e8 黑后。请试第一手。",
    hint: "从第 1 横线找一个车着，让白车、e5 黑王和 e8 黑后依次排成一线。",
    explanation: "Re1+ 把白车、黑王和黑后串在 e 线上。牵制时王在后面，前面的棋子不能离开攻击线。这里是串击，白车直接将军，处在前面的黑王只能让开，白车下一手就能吃后。",
    misses: { a1a5: "Ra5+ 也能将军，但黑后在 e8，和车、王不在同一条线上。黑王走 Kd6 后，白车下一手吃不到后。" },
    demonstration: {
      moves: ["a1e1", "e5d6", "e1e8"],
      guide: "先用 Re1+ 将军。这里选 Kd6 示范黑王应将，其余合法应将也都挡不住白车吃后。",
      conclusion: "黑王离开 e 线后，白车走 Rxe8 吃掉黑后。",
    },
  },
  {
    title: "残局 · 王兵对王（白先例胜）",
    fen: kingPawnLayout + " w - - 0 1",
    goal: "king-pawn",
    answers: ["e5d6", "e5e6", "e5f6"],
    instruction: "白方先走。先把白王送到能护送 e4 兵升变的关键格，只试第一手。",
    hint: "兵在第四横线，白王抢到它前方两横线的 d6、e6 或 f6 就能保住胜势。",
    explanation: "Ke6 让两王在 e 线上隔一格对峙，轮到黑王让路，这叫取得对王。Kd6 和 Kf6 也直接占住关键格，保留白方胜势。",
    misses: { e5d5: "Kd5 给兵让出了 e5，但黑王可以走 Kd7 取得对王，白方无法强制升变。" },
    demonstration: {
      moves: ["e5e6", "e8d8", "e6f7", "d8d7", "e4e5", "d7d8", "e5e6", "d8c7", "e6e7", "c7d7", "e7e8q"],
      guide: "示范由 Ke6 取得对王。黑王让到 d8 后，白王绕到 f7，保护兵的最后两格。",
      conclusion: "例胜。白兵升后，黑王无法吃掉新后，白方进入王后对王的胜势。",
    },
  },
  {
    title: "残局 · 王兵对王（黑先例和）",
    fen: kingPawnLayout + " b - - 0 1",
    goal: "king-pawn",
    answers: ["e8e7"],
    instruction: "棋子位置相同，改由黑方先走。让黑王取得对王、守住和棋，只试第一手。",
    hint: "在 e 线上与白王隔一格相对，让白方先挪开。",
    explanation: "Ke7 让两王在 e 线上隔一格对峙，这次轮到白方走。黑王可以随白王换边重新对王，挡在兵的前方。",
    misses: { e8d7: "Kd7 看似靠近白兵，却让白王从另一侧走 Kf6 占住关键格，黑方失去和棋。" },
    demonstration: {
      moves: ["e8e7", "e5d5", "e7d7", "e4e5", "d7e7", "e5e6", "e7e8", "d5d6", "e8d8", "e6e7", "d8e8", "d6e6"],
      guide: "白王移到 d5，黑王跟到 d7 再次对王。白兵一路推进，黑王挡在升变格 e8。",
      conclusion: "例和。黑王没有被将军，但所有落点都被白王或白兵控制，形成逼和。",
    },
  },
];

function forcesQueenCapture(position: Chess, from: Square, target: Square): boolean {
  const replies = position.moves({ verbose: true });
  return replies.length > 0 && replies.every(reply => new Chess(reply.after).moves({ square: from, verbose: true })
    .some(capture => capture.to === target && capture.captured === "q"));
}

function winsQueenWithFork(position: Chess, move: Move, target: Square): boolean {
  const opponent = position.turn();
  const queen = position.get(target);
  if (move.piece !== "n" || queen?.type !== "q" || queen.color !== opponent) return false;
  const king = position.findPiece({ type: "k", color: opponent })[0]!;
  if (!position.attackers(king, move.color).includes(move.to) || !position.attackers(target, move.color).includes(move.to)) return false;
  return forcesQueenCapture(position, move.to, target);
}

function winsQueenWithSkewer(position: Chess, move: Move, target: Square): boolean {
  const opponent = position.turn();
  const queen = position.get(target);
  if (move.piece !== "r" || queen?.type !== "q" || queen.color !== opponent) return false;
  const king = position.findPiece({ type: "k", color: opponent })[0]!;
  if (!position.attackers(king, move.color).includes(move.to) ||
      position.attackers(target, move.color).includes(move.to)) return false;
  const opened = new Chess(move.after);
  opened.remove(king);
  return opened.attackers(target, move.color).includes(move.to) && forcesQueenCapture(position, move.to, target);
}

function pinsKnightToKing(position: Chess, move: Move, target: Square): boolean {
  const opponent = position.turn();
  const knight = position.get(target);
  if (move.piece !== "r" || knight?.type !== "n" || knight.color !== opponent ||
      !position.attackers(target, move.color).includes(move.to)) return false;
  const king = position.findPiece({ type: "k", color: opponent })[0]!;
  const exposed = new Chess(move.after);
  exposed.remove(target);
  return exposed.attackers(king, move.color).includes(move.to);
}

function meetsGoal(exercise: Exercise, move: Move, position: Chess): boolean {
  if (exercise.goal === "mate") return position.isCheckmate();
  if (exercise.goal === "castle") return move.isKingsideCastle() || move.isQueensideCastle();
  if (exercise.goal === "en-passant") return move.isEnPassant();
  if (exercise.goal === "promotion") return move.isPromotion();
  if (exercise.goal === "fork") return winsQueenWithFork(position, move, exercise.target);
  if (exercise.goal === "pin") return pinsKnightToKing(position, move, exercise.target);
  if (exercise.goal === "skewer") return winsQueenWithSkewer(position, move, exercise.target);
  if (exercise.goal === "king-pawn") return exercise.answers.includes(move.lan);
  return (move.promotion === "q" || move.promotion === "r") && position.moves().length > 0;
}

export function solutions(exercise: Exercise): string[] {
  return new Chess(exercise.fen).moves({ verbose: true })
    .filter(move => meetsGoal(exercise, move, new Chess(move.after))).map(move => move.san);
}

export class Practice {
  readonly position: Chess;
  readonly demonstration: readonly Move[];
  attempt: { move: Move; solved: boolean; feedback: string } | null = null;

  constructor(readonly exercise: Exercise) {
    this.position = new Chess(exercise.fen);
    if ("demonstration" in exercise) {
      const demo = new Chess(exercise.fen);
      this.demonstration = exercise.demonstration.moves.map(move => demo.move(move));
    } else this.demonstration = [];
  }

  play(move: Move): boolean {
    if (this.attempt) return false;
    const legal = this.position.moves({ square: move.from, verbose: true }).find(candidate => candidate.lan === move.lan);
    if (!legal) return false;
    const played = this.position.move(legal);
    const solved = meetsGoal(this.exercise, played, this.position);
    const feedback = solved ? "达成目标" : this.exercise.misses?.[played.lan] ?? (this.position.isStalemate()
      ? "这手造成逼和。对方无子可走，且没有被将军。"
      : this.exercise.goal === "mate" ? "这手没有将死。请再检查黑王的退路和应将方式。"
        : this.exercise.goal === "promote" ? "这手没有达成升变目标。请比较后和车控制的格子。"
          : "这手合法。请按上面的目标再试一次。");
    this.attempt = { move: played, solved, feedback };
    return true;
  }

  retry() {
    this.position.load(this.exercise.fen);
    this.attempt = null;
  }
}
