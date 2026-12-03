import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Round, concealed, cpuMove, seats, type Move } from '../src/variants/mahjong/round';

function tiles(hand: string) {
  return (hand.match(/[mpsz]\d+/g) ?? []).flatMap(g => [...g.slice(1)].map(n => g[0] + n));
}

// Fixed positions follow Shan: the live wall draws from the tail and the four
// replacement tiles sit at the head. Fill all unspecified tiles without duplicates.
function wall(hands: string[] = [], draws = '', seed = 219, dead: Record<number, string> = {}) {
  const pool: string[] = [];
  for (const suit of 'mpsz') for (let n = 1; n <= (suit === 'z' ? 7 : 9); n++) {
    pool.push(...Array(4).fill(suit + n));
  }
  const layout = new Array<string>(136);
  function place(index: number, p: string) {
    const i = pool.indexOf(p);
    assert.ok(i >= 0 && !layout[index], 'invalid fixture tile ' + p);
    layout[index] = p;
    pool.splice(i, 1);
  }
  hands.forEach((h, seat) => tiles(h).forEach((p,i) => place(135 - seat * 13 - i, p)));
  tiles(draws).forEach((p,i) => place(83 - i,p));
  for (const [i,p] of Object.entries(dead)) place(+i,p);
  for (let i = 0; i < 136; i++) if (!layout[i]) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    layout[i] = pool.splice(Math.floor(seed / 2**32 * pool.length), 1)[0]!;
  }
  return layout;
}

function act(r: Round, options: Record<number, Move> = {}) {
  r.step(seats.map(s => options[s] ?? 'pass'));
}
function discardDrawn(r: Round) {
  act(r, { [r.board.lunban]: `discard:${r.board.shoupai[r.board.lunban]!._zimo}_` });
}
function resume(r: Round) {
  const restored = Round.restore(r.serialize());
  assert.ok(restored);
  assert.deepEqual(restored.scores, r.scores);
  assert.equal(restored.phase, r.phase);
  assert.deepEqual(seats.map(s => restored.moves(s)), seats.map(s => r.moves(s)));
  assert.deepEqual(restored.board.shoupai.map(h => h.toString()), r.board.shoupai.map(h => h.toString()));
  return restored;
}
const readyEast = 'm123456p789s34z55';

test('136 tiles, dead wall, hidden hands and untouched invalid moves', () => {
  const r = new Round(wall());
  assert.deepEqual(r.board.shoupai.map(h => concealed(h).length), [14,13,13,13]);
  assert.equal(r.board.shan.paishu, 69);
  assert.equal(r.board.shan.baopai.length, 1);
  assert.deepEqual(r.scores, [25000,25000,25000,25000]);
  const before = r.serialize();
  assert.throws(() => act(r));
  assert.equal(before, r.serialize());
  assert.deepEqual(r.moves(1), ['pass']);
});

test('pon preempts a legal upstream chi and forbids immediate swap discard', () => {
  const r = new Round(wall(['', 'm12', 'm33'], 'm3'));
  discardDrawn(r);
  assert.ok(r.moves(1).includes('call:m123-'));
  assert.ok(!r.moves(2).includes('call:m123-'));
  assert.ok(r.moves(2).includes('call:m333='));
  act(r, {1:'call:m123-', 2:'call:m333='});
  assert.equal(r.phase, 'fulou');
  assert.equal(r.board.lunban, 2);
  assert.ok(!r.moves(2).includes('discard:m3'));
  assert.equal(r.board.he[0]!._pai[0], 'm3_=');
  assert.deepEqual(r.board.shoupai[2]!._fulou, ['m333=']);
  assert.equal(r.board.shan.paishu, 69);
  resume(r);
});

test('chi forces a discard, excludes suji-kuikae, and changes seat order', () => {
  const r = new Round(wall(['', 'm12456'], 'm3'));
  discardDrawn(r);
  act(r,{1:'call:m3-45'});
  assert.equal(r.board.lunban, 1);
  assert.ok(!r.moves(1).includes('discard:m6'));
  act(r,{1:'discard:m1'});
  act(r);
  assert.equal(r.board.lunban, 2);
  assert.equal(r.board.shan.paishu, 68);
});

test('open kan takes the replacement draw, shortens the live wall, flips kan dora', () => {
  let r = new Round(wall(['','','z777'], 'z7', 219, {0:'p9',4:'s3',5:'z2'}));
  discardDrawn(r);
  act(r,{2:'call:z7777='});
  assert.equal(r.phase,'fulou');
  r = resume(r);
  act(r);
  assert.equal(r.phase, 'gangzimo');
  assert.equal(r.board.shoupai[2]!._zimo, 'p9');
  assert.equal(r.board.shan.paishu, 68);
  assert.deepEqual(r.board.shan.baopai, ['s3','z2']);
});

test('concealed kan offers no robbing window and replacement draw can win', () => {
  const r = new Round(wall(['m111p456s34567z66'], 'm1', 8, {0:'s8'}));
  assert.ok(r.moves(0).includes('kan:m1111'));
  act(r, {0:'kan:m1111'});
  assert.deepEqual(r.moves(1), ['pass']);
  act(r);
  assert.ok(r.moves(0).includes('win'));
  act(r, {0:'win'});
  assert.ok(r.result!.hule!.hupai.some(y => y.name === '嶺上開花'));
  assert.equal(r.scores.reduce((a,b)=>a+b), 100000);
});

test('after temporary furiten clears, robbing an added kan precedes its draw and dora', () => {
  let r = new Round(wall(['', 's44z3', 'm456p123s56z77744'], 's4m9p9s9s4', 42));
  discardDrawn(r);
  assert.ok(r.moves(2).includes('win'));
  act(r,{1:'call:s444-'});
  act(r,{1:'discard:z3'});
  assert.ok(r.furiten(2));
  act(r);
  for (let i=0; i<3; i++) { discardDrawn(r); act(r) }
  assert.equal(r.board.lunban, 1);
  act(r,{1:'kan:s444-4'});
  assert.ok(r.moves(2).includes('win'));
  r = resume(r);
  act(r,{2:'win'});
  assert.equal(r.result!.hule!.baojia, 1);
  assert.ok(r.result!.hule!.hupai.some(y => y.name === '槍槓'));
  assert.equal(r.board.shan.baopai.length, 1);
});

test('nine distinct terminals and honors permit the optional first-turn abort', () => {
  const r = new Round(wall(['m19p19s19z1234567'], 'm1'));
  assert.ok(r.moves(0).includes('abort') && r.moves(0).includes('win'));
  act(r,{0:'abort'});
  assert.equal(r.result!.pingju!.name,'九種九牌');
  assert.deepEqual(r.scores, [25000,25000,25000,25000]);
});

test('head bump resolves simultaneous ron, charges discarder only and scores yaku and fu', () => {
  const r = new Round(wall(['','m123p456s23z55566','m456p123s56z77744'], 's4', 219, {4:'z3'}));
  discardDrawn(r);
  assert.ok(r.moves(1).includes('win') && r.moves(2).includes('win'));
  act(r,{1:'win',2:'win'});
  const win = r.result!.hule!;
  assert.equal(win.l, 1);
  assert.equal(win.baojia, 0);
  assert.equal(win.fanshu, 1);
  assert.equal(win.fu, 40);
  assert.deepEqual(r.scores, [23700,26300,25000,25000]);
  resume(r);
});

test('a tenpai hand without yaku cannot ron even with dora', () => {
  const r = new Round(wall(['',readyEast], 's2', 9, {4:'m1'}));
  discardDrawn(r);
  assert.ok(!r.moves(1).includes('win'));
});

test('riichi deposit follows acceptance, tsumogiri lock and self-draw payout', () => {
  let r = new Round(wall([readyEast], 'z7m9p9s9s2'));
  assert.ok(r.moves(0).includes('riichi:z7_'));
  act(r,{0:'riichi:z7_'});
  assert.equal(r.pot, 0);
  act(r);
  assert.equal(r.pot, 1000);
  assert.equal(r.scores[0], 24000);
  for (let i=0; i<3; i++) { discardDrawn(r); act(r) }
  assert.equal(r.moves(0).filter(m => m.startsWith('discard:')).length, 1);
  assert.ok(r.moves(0).includes('win'));
  r = resume(r);
  act(r,{0:'win'});
  const win = r.result!.hule!;
  assert.equal(win.baojia, null);
  assert.ok(win.hupai.some(y => y.name === 'ダブル立直') && win.hupai.some(y => y.name === '一発'));
  assert.equal(win.fubaopai!.length, 1);
  assert.equal(r.pot, 0);
  assert.ok(r.scores.slice(1).every(s => s < 25000));
  assert.equal(r.scores.reduce((a,b)=>a+b), 100000);
});

test('ron on a riichi declaration cancels the 1000-point deposit', () => {
  const r = new Round(wall([readyEast,'m234p123s56z77744'], 's4', 87));
  act(r, {0:'riichi:s4_'});
  act(r, {1:'win'});
  assert.equal(r.pot, 0);
  assert.equal(r.scores[0], 25000 - r.result!.hule!.defen);
});

test('passed ron on riichi blocks the other wait and survives resume', () => {
  let r = new Round(wall([readyEast], 'z7s2s5p1s2'));
  act(r,{0:'riichi:z7_'});
  act(r);
  discardDrawn(r);
  assert.ok(r.moves(0).includes('win'));
  act(r);
  discardDrawn(r);
  assert.ok(!r.moves(0).includes('win'));
  assert.ok(r.furiten(0));
  r = resume(r);
  act(r); discardDrawn(r); act(r);
  assert.ok(r.moves(0).includes('win'), 'furiten does not forbid tsumo');
});

test('self-discard furiten covers both waits even when the second discard gives yaku', () => {
  const r = new Round(wall(['m123p456s23z55566'], 's1s4'));
  discardDrawn(r); act(r);
  discardDrawn(r);
  assert.ok(r.furiten(0));
  assert.ok(!r.moves(0).includes('win'));
});

test('exhaustive draw checks tenpai, splits 3000 and keeps riichi stick on table', () => {
  const r = new Round(wall([readyEast,'m13579p13579s159','m2468p2468s2468z1','m158p258s158z1234'], 'z7'));
  act(r,{0:'riichi:z7_'});
  while (!r.ended) {
    if (r.phase === 'dapai') {
      if (r.board.shan.paishu === 0) assert.ok(seats.every(s => !r.moves(s).some(m => m.startsWith('call:'))));
      act(r);
    } else discardDrawn(r);
  }
  assert.equal(r.result!.pingju!.name, '荒牌平局');
  assert.equal(r.board.shan.paishu, 0);
  assert.equal(r.board.he.reduce((n,h) => n + h._pai.length,0), 70);
  assert.deepEqual(r.scores, [27000,24000,24000,24000]);
  assert.equal(r.pot, 1000);
  resume(r);
});

test('rejects wrong version, impossible wall, illegal reply, and trailing moves after settlement', () => {
  const r = new Round(wall([readyEast], 's2'));
  act(r, {0:'win'});
  const data = JSON.parse(r.serialize());
  assert.equal(Round.restore('{'),null);
  assert.equal(Round.restore(JSON.stringify({...data, version:2})),null);
  assert.equal(Round.restore(JSON.stringify({...data, wall:Array(136).fill('z1')})),null);
  assert.equal(Round.restore(JSON.stringify({...data, turns:[['pass']]})),null);
  assert.equal(Round.restore(JSON.stringify({...data, turns:[...data.turns,...data.turns]})),null);
});

test('128 reproducible offline four-seat games terminate and conserve points', () => {
  const outcomes = new Set<string>();
  for (let seed=1; seed<=128; seed++) {
    const r = new Round(wall([], '', Math.imul(seed, 2654435761)));
    let count = 0;
    while (!r.ended && count++ < 210) r.step(seats.map(s => cpuMove(r,s)));
    assert.ok(r.ended, 'seed ' + seed);
    assert.equal(r.scores.reduce((a,b)=>a+b) + r.pot, 100000);
    outcomes.add(r.result!.hule?.baojia === null ? 'tsumo' : r.result!.hule ? 'ron' : 'draw');
  }
  assert.deepEqual([...outcomes].sort(), ['draw','ron','tsumo']);
});
