import { Round } from './round';

/** Make an isolated practice round from East's hand and the scripted live draws. */
export function trainingRound(hand: string, draws: readonly string[], indicator = 'p6') {
  const own = (hand.match(/[mpsz]\d+/g) ?? [])
    .flatMap(group => [...group.slice(1)].map(n => group.charAt(0) + n));
  const pool = [...'mpsz'].flatMap(suit =>
    Array.from({length:suit === 'z' ? 7 : 9}, (_, i) => Array<string>(4).fill(suit + (i + 1))).flat());
  if (own.length !== 13 || draws.length > 70) throw new Error('练习牌张数量有误');
  const wall: string[] = new Array(136).fill('');
  function place(i: number, tile: string) {
    const copy = pool.indexOf(tile);
    if (copy < 0 || wall[i]) throw new Error('练习牌张分配有误');
    wall[i] = tile;
    pool.splice(copy, 1);
  }
  own.forEach((tile, i) => place(135 - i, tile));
  draws.forEach((tile, i) => place(83 - i, tile));
  place(4, indicator);
  return new Round(wall.map(tile => tile || pool.pop()!));
}
