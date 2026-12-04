import { Game, Shan, rule, xiangting, tingpai, type Rule, type Hand, type Reply, type LogEvent, type Win, type Draw } from './vendor/core.js';
import { decisionRules, matchDecisionRules, type DecisionRecord, type DecisionView, type Deal, type HandEvent, type Move, type ReplayDecision, type Seat, type SeatBoard } from './decision-view';
export type { Move } from './decision-view';

export const seats = [0, 1, 2, 3] as const;
export const isSeat = (value: unknown): value is Seat => seats.some(seat => seat === value);
export const matchModes = {
  'east-one': {label:'东一局', winds:0},
  'east': {label:'东风局', winds:1},
  'south': {label:'南风局（半庄）', winds:2},
} as const;
export type MatchMode = keyof typeof matchModes;
export const isMatchMode = (value: unknown): value is MatchMode =>
  typeof value === 'string' && Object.hasOwn(matchModes, value);
const tableRules = (mode: MatchMode) => rule({
  '場数': matchModes[mode].winds, '赤牌': { m: 0, p: 0, s: 0 }, '最大同時和了数': 1,
  'リーチ後暗槓許可レベル': 1, 'カンドラ後乗せ': false,
  '延長戦方式': 0,
});

type SavedHand = { wall: string[]; turns: Move[][] };

export interface Settlement {
  readonly result: {hule?: Win; pingju?: Draw};
  readonly scores: readonly number[];
  readonly deposit: number;
  readonly startScores?: readonly number[];
  readonly playerSeat?: Seat;
  readonly handLabel?: string;
}

export interface MatchPlace {
  readonly player: number;
  readonly rank: number;
  readonly score: number;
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

// Capture each original wall before the rules engine consumes it. The same deal
// hook is used when the engine decides to deal again after a settlement.
class MatchGame extends Game {
  wall: string[] = [];
  nextWall?: string[];

  constructor(private readonly rules: Rule, title: string) {
    super(seats.map(() => ({ action() {} })), null, rules, title);
  }

  override qipai() {
    const wall = new Shan(this.rules);
    if (this.nextWall) {
      wall._pai = this.nextWall.slice();
      wall._baopai = [wall._pai[4]!];
      wall._fubaopai = [wall._pai[9]!];
      this.nextWall = undefined;
    }
    this.wall = wall._pai.slice();
    super.qipai(wall);
  }
}

export class Round {
  private readonly engine: MatchGame;
  private readonly hands: SavedHand[] = [];
  private options: Move[][] = [];
  private humanDecisionCount = 0;
  private finalHandSettlement?: Settlement;

  constructor(initialWall?: string[], readonly mode: MatchMode = 'east-one', readonly initialSeat: Seat = 0) {
    if (initialWall !== undefined && !validWall(initialWall)) throw new Error('无效的牌山');
    if (!isSeat(initialSeat)) throw new Error('无效的起始座位');
    this.engine = new MatchGame(tableRules(mode), matchModes[mode].label);
    this.engine._sync = true;
    // The engine takes the starting dealer's player ID, while the human is player 0.
    this.engine.kaiju((4 - initialSeat) % 4);
    this.engine.nextWall = initialWall;
    this.engine.qipai();
    this.startHand();
  }

  private startHand() {
    this.hands.push({wall: this.engine.wall, turns: []});
    this.engine.reply_qipai();
    this.refresh();
  }

  private get hand() { return this.hands.at(-1)! }
  private get log() { return this.engine._paipu.log.at(-1)! }
  private get deal() { return (this.log[0] as {qipai: Deal}).qipai }
  get humanSeat() { return this.board.player_id.indexOf(0) as Seat }
  get honba() { return this.deal.changbang }
  get handLabel() {
    const {zhuangfeng, jushu, changbang} = this.deal;
    return '东南西北'[zhuangfeng] + '一二三四'[jushu]! + '局' + (changbang ? ` · ${changbang} 本场` : '');
  }
  get board() { return this.engine.model }
  get phase() { return this.engine._status }
  get ended() { return this.phase === 'hule' || this.phase === 'pingju' || this.phase === 'jieju' }
  get finished() { return this.mode === 'east-one' ? this.ended : this.phase === 'jieju' }
  get lastTile() { return this.engine._dapai?.slice(0, 2) }
  get kan() { return this.engine._gang }
  get humanDecisions() { return this.humanDecisionCount }
  get result() {
    const event = this.ended ? this.log.at(-1) : undefined;
    if (event && 'hule' in event) return {hule: event.hule};
    if (event && 'pingju' in event) return {pingju: event.pingju};
    return undefined;
  }
  get pot() { return this.phase === 'jieju' || this.result?.hule ? 0 : this.board.lizhibang * 1000 }
  private get seatScores() { return this.board.player_id.map(player => this.board.defen[player]!) }
  get scores() {
    const result = this.result;
    const delta = this.phase !== 'jieju' ? result?.hule?.fenpei ?? result?.pingju?.fenpei : undefined;
    return this.seatScores.map((score, seat) => score + (delta?.[seat] ?? 0));
  }
  get settlement(): Settlement | undefined {
    if (this.finalHandSettlement) return this.finalHandSettlement;
    const result = this.result;
    if (result) return {result, scores: this.scores, deposit: this.pot,
      ...(this.mode === 'east-one' && this.initialSeat === 0 ? {} : {
        startScores: [...this.deal.defen], playerSeat: this.humanSeat, handLabel: this.handLabel,
      }),
    };
  }
  get ranking(): readonly MatchPlace[] | undefined {
    if (this.phase !== 'jieju') return undefined;
    return seats.map(player => ({player, score: this.board.defen[player]!, rank: this.engine._paipu.rank[player]!}))
      .sort((a, b) => a.rank - b.rank);
  }
  furiten(seat: number) { return !this.engine._neng_rong[seat] }
  moves(seat: number): readonly Move[] { return this.options[seat] ?? [] }
  serialize() {
    if (this.initialSeat !== 0) {
      return JSON.stringify({version:3, mode:this.mode, initialSeat:this.initialSeat, hands:this.hands, finished:this.finished});
    }
    return JSON.stringify(this.mode === 'east-one'
      ? {version:1, ...this.hand}
      : {version:2, mode:this.mode, hands:this.hands, finished:this.finished});
  }

  tableView(seat: Seat, stage: 'current' | 'beforeSettlement' = 'current', hideDraw = false): SeatBoard {
    const hand = this.board.shoupai[seat]!;
    const ownHand = hideDraw ? hand.clone().dapai(hand._zimo!).toString() : hand.toString();
    return {
      liveTiles: this.board.shan.paishu,
      scores: stage === 'current' ? this.scores : this.seatScores,
      deposit: stage === 'current' ? this.pot : this.board.lizhibang * 1000,
      ownHand, doraIndicators: [...this.board.shan.baopai],
      rivers: this.board.he.map(h => [...h._pai]), melds: this.board.shoupai.map(h => [...h._fulou]),
      ...(this.mode === 'east-one' && this.initialSeat === 0 ? {} : {playerSeat:this.humanSeat, handLabel:this.handLabel}),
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
      version: 1, rules: this.mode === 'east-one' ? decisionRules : matchDecisionRules, index: this.hand.turns.length, seat, kind,
      history: playerHistory(this.log, seat), legal: [...this.moves(seat)],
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
    if (this.hasDecision(this.humanSeat)) this.humanDecisionCount++;
    for (const s of seats) this.engine.reply(this.board.player_id[s]!, reply(moves[s]!));
    this.engine.next();
    this.hand.turns.push([...moves]);
    this.refresh();
  }

  advanceHand(wall?: string[]) {
    if (this.finished || !this.ended || (wall !== undefined && !validWall(wall))) {
      throw new Error('无法继续牌局');
    }
    const settlement = this.settlement!;
    this.engine.nextWall = wall;
    for (const player of seats) this.engine.reply(player, {});
    this.engine.next();
    if (this.phase === 'jieju') {
      this.finalHandSettlement = settlement;
      this.refresh();
    } else {
      this.startHand();
    }
  }

  static restore(value: string): Round | null {
    return Round.playSaved(value);
  }

  static decisionsFromSave(value: string, player: Seat): DecisionRecord[] | null {
    const records: DecisionRecord[] = [];
    const round = Round.playSaved(value, (before, moves) => {
      const seat = before.board.player_id.indexOf(player) as Seat;
      const view = before.decisionView(seat);
      if (view) records.push({before: view, actual: moves[seat]!});
    });
    return round ? records : null;
  }

  static replayFromSave(value: string) {
    const decisions: ReplayDecision[] = [];
    const round = Round.playSaved(value, (round, moves) => {
      const seat = round.humanSeat;
      const before = round.decisionView(seat);
      if (!before) return;
      const actual = moves[seat]!;
      const eventIndex = round.log.length;
      return () => {
        const events = playerHistory(round.log.slice(eventIndex), seat, false);
        const nextDrawHidden = events.some(e => ('zimo' in e && e.zimo.l === seat) || ('gangzimo' in e && e.gangzimo.l === seat));
        decisions.push({before, actual, events, nextDrawHidden, settles: round.ended,
          after: round.tableView(seat, 'beforeSettlement', nextDrawHidden)});
      };
    });
    if (!round) return null;
    return {decisions, mode:round.mode, last:round.tableView(round.humanSeat), pending:round.decisionView(round.humanSeat),
      settlement:round.settlement, ranking:round.ranking};
  }

  private static playSaved(value: string, observe?: (round: Round, moves: Move[]) => void | (() => void)): Round | null {
    if (value.length > 4 * 1024 * 1024) return null;
    try {
      const data = JSON.parse(value);
      const version = data?.version;
      if (version !== 1 && version !== 2 && version !== 3) return null;
      const legacy = version === 1;
      const mode = legacy ? 'east-one' : data.mode;
      if (!isMatchMode(mode) || (version === 2 && mode === 'east-one')) return null;
      const initialSeat = version === 3 ? data.initialSeat : 0;
      if (!isSeat(initialSeat) || (version === 3 ? initialSeat === 0 : Object.hasOwn(data, 'initialSeat'))) return null;
      if (!legacy && (!Array.isArray(data.hands) || typeof data.finished !== 'boolean')) return null;
      const hands = legacy ? [data] : data.hands;
      if (!hands.length || (mode === 'east-one' && hands.length !== 1) || !hands.every((hand: SavedHand) =>
        hand && validWall(hand.wall) && Array.isArray(hand.turns) && hand.turns.length <= 256)) return null;
      const round = new Round(hands[0]!.wall, mode, initialSeat);
      for (const [index, hand] of (hands as SavedHand[]).entries()) {
        if (index > 0) {
          round.advanceHand(hand.wall);
          if (round.finished) return null;
        }
        for (const turn of hand.turns) {
          if (!Array.isArray(turn)) return null;
          const after = observe?.(round, turn);
          round.step(turn);
          after?.();
        }
      }
      if (mode !== 'east-one' && data.finished) {
        round.advanceHand();
        if (!round.finished) return null;
      }
      if (version === 3 && mode === 'east-one' && data.finished !== round.finished) return null;
      return round;
    } catch { return null }
  }
}

// Evaluate only this seat's tiles. Prefer fewer shanten, then retain connected
// tiles, pairs, value winds and dora when several discards give equal shanten.
function discardCost(hand: Hand, tile: string, seat: number, wind: number, dora: string[]) {
  const rank = Number(tile[1]);
  const counts = hand._bingpai[tile[0]!]!;
  let keep = counts[rank]! * 4 + dora.filter(p => p === tile.slice(0, 2)).length * 6;
  if (tile[0] === 'z') keep += Number(rank === wind + 1 || rank === seat + 1 || rank >= 5);
  else {
    keep += (counts[rank - 1] ?? 0) * 2 + (counts[rank + 1] ?? 0) * 2;
    keep += (counts[rank - 2] ?? 0) + (counts[rank + 2] ?? 0) + (5 - Math.abs(5 - rank)) * 0.1;
  }
  return xiangting(hand.clone().dapai(tile)) * 100 + keep;
}

function callHasYakuPlan(hand: Hand, seat: number, wind: number) {
  const valueTiles = new Set(['z' + (wind + 1), 'z' + (seat + 1), 'z5', 'z6', 'z7']);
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
  const wind = round.board.zhuangfeng;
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
      if (!callHasYakuPlan(after, seat, wind)) continue;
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
    const cost = discardCost(hand, move.slice(prefix.length), seat, wind, dora);
    if (cost < lowest) { best = move; lowest = cost }
  }
  return best!;
}

export function waits(hand: Hand) {
  return !hand._zimo && xiangting(hand) === 0 ? tingpai(hand) ?? [] : [];
}
