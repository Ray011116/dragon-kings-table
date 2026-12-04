// Local declarations for the portion of @kobalab/majiang-core 1.4.1 used by this table.
import type { HandEvent } from '../decision-view';
export type Rule = Record<string, unknown>;
export function rule(options: Rule): Rule;
export interface Hand {
  readonly _bingpai: Record<string, number[]>;
  readonly _fulou: string[];
  readonly _zimo: string | null;
  readonly lizhi: boolean;
  clone(): Hand;
  dapai(tile: string): Hand;
  fulou(meld: string): Hand;
  get_dapai(): string[];
  toString(): string;
}
export const Shoupai: { fromString(text: string): Hand };
export function xiangting(hand: Hand): number;
export function tingpai(hand: Hand): string[] | null;
export class Shan {
  constructor(rule: Rule);
  _pai: string[];
  _baopai: string[];
  _fubaopai: string[];
  readonly paishu: number;
  readonly baopai: string[];
  static zhenbaopai(indicator: string): string;
}
export interface Win {
  l: number;
  shoupai: string;
  baojia: number | null;
  fubaopai: string[] | null;
  fu?: number;
  fanshu?: number;
  damanguan?: number;
  defen: number;
  hupai: {name: string; fanshu: string | number}[];
  fenpei: number[];
}
export interface Draw { name: string; shoupai: string[]; fenpei: number[] }
export type LogEvent = HandEvent | {hule: Win} | {pingju: Draw};
export type Phase = 'qipai' | 'zimo' | 'gangzimo' | 'dapai' | 'fulou' | 'gang' | 'hule' | 'pingju' | 'jieju';
export interface Board {
  lunban: number;
  shan: Shan;
  shoupai: Hand[];
  he: {_pai: string[]}[];
  defen: number[];
  player_id: number[];
  zhuangfeng: number;
  lizhibang: number;
}
export interface Reply { dapai?: string; fulou?: string; gang?: string; hule?: boolean; daopai?: boolean }
export class Game {
  constructor(players: {action(): void}[], callback: null, rule: Rule, title: string);
  _sync: boolean;
  _status: Phase;
  _gang: string | null;
  _dapai: string;
  _neng_rong: boolean[];
  _paipu: {log: LogEvent[][]; rank: number[]};
  readonly model: Board;
  kaiju(dealer: number): void;
  qipai(wall?: Shan): void;
  reply_qipai(): void;
  reply(seat: number, reply: Reply): void;
  next(): void;
  get_dapai(): string[];
  get_chi_mianzi(seat: number): string[];
  get_peng_mianzi(seat: number): string[];
  get_gang_mianzi(seat?: number): string[];
  allow_lizhi(): string[] | false;
  allow_hule(seat?: number): boolean;
  allow_pingju(): boolean;
}
