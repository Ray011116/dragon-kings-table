import type { DecisionView, HandEvent, Move, ReplayDecision, SeatBoard } from './decision-view';
import { evaluateEfficiency, type Candidate } from './efficiency';
import { Round, concealed, matchModes } from './round';
import { boardPanel, matchResultLabel, names, rankingPanel, resultLabel, resultPanel } from './table-view';
import { meldName, meldText, tileFace, tileName } from './tiles';
import { Shoupai } from './vendor/core.js';

type Replay = NonNullable<ReturnType<typeof Round.replayFromSave>>;
export interface ReplayPosition { index: number; revealed: boolean }
const kinds = {draw:'摸牌后', afterCall:'鸣牌后', replyDiscard:'响应弃牌', replyKan:'响应加杠'};

export function describeRecord(raw: string): {title: string; moves: number; result: string; finished: boolean} {
  const round = Round.restore(raw);
  if (!round) throw new Error('无效的麻将牌谱');
  return {title:matchModes[round.mode].label, moves:round.humanDecisions,
    result:round.ranking ? matchResultLabel(round.ranking) : resultLabel(round.settlement), finished:round.finished};
}

function moveText(move: Move, kind: DecisionView['kind']) {
  if (move === 'win') return kind === 'replyDiscard' || kind === 'replyKan' ? '荣和' : '自摸';
  if (move === 'pass') return '跳过';
  if (move === 'abort') return '九种九牌流局';
  const value = move.slice(move.indexOf(':') + 1);
  if (move.startsWith('call:') || move.startsWith('kan:')) return meldName(value) + ' ' + meldText(value);
  const action = (value.endsWith('_') ? '摸切 ' : '打出 ') + tileName(value);
  return move.startsWith('riichi:') ? '立直宣告 · ' + action : action;
}

function eventText(event: HandEvent) {
  if ('dapai' in event) return names[event.dapai.l] + '打出' + tileName(event.dapai.p);
  if ('fulou' in event) return names[event.fulou.l] + meldName(event.fulou.m) + ' ' + meldText(event.fulou.m);
  if ('gang' in event) return names[event.gang.l] + meldName(event.gang.m) + ' ' + meldText(event.gang.m);
  if ('kaigang' in event) return '翻开杠宝指示牌' + tileName(event.kaigang.baopai);
  if ('zimo' in event) return names[event.zimo.l] + '摸牌';
  if ('gangzimo' in event) return names[event.gangzimo.l] + '岭上摸牌';
  return '';
}

function handPanel(board: SeatBoard, hidden = false) {
  const tiles = concealed(Shoupai.fromString(board.ownHand)).map(p =>
    `<span class="mj-tile mj-large${p.endsWith('_') ? ' mj-drawn' : ''}" title="${tileName(p)}${p.endsWith('_') ? '（摸牌）' : ''}">${tileFace(p)}</span>`,
  );
  const player = names[board.playerSeat ?? 0];
  return `<section class="mj-hand" aria-label="${player}可见手牌"><h2>${player}手牌</h2>
    <div class="mj-rack">${tiles.join('')}${hidden ? '<span class="mj-tile mj-large mj-drawn mj-hidden-tile" title="下一决策的摸牌" aria-label="下一决策的摸牌，牌面隐藏">?</span>' : ''}</div>
  </section>`;
}

function trigger(view: DecisionView) {
  const last = view.history.at(-1);
  if (last && 'dapai' in last) return { seat:last.dapai.l, discard:true, text:eventText(last) };
  if (last && 'gang' in last) return { seat:last.gang.l, discard:false, text:eventText(last) };
  return {seat:view.seat, discard:false, text:kinds[view.kind]};
}

function outcome(decision: ReplayDecision) {
  const {actual, before, events, settles} = decision;
  const lines: string[] = [];
  const visible = [...events];
  const first = visible[0];
  if (actual.startsWith('call:')) {
    if (first && 'fulou' in first && first.fulou.l === before.seat && first.fulou.m === actual.slice(5)) visible.shift();
    else lines.push('本次鸣牌未生效。');
  } else if (actual.startsWith('discard:') || actual.startsWith('riichi:') || actual.startsWith('kan:')) {
    visible.shift();
  }
  const sequence = visible.map(eventText).filter(Boolean);
  if (sequence.length) lines.push(sequence.join('，') + '。');
  if (settles) lines.push('本步进入结算。');
  return `<section class="mj-replay-action" aria-label="本步实走">
    <h2>实走 · ${moveText(actual, before.kind)}</h2>${lines.length ? `<p>${lines.join('')}</p>` : ''}
  </section>`;
}

function scoreRow(candidate: Candidate, kind: DecisionView['kind'], actual?: Move) {
  const chosen = candidate.move === actual;
  const name = moveText(candidate.move, kind);
  let detail: string;
  if (candidate.kind === 'efficiency') {
    const {shanten, effectiveCopies, effectiveTiles} = candidate.value;
    const tiles = effectiveTiles.map(t => tileName(t.tile) + ' ×' + t.unseen).join('、');
    const follow = candidate.bestFollowUps?.map(tileName).join('、');
    detail = `<strong>${shanten === 0 ? '听牌' : shanten + ' 向听'} · 有效 ${effectiveCopies} 张</strong>
      ${tiles ? `<span>${tiles}</span>` : ''}${follow ? `<span>按牌效可接打 ${follow}</span>` : ''}`;
  } else {
    detail = candidate.kind === 'win' ? '以此牌和牌' : candidate.kind === 'endHand' ? '结束本局' : '需等待岭上摸牌';
  }
  return `<tr${chosen ? ' class="mj-replay-selected"' : ''}><th scope="row">${name}${chosen ? ' <small>实走</small>' : ''}</th><td>${detail}</td></tr>`;
}

function efficiencyPanel(view: DecisionView, actual?: Move) {
  return `<details class="mj-efficiency" open><summary>决策前的牌效</summary>
    <p>按当时可见牌计算未见张数。吃碰结果包含一次合法后续打牌。牌效衡量向听和进张。</p>
    <table><thead><tr><th scope="col">可选动作</th><th scope="col">向听与有效牌</th></tr></thead>
    <tbody>${evaluateEfficiency(view).map(row => scoreRow(row, view.kind, actual)).join('')}</tbody></table>
  </details>`;
}

const control = (id: string, text: string, disabled = false, primary = false) =>
  `<button type="button" class="mj-button${primary ? ' mj-primary' : ''}" data-mj-replay="${id}"${disabled ? ' disabled' : ''}>${text}</button>`;

export function replayHtml(replay: Replay, position: ReplayPosition) {
  const {index, revealed} = position;
  const count = replay.decisions.length;
  const step = replay.decisions[index];
  const endLabel = replay.ranking ? '终场排名' : replay.settlement ? '结算' : '存档停点';
  const titleText = matchModes[replay.mode].label;
  const perspective = replay.mode === 'east-one' ? names[replay.last.playerSeat ?? 0] : '玩家';
  const header = `<header class="mj-header"><div><h1>${titleText}复盘</h1><p>${perspective}视角 · 只读</p></div></header>
    <nav class="mj-replay-nav" aria-label="回放导航">
      <label>跳转至 <select data-mj-replay="jump">
        ${replay.decisions.map(({before},i) => `<option value="${i}"${index === i ? ' selected' : ''}>${before.handLabel ? before.handLabel + ' · ' : ''}第 ${i + 1} 个决策</option>`).join('')}
        <option value="${count}"${index === count ? ' selected' : ''}>${endLabel}</option>
      </select></label>
      <div class="mj-controls">${control('prev','上一决策', index === 0)}
        ${step ? control('reveal',revealed ? '回到决策前' : '显示实走', false, !revealed) : ''}
        ${control('next',step && index + 1 === count ? '查看' + endLabel : '下一决策', !step)}
      </div>
    </nav>`;
  if (!step) {
    const status = replay.ranking ? '比赛已结算' : replay.settlement ? '本局结算' : '存档停在这里';
    return header + `<h2 class="mj-replay-state" tabindex="-1">${status}</h2>` + rankingPanel(replay.ranking) + resultPanel(replay.settlement) +
      boardPanel(replay.last) + handPanel(replay.last) + (replay.pending ? efficiencyPanel(replay.pending) : '');
  }
  const context = trigger(step.before);
  const state = `第 ${index + 1} / ${count} 个决策 · ${revealed ? '实走后' : '决策前'}`;
  const board = revealed ? step.after : step.before;
  const title = `<h2 class="mj-replay-state" tabindex="-1">${state}</h2>`;
  return header + title + (revealed ? outcome(step) : `<p class="mj-replay-context">${context.text}</p>`) +
    boardPanel(board, revealed ? undefined : context.seat, context.discard) + handPanel(board, revealed && step.nextDrawHidden) +
    efficiencyPanel(step.before, revealed ? step.actual : undefined);
}

export function mountReplay(root: HTMLElement, raw: string): () => void {
  const host = document.createElement('div');
  host.className = 'mj-table mj-replay';
  root.replaceChildren(host);
  const replay = Round.replayFromSave(raw);
  if (!replay) {
    host.innerHTML = '<header class="mj-header"><h1>麻将复盘</h1></header><p role="alert">无法读取此牌谱。</p>';
    return () => host.remove();
  }
  const position: ReplayPosition = {index:0, revealed:false};
  const paint = () => { host.innerHTML = replayHtml(replay, position) };
  function navigate(index: number) {
    if (!Number.isInteger(index) || index < 0 || index > replay!.decisions.length) return;
    position.index = index;
    position.revealed = false;
    paint();
    host.querySelector<HTMLElement>('.mj-replay-state')?.focus();
  }
  function click(event: MouseEvent) {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[data-mj-replay]') : null;
    if (!button || button.disabled) return;
    switch (button.dataset.mjReplay) {
      case 'prev': navigate(position.index - 1); break;
      case 'next': navigate(position.index + 1); break;
      case 'reveal':
        position.revealed = !position.revealed;
        paint();
        host.querySelector<HTMLButtonElement>('[data-mj-replay="reveal"]')?.focus();
        break;
    }
  }
  function jump(event: Event) {
    const input = event.target;
    if (input instanceof HTMLSelectElement && input.dataset.mjReplay === 'jump') navigate(Number(input.value));
  }
  host.addEventListener('click', click);
  host.addEventListener('change', jump);
  paint();
  return () => {
    host.removeEventListener('click', click);
    host.removeEventListener('change', jump);
    host.remove();
  };
}
