import assert from "node:assert/strict";
import { test } from "node:test";
import { BLACK, readPosition } from "../src/shogi";
import { puzzles } from "../src/training-content";
import { solveMate } from "../src/tsume";
import { mistakeId, readMistakes } from "../src/tsume-mistakes";

test("mistake records preserve built-in identity and keep daily dates and mastery separate", () => {
  const puzzle = puzzles[0]!;
  const daily = { ...puzzle, id: "shogigame-review-sample" };
  const solution = solveMate(readPosition(puzzle.initial), BLACK, 1)!;
  const original = [
    { puzzle, mastered: true },
    { puzzle: daily, date: "2026-12-02", mastered: false, solution },
    { puzzle: daily, date: "2026-12-03", mastered: true, solution },
  ];
  const loaded = readMistakes(JSON.stringify(original));
  assert.deepEqual(loaded, original);
  assert.equal(new Set(loaded.map(mistakeId)).size, 3);
});

test("invalid entries cannot erase usable mistakes and built-in puzzle data resolves from the catalog", () => {
  const puzzle = puzzles[0]!;
  const candidates = [
    null,
    { puzzle: { ...puzzle, version: 99 }, mastered: false },
    { puzzle: { ...puzzle, id: "shogigame-bad" }, date: "2026-12-03", mastered: false, solution: ["1a1b"] },
    { puzzle: { ...puzzle, initial: "obsolete" }, mastered: false },
  ];
  assert.deepEqual(readMistakes(JSON.stringify(candidates)), [{ puzzle, mastered: false }]);
});
