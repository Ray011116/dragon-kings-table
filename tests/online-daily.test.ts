import assert from "node:assert/strict";
import { test } from "node:test";
import { readDailyLinks, readDailyPuzzle } from "../src/online-daily";
import { BLACK, readPosition } from "../src/shogi";
import { puzzles } from "../src/training-content";
import { solveMate } from "../src/tsume";

const date = "2026-12-03";
const sfen = puzzles.find(puzzle => puzzle.id === "tsume-3-01")!.initial;
const solution = solveMate(readPosition(sfen), BLACK, 3)!;
const row = { id: "test-3", sfen, solution, numMoves: 3, type: "tsume" };

function detail(item: object, day = date): string {
  const serialized = JSON.stringify({ puzzle: item, dailyDate: day });
  return `<script>self.__next_f.push([1,${JSON.stringify(serialized)}])</script>`;
}

test("daily links only use the requested date and the supported mate lengths", () => {
  const pages = `<a href="/puzzles/one?d=${date}"><strong>1手詰</strong></a>
    <a href="/puzzles/wrong-day?d=2026-12-02"><strong>3手詰</strong></a>
    <a href="/puzzles/test-3?d=${date}"><strong>3手詰</strong><span>持駒</span></a>
    <a href="/puzzles/test-5?d=${date}"><strong>5手詰</strong></a>
    <a href="/puzzles/test-7?d=${date}"><strong>7手詰</strong></a>
    <a href="/puzzles/test-9?d=${date}"><strong>9手詰</strong></a>
    <a href="/puzzles/test-11?d=${date}"><strong>11手詰</strong></a>
    <a href="/puzzles/test-13?d=${date}"><strong>13手詰</strong></a>`;
  assert.deepEqual([...readDailyLinks(pages, date)],
    [[1, "one"], [3, "test-3"], [5, "test-5"], [7, "test-7"], [9, "test-9"], [11, "test-11"], [13, "test-13"]]);
});

test("detail validation checks the date, puzzle identity, legal moves and actual mate", () => {
  assert.deepEqual(readDailyPuzzle(detail(row), date, row.id, 3)?.solution, solution);
  assert.equal(readDailyPuzzle(detail(row, "2026-12-02"), date, row.id, 3), undefined);
  assert.equal(readDailyPuzzle(detail(row), date, "another-id", 3), undefined);
  assert.equal(readDailyPuzzle(detail({ ...row, type: "bestmove" }), date, row.id, 3), undefined);
  assert.equal(readDailyPuzzle(detail(row), date, row.id, 5), undefined);
  assert.throws(() => readDailyPuzzle(detail({ ...row, solution: ["1a1b", ...solution.slice(1)] }), date, row.id, 3));
});
