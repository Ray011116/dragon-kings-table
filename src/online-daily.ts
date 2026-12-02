import { invoke } from "@tauri-apps/api/core";
import { dailyPlies, dailyPuzzleLabels, validateDailySolution, type DailyChallenge, type DailyPlies } from "./daily";

const usi = /^(?:[1-9][a-i][1-9][a-i]\+?|[PLNSGBR]\*[1-9][a-i])$/;

export function readDailyLinks(html: string, date: string): Map<DailyPlies, string> {
  const links = new Map<DailyPlies, string>();
  const anchors = /<a\b[^>]*\bhref="\/puzzles\/([a-z0-9-]{1,64})\?d=(\d{4}-\d{2}-\d{2})"[^>]*>([\s\S]*?)<\/a>/g;
  for (const [, id, day, label] of html.matchAll(anchors)) {
    if (day !== date || !id || !label) continue;
    const title = label.replace(/<[^>]+>/g, " ");
    const plies = dailyPlies.find(length => new RegExp(`(?:^|\\s)${length}手詰(?:\\s|$)`).test(title));
    if (plies && !links.has(plies)) links.set(plies, id);
  }
  return links;
}

export function readDailyPuzzle(html: string, date: string, id: string, plies: DailyPlies): DailyChallenge | undefined {
  // The public detail page includes the puzzle as serialized Next.js page data.
  const chunks = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  const data = [...html.matchAll(chunks)].map(match => JSON.parse(match[1]!)).join("");
  if (!data.includes(`"dailyDate":${JSON.stringify(date)}`)) return;
  for (const match of data.matchAll(/"puzzle":(\{[^{}]{1,3000}\})/g)) {
    const row = JSON.parse(match[1]!);
    if (row.id !== id || row.type !== "tsume" || row.numMoves !== plies ||
        typeof row.sfen !== "string" || row.sfen.length > 512 || !Array.isArray(row.solution) ||
        row.solution.length !== plies || !row.solution.every((move: unknown) => typeof move === "string" && usi.test(move))) continue;
    const challenge: DailyChallenge = {
      date, puzzle: { id: "shogigame-" + id, version: 1, title: dailyPuzzleLabels[plies], initial: row.sfen, plies, theme: "" },
      moves: [], solved: false, solution: row.solution,
    };
    validateDailySolution(challenge);
    return challenge;
  }
}

export async function fetchDailyChallenges(date: string, missing: DailyPlies[], signal: AbortSignal): Promise<DailyChallenge[]> {
  const set = await invoke<string>("fetch_daily_page", { date });
  signal.throwIfAborted();
  const links = readDailyLinks(set, date);
  const results = await Promise.allSettled(missing.map(async plies => {
    const id = links.get(plies);
    if (!id) return;
    const page = await invoke<string>("fetch_daily_page", { date, id });
    signal.throwIfAborted();
    return readDailyPuzzle(page, date, id, plies);
  }));
  return results.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : []);
}
