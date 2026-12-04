import type { Move } from './decision-view';
import { compareEfficiency, evaluateEfficiency, type Efficiency } from './efficiency';
import { concealed, seats } from './round';
import { names } from './table-view';
import { smallTile, tileFace, tileName } from './tiles';
import { Shoupai } from './vendor/core.js';

export interface DiscardPuzzle {
  readonly ownHand: string;
  readonly indicator: string;
  readonly rivers: readonly (readonly string[])[];
}

// Original closed-hand positions. The last tile is the current draw in
// Shoupai notation. Only the student's tiles and the table's face-up tiles exist here.
export const practicePuzzles: readonly DiscardPuzzle[] = [
  {ownHand:'m123678p234s34z55p9', indicator:'s2', rivers:[[],[],[],[]]},
  {ownHand:'m123457p467s23z66p5', indicator:'p6', rivers:[['p3'],['m6'],['s4'],['z3']]},
  {ownHand:'m23478p23467s55z1p6', indicator:'m6', rivers:[['z4','s1'],['z6','p5'],['z2','m9'],['s8','p8']]},
  {ownHand:'m1135p2299s4477z5m6', indicator:'p9', rivers:[['z1','m9'],['z5','s1'],['m4','s9'],['p4','z2']]},
];

export function practiceDiscards(puzzle: DiscardPuzzle) {
  return Shoupai.fromString(puzzle.ownHand).get_dapai();
}

export function practiceAnswer(puzzle: DiscardPuzzle, discard: string) {
  const legal = practiceDiscards(puzzle);
  if (!legal.includes(discard)) return null;
  const byTile = new Map<string, Efficiency>();
  const candidates = evaluateEfficiency({
    ownHand:puzzle.ownHand, rivers:puzzle.rivers, melds:[[],[],[],[]],
    doraIndicators:[puzzle.indicator], legal:legal.map<Move>(p => `discard:${p}`),
  });
  for (const candidate of candidates) {
    if (candidate.kind === 'efficiency') byTile.set(candidate.move.slice(8, 10), candidate.value);
  }
  const rows = [...byTile].map(([tile, value]) => ({tile, value}));
  rows.sort((a, b) => compareEfficiency(a.value, b.value));
  const best = rows.filter(row => compareEfficiency(row.value, rows[0]!.value) === 0);
  const chosen = rows.find(row => row.tile === discard.slice(0, 2))!;
  return {chosen, best, rows, isBest:compareEfficiency(chosen.value, best[0]!.value) === 0};
}

export interface PracticePosition { index: number; discard?: string }

type DiscardAnswer = NonNullable<ReturnType<typeof practiceAnswer>>;
const shantenText = (shanten: number) => shanten === 0 ? '听牌' : `${shanten} 向听`;
const visibleNote = '按手牌、牌河和宝牌指示牌扣除已见牌。未见张数是上限，实际可摸到的牌可能更少。';

function answerTable(answer: DiscardAnswer) {
  return `<table><thead><tr><th scope="col">弃牌</th><th scope="col">向听与有效牌</th></tr></thead><tbody>
      ${answer.rows.map(row => {
        const chosen = row === answer.chosen;
        const best = answer.best.includes(row);
        const {shanten,effectiveTiles,effectiveCopies} = row.value;
        const tileList = effectiveTiles.map(t => tileName(t.tile) + ' ×' + t.unseen).join('、');
        return `<tr${chosen ? ' class="mj-replay-selected"' : ''}><th scope="row">${tileName(row.tile)}
          ${chosen ? '<small>你的选择</small>' : ''}${best ? `<small>${answer.best.length > 1 ? '并列首选' : '首选'}</small>` : ''}</th>
          <td><strong>${shantenText(shanten)} · 有效 ${effectiveCopies} 张</strong><span>${tileList || '暂无有效牌'}</span></td></tr>`;
      }).join('')}
    </tbody></table>`;
}

function dailyDifference(answer: DiscardAnswer) {
  const mine = answer.chosen.value;
  const comparison = answer.best.find(row => row !== answer.chosen) ?? answer.chosen;
  const other = comparison.value;
  const option = `改打${tileName(comparison.tile)}`;
  const shantenGap = mine.shanten - other.shanten;
  if (shantenGap > 0) return `<p>${option}，少 <strong>${shantenGap} 向听</strong>。牌效先比较向听。</p>`;
  if (comparison === answer.chosen) return '<p>向听相同，有效牌相差 0 张。</p>';

  const copyGap = other.effectiveCopies - mine.effectiveCopies;
  const gains = changedTiles(other, mine);
  const losses = changedTiles(mine, other);
  const sharedShanten = mine.shanten === 0 ? '都已听牌' : `同为 ${shantenText(mine.shanten)}`;
  return `<p>${sharedShanten}，${option}${copyGap > 0 ? `，多 <strong>${copyGap} 张有效牌</strong>。` : '的有效牌总数相同（相差 0 张）。'}${!gains && !losses ? '有效牌种也相同。' : ''}</p>
    ${gains ? `<p>增加 <span>${gains}</span></p>` : ''}
    ${losses ? `<p>减少 <span>${losses}</span></p>` : ''}`;
}

function changedTiles(after: Efficiency, before: Efficiency) {
  return after.effectiveTiles.map(({tile, unseen}) => ({
    tile, difference: unseen - (before.effectiveTiles.find(entry => entry.tile === tile)?.unseen ?? 0),
  })).filter(({difference}) => difference > 0)
    .map(({tile, difference}) => `${tileName(tile)} ×${difference}`).join('、');
}

function response(answer: DiscardAnswer, daily: boolean) {
  const preferred = answer.best.map(row => tileName(row.tile)).join('、');
  const tied = answer.best.length > 1;
  const summary = answer.isBest ? (tied ? '选中了并列首选' : '选中了牌效首选') : '还有牌效更好的弃牌';
  const mine = answer.chosen.value;
  const best = answer.best[0]!.value;
  const metrics = (value: Efficiency) => `${shantenText(value.shanten)} · 有效 ${value.effectiveCopies} 张`;
  const feedback = daily
    ? `<dl class="mj-daily-comparison">
        <div><dt>我的弃牌</dt><dd><b>${tileName(answer.chosen.tile)}</b><span>${metrics(mine)}</span></dd></div>
        <div><dt>${tied ? '并列首选' : '首选'}</dt><dd><b>${preferred}</b><span>${metrics(best)}</span></dd></div>
      </dl>
      <div class="mj-daily-difference">${dailyDifference(answer)}</div>
      <details class="mj-daily-all"><summary>查看所有弃牌对照</summary><p>${visibleNote}</p>${answerTable(answer)}</details>`
    : `<p>你打出${tileName(answer.chosen.tile)}。牌效首选为${preferred}，先比较向听，再比较有效牌总张数。</p>
      ${tied ? `<p>以上弃牌均为${shantenText(best.shanten)}、有效 ${best.effectiveCopies} 张，按牌效并列。</p>` : ''}
      <p>${visibleNote}</p>${answerTable(answer)}`;
  return `<section class="mj-efficiency mj-practice-answer" aria-label="牌效结果">
    <h2 tabindex="-1">${summary}</h2>${feedback}</section>`;
}

const control = (id: string, caption: string, disabled = false) =>
  `<button class="mj-button" type="button" data-mj-practice="${id}"${disabled ? ' disabled' : ''}>${caption}</button>`;

export function practiceHtml({index, discard}: PracticePosition) {
  return discardPracticeHtml(practicePuzzles[index]!, discard, {index, count:practicePuzzles.length});
}

export function discardPracticeHtml(
  puzzle: DiscardPuzzle,
  discard: string | undefined,
  context: {index: number; count: number} | {dateLabel: string},
) {
  const legal = practiceDiscards(puzzle);
  const answered = discard !== undefined && legal.includes(discard);
  const hand = concealed(Shoupai.fromString(puzzle.ownHand)).map(p => {
    const drawn = p.endsWith('_');
    return `<button type="button" class="mj-tile mj-large${drawn ? ' mj-drawn' : ''}${discard === p ? ' mj-practice-choice' : ''}"
      data-mj-practice="tile:${p}" aria-label="打出${tileName(p)}${drawn ? '（摸牌）' : ''}"${answered || !legal.includes(p) ? ' disabled' : ''}>${tileFace(p)}</button>`;
  }).join('');
  const daily = 'dateLabel' in context;
  const detail = daily ? `本机每日题 · <time datetime="${context.dateLabel}">${context.dateLabel}</time>` :
    `第 ${context.index + 1} / ${context.count} 题`;
  const navigation = daily ? '' :
    control('prev','上一题', context.index === 0) + control('next','下一题', context.index + 1 === context.count);
  const retry = answered ? control('retry','重做本题') : '';
  const answer = answered ? practiceAnswer(puzzle, discard) : null;
  const feedback = answer ? response(answer, daily) : '';
  return `<header class="mj-header mj-practice-heading"><div><h1 tabindex="-1">${daily ? '每日何切' : '离线何切'}</h1>
    <p>${detail} · 门前手牌</p></div>${control('back','返回本局')}</header>
    ${daily ? feedback : ''}
    ${navigation || retry ? `<div class="mj-practice-nav">${navigation}${retry}</div>` : ''}
    <section class="mj-practice-visible" aria-label="桌面可见牌">
      <div class="mj-indicators">宝牌指示 ${smallTile(puzzle.indicator)}</div>
      <div class="mj-practice-rivers">${seats.map(s => `<div><b>${names[s]}牌河</b><div class="mj-river">${puzzle.rivers[s]!.map(p => smallTile(p)).join('') || '空'}</div></div>`).join('')}</div>
    </section>
    <section class="mj-hand"><h2>${answered ? '出题时的手牌' : '你会打哪张牌？'}</h2><div class="mj-rack">${hand}</div></section>
    ${daily ? '' : feedback}`;
}
