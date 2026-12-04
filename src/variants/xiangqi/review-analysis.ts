import { formatIccs, parseIccs, sideText } from "./record";
import { XiangqiGame, type Move, type Result, type Side } from "./rules";

interface Score {
  unit: "cp" | "mate";
  value: number;
  bound: "lower" | "upper" | null;
}

interface EngineLine {
  rank: number;
  depth: number | null;
  score: Score | null;
  pv: string;
}
type ScoredLine = EngineLine & { depth: number; score: Score };

export interface Candidate {
  rank: number;
  depth: number | null;
  score: Score | null;
  moves: Move[];
  notation: string[];
  ending: Result | null;
}

export function gameAt(prefix: readonly Move[]): XiangqiGame {
  const game = new XiangqiGame();
  for (const move of prefix) {
    if (!game.play(...move)) throw new Error("无法从正谱重建局面。");
  }
  return game;
}

function readInfo(line: string): ScoredLine | null {
  if (!line.startsWith("info ") || line.startsWith("info string ")) return null;
  const parts = line.match(/^(.*?)\bpv\s+(.+)$/);
  if (!parts) return null;
  const fields = parts[1]!;
  const match = fields.match(/\bscore (cp|mate) (-?\d+)(?: (lowerbound|upperbound))?(?=\s|$)/);
  const depth = Number(fields.match(/\bdepth (\d+)(?=\s|$)/)?.[1]);
  const rank = Number(fields.match(/\bmultipv (\d+)(?=\s|$)/)?.[1] ?? 1);
  const value = Number(match?.[2]);
  if (!match || !Number.isSafeInteger(value) || !Number.isSafeInteger(depth) || depth < 1 || rank < 1 || rank > 3) {
    return null;
  }
  return {
    rank, depth, pv: parts[2]!,
    score: {
      unit: match[1] === "mate" ? "mate" : "cp", value,
      bound: match[3] === "lowerbound" ? "lower" : match[3] === "upperbound" ? "upper" : null,
    },
  };
}

function validate(line: EngineLine, game: XiangqiGame, perspective: Side = "red"): Candidate | null {
  if (game.result) return null;
  const { rank, depth, score } = line;
  const flipScore = game.position.turn !== perspective;
  const moves: Move[] = [];
  const notation: string[] = [];
  for (const token of line.pv.split(/\s+/)) {
    const move = parseIccs(token);
    if (!move || !game.play(...move)) return null;
    const ply = game.history.at(-1)!;
    moves.push(move);
    notation.push(ply.text + (ply.check ? " 将" : ""));
    // Pikafish and the table can disagree about when a repetition ends.
    if (game.result) break;
  }
  return {
    rank, depth, moves, notation, ending: game.result,
    score: score && flipScore ? {
      unit: score.unit, value: score.value === 0 ? 0 : -score.value,
      bound: score.bound === "lower" ? "upper" : score.bound === "upper" ? "lower" : null,
    } : score,
  };
}

export function reviewCandidates(prefix: readonly Move[], lines: readonly string[]): Candidate[] {
  const deepest = new Map<number, ScoredLine>();
  let bestmove: string | undefined;
  for (const input of lines) {
    const line = input.trim();
    const info = readInfo(line);
    if (info && info.depth >= (deepest.get(info.rank)?.depth ?? 0)) deepest.set(info.rank, info);
    else if (line.startsWith("bestmove ")) bestmove = line.split(/\s+/)[1];
  }
  const candidates: Candidate[] = [];
  const firstMoves = new Set<string>();
  for (const rank of [1, 2, 3]) {
    const scored = deepest.get(rank);
    const fallback = rank === 1 && bestmove ? { rank, depth: null, score: null, pv: bestmove } : null;
    const candidate = (scored && validate(scored, gameAt(prefix))) || (fallback && validate(fallback, gameAt(prefix)));
    if (!candidate) continue;
    const [from, to] = candidate.moves[0]!;
    const key = from + ":" + to;
    if (!firstMoves.has(key)) candidates.push(candidate);
    firstMoves.add(key);
  }
  return candidates;
}

export function scoreText(score: Score | null, perspective: Side = "red"): string {
  if (!score) return "未返回评分";
  const { unit, value, bound } = score;
  const limit = bound === "lower" ? "下界 " : bound === "upper" ? "上界 " : "";
  if (unit === "cp") return limit + (value > 0 ? "+" : "") + value + " cp";
  if (value === 0) return limit + "将杀 0";
  return limit + sideText(perspective) + (value > 0 ? "将杀 " : "被将杀 ") + Math.abs(value) + " 步";
}

interface MoveComparison {
  side: Side;
  best: Candidate | null;
  played: Candidate;
  reused: boolean;
  difference: number | null;
  notes: string[];
}

function comparisonCandidate(game: XiangqiGame, lines: readonly string[], bestmove: string | undefined): Candidate | null {
  if (!bestmove) return null;
  let reported: ScoredLine | null = null;
  for (const input of lines) {
    const info = readInfo(input.trim());
    if (!info || info.rank !== 1 || info.pv.split(/\s+/, 1)[0] !== bestmove) continue;
    if (!reported || info.depth >= reported.depth) reported = info;
  }
  const perspective = game.position.turn;
  return (reported && validate(reported, game.fork(), perspective)) ??
    validate({ rank: 1, depth: null, score: null, pv: bestmove }, game, perspective);
}

function finalBestmove(lines: readonly string[]): string | undefined {
  return lines.at(-1)?.trim().match(/^bestmove\s+(\S+)(?=\s|$)/)?.[1];
}

export function compareRecordedMove(prefix: readonly Move[], actual: Move,
                                    [bestLines, playedLines]: readonly [readonly string[], readonly string[] | null]): MoveComparison {
  const game = gameAt(prefix);
  const side = game.position.turn;
  const actualToken = formatIccs(actual);
  const bestmove = finalBestmove(bestLines);
  if (playedLines === null && bestmove !== actualToken) {
    throw new Error("Pikafish 的最终首选与正谱实走不符，无法复用评分。");
  }
  if (playedLines !== null && finalBestmove(playedLines) !== actualToken) {
    throw new Error("Pikafish 的受限搜索未返回正谱实走，无法对比。");
  }
  const best = comparisonCandidate(game.fork(), bestLines, bestmove);
  const reused = playedLines === null;
  const played = reused ? best : comparisonCandidate(game, playedLines, actualToken);
  if (!played) throw new Error("正谱实走无法按本桌规则验证。");
  const bestScore = best?.score;
  const playedScore = played.score;
  const notes: string[] = [];
  if (!best) notes.push("Pikafish 未返回本桌合法的首选。");
  if (best?.ending || played.ending) notes.push("变化触及本桌终局，胜负按桌规裁定，省略分差。");
  if (bestScore?.unit === "mate" || playedScore?.unit === "mate") notes.push("将杀评分按步数显示，省略 cp 分差。");
  if (bestScore?.bound || playedScore?.bound) notes.push("上界或下界属于估计范围，省略分差。");
  if (best && (!bestScore || !playedScore)) notes.push("至少一手缺少可验证的评分。");
  const difference = notes.length || !bestScore || !playedScore ? null : bestScore.value - playedScore.value;
  if (difference !== null && !Number.isSafeInteger(difference)) {
    notes.push("分差超出可显示的范围。");
    return { side, best, played, reused, difference: null, notes };
  }
  return { side, best, played, reused, difference, notes };
}
