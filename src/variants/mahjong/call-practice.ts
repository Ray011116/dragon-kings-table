import type { Move } from './decision-view';
import { compareEfficiency, evaluateEfficiency } from './efficiency';
import { concealed, Round, seats } from './round';
import { boardPanel, names } from './table-view';
import { meldName, meldText, tileFace, tileName } from './tiles';
import { Shoupai } from './vendor/core.js';

// East's original closed hand, the public draw-and-discard sequence, and an
// optional earlier chi. All other tiles are filler for legal replay only.
const puzzles = [
  {hand:'m123456p789s34z55', discards:['z7','m9','p9','m2']},
  {hand:'m123456p789s34z55', discards:['z7','m9','p9','m3']},
  {hand:'m12p12345s123z55s6', discards:['z7','m9','p9','m3','z5'], earlierChi:'m123-', afterChi:'s6'},
] as const;

export const callPuzzleCount = puzzles.length;

export function callPracticeRound(index: number) {
  const puzzle = puzzles[index]!;
  const own = (puzzle.hand.match(/[mpsz]\d+/g) ?? [])
    .flatMap(group => [...group.slice(1)].map(n => group.charAt(0) + n));
  const pool = [...'mpsz'].flatMap(suit =>
    Array.from({length:suit === 'z' ? 7 : 9}, (_, i) => Array<string>(4).fill(suit + (i + 1))).flat());
  const wall: string[] = new Array(136).fill('');
  function place(i: number, tile: string) {
    const copy = pool.indexOf(tile);
    if (copy < 0 || wall[i]) throw new Error('何鸣题牌张分配有误');
    wall[i] = tile;
    pool.splice(copy, 1);
  }
  own.forEach((tile, i) => place(135 - i, tile));
  puzzle.discards.forEach((tile, i) => place(83 - i, tile));
  place(4, 'p6');
  const round = new Round(wall.map(tile => tile || pool.pop()!));
  const act = (seat: number, move: Move) => round.step(seats.map(s => s === seat ? move : 'pass'));
  for (const [i, tile] of puzzle.discards.entries()) {
    act(round.board.lunban, `discard:${tile}_`);
    if (i === puzzle.discards.length - 1) break;
    if (i === 3 && 'earlierChi' in puzzle) {
      act(0, `call:${puzzle.earlierChi}`);
      act(0, `discard:${puzzle.afterChi}`);
    }
    act(0, 'pass');
  }
  return round;
}

export function callPracticeView(index: number) {
  const view = callPracticeRound(index).decisionView(0)!;
  const legal = view.legal.filter(move => move === 'pass' || /^call:[mpsz](?:\d[+=-]?){3}$/.test(move));
  return {...view, legal};
}

const actionName = (move: Move) => move === 'pass' ? '过' : meldName(move.slice(5)) + ' ' + meldText(move.slice(5));

function reveal(view: ReturnType<typeof callPracticeView>, move: Move) {
  const rows = evaluateEfficiency(view).filter(row => row.kind === 'efficiency');
  const sorted = [...rows].sort((a, b) => compareEfficiency(a.value, b.value));
  const best = sorted.filter(row => compareEfficiency(row.value, sorted[0]!.value) === 0);
  const chosen = rows.find(row => row.move === move)!;
  const relation = compareEfficiency(chosen.value, best[0]!.value);
  const heading = relation === 0 ? (best.length > 1 ? '选中了并列首选' : '选中了牌效首选') : '还有牌效更好的选项';
  const reason = relation === 0 && best.length > 1 ? '这些选项的向听和有效张数相同。' :
    relation !== 0 && chosen.value.shanten > best[0]!.value.shanten ? '首选能保留更低的向听数。' :
    relation !== 0 ? '向听相同，首选保留的有效牌更多。' : '先比较向听，再比较有效牌张数。';
  return `<section class="mj-efficiency mj-practice-answer" aria-label="何鸣牌效结果">
    <h2 tabindex="-1">${heading}</h2>
    <p>按牌效首选 ${best.map(row => actionName(row.move)).join('、')}。${reason}</p>
    <p>食替限制已计入吃碰后的弃牌。有效张数按可见牌估算。</p>
    <table><thead><tr><th scope="col">应对</th><th scope="col">牌效及后续弃牌</th></tr></thead><tbody>
    ${rows.map(row => {
      const value = row.value;
      return `<tr${row === chosen ? ' class="mj-replay-selected"' : ''}><th scope="row">${actionName(row.move)}
        ${row === chosen ? '<small>你的选择</small>' : ''}${best.includes(row) ? `<small>${best.length > 1 ? '并列首选' : '首选'}</small>` : ''}</th>
        <td><strong>${value.shanten === 0 ? '听牌' : value.shanten + ' 向听'} · 有效 ${value.effectiveCopies} 张</strong>
        ${row.bestFollowUps ? `<span>牌效优先弃牌 ${row.bestFollowUps.map(tileName).join('、')}</span>
          <span>合法后续弃牌 ${row.followUps!.map(tileName).join('、')}</span>` : '<span>等待后续行动</span>'}</td></tr>`;
    }).join('')}</tbody></table></section>`;
}

const control = (id: string, label: string, disabled = false) =>
  `<button class="mj-button" type="button" data-mj-practice="${id}"${disabled ? ' disabled' : ''}>${label}</button>`;

export function callPracticeHtml(index: number, answer?: string) {
  const view = callPracticeView(index);
  const chosen = view.legal.find(move => move === answer);
  const event = view.history.at(-1)!;
  if (!('dapai' in event)) throw new Error('何鸣题必须响应弃牌');
  const {l, p} = event.dapai;
  const tiles = concealed(Shoupai.fromString(view.ownHand))
    .map(tile => `<span class="mj-tile mj-large" title="${tileName(tile)}">${tileFace(tile)}</span>`);
  return `<header class="mj-header mj-practice-heading"><div><h1 tabindex="-1">离线何鸣</h1>
    <p>第 ${index + 1} / ${callPuzzleCount} 题 · ${view.melds[0]!.length ? '已副露' : '门前手牌'}</p></div>${control('back','返回本局')}</header>
    <div class="mj-practice-nav">${control('prev','上一题', index === 0)}${control('next','下一题', index + 1 === callPuzzleCount)}
      ${chosen ? control('retry','重做本题') : ''}</div>
    <section class="mj-hand"><h2>${names[l]}打出${tileName(p)}，你会怎么应对？</h2>
      <div class="mj-rack">${tiles.join('')}</div>
      <div class="mj-controls">${view.legal.map(move => control('answer:' + move, actionName(move), Boolean(chosen))).join('')}</div>
    </section>
    <div class="mj-call-board">${boardPanel(view, l, true)}</div>
    ${chosen ? reveal(view, chosen) : ''}`;
}
