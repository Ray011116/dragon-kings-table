import { Game, Shan, rule, xiangting, tingpai, type Hand, type Reply, type LogEvent, type Win, type Draw } from './vendor/core.js';
import { decisionRules, type DecisionRecord, type DecisionView, type HandEvent, type Move, type ReplayDecision, type Seat, type SeatBoard } from './decision-view';
export type { Move } from './decision-view';

export const seats = [0, 1, 2, 3] as const;
export const eastOneRules = () => rule({
  '場数': 0, '赤牌': { m: 0, p: 0, s: 0 }, '最大同時和了数': 1,
  'リーチ後暗槓許可レベル': 1, 'カンドラ後乗せ': false,
});

type Save = { version: 1; wall: string[]; turns: Move[][] };

export interface Settlement {
  readonly result: {hule?: Win; pingju?: Draw};
  readonly scores: readonly number[];
  readonly deposit: number;
}

function playerHistory(log: readonly LogEvent[], seat: Seat, revealOwnDraw = true): HandEvent[] {
  const history: HandEvent[] = [];
  for (const event of log) {
    if ('qipai' in event) {
      const q = event.qipai;
      history.push({qipai: {
        zhuangfeng: q.zhuangfeng, jushu: q.jushu, changbang: q.changbang, lizhibang: q.lizhibang,
        defen: [...q.defen], baopai: q.baopai, shoupai: seats.map(s => s === seat ? q.shoupai[s]! : ''),
      }});
    }
    else if ('zimo' in event) history.push({zimo: {l: event.zimo.l, p: revealOwnDraw && event.zimo.l === seat ? event.zimo.p : ''}});
    else if ('gangzimo' in event) history.push({gangzimo: {l: event.gangzimo.l, p: revealOwnDraw && event.gangzimo.l === seat ? event.gangzimo.p : ''}});
    else if ('dapai' in event) history.push({dapai: {l: event.dapai.l, p: event.dapai.p}});
    else if ('fulou' in event) history.push({fulou: {l: event.fulou.l, m: event.fulou.m}});
    else if ('gang' in event) history.push({gang: {l: event.gang.l, m: event.gang.m}});
    else if ('kaigang' in event) history.push({kaigang: {baopai: event.kaigang.baopai}});
  }
  return history;
}

function validWall(wall: unknown): wall is string[] {
  if (!Array.isArray(wall) || wall.length !== 136) return false;
  const counts = new Map<string, number>();
  for (const tile of wall) {
    if (typeof tile !== 'string' || !/^(?:[mps][1-9]|z[1-7])$/.test(tile)) return false;
    counts.set(tile, (counts.get(tile) ?? 0) + 1);
  }
  return counts.size === 34 && [...counts.values()].every(n => n === 4);
}

function reply(move: Move): Reply {
  if (move === 'win') return { hule: true };
  if (move === 'abort') return { daopai: true };
  if (move === 'pass') return {};
  const value = move.slice(move.indexOf(':') + 1);
  if (move.startsWith('call:')) return { fulou: value };
  if (move.startsWith('kan:')) return { gang: value };
  return { dapai: move.startsWith('riichi:') ? value + '*' : value };
}

export function concealed(hand: Hand): string[] {
  const tiles: string[] = [];
  for (const suit of ['m', 'p', 's', 'z']) {
    const counts = hand._bingpai[suit]!;
    for (let rank = 1; rank < counts.length; rank++) {
      const tile = suit + rank;
      const count = counts[rank]! - Number(hand._zimo === tile);
      for (let i = 0; i < count; i++) tiles.push(tile);
    }
  }
  if (hand._zimo?.length === 2) tiles.push(hand._zimo + '_');
  return tiles;
}

// The engine's synchronous interface advances exactly one decision boundary with next().
// Stop on the first result, before the upstream match logic can deal another hand.
export class Round {
  private readonly engine: Game;
  private readonly save: Save;
  private options: Move[][] = [];
  private eastDecisionCount = 0;

  constructor(initialWall?: string[]) {
    const tableRules = eastOneRules();
    const wall = new Shan(tableRules);
    if (initialWall !== undefined) {
      if (!validWall(initialWall)) throw new Error('无效的牌山');
      wall._pai = initialWall.slice();
      wall._baopai = [initialWall[4]!];
      wall._fubaopai = [initialWall[9]!];
    }
    this.save = { version: 1, wall: wall._pai.slice(), turns: [] };
    this.engine = new Game(seats.map(() => ({ action() {} })), null, tableRules, '东一局');
    this.engine._sync = true;
    this.engine.kaiju(0);
    this.engine.qipai(wall);
    this.engine.reply_qipai();
    this.refresh();
  }

  get board() { return this.engine.model }
  get phase() { return this.engine._status }
  get ended() { return this.phase === 'hule' || this.phase === 'pingju' }
  get lastTile() { return this.engine._dapai?.slice(0, 2) }
  get kan() { return this.engine._gang }
  get eastDecisions() { return this.eastDecisionCount }
  get result() {
    const event = this.ended ? this.engine._paipu.log[0]!.at(-1) : undefined;
    if (event && 'hule' in event) return {hule: event.hule};
    if (event && 'pingju' in event) return {pingju: event.pingju};
    return undefined;
  }
  get pot() { return this.result?.hule ? 0 : this.board.lizhibang * 1000 }
  get scores() {
    const delta = this.result?.hule?.fenpei ?? this.result?.pingju?.fenpei;
    return this.board.defen.map((score, seat) => score + (delta?.[seat] ?? 0));
  }
  get settlement(): Settlement | undefined {
    const result = this.result;
    if (result) return {result, scores: this.scores, deposit: this.pot};
  }
  furiten(seat: number) { return !this.engine._neng_rong[seat] }
  moves(seat: number): readonly Move[] { return this.options[seat] ?? [] }
  serialize() { return JSON.stringify(this.save) }

  tableView(seat: Seat, stage: 'current' | 'beforeSettlement' = 'current', hideDraw = false): SeatBoard {
    const hand = this.board.shoupai[seat]!;
    const ownHand = hideDraw ? hand.clone().dapai(hand._zimo!).toString() : hand.toString();
    return {
      liveTiles: this.board.shan.paishu,
      scores: stage === 'current' ? this.scores : [...this.board.defen],
      deposit: stage === 'current' ? this.pot : this.board.lizhibang * 1000,
      ownHand, doraIndicators: [...this.board.shan.baopai],
      rivers: this.board.he.map(h => [...h._pai]), melds: this.board.shoupai.map(h => [...h._fulou]),
    };
  }

  private hasDecision(seat: Seat) {
    const moves = this.moves(seat);
    return moves.length > 0 && !(moves.length === 1 && moves[0] === 'pass');
  }

  decisionView(seat: Seat): DecisionView | null {
    if (!this.hasDecision(seat)) return null;
    const kind = this.phase === 'dapai' ? 'replyDiscard' : this.phase === 'gang' ? 'replyKan' :
      this.phase === 'fulou' ? 'afterCall' : 'draw';
    return {
      ...this.tableView(seat),
      version: 1, rules: decisionRules, index: this.save.turns.length, seat, kind,
      history: playerHistory(this.engine._paipu.log[0]!, seat), legal: [...this.moves(seat)],
    };
  }

  private refresh() {
    this.options = seats.map(seat => this.legal(seat));
  }

  private legal(seat: number): Move[] {
    if (this.ended) return [];
    const ownTurn = this.board.lunban === seat;
    const game = this.engine;
    if (this.phase === 'dapai' || this.phase === 'gang') {
      const moves: Move[] = ['pass'];
      if (ownTurn || (this.phase === 'gang' && !/[+=-]/.test(this.kan!))) return moves;
      if (game.allow_hule(seat)) moves.push('win');
      if (this.phase === 'dapai') {
        for (const meld of [...game.get_chi_mianzi(seat), ...game.get_peng_mianzi(seat), ...game.get_gang_mianzi(seat)]) {
          moves.push(`call:${meld}`);
        }
      }
      return moves;
    }
    if (!ownTurn || (this.phase === 'fulou' && this.kan)) return ['pass'];
    const moves = game.get_dapai().map<Move>(p => `discard:${p}`);
    if (this.phase !== 'fulou') {
      if (game.allow_hule()) moves.push('win');
      if (game.allow_pingju()) moves.push('abort');
      for (const p of game.allow_lizhi() || []) moves.push(`riichi:${p}`);
      for (const m of game.get_gang_mianzi()) moves.push(`kan:${m}`);
    }
    return moves;
  }

  step(moves: readonly Move[]) {
    if (this.ended || moves.length !== 4 || !seats.every(s => this.moves(s).includes(moves[s]!))) {
      throw new Error('无效的对局操作');
    }
    if (this.hasDecision(0)) this.eastDecisionCount++;
    for (const s of seats) this.engine.reply(s, reply(moves[s]!));
    this.engine.next();
    this.save.turns.push([...moves]);
    this.refresh();
  }

  static restore(value: string): Round | null {
    return Round.playSaved(value);
  }

  static decisionsFromSave(value: string, seat: Seat): DecisionRecord[] | null {
    const records: DecisionRecord[] = [];
    const round = Round.playSaved(value, (before, moves) => {
      const view = before.decisionView(seat);
      if (view) records.push({before: view, actual: moves[seat]!});
    });
    return round ? records : null;
  }

  static replayFromSave(value: string) {
    const decisions: ReplayDecision[] = [];
    const round = Round.playSaved(value, (round, moves) => {
      const before = round.decisionView(0);
      if (!before) return;
      const actual = moves[0]!;
      const eventIndex = round.engine._paipu.log[0]!.length;
      return () => {
        const events = playerHistory(round.engine._paipu.log[0]!.slice(eventIndex), 0, false);
        const nextDrawHidden = events.some(e => ('zimo' in e && e.zimo.l === 0) || ('gangzimo' in e && e.gangzimo.l === 0));
        decisions.push({before, actual, events, nextDrawHidden, settles: round.ended,
          after: round.tableView(0, 'beforeSettlement', nextDrawHidden)});
      };
    });
    if (!round) return null;
    return {decisions, last: round.tableView(0), pending: round.decisionView(0), settlement: round.settlement};
  }

  private static playSaved(value: string, observe?: (round: Round, moves: Move[]) => void | (() => void)): Round | null {
    if (value.length > 32_768) return null;
    try {
      const data = JSON.parse(value);
      if (data?.version !== 1 || !validWall(data.wall) || !Array.isArray(data.turns) || data.turns.length > 256) return null;
      const round = new Round(data.wall);
      for (const turn of data.turns) {
        if (!Array.isArray(turn)) return null;
        const after = observe?.(round, turn);
        round.step(turn);
        after?.();
      }
      return round;
    } catch { return null }
  }
}

// Evaluate only this seat's tiles. Prefer fewer shanten, then retain connected
// tiles, pairs, value winds and dora when several discards give equal shanten.
function discardCost(hand: Hand, tile: string, seat: number, dora: string[]) {
  const rank = Number(tile[1]);
  const counts = hand._bingpai[tile[0]!]!;
  let keep = counts[rank]! * 4 + dora.filter(p => p === tile.slice(0, 2)).length * 6;
  if (tile[0] === 'z') keep += Number(rank === 1 || rank === seat + 1 || rank >= 5);
  else {
    keep += (counts[rank - 1] ?? 0) * 2 + (counts[rank + 1] ?? 0) * 2;
    keep += (counts[rank - 2] ?? 0) + (counts[rank + 2] ?? 0) + (5 - Math.abs(5 - rank)) * 0.1;
  }
  return xiangting(hand.clone().dapai(tile)) * 100 + keep;
}

function callHasYakuPlan(hand: Hand, seat: number) {
  const valueTiles = new Set(['z1', 'z' + (seat + 1), 'z5', 'z6', 'z7']);
  if (hand._fulou.some(m => valueTiles.has(m.slice(0, 2)))) return true;
  if ([...valueTiles].some(p => hand._bingpai.z![+p[1]!]! >= 3)) return true;
  return !hand._fulou.some(m => m.startsWith('z') || /[19]/.test(m)) &&
    concealed(hand).filter(p => p.startsWith('z') || /[19]/.test(p)).length <= 1;
}

export function cpuMove(round: Round, seat: number): Move {
  const moves = round.moves(seat);
  if (!moves.length) throw new Error('本局已结束');
  if (moves.length === 1) return moves[0]!;
  if (moves.includes('win')) return 'win';
  const hand = round.board.shoupai[seat]!;
  const kan = moves.find(m => m.startsWith('kan:'));
  if (kan) return kan;
  const dora = round.board.shan.baopai.map(p => Shan.zhenbaopai(p));
  if (moves.includes('pass')) {
    const current = xiangting(hand);
    let best: Move = 'pass';
    let lowest = current;
    for (const move of moves) {
      if (!move.startsWith('call:')) continue;
      const after = hand.clone().fulou(move.slice(5));
      if (!callHasYakuPlan(after, seat)) continue;
      const distance = after._zimo ? Math.min(...after.get_dapai().map(p => xiangting(after.clone().dapai(p)))) : xiangting(after);
      if (distance < lowest) { best = move; lowest = distance }
    }
    return best;
  }
  const prefix = moves.some(m => m.startsWith('riichi:')) ? 'riichi:' : 'discard:';
  let best: Move | undefined;
  let lowest = Infinity;
  for (const move of moves) {
    if (!move.startsWith(prefix)) continue;
    const cost = discardCost(hand, move.slice(prefix.length), seat, dora);
    if (cost < lowest) { best = move; lowest = cost }
  }
  return best!;
}

export function waits(hand: Hand) {
  return !hand._zimo && xiangting(hand) === 0 ? tingpai(hand) ?? [] : [];
}
