import assert from 'node:assert/strict';
import { Round, seats, type Move } from '../../../src/variants/mahjong/round';

function tiles(hand: string) {
  return (hand.match(/[mpsz]\d+/g) ?? []).flatMap(g => [...g.slice(1)].map(n => g.charAt(0) + n));
}

// Fixed positions follow Shan: the live wall draws from the tail and the four
// replacement tiles sit at the head. Fill all unspecified tiles without duplicates.
export function wall(hands: string[] = [], draws = '', seed = 219, dead: Record<number, string> = {}) {
  const pool: string[] = [];
  for (const suit of 'mpsz') for (let n = 1; n <= (suit === 'z' ? 7 : 9); n++) {
    pool.push(...Array<string>(4).fill(suit + n));
  }
  const layout = new Array<string>(136);
  function place(index: number, p: string) {
    const i = pool.indexOf(p);
    assert.ok(i >= 0 && !layout[index], 'invalid fixture tile ' + p);
    layout[index] = p;
    pool.splice(i, 1);
  }
  hands.forEach((h, seat) => tiles(h).forEach((p, i) => place(135 - seat * 13 - i, p)));
  tiles(draws).forEach((p, i) => place(83 - i, p));
  for (const [i, p] of Object.entries(dead)) place(+i, p);
  for (let i = 0; i < 136; i++) if (!layout[i]) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    layout[i] = pool.splice(Math.floor(seed / 2**32 * pool.length), 1)[0]!;
  }
  return layout;
}

export function fixtureWall() {
  return wall(['m12p12345s123z555'], 'z7m9p9m3', 219, {4:'p6', 9:'s9'});
}

export function fixtureSave(layout = fixtureWall()) {
  const round = new Round(layout);
  for (const [seat, tile] of ['z7', 'm9', 'p9', 'm3'].entries()) {
    round.step(seats.map(s => s === seat ? `discard:${tile}_` : 'pass'));
    const call: Move = seat === 3 ? 'call:m123-' : 'pass';
    round.step([call, 'pass', 'pass', 'pass']);
  }
  round.step(['discard:p1', 'pass', 'pass', 'pass']);
  return round.serialize();
}

export function southOneCheckpoint() {
  const layout = wall();
  const round = new Round(layout, 'south');
  let replaySteps = 0;
  for (let hand = 0; hand < 4; hand++) {
    while (!round.ended && replaySteps < 600) {
      const seat = round.board.lunban;
      round.step(seats.map(s => round.phase !== 'dapai' && s === seat
        ? `discard:${round.board.shoupai[s]!._zimo}_` : 'pass'));
      replaySteps++;
    }
    assert.ok(round.ended);
    round.advanceHand(layout);
  }
  assert.match(round.handLabel, /^南一局/);
  return {round, replaySteps};
}
