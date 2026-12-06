import { invoke } from "@tauri-apps/api/core";
import { dailyPuzzleLabel, validDailyPlies, validateDailySolution, type DailyChallenge } from "./daily";
import { Square, readPosition } from "./shogi";

const usi = /^(?:[1-9][a-i][1-9][a-i]\+?|[PLNSGBR]\*[1-9][a-i])$/;

export function readDailyLinks(html: string, date: string): Map<number, string> {
  const links = new Map<number, string>();
  const anchors = /<a\b[^>]*\bhref="\/puzzles\/([a-z0-9-]{1,64})\?d=(\d{4}-\d{2}-\d{2})"[^>]*>([\s\S]*?)<\/a>/g;
  for (const [, id, day, label] of html.matchAll(anchors)) {
    if (day !== date || !id || !label) continue;
    const title = label.replace(/<[^>]+>/g, " ");
    const plies = Number(/(?:^|\s)([1-9][0-9]{0,2})\s*手詰(?:\s|$)/.exec(title)?.[1]);
    if (validDailyPlies(plies) && !links.has(plies)) links.set(plies, id);
  }
  return links;
}

function asFirstPlayer(sfen: string, solution: string[]) {
  const [board, turn, hand, moveNumber] = sfen.split(" ");
  if (turn !== "w" || !board || !hand) return { sfen, solution };
  // Keep the training board on the attacker’s side for published gote problems.
  readPosition(sfen);
  const swapColor = (piece: string) => piece === piece.toUpperCase() ? piece.toLowerCase() : piece.toUpperCase();
  const ranks = board.split("/").reverse().map(rank =>
    (rank.match(/\+?[a-z]|[1-9]/gi) ?? []).reverse().join("").replace(/[a-z]/gi, swapColor));
  const flipped = [ranks.join("/"), "b", hand.replace(/[a-z]/gi, swapColor), moveNumber ?? "1"].join(" ");
  return {
    sfen: flipped,
    solution: solution.map(move => move.replace(/[1-9][a-i]/g, square => Square.newByUSI(square)!.opposite.usi)),
  };
}

export function readDailyPuzzle(html: string, date: string, id: string, plies: number): DailyChallenge | undefined {
  // The public detail page includes the puzzle as serialized Next.js page data.
  const chunks = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  const data = [...html.matchAll(chunks)].map(match => JSON.parse(match[1]!)).join("");
  if (!data.includes(`"dailyDate":${JSON.stringify(date)}`)) return;
  for (const match of data.matchAll(/"puzzle":(\{[^{}]{1,3000}\})/g)) {
    const row = JSON.parse(match[1]!);
    if (row.id !== id || row.type !== "tsume" || row.numMoves !== plies ||
        typeof row.sfen !== "string" || row.sfen.length > 512 || !Array.isArray(row.solution) ||
        row.solution.length !== plies || !row.solution.every((move: unknown) => typeof move === "string" && usi.test(move))) continue;
    const display = asFirstPlayer(row.sfen, row.solution);
    const challenge: DailyChallenge = {
      date, puzzle: { id: "shogigame-" + id, version: 1, title: dailyPuzzleLabel(plies), initial: display.sfen, plies, theme: "" },
      moves: [], solved: false, solution: display.solution,
    };
    validateDailySolution(challenge);
    return challenge;
  }
}

export async function fetchDailyChallenges(date: string, savedLengths: readonly number[], signal: AbortSignal) {
  const set = await invoke<string>("fetch_daily_page", { date });
  signal.throwIfAborted();
  const links = readDailyLinks(set, date);
  if (!links.size) throw new Error("暂未从来源获取到今日题，可稍后重试。");
  const missing = [...links].filter(([plies]) => !savedLengths.includes(plies));
  const challenges: DailyChallenge[] = [];
  let failure: unknown;
  for (let offset = 0; offset < missing.length; offset += 4) {
    const results = await Promise.allSettled(missing.slice(offset, offset + 4).map(async ([plies, id]) => {
      const page = await invoke<string>("fetch_daily_page", { date, id });
      return readDailyPuzzle(page, date, id, plies);
    }));
    signal.throwIfAborted();
    for (const result of results) {
      if (result.status === "fulfilled" && result.value) challenges.push(result.value);
      if (result.status === "rejected") failure ??= result.reason;
    }
  }
  if (!challenges.length && failure !== undefined) throw failure;
  return { challenges, incomplete: challenges.length < missing.length };
}
