import type { DecisionView, Move } from './decision-view';
import { Shoupai, tingpai, xiangting, type Hand } from './vendor/core.js';

export interface Efficiency {
  readonly shanten: number;
  readonly effectiveCopies: number;
  readonly effectiveTiles: readonly {tile: string; unseen: number}[];
}

export type Candidate =
  | { move: Move; kind: 'efficiency'; value: Efficiency; bestFollowUps?: readonly string[]; followUps?: readonly string[] }
  | { move: Move; kind: 'win' | 'endHand' | 'replacementDraw' };

type EfficiencyView = Pick<DecisionView, 'ownHand' | 'rivers' | 'melds' | 'doraIndicators' | 'legal'>;

function meldTiles(meld: string) {
  // The marked tile was counted in the public river, including after a kakan.
  return (meld.match(/\d(?![+=-])/g) ?? []).map(rank => meld.charAt(0) + rank);
}

function visibleCounts(view: EfficiencyView, hand: Hand) {
  const seen = new Map<string, number>();
  for (const [suit,counts] of Object.entries(hand._bingpai)) {
    if (suit === '_') continue;
    counts.forEach((count, rank) => { if (count) seen.set(suit + rank, count) });
  }
  const exposed = [
    ...view.doraIndicators,
    ...view.rivers.flat().map(p => p.slice(0, 2)),
    ...view.melds.flat().flatMap(meldTiles),
  ];
  for (const tile of exposed) seen.set(tile, (seen.get(tile) ?? 0) + 1);
  return seen;
}

function efficiency(hand: Hand, seen: Map<string, number>): Efficiency {
  const effectiveTiles = (tingpai(hand) ?? []).map(tile => ({tile, unseen: 4 - (seen.get(tile) ?? 0)}))
    .filter(({unseen}) => unseen > 0);
  const effectiveCopies = effectiveTiles.reduce((sum, tile) => sum + tile.unseen, 0);
  return { shanten: xiangting(hand), effectiveCopies, effectiveTiles };
}

export function compareEfficiency(a: Efficiency, b: Efficiency) {
  return a.shanten - b.shanten || b.effectiveCopies - a.effectiveCopies;
}

export function evaluateEfficiency(view: EfficiencyView): Candidate[] {
  const hand = Shoupai.fromString(view.ownHand);
  const seen = visibleCounts(view, hand);
  return view.legal.map(move => {
    if (move === 'win') return {move, kind: 'win'};
    if (move === 'abort') return {move, kind: 'endHand'};
    if (move === 'pass') return {move, kind: 'efficiency', value: efficiency(hand, seen)};
    const data = move.slice(move.indexOf(':') + 1);
    if (move.startsWith('kan:') || (move.startsWith('call:') && /^.[1-9]{4}/.test(data))) {
      return {move, kind: 'replacementDraw'};
    }
    if (!move.startsWith('call:')) {
      return {move, kind: 'efficiency', value: efficiency(hand.clone().dapai(data), seen)};
    }
    const called = hand.clone().fulou(data);
    const followUps = called.get_dapai().map(tile => ({tile, value: efficiency(called.clone().dapai(tile), seen)}));
    followUps.sort((a, b) => compareEfficiency(a.value, b.value));
    const value = followUps[0]!.value;
    const bestFollowUps = followUps.filter(option => compareEfficiency(option.value, value) === 0).map(option => option.tile);
    return {move, kind: 'efficiency', value, bestFollowUps, followUps:followUps.map(option => option.tile)};
  });
}
