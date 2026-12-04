import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDailyPractice, dailyAnswerKey, dailyDiscardPuzzle } from '../src/variants/mahjong/daily-practice';
import { practiceAnswer, practiceDiscards, practicePuzzles } from '../src/variants/mahjong/practice';
import { concealed } from '../src/variants/mahjong/round';
import { Shoupai, xiangting } from '../src/variants/mahjong/vendor/core.js';

const december = (day: number, hour = 12) => new Date(2026, 11, day, hour);

function answerStorage() {
  const entries = new Map<string,string>();
  return {
    getItem:(key: string) => entries.get(key) ?? null,
    setItem:(key: string, value: string) => { entries.set(key, value); },
    removeItem:(key: string) => { entries.delete(key); },
  };
}

test('daily answer restores the last legal discard on the same local day and retry clears it', () => {
  const storage = answerStorage();
  const liveKey = 'dragon-kings-table.variant.mahjong';
  storage.setItem(liveKey, 'untouched match');
  const first = createDailyPractice(december(11, 0), storage);
  assert.equal(first.loadAnswer(), undefined);
  first.saveAnswer('p8');
  const later = createDailyPractice(december(11, 23), storage);
  assert.equal(later.loadAnswer(), 'p8');
  later.saveAnswer('z7_');
  assert.equal(later.loadAnswer(), 'p8');
  later.saveAnswer('p9');
  const reopened = createDailyPractice(december(11), storage);
  assert.equal(reopened.loadAnswer(), 'p9');
  assert.match(reopened.render(0, reopened.loadAnswer()), /我的弃牌<\/dt><dd><b>九筒/);
  assert.deepEqual(JSON.parse(storage.getItem(dailyAnswerKey)!), {version:1, date:'2026-12-11', discard:'p9'});
  reopened.saveAnswer(undefined);
  assert.equal(storage.getItem(dailyAnswerKey), null);
  assert.equal(first.loadAnswer(), undefined);
  assert.equal(storage.getItem(liveKey), 'untouched match');
});

test('daily answer checks the date even when yesterday’s discard is also legal today', () => {
  const storage = answerStorage();
  const yesterday = createDailyPractice(december(11), storage);
  const today = createDailyPractice(december(12), storage);
  assert.ok(yesterday.choices().includes('m2') && today.choices().includes('m2'));
  yesterday.saveAnswer('m2');
  assert.equal(today.loadAnswer(), undefined);
  today.saveAnswer('m2');
  yesterday.saveAnswer(undefined);
  assert.equal(today.loadAnswer(), 'm2');
  assert.equal(yesterday.loadAnswer(), undefined);
});

test('daily answer ignores malformed, unsupported and illegal stored answers', () => {
  const storage = answerStorage();
  const daily = createDailyPractice(december(11), storage);
  for (const saved of ['{', 'null', '{"version":2,"date":"2026-12-11","discard":"p8"}',
    '{"version":1,"date":"2026-12-11","discard":"z7_"}', '{"version":1,"date":"2026-12-11","discard":8}']) {
    storage.setItem(dailyAnswerKey, saved);
    assert.equal(daily.loadAnswer(), undefined);
  }
  daily.saveAnswer('p8');
  assert.equal(daily.loadAnswer(), 'p8');
});

test('unavailable daily storage still allows answering and retry overrides the old answer for this session', () => {
  const backing = answerStorage();
  let blockRead = false;
  let blockChange = false;
  function checkBlocked(blocked: boolean) {
    if (blocked) throw new Error('Storage unavailable');
  }
  const storage = {
    getItem:(key: string) => { checkBlocked(blockRead); return backing.getItem(key); },
    setItem:(key: string, value: string) => { checkBlocked(blockChange); backing.setItem(key, value); },
    removeItem:(key: string) => { checkBlocked(blockChange); backing.removeItem(key); },
  };
  const daily = () => createDailyPractice(december(11), storage);
  daily().saveAnswer('p8');
  blockChange = true;
  daily().saveAnswer(undefined);
  assert.equal(daily().loadAnswer(), undefined);
  assert.match(backing.getItem(dailyAnswerKey)!, /p8/);
  blockRead = true;
  daily().saveAnswer('p9');
  assert.equal(daily().loadAnswer(), 'p9');
  assert.equal(createDailyPractice(december(12), storage).loadAnswer(), undefined);
  blockRead = blockChange = false;
  daily().saveAnswer(undefined);
  assert.equal(daily().loadAnswer(), undefined);
  assert.equal(backing.getItem(dailyAnswerKey), null);
});
const legacyHands = [
  'm123456p789s23z11p1', 'm12378p456s12378z7', 'm112233p4488s66z12',
  'm23456p2234s4578z2', 'm1248p234569s345m6', 'm33456p33456s337s7',
];

test('mahjong daily discard rotates by local calendar day across midnight and month boundaries', () => {
  const first = dailyDiscardPuzzle(december(4));
  assert.deepEqual(dailyDiscardPuzzle(december(4, 0)), first);
  assert.deepEqual(dailyDiscardPuzzle(december(4, 23)), first);
  assert.notEqual(dailyDiscardPuzzle(december(5, 0)).puzzle, first.puzzle);
  assert.equal(dailyDiscardPuzzle(december(16)).puzzle, first.puzzle);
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

test('historical dates keep the six legacy positions and the expansion rotates twelve distinct hands', () => {
  for (let day = -100; day < 10; day++) {
    const legacyIndex = ((day - 4) % 6 + 6) % 6;
    assert.equal(dailyDiscardPuzzle(december(day)).puzzle.ownHand, legacyHands[legacyIndex]);
  }
  const pool = Array.from({length:12}, (_, i) => dailyDiscardPuzzle(december(10 + i)).puzzle);
  assert.equal(new Set(pool.map(puzzle => puzzle.ownHand)).size, 12);
  assert.deepEqual(pool.slice(6).map(puzzle => puzzle.ownHand), legacyHands);
  assert.notEqual(dailyDiscardPuzzle(december(9, 23)).puzzle, pool[0]);
  for (const [index, puzzle] of pool.entries()) {
    assert.equal(dailyDiscardPuzzle(december(10 + index, 0)).puzzle, puzzle);
    assert.equal(dailyDiscardPuzzle(december(10 + index, 23)).puzzle, puzzle);
    assert.equal(dailyDiscardPuzzle(december(22 + index)).puzzle, puzzle);
  }
});

const ruleChecks = [
  [10, ['z1'], 1, 20],
  [11, ['p1', 'p2', 'p8', 'p9'], 1, 11],
  [12, ['z6'], 0, 6],
  [13, ['z2'], 0, 3],
  [14, ['z5'], 1, 8],
  [15, ['s4'], 0, 3],
  [16, ['p1'], 0, 6],
  [17, ['z7'], 1, 27],
  [18, ['z1', 'z2'], 0, 3],
  [19, ['z2'], 2, 47],
  [20, ['p9'], 2, 49],
  [21, ['p3', 'p6', 's7'], 1, 5],
] as const;

const tileKinds = Array.from('mpsz').flatMap(suit =>
  Array.from({length:suit === 'z' ? 7 : 9}, (_, index) => suit + (index + 1)));

for (const [day, best, shanten, copies] of ruleChecks) {
  test(`daily discard 2026-12-${day} checks every legal discard and all effective tile kinds`, () => {
    const {puzzle} = dailyDiscardPuzzle(december(day));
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
    assert.deepEqual([...legal].sort(), [...new Set(tiles)].sort());
    const options = practiceAnswer(puzzle, legal[0]!)!;
    assert.deepEqual(options.rows.map(row => row.tile).sort(), [...new Set(tiles.map(tile => tile.slice(0, 2)))].sort());
    assert.deepEqual(options.best.map(row => row.tile).sort(), best);
    assert.equal(options.best[0]!.value.shanten, shanten);
    assert.equal(options.best[0]!.value.effectiveCopies, copies);
    for (const row of options.rows) {
      const discard = legal.find(tile => tile.startsWith(row.tile))!;
      const after = hand.clone().dapai(discard);
      const beforeDraw = xiangting(after);
      const effective = tileKinds.map(tile => ({tile, unseen:4 - (counts.get(tile) ?? 0)}))
        .filter(({tile, unseen}) => unseen > 0 && xiangting(after.clone().zimo(tile)) < beforeDraw);
      assert.ok(beforeDraw >= 0);
      assert.equal(row.value.shanten, beforeDraw);
      assert.deepEqual(row.value.effectiveTiles, effective);
      assert.equal(row.value.effectiveCopies, effective.reduce((sum, tile) => sum + tile.unseen, 0));
    }
  });
}

test('four tied discards remain accepted and a fully visible tile adds no effective copies', () => {
  const tied = dailyDiscardPuzzle(december(11)).puzzle;
  for (const discard of ['p1', 'p2', 'p8', 'p9']) {
    assert.equal(practiceAnswer(tied, discard)?.isBest, true);
  }
  const exhausted = dailyDiscardPuzzle(december(10)).puzzle;
  assert.ok(!practiceAnswer(exhausted, 'z1_')!.chosen.value.effectiveTiles.some(tile => tile.tile === 'p7'));
  const withOneUnseen = {...exhausted, indicator:'z7'};
  assert.deepEqual(practiceAnswer(withOneUnseen, 'z1_')!.chosen.value.effectiveTiles.find(tile => tile.tile === 'p7'),
    {tile:'p7', unseen:1});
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
  assert.match(result, /并列首选<\/dt><dd><b>东、南<\/b><span>听牌 · 有效 3 张/);
  assert.match(result, /有效牌总数相同（相差 0 张）/);
  assert.match(result, /data-mj-practice="retry"/);
  date.setDate(7);
  assert.equal(daily.render(0), prompt);
  assert.notEqual(createDailyPractice(date).render(0), prompt);
});

test('daily result prioritizes shanten even when the discarded choice has more effective copies', () => {
  const result = createDailyPractice(december(12)).render(0, 'p5');
  assert.match(result, /我的弃牌<\/dt><dd><b>五筒<\/b><span>1 向听 · 有效 20 张/);
  assert.match(result, /首选<\/dt><dd><b>发<\/b><span>听牌 · 有效 6 张/);
  assert.match(result, /改打发，少 <strong>1 向听<\/strong>/);
  assert.doesNotMatch(result, />增加 <span>|>减少 <span>/);
});

test('daily result shows the net copy gap and both directions of change at the same shanten', () => {
  const result = createDailyPractice(december(20)).render(0, 'm1');
  assert.match(result, /改打九筒，多 <strong>1 张有效牌<\/strong>/);
  assert.match(result, /增加 <span>一万 ×3<\/span>/);
  assert.match(result, /减少 <span>九筒 ×2<\/span>/);
});

test('equal best discards are accepted even when their effective tile kinds differ', () => {
  const result = createDailyPractice(december(11)).render(0, 'p8');
  assert.match(result, /选中了并列首选/);
  assert.match(result, /并列首选<\/dt><dd><b>一筒、二筒、八筒、九筒<\/b>/);
  assert.match(result, /改打一筒的有效牌总数相同（相差 0 张）/);
  assert.match(result, /增加 <span>七筒 ×3<\/span>/);
  assert.match(result, /减少 <span>三筒 ×3<\/span>/);
});

test('each of the twelve daily results puts compact feedback before the original question', () => {
  for (const [day] of ruleChecks) {
    const daily = createDailyPractice(december(day));
    const result = daily.render(0, daily.choices()[0]!);
    assert.ok(result.indexOf('mj-daily-comparison') < result.indexOf('mj-practice-visible'), `day ${day}`);
    assert.match(result, /<details class="mj-daily-all"><summary>查看所有弃牌对照<\/summary>[\s\S]*?<table>/);
    assert.ok(result.indexOf('mj-daily-difference') < result.indexOf('<details'), `day ${day}`);
    assert.match(result, /出题时的手牌/);
  }
});
