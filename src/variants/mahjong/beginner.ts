import type { Move } from './decision-view';
import { concealed, seats, waits, type Round } from './round';
import { boardPanel } from './table-view';
import { tileFace, tileName } from './tiles';
import { trainingRound } from './training-round';
import { Shoupai } from './vendor/core.js';

const lessons = [
  {title:'摸切与手切', tip:'轮到你时先摸一张，手牌变成 14 张。通常再打一张，回到 13 张，轮到下一家。刚摸到的牌单独放在右侧。',
    prompt:'哪一个动作是摸切？',
    choices:[{move:'discard:m1', label:'打出一万'},{move:'discard:z7_', label:'打出红中'}]},
  {title:'什么时候能立直', tip:'听牌是指手牌再来一张就能成形。在本桌，门前手牌打出宣告牌后必须仍然听牌，且至少有 1,000 点和四张牌山余牌。',
    prompt:'打出哪张牌时，可以同时宣告立直？',
    choices:[{move:'riichi:m1', label:'立直，打一万'},{move:'riichi:z7_', label:'立直，打红中'}]},
  {title:'自己打过的牌与振听', tip:'你坐东。先看自己的牌河，再看南家最新打出的四索。荣和是用别人的弃牌完成自己的手牌。',
    prompt:'此时能荣和四索吗？',
    choices:[{move:'win', label:'荣和四索'},{move:'pass', label:'跳过，继续摸打'}]},
] as const;

export const beginnerCount = lessons.length;
export const beginnerChoices = (index: number) => lessons[index]!.choices;

function act(round: Round, seat: number, move: Move) {
  round.step(seats.map(s => s === seat ? move : 'pass'));
}

export function beginnerRound(index: number) {
  if (index === 0) return trainingRound('m1247p1367s289z55', ['z7']);
  if (index === 1) return trainingRound('m123456p789s34z55', ['z7']);
  const round = trainingRound('m123p456s23z55566', ['s1','s4']);
  act(round, 0, 'discard:s1_');
  act(round, 0, 'pass');
  act(round, 1, 'discard:s4_');
  return round;
}

export function beginnerAnswer(index: number, answer: string) {
  const choice = beginnerChoices(index).find(c => c.move === answer);
  if (!choice) return null;
  const round = beginnerRound(index);
  const legal = round.moves(0).includes(choice.move);
  let explanation: string;
  if (index === 0) {
    if (!legal) throw new Error('摸切课程的弃牌应合法');
    const drawn = choice.move.endsWith('_');
    act(round, 0, choice.move);
    explanation = drawn ? '红中是刚摸到的牌，直接打出叫摸切。' : '打一万也合法，但它来自原来的手牌，叫手切。刚摸到的红中会留在手里。';
    return {correct:drawn, explanation:explanation + ' 弃牌进入东家牌河，你手里剩 13 张。', after:round.tableView(0)};
  }
  if (index === 1) {
    if (!legal) return {correct:false, explanation:'普通打一万是合法的，但打掉它会拆开一二三万，手牌不再听牌，不能用它宣告立直。'};
    act(round, 0, choice.move);
    const waiting = waits(round.board.shoupai[0]!).map(tileName).join('、');
    act(round, 0, 'pass');
    explanation = `打红中后仍听${waiting}，所以可以立直。宣告牌未被荣和后，桌上收取 ${round.pot.toLocaleString('zh-CN')} 点供托。立直后通常只能摸切。`;
    return {correct:true, explanation, after:round.tableView(0)};
  }
  const waiting = waits(round.board.shoupai[0]!).map(tileName).join('、');
  if (!round.furiten(0)) throw new Error('振听课程应触发舍牌振听');
  explanation = `你听${waiting}，但自己打过一索，所以所有听牌都不能荣和，南家的四索也一样。振听时若自己摸到和牌，仍可自摸。`;
  return {correct:legal, explanation};
}

const control = (id: string, label: string, disabled = false) =>
  `<button class="mj-button" type="button" data-mj-practice="${id}"${disabled ? ' disabled' : ''}>${label}</button>`;

export function beginnerHtml(index: number, answer?: string) {
  const lesson = lessons[index]!;
  const round = beginnerRound(index);
  const feedback = answer === undefined ? null : beginnerAnswer(index, answer);
  const board = feedback?.after ?? round.tableView(0);
  const tiles = concealed(Shoupai.fromString(board.ownHand)).map(tile =>
    `<span class="mj-tile mj-large${tile.endsWith('_') ? ' mj-drawn' : ''}" title="${tileName(tile)}${tile.endsWith('_') ? '（刚摸到）' : ''}">${tileFace(tile)}</span>`);
  return `<header class="mj-header mj-practice-heading"><div><h1 tabindex="-1">新手规则</h1>
    <p>第 ${index + 1} / ${beginnerCount} 课 · ${lesson.title}</p></div>${control('back','返回本局')}</header>
    <div class="mj-practice-nav">${control('prev','上一课',index === 0)}${control('next','下一课',index + 1 === beginnerCount)}
      ${feedback ? control('retry','重做本课') : ''}</div>
    <section class="mj-hand mj-beginner"><h2>${lesson.prompt}</h2><p>${lesson.tip}</p>
      <div class="mj-rack" aria-label="东家手牌">${tiles.join('')}</div>
      <div class="mj-controls">${lesson.choices.map(c => control('answer:' + c.move,c.label,Boolean(feedback))).join('')}</div>
    </section>
    ${feedback ? `<section class="mj-efficiency mj-practice-answer" aria-label="新手课程结果">
      <h2 tabindex="-1">${feedback.correct ? '答对了' : '再想一步'}</h2><p>${feedback.explanation}</p></section>` : ''}
    <div class="mj-call-board">${boardPanel(board, index === 2 ? 1 : 0, index === 2 || Boolean(feedback?.after))}</div>`;
}
