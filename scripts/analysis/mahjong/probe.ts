import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Round, eastOneRules } from '../../../src/variants/mahjong/round';
import { evaluateEfficiency } from '../../../src/variants/mahjong/efficiency';
import type { DecisionView, HandEvent, Move } from '../../../src/variants/mahjong/decision-view';
import { fixtureSave } from './fixture';

function engineHistory(view: DecisionView) {
  const history = [...view.history];
  // The game log records rinshan draw before opening dora. Players are notified
  // in the opposite order under our immediate-kan-dora rule.
  for (let i = 1; i < history.length; i++) {
    if ('kaigang' in history[i]! && 'gangzimo' in history[i - 1]!) {
      [history[i - 1], history[i]] = [history[i]!, history[i - 1]!];
    }
  }
  return history;
}

interface AiReply { dapai?: string; fulou?: string; gang?: string; hule?: string; daopai?: string }
interface AiPlayer {
  action(event: HandEvent | { kaiju: object }, callback: (reply?: AiReply) => void): void;
  select_dapai(info: unknown[]): string;
  select_fulou(discard: {l: number; p: string}, info: unknown[]): string | undefined;
}

function toMove(reply: AiReply, kind: DecisionView['kind']): Move {
  if (reply.dapai) return reply.dapai.endsWith('*') ? `riichi:${reply.dapai.slice(0, -1)}` : `discard:${reply.dapai}`;
  if (reply.fulou) return `call:${reply.fulou}`;
  if (reply.gang) return `kan:${reply.gang}`;
  if (reply.hule) return 'win';
  return reply.daopai && kind === 'draw' ? 'abort' : 'pass';
}

function koba(view: DecisionView, file: string) {
  const entry = resolve(file);
  const require = createRequire(import.meta.url);
  const aiVersion = JSON.parse(readFileSync(join(dirname(entry), '..', 'package.json'), 'utf8')).version;
  const coreEntry = createRequire(entry).resolve('@kobalab/majiang-core');
  const coreVersion = JSON.parse(readFileSync(join(dirname(coreEntry), '..', 'package.json'), 'utf8')).version;
  assert.deepEqual([aiVersion, coreVersion], ['1.3.0', '1.4.1'], 'Use the pinned npm packages');
  const Player: new () => AiPlayer = require(entry);
  const player = new Player();
  const history = engineHistory(view);
  const start = performance.now();
  let actualReply: AiReply = {};
  player.action({kaiju: {id: view.seat, rule: eastOneRules(), title: 'DKT fixture', player: ['E','S','W','N'], qijia: 0}}, () => {});
  for (const event of history) player.action(event, reply => { actualReply = reply ?? {} });
  const recommended = toMove(actualReply, view.kind);
  assert.ok(view.legal.includes(recommended), 'Illegal majiang-ai recommendation ' + recommended);
  const elapsedMs = performance.now() - start;
  const details: unknown[] = [];
  const last = history.at(-1)!;
  if ('dapai' in last && recommended !== 'win') player.select_fulou(last.dapai, details);
  if (recommended.startsWith('discard:') || recommended.startsWith('riichi:')) player.select_dapai(details);
  return {engine: '@kobalab/majiang-ai@' + aiVersion, coreVersion, recommended, elapsedMs,
    detailUnit: 'majiang-ai internal eval_shoupai (phase-dependent, sparse and deduped by tile)', details};
}

function mjaiTile(tile: string) {
  return tile.startsWith('z') ? ' ESWNPFC'[+tile[1]!]! : tile ? tile.charAt(1) + tile.charAt(0) : '?';
}

function coreTile(tile: string) {
  return tile.length === 1 ? 'z' + ' ESWNPFC'.indexOf(tile) : tile.charAt(1) + tile.charAt(0);
}

function mjaiEvents(view: DecisionView) {
  const events: Record<string, unknown>[] = [{type:'start_game', id:view.seat, names:['E','S','W','N'], kyoku_first:0, aka_flag:false}];
  let pendingRiichi: number | undefined;
  for (const event of engineHistory(view)) {
    if (pendingRiichi !== undefined) {
      events.push({type:'reach_accepted', actor:pendingRiichi});
      pendingRiichi = undefined;
    }
    if ('qipai' in event) {
      const q = event.qipai;
      const tehais = q.shoupai.map(hand => !hand ? Array<string>(13).fill('?') :
        (hand.match(/[mpsz]\d+/g) ?? []).flatMap(g => [...g.slice(1)].map(n => mjaiTile(g.charAt(0) + n))));
      events.push({type:'start_kyoku', bakaze:'E', kyoku:1, honba:q.changbang, kyotaku:q.lizhibang,
        oya:0, scores:q.defen, dora_marker:mjaiTile(q.baopai), tehais});
    }
    else if ('zimo' in event || 'gangzimo' in event) {
      const draw = 'zimo' in event ? event.zimo : event.gangzimo;
      events.push({type:'tsumo', actor:draw.l, pai:mjaiTile(draw.p)});
    }
    else if ('dapai' in event) {
      const {l,p} = event.dapai;
      if (p.endsWith('*')) { events.push({type:'reach', actor:l}); pendingRiichi = l }
      events.push({type:'dahai', actor:l, pai:mjaiTile(p), tsumogiri:p.includes('_')});
    }
    else if ('fulou' in event) {
      const {l,m} = event.fulou;
      const called = /\d[+=-]/.exec(m)![0];
      const target = (l + '_+=-'.indexOf(called.charAt(1))) % 4;
      const consumed = (m.match(/\d(?![+=-])/g) ?? []).map(n => mjaiTile(m.charAt(0) + n));
      events.push({type:consumed.length === 3 ? 'daiminkan' : m[1] === m[2] ? 'pon' : 'chi',
        actor:l, target, pai:mjaiTile(m.charAt(0) + called.charAt(0)), consumed});
    }
    else if ('gang' in event) {
      const {l,m} = event.gang;
      const pai = mjaiTile(m.charAt(0) + m.charAt(m.length - 1));
      if (/[+=-]/.test(m)) events.push({type:'kakan', actor:l, pai, consumed:[pai,pai,pai]});
      else events.push({type:'ankan', actor:l, consumed:[pai,pai,pai,pai]});
    }
    else if ('kaigang' in event) events.push({type:'dora', dora_marker:mjaiTile(event.kaigang.baopai)});
  }
  return events;
}

interface AkoAction { type: string; actor?: number; pai?: string; consumed?: string[]; tsumogiri?: boolean }
interface AkoCandidate { moves: AkoAction[]; review: {pt_exp_total?: number} }

function akoChoice(actions: AkoAction[], view: DecisionView): Move {
  const [action, followUp] = actions;
  assert.ok(action);
  if (action.type === 'none') return 'pass';
  assert.equal(view.seat, action.actor);
  if (action.type === 'hora') return 'win';
  if (action.type === 'ryukyoku') return 'abort';
  if (action.type === 'dahai' || action.type === 'reach') {
    const discard = action.type === 'reach' ? followUp : action;
    assert.ok(discard?.pai);
    return `${action.type === 'reach' ? 'riichi' : 'discard'}:${coreTile(discard.pai)}${discard.tsumogiri ? '_' : ''}`;
  }
  const called = action.pai ? coreTile(action.pai) : '';
  const consumed = action.consumed?.map(coreTile).map(p => p.charAt(1)).sort().join('');
  const meldPrefix = ['chi','pon','daiminkan'].includes(action.type) ? 'call:' : 'kan:';
  const result = view.legal.find(move => {
    if (!move.startsWith(meldPrefix)) return false;
    const meld = move.slice(meldPrefix.length);
    const digits = meld.match(/\d(?![+=-])/g)?.sort().join('');
    const marked = /\d(?=[+=-])/.exec(meld)?.[0];
    if (action.type === 'kakan') return meld.charAt(0) + meld.charAt(meld.length - 1) === called && /[+=-]\d/.test(meld);
    if (action.type === 'ankan') return !marked && digits === consumed && meld.charAt(0) === coreTile(action.consumed![0]!).charAt(0);
    return Boolean(marked) && digits === consumed && meld.charAt(0) + marked === called;
  });
  assert.ok(result, 'Unmapped akochan action ' + JSON.stringify(action));
  return result;
}

function akochan(view: DecisionView, file: string, tactics: string) {
  const entry = resolve(file);
  const input = mjaiEvents(view).map(event => JSON.stringify(event)).join('\n') + '\n';
  const start = performance.now();
  const run = spawnSync(entry, ['pipe_detailed', resolve(tactics), String(view.seat)], {
    cwd: dirname(entry), input, encoding:'utf8', windowsHide:true, timeout:15_000,
    env: {...process.env, OMP_NUM_THREADS:'1'},
  });
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const elapsedMs = performance.now() - start;
  const lines = run.stdout.trim().split(/\r?\n/).filter(line => line.trimStart().startsWith('['));
  assert.ok(lines.length, 'No akochan candidate output: ' + run.stdout + run.stderr);
  const details: AkoCandidate[] = JSON.parse(lines.at(-1)!);
  assert.ok(details.length, 'Empty akochan candidates');
  const candidates = details.map(row => {
    const move = akoChoice(row.moves, view);
    assert.ok(view.legal.includes(move), 'Illegal akochan candidate ' + move);
    return {move, ptExpTotal:row.review.pt_exp_total, sequence:row.moves};
  });
  return {engine:'akochan pipe_detailed', elapsedMs, recommended:candidates[0]!.move,
    detailUnit:'akochan configured match-rank utility', candidates};
}

const { values } = parseArgs({options:{ai:{type:'string'}, akochan:{type:'string'}, tactics:{type:'string'}, mjai:{type:'boolean'}}});
assert.ok(Boolean(values.akochan) === Boolean(values.tactics), '--akochan and --tactics must be supplied together');
assert.ok(!values.mjai || (!values.ai && !values.akochan), '--mjai emits redacted MJAI NDJSON for one branch only');
const records = Round.decisionsFromSave(fixtureSave(), 0)!;
if (values.mjai) {
  for (const event of mjaiEvents(records.find(record => record.before.kind === 'replyDiscard')!.before)) console.log(JSON.stringify(event));
} else {
  for (const {before, actual} of records) {
    const output = {
      seat:before.seat, index:before.index, kind:before.kind, actual, legal:before.legal,
      efficiency:evaluateEfficiency(before), majiangAi:values.ai && koba(before, values.ai),
      akochan:values.akochan && before.kind !== 'afterCall' ? akochan(before, values.akochan, values.tactics!) : undefined,
    };
    console.log(JSON.stringify(output));
  }
}
