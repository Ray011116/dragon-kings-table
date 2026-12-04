import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDailyPractice, dailyDiscardPuzzle } from '../src/variants/mahjong/daily-practice';
import { practiceAnswer, practiceDiscards, practicePuzzles } from '../src/variants/mahjong/practice';
import { concealed } from '../src/variants/mahjong/round';
import { Shoupai } from '../src/variants/mahjong/vendor/core.js';

const december = (day: number, hour = 12) => new Date(2026, 11, day, hour);

test('mahjong daily discard rotates by local calendar day across midnight and month boundaries', () => {
  const first = dailyDiscardPuzzle(december(4));
  assert.deepEqual(dailyDiscardPuzzle(december(4, 0)), first);
  assert.deepEqual(dailyDiscardPuzzle(december(4, 23)), first);
  assert.notEqual(dailyDiscardPuzzle(december(5, 0)).puzzle, first.puzzle);
  assert.equal(dailyDiscardPuzzle(december(10)).puzzle, first.puzzle);
  assert.equal(dailyDiscardPuzzle(december(3)).puzzle, dailyDiscardPuzzle(december(9)).puzzle);
  assert.deepEqual(dailyDiscardPuzzle(new Date(2027, 0, 1, 0)), dailyDiscardPuzzle(december(32)));
  assert.equal(dailyDiscardPuzzle(december(32)).dateLabel, '2027-01-01');
  assert.notEqual(dailyDiscardPuzzle(december(31, 23)).puzzle, dailyDiscardPuzzle(december(32, 0)).puzzle);
  for (const [month, day] of [[2, 8], [10, 1], [3, 5], [8, 27]] as const) {
    const before = dailyDiscardPuzzle(new Date(2026, month, day, 0));
    assert.deepEqual(dailyDiscardPuzzle(new Date(2026, month, day, 23)), before);
    assert.notEqual(dailyDiscardPuzzle(new Date(2026, month, day + 1, 0)).puzzle, before.puzzle);
    assert.equal(dailyDiscardPuzzle(new Date(2026, month, day + 6, 0)).puzzle, before.puzzle);
  }
  assert.throws(() => dailyDiscardPuzzle(new Date(NaN)), RangeError);
});

test('each original daily puzzle is a legal closed hand with visible counts and a discard result', () => {
  const puzzles = Array.from({length:6}, (_, i) => dailyDiscardPuzzle(december(4 + i)).puzzle);
  assert.equal(new Set(puzzles.map(puzzle => puzzle.ownHand)).size, 6);
  for (const puzzle of puzzles) {
    assert.ok(!practicePuzzles.some(practice => practice.ownHand === puzzle.ownHand));
    const hand = Shoupai.fromString(puzzle.ownHand);
    const tiles = concealed(hand);
    assert.equal(tiles.length, 14);
    assert.equal(tiles.filter(tile => tile.endsWith('_')).length, 1);
    assert.deepEqual(hand._fulou, []);
    assert.equal(puzzle.rivers.length, 4);
    const counts = new Map<string, number>();
    for (const tile of [...tiles.map(tile => tile.slice(0, 2)), puzzle.indicator, ...puzzle.rivers.flat()]) {
      assert.match(tile, /^(?:[mps][1-9]|z[1-7])$/);
      counts.set(tile, (counts.get(tile) ?? 0) + 1);
      assert.ok(counts.get(tile)! <= 4, `too many copies of ${tile}`);
    }
    const legal = practiceDiscards(puzzle);
    assert.equal(legal.length, new Set(tiles).size);
    const options = practiceAnswer(puzzle, legal[0]!)!;
    assert.deepEqual(options.rows.map(row => row.tile).sort(), [...new Set(tiles.map(tile => tile.slice(0, 2)))].sort());
    for (const row of options.rows) {
      assert.ok(row.value.shanten >= 0);
      assert.equal(row.value.effectiveCopies, row.value.effectiveTiles.reduce((sum, tile) => sum + tile.unseen, 0));
      for (const tile of row.value.effectiveTiles) assert.equal(tile.unseen, 4 - (counts.get(tile.tile) ?? 0));
    }
  }
});

test('daily efficiency counts visible copies and keeps equal best discards tied', () => {
  const first = dailyDiscardPuzzle(december(4)).puzzle;
  assert.deepEqual(practiceAnswer(first, 'p1_')?.chosen.value, {
    shanten:0, effectiveCopies:6, effectiveTiles:[{tile:'s1', unseen:3}, {tile:'s4', unseen:3}],
  });

  const tied = dailyDiscardPuzzle(december(6)).puzzle;
  for (const discard of ['z1', 'z2_']) {
    const answer = practiceAnswer(tied, discard)!;
    assert.equal(answer.isBest, true);
    assert.deepEqual(answer.best.map(row => [row.tile, row.value.shanten, row.value.effectiveCopies]), [
      ['z1', 0, 3], ['z2', 0, 3],
    ]);
  }

  const visible = dailyDiscardPuzzle(december(8)).puzzle;
  const noRivers = {...visible, rivers:[[],[],[],[]]};
  assert.deepEqual(practiceAnswer(noRivers, 'p9')?.best.map(row => row.tile).sort(), ['m1', 'p9']);
  const answer = practiceAnswer(visible, 'm1')!;
  assert.equal(answer.isBest, false);
  assert.deepEqual(answer.best.map(row => row.tile), ['p9']);
  assert.equal(answer.chosen.value.effectiveCopies, 48);
  assert.equal(answer.best[0]!.value.effectiveCopies, 49);
});

test('daily training route shows its date, waits for a legal discard and can reset the same puzzle', () => {
  const date = december(6);
  const daily = createDailyPractice(date);
  assert.equal(daily.count, 1);
  assert.equal(daily.prefix, 'tile:');
  assert.ok(daily.choices().includes('z2_'));
  const prompt = daily.render(0);
  assert.match(prompt, /每日何切/);
  assert.match(prompt, /<time datetime="2026-12-06">2026-12-06<\/time>/);
  assert.match(prompt, /data-mj-practice="back"/);
  assert.doesNotMatch(prompt, /mj-practice-answer|有效牌|首选|data-mj-practice="(?:prev|next|retry)"/);
  assert.equal(daily.render(0, 'z7'), prompt);
  const result = daily.render(0, 'z2_');
  assert.match(result, /选中了并列首选/);
  assert.match(result, /均为听牌、有效 3 张，按牌效并列/);
  assert.match(result, /data-mj-practice="retry"/);
  date.setDate(7);
  assert.equal(daily.render(0), prompt);
  assert.notEqual(createDailyPractice(date).render(0), prompt);
});
