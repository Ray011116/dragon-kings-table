import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDailyPractice, dailyAnswerKey, dailyDiscardPuzzle } from '../src/variants/mahjong/daily-practice';
import { practiceAnswer, practiceDiscards, practicePuzzles } from '../src/variants/mahjong/practice';
import { concealed, Round, seats } from '../src/variants/mahjong/round';
import { Shoupai, xiangting } from '../src/variants/mahjong/vendor/core.js';
import { wall } from '../scripts/analysis/mahjong/fixture';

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
const decemberTenHands = [
  'm12367p45689s111z1', 'm234p1289s45678z44', 'm234p11156s345z336',
  'm12345p55s334455z2', 'm1155p2277s449z356', 'm19p119s19z123456s4',
  ...legacyHands,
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

test('historic dates retain both earlier rotations and December 22 starts an eighteen-puzzle cycle', () => {
  for (let day = -100; day < 10; day++) {
    const legacyIndex = ((day - 4) % 6 + 6) % 6;
    assert.equal(dailyDiscardPuzzle(december(day)).puzzle.ownHand, legacyHands[legacyIndex]);
  }
  const previous = Array.from({length:12}, (_, i) => dailyDiscardPuzzle(december(10 + i)).puzzle);
  assert.deepEqual(previous.map(puzzle => puzzle.ownHand), decemberTenHands);
  assert.notEqual(dailyDiscardPuzzle(december(9, 23)).puzzle, previous[0]);
  const pool = Array.from({length:18}, (_, i) => dailyDiscardPuzzle(december(22 + i)).puzzle);
  assert.equal(new Set(pool.map(puzzle => puzzle.ownHand)).size, 18);
  assert.deepEqual(pool.slice(6), previous);
  assert.equal(dailyDiscardPuzzle(december(21, 23)).puzzle, previous.at(-1));
  for (const [index, puzzle] of pool.entries()) {
    assert.equal(dailyDiscardPuzzle(december(22 + index, 0)).puzzle, puzzle);
    assert.equal(dailyDiscardPuzzle(december(22 + index, 23)).puzzle, puzzle);
    assert.equal(dailyDiscardPuzzle(december(40 + index)).puzzle, puzzle);
  }
});

test('daily answer from before the December 22 rotation still resumes on its own date', () => {
  const storage = answerStorage();
  storage.setItem(dailyAnswerKey, JSON.stringify({version:1, date:'2026-12-21', discard:'p3'}));
  const previous = createDailyPractice(december(21, 23), storage);
  const next = createDailyPractice(december(22, 0), storage);
  assert.equal(previous.loadAnswer(), 'p3');
  assert.match(previous.render(0, previous.loadAnswer()), /选中了并列首选/);
  assert.ok(next.choices().includes('p3'));
  assert.equal(next.loadAnswer(), undefined);
  next.saveAnswer('s7');
  previous.saveAnswer(undefined);
  assert.equal(createDailyPractice(december(22, 23), storage).loadAnswer(), 's7');
  assert.equal(createDailyPractice(december(40), storage).loadAnswer(), undefined);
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
  [22, ['s7'], 1, 14],
  [23, ['s2', 's3', 's6'], 0, 4],
  [24, ['m3'], 0, 6],
  [25, ['s8'], 0, 5],
  [26, ['p5'], 0, 4],
  [27, ['m3', 'm6'], 0, 3],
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
    if (day >= 22) {
      // A full wall witness: the four seats first tsumogiri the visible rivers,
      // then East draws the final tile shown in the question.
      const draw = hand._zimo!;
      const openingHand = hand.clone().dapai(draw + '_');
      const earlier = [0, 1].flatMap(turn => seats.map(seat => puzzle.rivers[seat]![turn]!));
      const round = new Round(wall([openingHand.toString()], earlier.join('') + draw, 219, {4:puzzle.indicator}));
      for (const [index, tile] of earlier.entries()) {
        round.step(seats.map(seat => seat === index % 4 ? `discard:${tile}_` : 'pass'));
        round.step(['pass', 'pass', 'pass', 'pass']);
      }
      assert.equal(round.board.shoupai[0]!.toString(), hand.toString());
      assert.deepEqual(round.board.shan.baopai, [puzzle.indicator]);
      assert.deepEqual(round.board.he.map(river => river._pai.map(tile => tile.slice(0, 2))), puzzle.rivers);
      assert.deepEqual(round.moves(0).filter(move => move.startsWith('discard:')).map(move => move.slice(8)).sort(), [...legal].sort());
    }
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

test('new daily situations pin the comparison for each intended tile-shape tradeoff', () => {
  const contrasts = [
    [22, 'm2', 1, ['m5:4', 's3:4', 's6:2']],
    [23, 's2', 0, ['s1:3', 's7:1']],
    [24, 'm4', 0, ['m3:2', 'z5:2']],
    [25, 'p4', 0, []],
    [26, 'p8', 0, ['p6:3']],
    [27, 'z1_', 0, ['m3:1', 'm6:1']],
  ] as const;
  for (const [day, discard, shanten, tiles] of contrasts) {
    const answer = practiceAnswer(dailyDiscardPuzzle(december(day)).puzzle, discard)!;
    assert.ok(answer);
    assert.equal(answer.chosen.value.shanten, shanten);
    assert.deepEqual(answer.chosen.value.effectiveTiles.map(tile => `${tile.tile}:${tile.unseen}`), tiles);
    assert.equal(answer.isBest, day === 23);
  }
});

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

test('all eighteen daily results put compact feedback before the original question', () => {
  for (const [day] of ruleChecks) {
    const daily = createDailyPractice(december(day));
    const result = daily.render(0, daily.choices()[0]!);
    assert.ok(result.indexOf('mj-daily-comparison') < result.indexOf('mj-practice-visible'), `day ${day}`);
    assert.match(result, /<details class="mj-daily-all"><summary>查看所有弃牌对照<\/summary>[\s\S]*?<table>/);
    assert.ok(result.indexOf('mj-daily-difference') < result.indexOf('<details'), `day ${day}`);
    assert.match(result, /出题时的手牌/);
  }
});
