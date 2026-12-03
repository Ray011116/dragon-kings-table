import './mahjong.css';
import libraryLicense from './vendor/LICENSE.txt?raw';
import { Round, concealed, cpuMove, seats, waits, type Move } from './round';
import { meldName, meldText, tileFace, tileName } from './tiles';
import { boardPanel, names, resultPanel } from './table-view';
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

function rules() {
  return `<details class="mj-rules"><summary>玩法与桌规</summary><div>
    <p>你坐东，三家电脑依东、南、西、北顺序行动。点一张手牌打出。轮到你响应时，选吃、碰、杠、荣和或跳过。只有下家可以吃。荣和优先，其次是碰或杠。</p>
    <p>通常以四组顺子或刻子加一对将牌和牌，七对子和国士无双也可和。至少需要一个役，宝牌只增加番数。门前听牌可付 1,000 点立直，选定宣告牌后通常只能摸切。振听期间只能自摸和牌。</p>
    <p>东一局，四家各 25,000 点。无赤牌，允许食断，有一发、里宝牌、杠宝牌及杠里宝牌，开杠即时翻指示牌。禁止食替。立直要求余牌至少四张、手持至少 1,000 点。立直后暗杠须保持和牌拆解。仅可抢加杠。</p>
    <p>多人荣和采用头跳，由放铳者下家起最近的和家得点。支持九种九牌、四风连打、四家立直、四杠散了与流局满贯。荒牌自动查听，听牌与未听者分摊 3,000 点。流局遗留的立直棒列在桌上。本局结算即结束，无连庄、本场累积或半庄排名。</p>
    <p>牌河中红色底边标记立直宣告牌，淡色虚线标记已被鸣走的牌。</p>
    <details class="mj-license"><summary>规则库许可 · majiang-core 1.4.1</summary><pre>${libraryLicense}</pre></details>
  </div></details>`;
}


function instruction(r: Round, pickingRiichi: boolean) {
  if (r.ended) return '本局已结算';
  if (pickingRiichi) return '选择立直宣告牌';
  const seat = r.board.lunban;
  if (r.phase === 'dapai') return `${names[seat]}打出${tileName(r.lastTile!)}${r.moves(0).length > 1 ? '，请响应' : ''}`;
  if (r.phase === 'gang') return names[seat] + meldName(r.kan!) + (r.moves(0).includes('win') ? '，可以抢杠' : '');
  if (r.phase === 'fulou' && r.kan) return names[seat] + '明杠，等待岭上摸牌';
  if (seat) return names[seat] + (r.phase === 'fulou' ? '鸣牌后选牌' : '正在选牌');
  if (r.phase === 'fulou') return '鸣牌完成，请打一张牌';
  if (r.moves(0).includes('win')) return '可以自摸，或继续打牌';
  if (r.board.shoupai[0]!.lizhi) return '已立直，请打出摸入的牌';
  return '轮到你，请打一张牌';
}

function handPanel(round: Round, riichi: boolean) {
  const h = round.board.shoupai[0]!, moves = round.moves(0);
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
    ${waiting.length && !round.ended ? `<div class="mj-waits">${round.furiten(0) ? '振听 · 仅可自摸' : '听牌'}　${waiting.map(tileName).join('、')}</div>` : ''}
    ${controls.length ? `<div class="mj-controls">${controls.join('')}</div>` : ''}
  </section>`;
}

export function mount(root: HTMLElement, slot: Slot, exercise?: { kind: TrainingKind; leave: () => void }): () => void {
  const host = document.createElement('div');
  host.className = 'mj-table';
  root.replaceChildren(host);
  let round: Round | null = null, storageError = '', readError = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let overwrite = false, riichi = false, disposed = false;
  let practice: {kind:TrainingKind; index:number; answer?:string} | null = exercise ? { kind: exercise.kind, index: 0 } : null;
  let showRules = false;

  function save() {
    try { slot.write(round!.serialize(), round!.ended); storageError = '' }
    catch { storageError = '本步尚未保存。请在离开棋桌前重试。' }
  }
  function load() {
    try {
      const raw = slot.read();
      readError = false;
      round = raw === null ? new Round() : Round.restore(raw);
      if (raw === null) save();
    } catch { readError = true }
  }
  function advance(human: Move) {
    if (!round || !round.moves(0).includes(human)) return;
    round.step(seats.map(s => s === 0 ? human : cpuMove(round!, s)));
    riichi = false;
    save();
    paint();
  }
  function paint() {
    clearTimeout(timer);
    if (disposed) return;
    showRules = host.querySelector<HTMLDetailsElement>('.mj-rules')?.open ?? showRules;
    if (practice) {
      host.innerHTML = training[practice.kind].render(practice.index, practice.answer);
      return;
    }
    const header = `<header class="mj-header"><div><h1>日本麻将</h1><p>四人立直 · 东一局</p></div>
      ${!overwrite ? `<div class="mj-heading-controls">${button('beginner', '新手规则')}${button('practice', '离线何切')}${button('naki', '离线何鸣')}${round ? button('new', '重新开局') : ''}</div>` : ''}</header>`;
    if (readError || !round) {
      host.innerHTML = header + (readError ? `<p role="alert">未能读取本局存档。</p>${button('reload','重试读取')}` :
        `<p role="alert">无法恢复此存档。确认开新局将覆盖原记录。</p>${button('replace','确认覆盖并开局')}`);
      return;
    }
    if (overwrite) {
      host.innerHTML = header + `<section class="mj-confirm"><h2>覆盖本局存档？</h2><p>新局将重新洗牌。当前牌局和结算记录将被替换。</p>
      <div class="mj-controls">${button('cancel','保留本局',true)}${button('replace','确认覆盖并开局')}</div></section>`;
      host.querySelector<HTMLButtonElement>('[data-mj="cancel"]')?.focus();
      return;
    }
    host.innerHTML = header + (storageError ? `<div class="mj-error" role="alert">${storageError} ${button('retry','重试保存')}</div>` : '') +
      resultPanel(round.settlement) + boardPanel(round.tableView(0), round.ended ? undefined : round.board.lunban, round.phase === 'dapai') +
      handPanel(round, riichi) + rules();
    host.querySelector<HTMLDetailsElement>('.mj-rules')!.open = showRules;
    const options = round.moves(0);
    if (!storageError && options.length === 1 && options[0] === 'pass') {
      timer = setTimeout(() => { if (!disposed) advance('pass') }, round.phase === 'dapai' ? 460 : 270);
    }
  }
  function practiceClick(action: string) {
    if (!practice) return;
    const {index, kind, answer} = practice;
    const {count, prefix, choices} = training[kind];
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
      practice = {index, kind, answer:selected};
      paint();
      host.querySelector<HTMLElement>('.mj-practice-answer h2')?.focus();
      return;
    }
    const next = index + (action === 'next' ? 1 : action === 'prev' ? -1 : 0);
    if (next < 0 || next >= count) return;
    practice = {kind, index:next};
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
      practice = {kind:id, index:0};
      paint();
      host.querySelector<HTMLElement>('.mj-practice-heading h1')?.focus();
      return;
    }
    if (id === 'new') overwrite = true;
    else if (id === 'cancel') overwrite = false;
    else if (id === 'replace' && (overwrite || !round)) {
      round = new Round(); overwrite = false; riichi = false; save();
    }
    else if (id === 'reload') load();
    else if (id === 'retry') save();
    else if (round && !storageError && !overwrite) {
      if (id === 'toggle-riichi') riichi = !riichi;
      else { advance(id as Move); return }
    }
    paint();
  }
  if (!exercise) load();
  host.addEventListener('click', click);
  paint();
  return () => {
    disposed = true;
    clearTimeout(timer);
    host.removeEventListener('click', click);
    host.remove();
  };
}
