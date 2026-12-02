import assert from "node:assert/strict";
import { test } from "node:test";
import { validateArchive } from "../src/archive-data";
import { dailyPosition, publishedDate, type DailyChallenge } from "../src/daily";
import { BLACK } from "../src/shogi";
import { puzzles } from "../src/training-content";
import { solveMate } from "../src/tsume";

const first: DailyChallenge = {
  date: "2026-12-02", puzzle: puzzles.find(puzzle => puzzle.id === "tsume-3-01")!, moves: [], solved: false,
};

test("the published date follows Japan Time across midnight and the new year", () => {
  assert.equal(publishedDate(new Date("2026-12-31T14:59:59Z")), "2026-12-31");
  assert.equal(publishedDate(new Date("2026-12-31T15:00:00Z")), "2027-01-01");
  assert.throws(() => dailyPosition({ ...first, date: "2026-02-29" }), /日期无效/);
  assert.doesNotThrow(() => dailyPosition({ ...first, date: "2028-02-29" }));
});

test("daily progress replays turns, keeps its solved flag after a reset, and validates on archive import", () => {
  const line = solveMate(dailyPosition(first).position, BLACK, first.puzzle.plies)!;
  const partial = { ...first, moves: line.slice(0, 2) };
  const solved = { ...first, moves: line, solved: true };
  assert.equal(dailyPosition(partial).last?.usi, line[1]);
  assert.equal(dailyPosition(partial).complete, false);
  assert.equal(dailyPosition(solved).complete, true);
  assert.equal(dailyPosition({ ...solved, moves: [] }).complete, false);
  assert.throws(() => dailyPosition({ ...solved, solved: false }), /进度无效/);
  assert.throws(() => dailyPosition({ ...first, moves: ["1a1b"] }), /无法重放/);

  const base = { format: "dragon-kings-table.archive", games: [], progress: [] };
  const archive = (daily: unknown[]) => JSON.stringify({ ...base, version: 2, daily });
  assert.doesNotThrow(() => validateArchive(JSON.stringify({ ...base, version: 1 })));
  assert.doesNotThrow(() => validateArchive(archive([partial])));
  assert.throws(() => validateArchive(archive([partial, solved])), /同一天/);
  assert.throws(() => validateArchive(archive([{ ...partial, moves: ["1a1b"] }])), /无法重放/);
  const published = { ...solved, puzzle: { ...solved.puzzle, id: "shogigame-test" }, solution: line };
  const newArchive = (daily: unknown[]) => JSON.stringify({ ...base, version: 3, daily });
  assert.doesNotThrow(() => validateArchive(newArchive([partial, published])));
  assert.throws(() => validateArchive(newArchive([published, published])), /同一天/);
  assert.throws(() => validateArchive(newArchive([{ ...published, solution: ["1a1b"] }])), /解答无效/);
  assert.throws(() => validateArchive(archive([published])), /手数或来源无效/);
});

test("the seven-puzzle backup format accepts a published one-ply puzzle", () => {
  const puzzle = { ...puzzles.find(item => item.plies === 1)!, id: "shogigame-one-ply-test" };
  const challenge = { ...first, puzzle };
  const line = solveMate(dailyPosition(challenge).position, BLACK, 1)!;
  const daily = [{ ...challenge, moves: line, solution: line, solved: true }];
  const archive = (version: number) => JSON.stringify({
    format: "dragon-kings-table.archive", version, games: [], progress: [], daily,
  });
  assert.throws(() => validateArchive(archive(3)), /手数或来源无效/);
  assert.doesNotThrow(() => validateArchive(archive(4)));
});
