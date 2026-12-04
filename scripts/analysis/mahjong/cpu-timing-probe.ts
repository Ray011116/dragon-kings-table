import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { performance } from 'node:perf_hooks';
import { createDailyPractice, dailyDiscardPuzzle } from '../../../src/variants/mahjong/daily-practice';
import { practiceAnswer, practiceDiscards } from '../../../src/variants/mahjong/practice';
import { Round, cpuMove, seats } from '../../../src/variants/mahjong/round';
import { southOneCheckpoint, wall } from './fixture';

function timed<T>(samples: number[], run: () => T): T {
  const start = performance.now();
  const value = run();
  samples.push(performance.now() - start);
  return value;
}

function report(label: string, samples: number[]) {
  const ordered = [...samples].sort((a, b) => a - b);
  const quantile = (q: number) => ordered[Math.ceil(ordered.length * q) - 1]!.toFixed(3);
  console.log(`${label}: n=${samples.length}; first=${samples[0]!.toFixed(3)}, p50=${quantile(0.5)}, p95=${quantile(0.95)}, max=${quantile(1)} ms`);
}

const fingerprint = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);
const total = (round: Round) => round.scores.reduce((sum, score) => sum + score, round.pot);

console.log(`${process.platform} ${process.arch} | Node ${process.version} | ${cpus()[0]?.model}`);

const cpuChoices: number[] = [];
const passOnly: number[] = [];
const ruleSteps: number[] = [];
for (const seed of [1, 7, 19, 37]) {
  const round = new Round(wall([], '', Math.imul(seed, 2654435761)));
  let steps = 0, callMenus = 0, discardVariants = 0, duplicateFaces = 0;
  while (!round.ended && steps < 48) {
    // Use the same policy for East to make the input repeatable. Its choice is
    // outside the measured three-CPU batch, just as user input is in the table.
    const human = cpuMove(round, round.humanSeat);
    const cpuSeats = seats.filter(seat => seat !== round.humanSeat);
    const menus = cpuSeats.map(seat => round.moves(seat));
    for (const menu of menus) {
      if (menu.some(move => move.startsWith('call:'))) callMenus++;
      const prefix = menu.some(move => move.startsWith('riichi:')) ? 'riichi:' : 'discard:';
      const discards = menu.filter(move => move.startsWith(prefix));
      discardVariants += discards.length;
      duplicateFaces += discards.length - new Set(discards.map(move => move.slice(prefix.length, prefix.length + 2))).size;
    }
    const moves = timed(menus.some(menu => menu.length > 1) ? cpuChoices : passOnly,
      () => seats.map(seat => seat === round.humanSeat ? human : cpuMove(round, seat)));
    timed(ruleSteps, () => round.step(moves));
    steps++;
  }
  assert.equal(total(round), 100000);
  const raw = round.serialize();
  assert.equal(Round.restore(raw)?.serialize(), raw);
  console.log(`CPU seed=${seed}: steps=${steps}; call menus=${callMenus}; repeated discard faces=${duplicateFaces}/${discardVariants}; save=${fingerprint(raw)}`);
}
report('Three CPU seats, at least one choice', cpuChoices);
report('Three CPU seats, forced moves only', passOnly);
report('Round.step, including rule refresh', ruleSteps);

const {round:south, replaySteps} = southOneCheckpoint();
const raw = south.serialize();
const restores: number[] = [];
for (let i = 0; i < 5; i++) {
  const restored = timed(restores, () => Round.restore(raw));
  assert.equal(restored?.serialize(), raw);
}
console.log(`South One v2: replay steps=${replaySteps}; bytes=${Buffer.byteLength(raw)}; save=${fingerprint(raw)}`);
report('Round.restore, parsing and replay only', restores);

const evaluation: number[] = [];
const feedback: number[] = [];
for (const [day, discard] of [[11, 'p8'], [12, 'p5'], [20, 'm1']] as const) {
  const date = new Date(2026, 11, day, 12);
  const {puzzle} = dailyDiscardPuzzle(date);
  const daily = createDailyPractice(date);
  const legal = practiceDiscards(puzzle);
  for (let rep = 0; rep < 4; rep++) {
    const answer = timed(evaluation, () => practiceAnswer(puzzle, discard));
    assert.ok(answer);
    assert.match(timed(feedback, () => daily.render(0, discard)), /mj-daily-comparison/);
  }
  console.log(`Daily 12-${day} ${discard}: legal=${legal.length}; unique faces=${new Set(legal.map(tile => tile.slice(0, 2))).size}`);
}
report('Daily discard evaluation only', evaluation);
report('Daily answered HTML, including evaluation', feedback);
