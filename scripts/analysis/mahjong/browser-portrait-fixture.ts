import '../../../src/style.css';
import '../../../src/variants/library.css';
import { overviewHTML, shellHTML } from '../../../src/table-shell';
import { defaultPreferences } from '../../../src/table-preferences';
import { mount } from '../../../src/variants/mahjong';
import { dailyAnswerKey } from '../../../src/variants/mahjong/daily-practice';

export interface PortraitFixture {
  width: number;
  scale: number;
  call: string;
  ron: string;
  tsumo: string;
  south: string;
}

const {width, scale, ...saves} = (window as Window & {portrait: PortraitFixture}).portrait;
const at = (selector: string) => {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error('Missing ' + selector);
  return element;
};
const action = (id: string) => at(`[data-mj="${id}"]`);
let cleanup: (() => void) | undefined;
let raw: string | null = null;
let writes = 0;
let left = false;
const scaled = new WeakSet<HTMLElement>();

function scaleText() {
  // Read all base sizes before writing any of them, so descendants inherit once.
  const elements = [...document.querySelectorAll<HTMLElement>('.shell *:not(.mj-tile, .mj-tile *)')];
  for (const element of elements) {
    if (scaled.has(element)) element.style.removeProperty('font-size');
  }
  const fontSizes = elements.map(element => parseFloat(getComputedStyle(element).fontSize));
  elements.forEach((element, index) => {
    element.style.fontSize = fontSizes[index]! * scale + 'px';
    scaled.add(element);
  });
}

function open(save: string | null, exercise = false) {
  cleanup?.();
  raw = save;
  writes = 0;
  left = false;
  document.body.innerHTML = shellHTML({
    desk:'mahjong', route:exercise ? 'variant-rules' : 'variant-play',
    detail: exercise ? undefined : 'detailMatch', preferences:defaultPreferences,
  }, `<div data-table-root><div class="table-record-tools">${exercise ? '' :
    '<button class="button" type="button">保存棋谱</button><button class="button" type="button">本桌棋谱</button>'}</div>
    <p class="table-record-feedback" role="status"></p><div data-table-body></div></div>`);
  cleanup = mount(at('[data-table-body]'), {
    read: () => raw,
    write: value => { raw = value; writes++; },
  }, exercise ? {kind:'beginner', leave:() => { left = true; }} : undefined);
  scaleText();
  window.scrollTo(0, 0);
}

function click(element: HTMLElement, repaint = true) {
  element.scrollIntoView({block:'center', inline:'nearest'});
  const box = element.getBoundingClientRect();
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  if (!hit || !element.contains(hit)) throw new Error('Control covered: ' + element.textContent?.trim());
  if (element instanceof HTMLButtonElement && element.disabled) throw new Error('Disabled action');
  element.click();
  if (repaint) scaleText();
}

function checkLayout(label: string) {
  const root = at('.mj-table');
  const main = at('main');
  if (document.documentElement.scrollWidth > width || main.scrollWidth > main.clientWidth ||
      root.scrollWidth > root.clientWidth) {
    const offenders = [...root.querySelectorAll<HTMLElement>('.mj-result, .mj-balances > div, .mj-reveal')]
      .filter(element => element.scrollWidth > element.clientWidth)
      .map(element => (element.className || element.textContent?.trim()) + ' ' + element.scrollWidth + '/' + element.clientWidth);
    throw new Error(label + ' overflows horizontally (table ' + root.scrollWidth + '/' + root.clientWidth +
      '; ' + offenders.join(', ') + ')');
  }
  for (const cell of root.querySelectorAll<HTMLElement>('.mj-balances > div')) {
    if (cell.scrollWidth > cell.clientWidth) throw new Error(label + ' overlapping scores: ' + cell.textContent?.trim());
  }
  const buttons = [...root.querySelectorAll<HTMLElement>('.mj-button, .mj-start-seat select, .mj-daily-all summary')];
  const controls = buttons.map(button => button.getBoundingClientRect());
  const tiles = [...root.querySelectorAll<HTMLElement>('.mj-rack .mj-tile')].map(tile => tile.getBoundingClientRect());
  const status = root.querySelector('.mj-hand-head [role="status"]')?.getBoundingClientRect();
  for (const [i, box] of controls.entries()) {
    const button = buttons[i]!;
    if (!box.width || box.left < 0 || box.right > width ||
        button.scrollWidth > button.clientWidth || button.scrollHeight > button.clientHeight) {
      throw new Error(label + ' clipped button: ' + button.textContent?.trim());
    }
    const overlap = [...controls.slice(i + 1), ...tiles, ...(status ? [status] : [])].some(other =>
      box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top);
    if (overlap) throw new Error(label + ' overlapping button: ' + button.textContent?.trim());
    button.scrollIntoView({block:'center', inline:'nearest'});
    const centered = button.getBoundingClientRect();
    const hit = document.elementFromPoint(centered.x + centered.width / 2, centered.y + centered.height / 2);
    if (!hit || !button.contains(hit)) throw new Error(label + ' covered button: ' + button.textContent?.trim());
  }
  if (status && (status.left < 0 || status.right > width)) throw new Error(label + ' clipped hand status');
}

function expectText(selector: string, text: string) {
  if (!at(selector).textContent?.includes(text)) throw new Error('Expected ' + text);
}

try {
  if (window.innerWidth !== width) throw new Error('Unexpected viewport width');
  open(saves.call);
  click(action('resume'));
  expectText('.mj-hand-head [role="status"]', '请响应');
  expectText('.mj-hand .mj-controls', '吃');
  expectText('.mj-hand .mj-controls', '碰');
  expectText('.mj-hand .mj-controls', '明杠');
  checkLayout('multiple calls');
  click(at('.mj-hand [data-mj^="call:"]'));
  checkLayout('discard after call');
  click(at('.mj-hand button[data-mj^="discard:"]:enabled'));
  if (writes !== 2) throw new Error('Call and discard did not save');

  for (const [save, label] of [[saves.ron, '荣和'], [saves.tsumo, '自摸']] as const) {
    open(save);
    click(action('resume'));
    expectText('[data-mj="win"]', label);
    checkLayout(label);
    click(action('win'));
    expectText('.mj-result h2', label);
    checkLayout(label + ' result');
  }

  open(saves.south);
  expectText('.mj-resume-summary', '南一局');
  checkLayout('resume');
  click(action('new'));
  const seatChoice = () => at('[data-mj-initial-seat]') as HTMLSelectElement;
  if (seatChoice().value !== '0') throw new Error('Initial seat does not default to East');
  seatChoice().value = '3';
  checkLayout('format choices');
  click(action('start:east'));
  expectText('.mj-confirm', '起始座位为北家');
  checkLayout('confirm replacement');
  click(action('back-format'));
  if (seatChoice().value !== '3') throw new Error('Returning to formats lost the selected seat');
  click(action('start:east'));
  click(action('cancel'));
  if (raw !== saves.south || writes) throw new Error('Cancel changed the saved match');
  checkLayout('resume after cancel');
  click(action('resume'));
  checkLayout('resumed South One');

  open(null);
  seatChoice().value = '2';
  click(action('start:east-one'));
  if (writes !== 1 || JSON.parse(raw!).initialSeat !== 2) throw new Error('Starting seat was not saved');
  expectText('.mj-seat-0 .mj-seat-head', '西家你');
  expectText('.mj-hand-head [role="status"]', '东家正在选牌');
  if (document.querySelectorAll('.mj-hand .mj-rack .mj-tile').length !== 13) throw new Error('Human drew before the dealer');
  checkLayout('West seat opening');

  const practice = {desk:'mahjong', route:'practice', preferences:defaultPreferences} as const;
  document.body.innerHTML = shellHTML(practice, overviewHTML(practice, {}, undefined));
  if (document.querySelector('[data-route="variant-daily-discard"]')) throw new Error('Daily practice menu still reachable');
  for (const route of ['variant-rules', 'variant-practice', 'variant-practice-extra']) {
    at(`main [data-route="${route}"]`);
  }

  const oldAnswer = JSON.stringify({version:1, date:'2026-12-11', discard:'p8'});
  localStorage.setItem(dailyAnswerKey, oldAnswer);
  open(saves.south, true);
  checkLayout('beginner drill');
  click(at('button[data-mj-practice^="answer:"]:enabled'));
  at('.mj-practice-answer');
  checkLayout('beginner feedback');
  click(at('[data-mj-practice="back"]'), false);
  if (!left || raw !== saves.south || writes) throw new Error('Practice changed the saved match');

  open(saves.south);
  if (document.querySelector('[data-mj="daily"]')) throw new Error('Daily practice table entry still reachable');
  click(action('beginner'));
  click(at('button[data-mj-practice^="answer:"]:enabled'));
  at('.mj-practice-answer');
  click(at('[data-mj-practice="back"]'));
  if (raw !== saves.south || writes) throw new Error('Returning to the table changed the saved match');
  if (localStorage.getItem(dailyAnswerKey) !== oldAnswer) throw new Error('Play or practice changed the old daily answer');
  document.body.dataset.result = 'PASS';
} catch (error) {
  document.body.dataset.result = error instanceof Error ? error.message : String(error);
} finally {
  cleanup?.();
}
