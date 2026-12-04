import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Round, concealed, cpuMove, seats, type Move } from '../src/variants/mahjong/round';
import { evaluateEfficiency } from '../src/variants/mahjong/efficiency';
import { beginnerAnswer, beginnerHtml, beginnerRound } from '../src/variants/mahjong/beginner';
import { callPracticeHtml, callPracticeRound, callPracticeView } from '../src/variants/mahjong/call-practice';
import { practiceAnswer, practiceDiscards, practiceHtml, practicePuzzles } from '../src/variants/mahjong/practice';
import { Shoupai, xiangting } from '../src/variants/mahjong/vendor/core.js';
import { describeRecord, replayHtml } from '../src/variants/mahjong/replay';
import { resumeSummary } from '../src/variants/mahjong/table-view';
import { fixtureSave, fixtureWall, wall } from '../scripts/analysis/mahjong/fixture';

test('resume summary reads legacy scores and riichi deposit without changing the saved hand', () => {
  const round = new Round(wall(['m123456p123s34z55'], 'z7m9'));
  round.step(['riichi:z7_', 'pass', 'pass', 'pass']);
  round.step(['pass', 'pass', 'pass', 'pass']);
  const raw = round.serialize();
  const restored = Round.restore(raw)!;
  const summary = resumeSummary(restored);
  assert.match(summary, /东一局 · 0 本场/);
  assert.match(summary, /立直供托 1,000 点/);
  assert.match(summary, /东家 · 你<\/span><b>24,000/);
  assert.equal(restored.serialize(), raw);
});

test('resume summary restores the settled East Four and playable South One states of a half-game', () => {
  const layout = wall();
  const round = new Round(layout, 'south');
  for (let hand = 0; hand < 4; hand++) {
    if (hand) round.advanceHand(layout);
    while (!round.ended) {
      const seat = round.board.lunban;
      round.step(seats.map(s => round.phase !== 'dapai' && s === seat
        ? `discard:${round.board.shoupai[s]!._zimo}_` : 'pass'));
    }
  }
  const eastFour = resumeSummary(Round.restore(round.serialize())!);
  assert.match(eastFour, /东四局 · 3 本场/);
  assert.match(eastFour, /本局已结算，等待继续比赛/);
  assert.match(eastFour, /南家 · 你/);
  round.advanceHand(layout);
  const restored = Round.restore(round.serialize())!;
  assert.equal(restored.mode, 'south');
  const southOne = resumeSummary(restored);
  assert.match(southOne, /南风局（半庄）.*南一局 · 4 本场/s);
  assert.match(southOne, /对局进行中/);
  assert.match(southOne, /东家 · 你/);
});

test('beginner discard lesson applies both legal choices on different practice rounds', () => {
  const r = beginnerRound(0);
  assert.equal(concealed(r.board.shoupai[0]!).length, 14);
  const hand = beginnerAnswer(0,'discard:m1')!;
  const drawn = beginnerAnswer(0,'discard:z7_')!;
  assert.equal(hand.correct, false);
  assert.deepEqual(hand.after!.rivers[0], ['m1']);
  assert.match(hand.after!.ownHand, /z557$/);
  assert.equal(drawn.correct, true);
  assert.deepEqual(drawn.after!.rivers[0], ['z7_']);
  assert.equal(concealed(Shoupai.fromString(drawn.after!.ownHand)).length, 13);
  assert.deepEqual(r.board.he[0]!._pai, []);
});

test('beginner riichi lesson requires tenpai after discard and shows the accepted deposit', () => {
  const r = beginnerRound(1);
  assert.ok(r.moves(0).includes('discard:m1'));
  assert.deepEqual(r.moves(0).filter(m => m.startsWith('riichi:')), ['riichi:z7_']);
  assert.equal(beginnerAnswer(1,'riichi:m1')!.after, undefined);
  const riichi = beginnerAnswer(1,'riichi:z7_')!;
  assert.ok(riichi.correct);
  assert.equal(riichi.after!.deposit, 1000);
  assert.equal(riichi.after!.scores[0], 24000);
  assert.deepEqual(riichi.after!.rivers[0], ['z7_*']);
  assert.match(riichi.explanation, /二索、五索/);
});

test('beginner furiten lesson uses only the current own hand, the offered tile and public river', () => {
  const r = beginnerRound(2);
  assert.equal(r.lastTile, 's4');
  assert.ok(r.furiten(0));
  assert.deepEqual(r.moves(0), ['pass']);
  assert.deepEqual(r.tableView(0).rivers.slice(0,2), [['s1_'],['s4_']]);
  assert.equal(beginnerAnswer(2,'win')!.correct, false);
  assert.equal(beginnerAnswer(2,'pass')!.correct, true);
  const before = beginnerHtml(2);
  assert.doesNotMatch(before, /新手课程结果|所有听牌|仍可自摸/);
  assert.equal((before.match(/class="mj-tile mj-large/g) ?? []).length, 13);
  assert.equal(beginnerHtml(2,'discard:z1'), before);
  assert.match(beginnerHtml(2,'win'), /自己打过一索.*仍可自摸/);
});

test('call practice compares three real discard responses, with an open-hand pon', () => {
  for (const [index, expected] of [
    [['pass',0,8],['call:m12-3',1,35],['call:m2-34',1,15]],
    [['pass',0,8],['call:m123-',0,8],['call:m23-4',1,15],['call:m3-45',1,37]],
    [['pass',0,6],['call:z555+',0,6]],
  ].entries()) {
    const view = callPracticeView(index);
    assert.equal(view.kind, 'replyDiscard');
    assert.equal(view.melds[0]!.length, index === 2 ? 1 : 0);
    assert.deepEqual(view.history.filter(e => 'zimo' in e && e.zimo.l !== 0).map(e => 'zimo' in e && e.zimo.p),
      Array(index === 2 ? 4 : 3).fill(''));
    const rows = evaluateEfficiency(view).filter(row => row.kind === 'efficiency');
    assert.deepEqual(rows.map(row => [row.move,row.value.shanten,row.value.effectiveCopies]), expected);
    for (const row of rows) {
      if (row.move === 'pass') continue;
      const round = callPracticeRound(index);
      assert.ok(round.moves(0).includes(row.move));
      act(round, {0:row.move});
      assert.equal(round.phase, 'fulou');
      assert.deepEqual(new Set(row.followUps), new Set(round.moves(0).map(move => move.slice(8))));
    }
  }
  const tie = evaluateEfficiency(callPracticeView(1)).find(row => row.move === 'call:m123-');
  assert.ok(tie?.kind === 'efficiency');
  assert.deepEqual(tie.bestFollowUps, ['m6']);
  assert.ok(!tie.followUps!.includes('m3'), 'cannot discard the claimed tile');
  const edge = evaluateEfficiency(callPracticeView(0)).find(row => row.move === 'call:m2-34');
  assert.ok(edge?.kind === 'efficiency');
  assert.ok(!edge.followUps!.includes('m5'), 'cannot swap the opposite edge of chi');
});

test('call practice hides comparisons before an offered choice and explains tied answers equally', () => {
  const before = callPracticeHtml(1);
  assert.match(before, /北家打出三万/);
  assert.doesNotMatch(before, /何鸣牌效结果|合法后续弃牌|有效 8 张/);
  assert.equal(callPracticeHtml(1,'call:z555+'), before);
  for (const move of ['pass','call:m123-']) {
    assert.match(callPracticeHtml(1,move), /选中了并列首选/);
  }
  assert.match(callPracticeHtml(0,'call:m12-3'), /还有牌效更好的选项/);
  assert.match(callPracticeHtml(2,'call:z555+'), /合法后续弃牌/);
});

test('every original practice puzzle is a legal closed fourteen-tile turn and accepts every legal discard', () => {
  for (const puzzle of practicePuzzles) {
    const hand = Shoupai.fromString(puzzle.ownHand);
    const tiles = concealed(hand).map(p => p.slice(0, 2));
    assert.equal(tiles.length, 14);
    assert.equal(hand.menqian, true);
    assert.equal(hand.lizhi, false);
    assert.ok(xiangting(hand) >= 0);
    const seen = [...tiles, ...puzzle.rivers.flat(), puzzle.indicator];
    for (const tile of seen) {
      assert.match(tile, /^(?:[mps][1-9]|z[1-7])$/);
      assert.ok(seen.filter(p => p === tile).length <= 4);
    }
    const legal = practiceDiscards(puzzle);
    for (const move of legal) {
      const answer = practiceAnswer(puzzle, move)!;
      assert.equal(answer.chosen.value.shanten, xiangting(hand.clone().dapai(move)));
      assert.deepEqual(new Set(answer.rows.map(row => row.tile)), new Set(tiles));
      for (const row of answer.rows) {
        assert.ok(row.value.effectiveTiles.every(t => t.unseen === 4 - seen.filter(p => p === t.tile).length));
      }
    }
    assert.equal(practiceAnswer(puzzle, 's0'), null);
  }
});

test('practice uses the visible indicator and rivers, and rates tied candidates equally', () => {
  const first = practicePuzzles[0]!;
  const tsumogiri = practiceAnswer(first, 'p9_')!;
  assert.deepEqual(tsumogiri.chosen.value, {
    shanten:0, effectiveCopies:7, effectiveTiles:[{tile:'s2',unseen:3},{tile:'s5',unseen:4}],
  });
  assert.equal(practiceAnswer({...first, indicator:'z1'}, 'p9_')!.chosen.value.effectiveCopies, 8);
  const tie = practicePuzzles[1]!;
  for (const tile of ['m7','p4','p7']) {
    const answer = practiceAnswer(tie, tile)!;
    assert.equal(answer.isBest, true);
    assert.deepEqual(answer.best.map(row => row.tile), ['m7','p4','p7']);
    assert.equal(answer.chosen.value.effectiveCopies, 13);
    assert.equal(answer.chosen.value.effectiveTiles.find(t => t.tile === 's4')!.unseen, 3);
  }
  const duplicate = practicePuzzles[2]!;
  assert.deepEqual(practiceAnswer(duplicate, 'p6')!.chosen, practiceAnswer(duplicate, 'p6_')!.chosen);
});

test('practice markup reveals no analysis until after a legal selection', () => {
  const before = practiceHtml({index:1});
  assert.equal((before.match(/data-mj-practice="tile:/g) ?? []).length, 14);
  assert.doesNotMatch(before, /牌效结果|并列首选|向听|有效牌|重做本题/);
  assert.equal(practiceHtml({index:1,discard:'p9_'}), before);
  const after = practiceHtml({index:1,discard:'p4'});
  assert.match(after, /选中了并列首选/);
  assert.match(after, /你的选择/);
  assert.match(after, /有效 13 张/);
  assert.match(after, /四索 ×3/);
  assert.match(after, /重做本题/);
});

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

test('starting seat sets the dealer ID in all formats, and CPU draws first for non-East seats', () => {
  const layout = wall();
  for (const mode of ['east-one','east','south'] as const) {
    for (const initialSeat of seats) {
      const round = new Round(layout, mode, initialSeat);
      assert.equal(round.humanSeat, initialSeat);
      assert.equal(round.board.lunban, 0);
      assert.deepEqual(round.board.player_id, seats.map(wind => (wind + 4 - initialSeat) % 4));
      assert.ok(round.moves(0).some(move => move.startsWith('discard:')));
      const raw = round.serialize();
      const saved = JSON.parse(raw);
      assert.equal(saved.version, initialSeat ? 3 : mode === 'east-one' ? 1 : 2);
      assert.equal(saved.initialSeat, initialSeat || undefined);
      const restored = Round.restore(raw)!;
      assert.equal(restored.initialSeat, initialSeat);
      assert.equal(restored.serialize(), raw);
      if (!initialSeat) continue;
      assert.deepEqual(restored.moves(initialSeat), ['pass']);
      assert.equal(concealed(restored.board.shoupai[initialSeat]!).length, 13);
      restored.step(seats.map(seat => seat === initialSeat ? 'pass' : cpuMove(restored, seat)));
      assert.equal(restored.board.he[0]!._pai.length, 1);
      assert.equal(restored.humanDecisions, 0);
      const afterCpu = Round.restore(restored.serialize())!;
      assert.equal(afterCpu.initialSeat, initialSeat);
      assert.equal(Round.replayFromSave(afterCpu.serialize())!.last.playerSeat, initialSeat);
    }
  }
});

test('starting seat is retained in completed single-hand archives and player-perspective replay', () => {
  const round = new Round(wall(['',readyEast], 'z7s2'), 'east-one', 1);
  discardDrawn(round);
  act(round);
  assert.equal(round.board.lunban, 1);
  assert.ok(round.moves(1).includes('win'));
  act(round, {1:'win'});
  assert.equal(round.finished, true);
  const raw = round.serialize();
  const restored = Round.restore(raw)!;
  assert.equal(restored.serialize(), raw);
  assert.equal(restored.settlement!.playerSeat, 1);
  assert.equal(restored.result!.hule!.l, 1);
  assert.equal(describeRecord(raw).finished, true);
  const replay = Round.replayFromSave(raw)!;
  assert.equal(replay.decisions.at(-1)!.before.seat, 1);
  assert.equal(replay.decisions.at(-1)!.actual, 'win');
  assert.match(replayHtml(replay, {index:0, revealed:false}), /南家视角/);
  assert.match(replayHtml(replay, {index:replay.decisions.length, revealed:false}), /南家 · 你/);
  assert.equal(Round.restore(JSON.stringify({...JSON.parse(raw), finished:false})), null);
});

test('starting seat snapshot validates the version, seat value, and single-hand boundary', () => {
  const single = JSON.parse(new Round(wall(), 'east-one', 3).serialize());
  for (const initialSeat of [undefined, -1, 0, 4, 1.5, '1', null]) {
    assert.equal(Round.restore(JSON.stringify({...single, initialSeat})), null);
  }
  assert.equal(Round.restore(JSON.stringify({...single, hands:[...single.hands, ...single.hands]})), null);
  assert.equal(Round.restore(JSON.stringify({...single, finished:true})), null);
  assert.equal(Round.restore(JSON.stringify({...single, version:4})), null);
  for (const mode of ['east-one','south'] as const) {
    const old = new Round(wall(), mode).serialize();
    assert.equal(Round.restore(old)?.humanSeat, 0);
    assert.equal(Round.restore(JSON.stringify({...JSON.parse(old), initialSeat:3})), null);
  }
});

test('starting seat stays put when the CPU dealer retains East', () => {
  const round = new Round(wall([readyEast], 's2'), 'east', 2);
  assert.ok(round.moves(0).includes('win'));
  act(round, {0:'win'});
  round.advanceHand(wall());
  const restored = resume(round);
  assert.equal(restored.board.lunban, 0);
  assert.equal(restored.humanSeat, 2);
  assert.equal(restored.handLabel, '东一局 · 1 本场');
  assert.equal(restored.initialSeat, 2);
});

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

function exhaustHand(r: Round) {
  while (!r.ended) {
    if (r.phase === 'dapai') act(r);
    else discardDrawn(r);
  }
}

test('starting seat rotates from West across East Four and South One and survives final settlement', () => {
  const layout = wall();
  let round = new Round(layout, 'south', 2);
  for (let hand = 0; hand < 8; hand++) {
    const seat = (2 - hand + 8) % 4;
    assert.equal(round.initialSeat, 2);
    assert.equal(round.humanSeat, seat);
    assert.equal(round.board.player_id[seat], 0);
    assert.match(round.handLabel, new RegExp('^' + (hand < 4 ? '东' : '南') + '一二三四'[hand % 4] + '局'));
    exhaustHand(round);
    assert.equal(round.scores.reduce((sum, score) => sum + score, round.pot), 100000);
    round = resume(round);
    assert.equal(round.settlement?.playerSeat, seat);
    round.advanceHand(layout);
  }
  assert.equal(round.finished, true);
  const reopened = resume(round);
  assert.equal(reopened.initialSeat, 2);
  assert.deepEqual(reopened.ranking, round.ranking);
  const replay = Round.replayFromSave(round.serialize())!;
  assert.equal(replay.decisions.find(({before}) => before.handLabel?.startsWith('南一局'))?.before.seat, 2);
});

test('east and south matches rotate the human seat across hands and stop at their scheduled wind', () => {
  const layout = wall();
  for (const [mode, hands] of [['east', 4], ['south', 8]] as const) {
    let r = new Round(layout, mode);
    for (let hand = 0; hand < hands; hand++) {
      assert.match(r.handLabel, new RegExp('^' + (hand < 4 ? '东' : '南') + '一二三四'[hand % 4] + '局'));
      assert.equal(r.humanSeat, (4 - hand % 4) % 4);
      if (hand) assert.equal(r.tableView(r.humanSeat).playerSeat, r.humanSeat);
      exhaustHand(r);
      assert.equal(r.finished, false);
      assert.equal(r.scores.reduce((a, b) => a + b) + r.pot, 100000);
      r = resume(r);
      r.advanceHand(layout);
    }
    assert.equal(r.finished, true);
    assert.equal(r.ranking?.reduce((sum, row) => sum + row.score, 0), 100000);
    assert.deepEqual(resume(r).ranking, r.ranking);
    const replay = Round.replayFromSave(r.serialize())!;
    assert.equal(replay.decisions.find(d => d.before.handLabel?.startsWith('东二局'))?.before.seat, 3);
    assert.equal(replay.decisions.length, r.humanDecisions);
    assert.equal(describeRecord(r.serialize()).finished, true);
    assert.match(replayHtml(replay, {index:replay.decisions.length, revealed:false}), /终场排名/);
  }
});

test('dealer win and exhaustive tenpai retain the dealer, honba and any unclaimed riichi deposit', () => {
  const drawWall = wall([readyEast,'m13579p13579s159','m2468p2468s2468z1','m158p258s158z1234'], 'z7');
  let r = new Round(wall([readyEast], 's2'), 'south');
  act(r, {0:'win'});
  r.advanceHand(drawWall);
  assert.equal(r.handLabel, '东一局 · 1 本场');
  assert.equal(r.humanSeat, 0);
  assert.ok(r.scores[0]! > 25000);
  act(r, {0:'riichi:z7_'});
  exhaustHand(r);
  assert.equal(r.pot, 1000);
  const before = r.scores;
  r = resume(r);
  r.advanceHand(wall());
  assert.equal(r.handLabel, '东一局 · 2 本场');
  assert.deepEqual(r.scores, before);
  assert.equal(r.pot, 1000);
  const invalid = JSON.parse(r.serialize());
  invalid.finished = true;
  assert.equal(Round.restore(JSON.stringify(invalid)), null);
  invalid.finished = false;
  invalid.hands[0].turns = [];
  assert.equal(Round.restore(JSON.stringify(invalid)), null);
});

test('decision history contains only past events and the chosen seat’s private draws', () => {
  const save = fixtureSave();
  const records = Round.decisionsFromSave(save, 0)!;
  const [draw, call, afterCall] = records;
  assert.deepEqual(records.map(({before,actual}) => [before.index,before.kind,actual]), [
    [0,'draw','discard:z7_'], [7,'replyDiscard','call:m123-'], [8,'afterCall','discard:p1'],
  ]);
  assert.deepEqual(draw!.before.history, [
    {qipai:{zhuangfeng:0,jushu:0,changbang:0,lizhibang:0,defen:[25000,25000,25000,25000],
      baopai:'p6',shoupai:['m12p12345s123z555','','','']}},
    {zimo:{l:0,p:'z7'}},
  ]);
  assert.deepEqual(call!.before.history.filter(e => 'zimo' in e).slice(1), [
    {zimo:{l:1,p:''}}, {zimo:{l:2,p:''}}, {zimo:{l:3,p:''}},
  ]);
  assert.deepEqual(call!.before.history.at(-1), {dapai:{l:3,p:'m3_'}});
  assert.deepEqual(call!.before.legal, ['pass','call:m123-']);
  assert.equal(call!.before.melds[0]!.length, 0);
  assert.deepEqual(afterCall!.before.history.at(-1), {fulou:{l:0,m:'m123-'}});
  assert.equal('actual' in draw!.before, false);
  assert.equal('wall' in draw!.before, false);
  assert.equal('turns' in draw!.before, false);

  const differentAction = new Round(fixtureWall());
  act(differentAction, {0:'discard:m1'});
  const alternate = Round.decisionsFromSave(differentAction.serialize(), 0)![0]!;
  assert.deepEqual(alternate.before, draw!.before);
  assert.notEqual(alternate.actual, draw!.actual);
  const data = JSON.parse(save);
  assert.equal(Round.decisionsFromSave(JSON.stringify({...data, turns:[...data.turns,['win','pass','pass','pass']]}), 0), null);
});

test('opponent hands, unseen dead wall and future live draws cannot change observations or evaluations', () => {
  const layout = fixtureWall();
  const altered = [...layout];
  const swap = (i: number, j: number) => {
    assert.notEqual(altered[i], altered[j], 'fixture must actually change a hidden tile');
    [altered[i], altered[j]] = [altered[j]!, altered[i]!];
  };
  swap(9, 79);    // Ura indicator versus next live draw
  swap(115, 78);  // South hand versus future live wall
  swap(103, 77);  // West hand versus future live wall
  swap(88, 0);    // North hand versus replacement draw
  const original = Round.decisionsFromSave(fixtureSave(layout), 0)!;
  const changed = Round.decisionsFromSave(fixtureSave(altered), 0)!;
  assert.deepEqual(changed, original);
  const evaluate = (records: typeof original) => records.map(({before}) => evaluateEfficiency(before));
  assert.deepEqual(evaluate(changed), evaluate(original));
  const southDeal = Round.restore(fixtureSave())!.board.shoupai[1]!.toString();
  assert.notEqual(Round.restore(fixtureSave(altered))!.board.shoupai[1]!.toString(), southDeal);
});

test('efficiency counts public indicators and the offered tile, and simulates legal chi follow-ups', () => {
  const [draw, call, afterCall] = Round.decisionsFromSave(fixtureSave(), 0)!;
  const read = (view: typeof draw, move: Move) => {
    const row = evaluateEfficiency(view!.before).find(candidate => candidate.move === move);
    assert.ok(row?.kind === 'efficiency');
    return row;
  };
  const opening = read(draw,'discard:z7_').value;
  assert.equal(opening.shanten, 1);
  assert.equal(opening.effectiveCopies, 28);
  assert.deepEqual(opening.effectiveTiles.find(item => item.tile === 'p6'), {tile:'p6',unseen:3});
  const pass = read(call,'pass').value;
  assert.equal(pass.effectiveCopies, 27);
  assert.deepEqual(pass.effectiveTiles.find(item => item.tile === 'm3'), {tile:'m3',unseen:3});
  const chi = read(call,'call:m123-');
  assert.equal(chi.value.shanten, 0);
  assert.equal(chi.value.effectiveCopies, 6);
  assert.deepEqual(chi.bestFollowUps, ['p1','p5','z5']);
  assert.deepEqual(read(afterCall,'discard:p1').value, chi.value);
});

test('a tile moved from a river into a meld is visible only once', () => {
  const layout = wall(['m1245p123s123z555'], 'z7m9p9m3', 219, {4:'p6'});
  const afterCall = Round.decisionsFromSave(fixtureSave(layout), 0)!.at(-1)!.before;
  assert.deepEqual(afterCall.rivers[3], ['m3_-']);
  assert.deepEqual(afterCall.melds[0], ['m123-']);
  const candidate = evaluateEfficiency(afterCall).find(c => c.move === 'discard:z5');
  assert.ok(candidate?.kind === 'efficiency');
  assert.deepEqual(candidate.value.effectiveTiles, [{tile:'m3',unseen:3},{tile:'m6',unseen:4}]);
});

test('kan evaluation leaves replacement tile unknown and hides an opponent’s replacement draw', () => {
  const r = new Round(wall(['','','z777'], 'z7', 219, {0:'p9',4:'s3',5:'z2'}));
  discardDrawn(r);
  assert.deepEqual(evaluateEfficiency(r.decisionView(2)!).find(c => c.move === 'call:z7777='), {
    move:'call:z7777=', kind:'replacementDraw',
  });
  act(r,{2:'call:z7777='});
  act(r);
  assert.deepEqual(r.decisionView(2)!.history.at(-2), {gangzimo:{l:2,p:'p9'}});
  discardDrawn(r);
  act(r);
  discardDrawn(r);
  act(r);
  const history = r.decisionView(0)!.history;
  assert.deepEqual(history.find(e => 'gangzimo' in e), {gangzimo:{l:2,p:''}});
  assert.ok(history.some(e => 'kaigang' in e && e.kaigang.baopai === 'z2'));
});

test('replay and archive accept old saves and count submitted East decisions', () => {
  const raw = fixtureSave();
  assert.deepEqual(describeRecord(raw), {title:'东一局', moves:3, result:'未结算', finished:false});
  const replay = Round.replayFromSave(raw)!;
  assert.equal(replay.decisions.length, 3);
  assert.deepEqual(replay.decisions.map(d => d.before.kind), ['draw','replyDiscard','afterCall']);
  assert.deepEqual(replay.decisions[0]!.before.rivers[0], []);
  assert.deepEqual(replay.decisions[0]!.after.rivers[0], ['z7_']);
  assert.deepEqual(replay.decisions[1]!.before.rivers[3], ['m3_']);
  assert.deepEqual(replay.decisions[1]!.after.rivers[3], ['m3_-']);
  assert.deepEqual(replay.decisions[1]!.after.melds[0], ['m123-']);
  assert.equal(Round.restore(raw)!.serialize(), raw);
  assert.throws(() => describeRecord(raw.replace('"version":1','"version":9')), /无效/);
  const opened = new Round(fixtureWall()).serialize();
  assert.equal(describeRecord(opened).moves, 0);
  assert.match(replayHtml(Round.replayFromSave(opened)!, {index:0,revealed:false}), /存档停在这里/);
});

test('the replay markup reveals actual actions only in that decision’s after view', () => {
  const replay = Round.replayFromSave(fixtureSave())!;
  const before = replayHtml(replay, {index:1,revealed:false});
  assert.match(before, /决策前/);
  assert.match(before, /北家打出三万/);
  assert.match(before, /听牌 · 有效 6 张/);
  assert.doesNotMatch(before, /mj-replay-selected|aria-label="本步实走"|mj-taken|class="mj-meld"/);
  const after = replayHtml(replay, {index:1,revealed:true});
  assert.match(after, /实走 · 吃 一万 二万 三万/);
  assert.match(after, /mj-replay-selected|mj-taken|class="mj-meld"/);
  assert.doesNotMatch(after, /实走 · 打出 一筒/);
  const next = replayHtml(replay, {index:2,revealed:false});
  assert.match(next, /鸣牌后/);
  assert.doesNotMatch(next, /mj-replay-selected|aria-label="本步实走"/);
});

test('a passed call cannot reveal the next East draw until its own decision', () => {
  const layout = wall(['m12p12345s123z555'], 'z7m9p9m3z6', 219, {4:'p6'});
  const round = new Round(layout);
  for (let i=0; i<4; i++) { discardDrawn(round); act(round) }
  const pending = Round.replayFromSave(round.serialize())!;
  assert.equal(pending.decisions.length, 2);
  assert.match(pending.pending!.ownHand, /z6$/);
  discardDrawn(round);
  const replay = Round.replayFromSave(round.serialize())!;
  const pass = replay.decisions[1]!;
  assert.equal(pass.actual, 'pass');
  assert.equal(pass.nextDrawHidden, true);
  assert.deepEqual(pass.events, [{zimo:{l:0,p:''}}]);
  assert.doesNotMatch(pass.after.ownHand, /z6$/);
  const after = replayHtml(replay, {index:1,revealed:true});
  assert.match(after, /牌面隐藏/);
  assert.doesNotMatch(after, /title="发（摸牌）"/);
  assert.match(replayHtml(replay, {index:2,revealed:false}), /title="发（摸牌）"/);
});

test('replay records a declined-by-priority call as the player’s response and shows the actual caller', () => {
  const r = new Round(wall(['m12p12345s123z555','m33'], 'z7m9p9m3'));
  for (let i=0; i<3; i++) { discardDrawn(r); act(r) }
  discardDrawn(r);
  act(r, {0:'call:m123-',1:'call:m333='});
  const replay = Round.replayFromSave(r.serialize())!;
  const step = replay.decisions[1]!;
  assert.equal(step.actual,'call:m123-');
  assert.deepEqual(step.after.melds[0], []);
  assert.deepEqual(step.events, [{fulou:{l:1,m:'m333='}}]);
  assert.match(replayHtml(replay,{index:1,revealed:true}), /本次鸣牌未生效。.*南家碰 三万 三万 三万/);
});

test('terminal score, revealed hand and ura are gated on the settlement frame', () => {
  const r = new Round(wall([readyEast], 'z7m9p9s9s2', 219, {9:'z7'}));
  act(r, {0:'riichi:z7_'});
  act(r);
  for (let i=0; i<3; i++) { discardDrawn(r); act(r) }
  act(r, {0:'win'});
  const raw = r.serialize();
  assert.deepEqual(describeRecord(raw), {title:'东一局', moves:2, result:'东家自摸', finished:true});
  const replay = Round.replayFromSave(raw)!;
  const win = replay.decisions[1]!;
  assert.deepEqual(win.after.scores, [24000,25000,25000,25000]);
  assert.equal(win.after.deposit, 1000);
  assert.notDeepEqual(replay.last.scores, win.after.scores);
  const actual = replayHtml(replay, {index:1,revealed:true});
  assert.match(actual, /实走 · 自摸/);
  assert.match(actual, /本步进入结算/);
  assert.doesNotMatch(actual, /里宝指示牌|mj-balances|class="mj-reveal"/);
  const settled = replayHtml(replay, {index:2,revealed:false});
  assert.match(settled, /东家自摸/);
  assert.match(settled, /里宝指示牌/);
  assert.match(settled, /mj-balances/);
});
