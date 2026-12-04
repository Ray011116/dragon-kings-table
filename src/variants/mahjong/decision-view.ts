/** The only state a decision evaluator needs. Opponent draws carry an empty tile. */
export type Seat = 0 | 1 | 2 | 3;
export type Move = 'pass' | 'win' | 'abort' | `discard:${string}` | `riichi:${string}` | `call:${string}` | `kan:${string}`;
export const decisionRules = 'dk-east1-v1';
export const matchDecisionRules = 'dk-match-v1';

export interface Deal {
  zhuangfeng: number;
  jushu: number;
  changbang: number;
  lizhibang: number;
  defen: number[];
  baopai: string;
  shoupai: string[];
}
export interface DrawTile { l: number; p: string }
export interface Discard { l: number; p: string }
export interface Meld { l: number; m: string }
export type HandEvent =
  | { qipai: Deal } | { zimo: DrawTile } | { gangzimo: DrawTile }
  | { dapai: Discard } | { fulou: Meld } | { gang: Meld } | { kaigang: { baopai: string } };

export interface SeatBoard {
  readonly liveTiles: number;
  readonly scores: readonly number[];
  readonly deposit: number;
  readonly ownHand: string;
  readonly rivers: readonly (readonly string[])[];
  readonly melds: readonly (readonly string[])[];
  readonly doraIndicators: readonly string[];
  readonly playerSeat?: Seat;
  readonly handLabel?: string;
}

export interface DecisionView extends SeatBoard {
  readonly version: 1;
  readonly rules: typeof decisionRules | typeof matchDecisionRules;
  readonly index: number;
  readonly seat: Seat;
  readonly kind: 'draw' | 'afterCall' | 'replyDiscard' | 'replyKan';
  readonly history: readonly HandEvent[];
  readonly legal: readonly Move[];
}

export interface ReplayDecision extends DecisionRecord {
  readonly after: SeatBoard;
  readonly events: readonly HandEvent[];
  readonly nextDrawHidden: boolean;
  readonly settles: boolean;
}

export interface DecisionRecord {
  readonly before: DecisionView;
  // The actor's submitted response, including one that loses call priority.
  readonly actual: Move;
}
