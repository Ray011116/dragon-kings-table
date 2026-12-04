import { matchModes, seats, type MatchPlace, type Round, type Settlement } from './round';
import type { SeatBoard } from './decision-view';
import { label, meldTiles, revealHand, smallTile } from './tiles';

export const names = ['东家', '南家', '西家', '北家'];
const fmt = (n: number) => n.toLocaleString('zh-CN');
const signed = (n: number) => (n > 0 ? '+' : '') + fmt(n);

export function resumeSummary(round: Round) {
  const scores = round.scores;
  return `<div class="mj-resume-summary">
    <p class="mj-resume-position"><strong>${matchModes[round.mode].label}</strong><span>${round.handLabel}${round.honba ? '' : ' · 0 本场'}</span></p>
    <p>${round.ended ? '本局已结算，等待继续比赛。' : '对局进行中。'}${round.pot ? ` 立直供托 ${fmt(round.pot)} 点。` : ''}</p>
    <div class="mj-balances" aria-label="四家当前分数">${seats.map(seat =>
      `<div><span>${names[seat]}${seat === round.humanSeat ? ' · 你' : ''}</span><b>${fmt(scores[seat]!)}</b></div>`).join('')}</div>
  </div>`;
}

export function boardPanel(board: SeatBoard, activeSeat?: number, highlightDiscard = false) {
  const playerSeat = board.playerSeat ?? 0;
  const panels = seats.map(position => {
    const seat = (playerSeat + position) % 4;
    const river = board.rivers[seat]!, melds = board.melds[seat]!;
    const active = activeSeat === seat;
    const discarded = river.map((p, i) => smallTile(p, [
      p.includes('*') ? 'mj-declaration' : '', /[+=-]$/.test(p) ? 'mj-taken' : '',
      active && highlightDiscard && i === river.length - 1 ? 'mj-last' : '',
    ].join(' '))).join('');
    return `<section class="mj-seat mj-seat-${position}${active ? ' mj-active' : ''}" aria-label="${names[seat]}牌河">
      <div class="mj-seat-head"><b>${names[seat]}</b><span>${position === 0 ? '你' : '电脑'}</span>${river.some(p => p.includes('*')) ? '<em>立直</em>' : ''}<strong>${fmt(board.scores[seat]!)}</strong></div>
      <div class="mj-river">${discarded || '<span class="mj-faint">尚未打牌</span>'}</div>
      ${melds.length ? `<div class="mj-melds">${melds.map(meldTiles).join('')}</div>` : ''}
    </section>`;
  }).join('');
  return `<div class="mj-board"><div class="mj-center">${board.handLabel ? `<strong>${board.handLabel}</strong>` : ''}<span>牌山余牌</span><b>${board.liveTiles}</b>
    <div class="mj-indicators">宝牌指示 ${board.doraIndicators.map(p => smallTile(p)).join('')}</div>
    <span>立直供托　${fmt(board.deposit)} 点</span></div>${panels}</div>`;
}

export function resultLabel(settlement: Settlement | undefined) {
  const win = settlement?.result.hule, draw = settlement?.result.pingju;
  if (win) return names[win.l] + (win.baojia === null ? '自摸' : '荣和');
  return draw ? label(draw.name) : '未结算';
}

export const matchResultLabel = (ranking: readonly MatchPlace[]) => '你排行第 ' + ranking.find(place => place.player === 0)!.rank + ' 名';

export function rankingPanel(ranking: readonly MatchPlace[] | undefined) {
  if (!ranking) return '';
  return `<section class="mj-result" aria-label="终场排名"><h2>终场排名 · ${matchResultLabel(ranking)}</h2>
    <div class="mj-balances">${ranking.map(({player, rank, score}) => `<div><span>第 ${rank} 名 · ${player === 0 ? '你' : '电脑 ' + player}</span><b>${fmt(score)}</b></div>`).join('')}</div>
  </section>`;
}

export function resultPanel(settlement: Settlement | undefined) {
  if (!settlement) return '';
  const {result: {hule: win, pingju: draw}, scores, deposit, startScores, playerSeat = 0, handLabel = '东一局'} = settlement;
  const subtitle = win ? [
    win.baojia !== null ? names[win.baojia] + '放铳' : '三家支付',
    win.damanguan ? (win.damanguan === 1 ? '役满' : win.damanguan + '倍役满') : [win.fanshu + '番', win.fu && win.fu + '符'].filter(Boolean).join(' '),
    fmt(win.defen) + ' 点',
  ].join(' · ') : draw?.name === '荒牌平局' ? seats.map(s => names[s] + (draw.shoupai[s] ? '听牌' : '未听')).join(' · ') : '';
  return `<section class="mj-result" aria-label="${handLabel}结算"><h2>${resultLabel(settlement)}</h2><p>${subtitle}</p>
    ${win ? `<div class="mj-reveal">${revealHand(win.shoupai)}</div><p>${win.hupai.map(y => label(y.name) + ' ' + (typeof y.fanshu === 'number' ? y.fanshu + '番' : y.fanshu.length === 1 ? '役满' : y.fanshu.length + '倍役满')).join(' · ')}</p>
    ${win.fubaopai ? `<div class="mj-indicators">里宝指示牌 ${win.fubaopai.map(p => smallTile(p)).join('')}</div>` : ''}` : ''}
    <div class="mj-balances">${seats.map(s => `<div><span>${names[s]}${s === playerSeat ? ' · 你' : ''}</span><b>${fmt(scores[s]!)}</b><small>${signed(scores[s]! - (startScores?.[s] ?? 25000))}</small></div>`).join('')}</div>
    ${deposit ? `<p>桌上保留立直供托 ${fmt(deposit)} 点。</p>` : ''}
  </section>`;
}
