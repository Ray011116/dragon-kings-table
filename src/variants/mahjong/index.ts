import './mahjong.css';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import libraryLicense from './vendor/LICENSE.txt?raw';
import { Round, concealed, cpuMove, isMatchMode, isSeat, matchModes, seats, waits, type MatchMode, type Move } from './round';
import type { Seat } from './decision-view';
import { meldName, meldText, tileFace, tileName } from './tiles';
import { boardPanel, names, rankingPanel, resultPanel, resumeSummary } from './table-view';
import { practiceDiscards, practiceHtml, practicePuzzles } from './practice';
import { callPracticeHtml, callPracticeView, callPuzzleCount } from './call-practice';
import { beginnerChoices, beginnerCount, beginnerHtml } from './beginner';
export { describeRecord, mountReplay } from './replay';

type Slot = { read(): string | null; write(value: string, finished?: boolean): void };
const button = (id: string, text: string, strong = false) =>
  `<button type="button" class="mj-button${strong ? ' mj-primary' : ''}" data-mj="${id}">${text}</button>`;

const training = {
  practice:{count:practicePuzzles.length, prefix:'tile:',
    render:(index: number, answer?: string) => practiceHtml({index, discard:answer}),
    choices:(index: number) => practiceDiscards(practicePuzzles[index]!)},
  naki:{count:callPuzzleCount, prefix:'answer:', render:callPracticeHtml,
    choices:(index: number) => callPracticeView(index).legal},
  beginner:{count:beginnerCount, prefix:'answer:', render:beginnerHtml,
    choices:(index: number) => beginnerChoices(index).map(choice => choice.move)},
};
type TrainingKind = keyof typeof training;
function startPractice(kind: TrainingKind) {
  return {
    kind, index:0, answer:undefined as string | undefined,
    config:training[kind],
  };
}

function rules() {
  return `<details class="mj-rules"><summary>玩法与桌规</summary><div>
    <p>起始座位可选，默认东家。对手为三家电脑。每局依东、南、西、北顺序行动。点一张手牌打出。轮到你响应时，选吃、碰、杠、荣和或跳过。只有下家可以吃。荣和优先，其次是碰或杠。</p>
    <p>通常以四组顺子或刻子加一对将牌和牌，七对子和国士无双也可和。至少需要一个役，宝牌只增加番数。门前听牌可付 1,000 点立直，选定宣告牌后通常只能摸切。振听期间只能自摸和牌。</p>
    <p>四家各 25,000 点。无赤牌，允许食断，有一发、里宝牌、杠宝牌及杠里宝牌，开杠即时翻指示牌。禁止食替。立直要求余牌至少四张、手持至少 1,000 点。立直后暗杠须保持和牌拆解。仅可抢加杠。</p>
    <p>多人荣和采用头跳。支持九种九牌、四风连打、四家立直、四杠散了与流局满贯。荒牌自动查听，听牌与未听者分摊 3,000 点。</p>
    <p>东一局在首次结算时结束。东风局打东场，南风局打东场及南场。多局赛制支持庄家和牌、荒牌时听牌或中途流局时连庄，并带入本场及供托。末局庄家连庄时，若已达到 30,000 点并居首则结束比赛。有人跌到负分时提前结束。赛制不延长加场，终场剩余供托归首位。</p>
    <p>牌河中红色底边标记立直宣告牌，淡色虚线标记已被鸣走的牌。</p>
    <details class="mj-license"><summary>规则库许可 · majiang-core 1.4.1</summary><pre>${libraryLicense}</pre></details>
  </div></details>`;
}


function instruction(r: Round, pickingRiichi: boolean) {
  if (r.ended) return '本局已结算';
  if (pickingRiichi) return '选择立直宣告牌';
  const seat = r.board.lunban;
  if (r.phase === 'dapai') return `${names[seat]}打出${tileName(r.lastTile!)}${r.moves(r.humanSeat).length > 1 ? '，请响应' : ''}`;
  if (r.phase === 'gang') return names[seat] + meldName(r.kan!) + (r.moves(r.humanSeat).includes('win') ? '，可以抢杠' : '');
  if (r.phase === 'fulou' && r.kan) return names[seat] + '明杠，等待岭上摸牌';
  if (seat !== r.humanSeat) return names[seat] + (r.phase === 'fulou' ? '鸣牌后选牌' : '正在选牌');
  if (r.phase === 'fulou') return '鸣牌完成，请打一张牌';
  if (r.moves(r.humanSeat).includes('win')) return '可以自摸，或继续打牌';
  if (r.board.shoupai[r.humanSeat]!.lizhi) return '已立直，请打出摸入的牌';
  return '轮到你，请打一张牌';
}

function handPanel(round: Round, riichi: boolean) {
  const {humanSeat} = round;
  const h = round.board.shoupai[humanSeat]!, moves = round.moves(humanSeat);
  const hand = concealed(h).map(p => {
    const drawn = p.endsWith('_');
    const move: Move = riichi ? `riichi:${p}` : `discard:${p}`;
    return `<button type="button" class="mj-tile mj-large${drawn ? ' mj-drawn' : ''}" data-mj="${move}" aria-label="${riichi ? '立直打' : '打'}${tileName(p)}${drawn ? '（摸牌）' : ''}" ${moves.includes(move) ? '' : 'disabled'}>${tileFace(p)}</button>`;
  }).join('');
  const controls: string[] = [];
  if (moves.includes('win')) controls.push(button('win', round.phase === 'dapai' || round.phase === 'gang' ? '荣和' : '自摸', true));
  if (moves.some(m => m.startsWith('riichi:'))) controls.push(button('toggle-riichi', riichi ? '取消立直' : '立直 · 1,000 点', !riichi));
  for (const m of moves) {
    if (!m.startsWith('call:') && !m.startsWith('kan:')) continue;
    const meld = m.slice(m.indexOf(':') + 1);
    controls.push(button(m, meldName(meld) + ' · ' + meldText(meld)));
  }
  if (moves.includes('abort')) controls.push(button('abort', '九种九牌流局'));
  if (moves.includes('pass') && moves.length > 1) controls.push(button('pass', '跳过'));
  const waiting = waits(h);
  return `<section class="mj-hand"><div class="mj-hand-head"><h2>我的手牌</h2><span role="status">${instruction(round, riichi)}</span></div>
    <div class="mj-rack">${hand}</div>
    ${waiting.length && !round.ended ? `<div class="mj-waits">${round.furiten(humanSeat) ? '振听 · 仅可自摸' : '听牌'}　${waiting.map(tileName).join('、')}</div>` : ''}
    ${controls.length ? `<div class="mj-controls">${controls.join('')}</div>` : ''}
  </section>`;
}

export function mount(root: HTMLElement, slot: Slot, exercise?: { kind: TrainingKind; leave: () => void }): () => void {
  const host = document.createElement('div');
  host.className = 'mj-table';
  root.replaceChildren(host);
  const doc = host.ownerDocument, view = doc.defaultView;
  let round: Round | null = null, storageError = '', readError = false, invalidSave = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let awaitingResume = false, chooseFormat = false, riichi = false, disposed = false;
  let pendingMode: MatchMode | undefined, startError = '';
  let initialSeat: Seat = 0;
  let practice = exercise ? startPractice(exercise.kind) : null;
  let showRules = false;
  let focused = true;
  let stopWindowFocus: (() => void) | undefined;

  function save() {
    try { slot.write(round!.serialize(), round!.finished); storageError = '' }
    catch { storageError = '本步尚未保存。请在离开棋桌前重试。' }
  }
  function load() {
    try {
      const raw = slot.read();
      readError = false;
      round = raw === null ? null : Round.restore(raw);
      invalidSave = raw !== null && round === null;
      awaitingResume = round !== null && !round.finished;
    } catch { readError = true }
  }
  function advance(human: Move) {
    if (!round || !round.moves(round.humanSeat).includes(human)) return;
    const {humanSeat} = round;
    round.step(seats.map(s => s === humanSeat ? human : cpuMove(round!, s)));
    riichi = false;
    save();
    paint();
  }
  function startMatch(mode: MatchMode) {
    const next = new Round(undefined, mode, initialSeat);
    try { slot.write(next.serialize()); }
    catch { startError = '新局未保存。请重试开局。'; return; }
    round = next;
    awaitingResume = chooseFormat = invalidSave = riichi = false;
    pendingMode = undefined;
    startError = '';
  }
  function scheduleCpu() {
    clearTimeout(timer);
    if (disposed || doc.hidden || !focused || storageError || practice || awaitingResume || chooseFormat || !round) return;
    const options = round.moves(round.humanSeat);
    if (options.length === 1 && options[0] === 'pass') {
      timer = setTimeout(() => {
        if (focused && !doc.hidden) advance('pass');
      }, round.phase === 'dapai' ? 460 : 270);
    }
  }
  function onBlur() { focused = false; scheduleCpu() }
  function onFocus() { focused = true; scheduleCpu() }
  function onVisibilityChange() {
    if (doc.hidden) scheduleCpu();
    else onFocus();
  }
  function paint() {
    clearTimeout(timer);
    if (disposed) return;
    showRules = host.querySelector<HTMLDetailsElement>('.mj-rules')?.open ?? showRules;
    if (practice) {
      host.innerHTML = practice.config.render(practice.index, practice.answer);
      return;
    }
    const subtitle = round ? ' · ' + matchModes[round.mode].label : '';
    const header = `<header class="mj-header"><div><h1>日本麻将</h1><p>四人立直${subtitle}</p></div>
      ${!chooseFormat && !pendingMode ? `<div class="mj-heading-controls">${button('beginner', '新手规则')}${button('practice', '离线何切')}${button('naki', '离线何鸣')}${round && !awaitingResume && !storageError ? button('new', '重新开局') : ''}</div>` : ''}</header>`;
    if (readError) {
      host.innerHTML = header + `<p role="alert">未能读取本局存档。</p>${button('reload','重试读取')}`;
      return;
    }
    const newError = startError ? `<p role="alert">${startError}</p>` : '';
    if (pendingMode) {
      host.innerHTML = header + `<section class="mj-confirm" aria-labelledby="mj-overwrite-heading">
        <h2 id="mj-overwrite-heading">覆盖存档并开新局？</h2>
        <p>新赛制为${matchModes[pendingMode].label}，起始座位为${names[initialSeat]}。确认后会替换当前续局存档。</p>${newError}
        <div class="mj-controls">${round ? button('cancel','保留本局',true) : ''}
          ${button('back-format','返回选赛制',!round)}${button('confirm-start','确认覆盖并开局')}</div></section>`;
      host.querySelector<HTMLElement>(round ? '[data-mj="cancel"]' : '[data-mj="back-format"]')?.focus();
      return;
    }
    if (chooseFormat || !round) {
      const message = invalidSave ? '<p role="alert">无法恢复当前存档。开新局前会请你确认是否覆盖。</p>'
        : chooseFormat ? '<p>选好赛制后，再确认是否覆盖当前续局存档。</p>' : '';
      host.innerHTML = header + `<section class="mj-confirm"><h2>${round || invalidSave ? '选择新赛制' : '选择赛制并开局'}</h2>${message}${newError}
      <label class="mj-start-seat">起始座位 <select data-mj-initial-seat>
        ${seats.map(seat => `<option value="${seat}"${seat === initialSeat ? ' selected' : ''}>${names[seat]}</option>`).join('')}
      </select></label>
      <div class="mj-controls">${Object.entries(matchModes).map(([mode, format]) => button('start:' + mode, format.label)).join('')}
      ${round ? button('cancel','保留本局',true) : ''}</div></section>`;
      host.querySelector<HTMLButtonElement>('[data-mj="cancel"]')?.focus();
      return;
    }
    if (awaitingResume) {
      host.innerHTML = header + `<section class="mj-confirm" aria-labelledby="mj-resume-heading">
        <h2 id="mj-resume-heading">有一场未完成的对局</h2>${resumeSummary(round)}
        <div class="mj-controls">${button('resume','继续本局',true)}${button('new','另开一局')}</div></section>`;
      return;
    }
    host.innerHTML = header + (storageError ? `<div class="mj-error" role="alert">${storageError} ${button('retry','重试保存')}</div>` : '') +
      rankingPanel(round.ranking) + resultPanel(round.settlement) +
      (round.ended && !round.finished && !storageError ? `<div class="mj-controls">${button('advance-hand','继续比赛',true)}</div>` : '') +
      boardPanel(round.tableView(round.humanSeat), round.ended ? undefined : round.board.lunban, round.phase === 'dapai') + handPanel(round, riichi) + rules();
    host.querySelector<HTMLDetailsElement>('.mj-rules')!.open = showRules;
    scheduleCpu();
  }
  function practiceClick(action: string) {
    if (!practice) return;
    const {index, kind, answer, config:{count, prefix, choices}} = practice;
    if (action === 'back') {
      if (exercise) return exercise.leave();
      practice = null;
      paint();
      host.querySelector<HTMLElement>(`[data-mj="${kind}"]`)?.focus();
      return;
    }
    if (action.startsWith(prefix)) {
      const selected = action.slice(prefix.length);
      const valid: readonly string[] = choices(index);
      if (answer !== undefined || !valid.includes(selected)) return;
      practice.answer = selected;
      paint();
      host.querySelector<HTMLElement>('.mj-practice-answer h2')?.focus();
      return;
    }
    if (action !== 'next' && action !== 'prev' && action !== 'retry') return;
    const next = index + (action === 'next' ? 1 : action === 'prev' ? -1 : 0);
    if (next < 0 || next >= count) return;
    practice.index = next;
    practice.answer = undefined;
    paint();
    host.querySelector<HTMLElement>('.mj-practice-heading h1')?.focus();
  }
  function click(event: MouseEvent) {
    const btn = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[data-mj], button[data-mj-practice]') : null;
    if (!btn || !host.contains(btn) || btn.disabled || disposed) return;
    if (practice) {
      if (btn.dataset.mjPractice) practiceClick(btn.dataset.mjPractice);
      return;
    }
    const id = btn.dataset.mj!;
    if (id === 'practice' || id === 'naki' || id === 'beginner') {
      practice = startPractice(id);
      paint();
      host.querySelector<HTMLElement>('.mj-practice-heading h1')?.focus();
      return;
    }
    if (id === 'resume') awaitingResume = false;
    else if (id === 'new') { chooseFormat = true; initialSeat = 0; }
    else if (id === 'cancel' || id === 'back-format') {
      pendingMode = undefined;
      startError = '';
      if (id === 'cancel') chooseFormat = false;
    }
    else if (id.startsWith('start:') && !readError && !pendingMode && (chooseFormat || !round)) {
      const mode = id.slice(6);
      const seat = Number(host.querySelector<HTMLSelectElement>('[data-mj-initial-seat]')?.value);
      if (!isMatchMode(mode) || !isSeat(seat)) return;
      initialSeat = seat;
      if (round || invalidSave) pendingMode = mode;
      else startMatch(mode);
    }
    else if (id === 'confirm-start' && pendingMode) startMatch(pendingMode);
    else if (id === 'reload') load();
    else if (id === 'retry') save();
    else if (round && !storageError && !chooseFormat && !awaitingResume) {
      if (id === 'advance-hand' && round.ended && !round.finished) { round.advanceHand(); save() }
      else if (id === 'toggle-riichi') riichi = !riichi;
      else { advance(id as Move); return }
    }
    paint();
    if (id === 'cancel') host.querySelector<HTMLElement>(awaitingResume ? '[data-mj="resume"]' : '[data-mj="new"]')?.focus();
  }
  if (!exercise) load();
  host.addEventListener('click', click);
  doc.addEventListener('visibilitychange', onVisibilityChange);
  view?.addEventListener('blur', onBlur);
  view?.addEventListener('focus', onFocus);
  if (isTauri()) {
    // A native window can regain focus before the embedded document does.
    void getCurrentWindow().onFocusChanged(({payload}) => {
      if (!disposed) (payload ? onFocus : onBlur)();
    }).then(unlisten => {
      if (disposed) unlisten();
      else stopWindowFocus = unlisten;
    }).catch(() => {});
  }
  paint();
  return () => {
    disposed = true;
    clearTimeout(timer);
    host.removeEventListener('click', click);
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    view?.removeEventListener('blur', onBlur);
    view?.removeEventListener('focus', onFocus);
    stopWindowFocus?.();
    host.remove();
  };
}
