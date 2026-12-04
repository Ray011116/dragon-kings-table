import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { dailyDiscardPuzzle } from '../../../src/variants/mahjong/daily-practice';
import { practiceAnswer, practiceDiscards } from '../../../src/variants/mahjong/practice';
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from '../../windows-app-test';
import { fixtureSave } from './fixture';

const [exe, localDate] = process.argv.slice(2);
assert(exe, 'Pass the Tauri Debug executable with the daily route connected');
if (localDate !== undefined) assert.match(localDate, /^\d{4}-\d{2}-\d{2}$/);
const profile = await mkdtemp(join(tmpdir(), 'dkt-mahjong-daily-'));
let port = await openPort();
let app = spawnPreview(resolve(exe), profile, port);
const watchdog = setTimeout(() => { app.kill(); throw new Error('Mahjong daily practice smoke timed out') }, 50_000);
let client: Awaited<ReturnType<typeof connectToApp>> | undefined;

async function prepareWebview(w: Awaited<ReturnType<typeof connectToApp>>) {
  await w.call('Network.enable');
  await w.call('Network.emulateNetworkConditions', {offline:true, latency:0, downloadThroughput:0, uploadThroughput:0});
  await w.call('Emulation.setDeviceMetricsOverride', {width:360, height:780, deviceScaleFactor:1, mobile:true});
  await wait(() => w.evaluate('!navigator.onLine && innerWidth === 360'), '360px offline WebView');
  if (localDate) {
    await w.evaluate(`(() => {
      const RealDate = window.Date;
      const date = new RealDate(${JSON.stringify(localDate + 'T12:00:00')});
      if (!Number.isFinite(+date)) throw new Error('Invalid smoke date');
      window.Date = new Proxy(RealDate, {
        construct(target, args) { return new target(...(args.length ? args : [+date])); },
        get(target, property) { return property === 'now' ? () => +date : Reflect.get(target, property); },
      });
    })()`);
  }
}

try {
  client = await connectToApp(port);
  const w = client;
  await prepareWebview(w);
  const key = 'dragon-kings-table.variant.mahjong';
  const raw = fixtureSave();
  await w.evaluate(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(raw)})`);
  await switchTable(w, 'mahjong');
  await w.click('main [data-route="variant-play"]');
  await w.click('[data-mj="daily"]');

  const snapshot = () => w.evaluate<string>(`localStorage.getItem(${JSON.stringify(key)})`);
  const act = (id: string) => w.click(`[data-mj-practice="${id}"]`);
  const result = () => w.text('.mj-practice-answer');
  const currentDate = await w.evaluate<number>('Date.now()');
  const {puzzle, dateLabel} = dailyDiscardPuzzle(new Date(currentDate));
  if (localDate) assert.equal(dateLabel, localDate);
  const legal = practiceDiscards(puzzle);
  const first = practiceAnswer(puzzle, legal[0]!)!;
  const actionFor = (tile: string) => legal.find(discard => discard.slice(0, 2) === tile)!;
  const best = first.best.map(row => actionFor(row.tile));
  const bestValue = first.best[0]!.value;
  const lowerCopies = first.rows.find(({value}) => value.shanten === bestValue.shanten && value.effectiveCopies < bestValue.effectiveCopies);
  const higherShanten = first.rows.find(({value}) => value.shanten > bestValue.shanten);

  assert.equal(await snapshot(), raw);
  await wait(async () => (await w.text('.mj-practice-heading h1')) === '每日何切', 'daily puzzle opens');
  assert.equal(await w.text('.mj-practice-heading time'), dateLabel);
  assert.equal(await w.count('.mj-rack .mj-tile'), 14);
  assert.equal(await result(), null);
  assert.ok(await w.evaluate('document.documentElement.scrollWidth <= 360'));
  const visibleHand = () => w.evaluate<string[]>(`Array.from(document.querySelectorAll('.mj-rack .mj-tile'),
    button => button.getAttribute('data-mj-practice'))`);
  const hand = await visibleHand();
  async function checkAnswer(discard: string, expected: RegExp) {
    await act('tile:' + discard);
    assert.match(await result() ?? '', expected);
    assert.ok(await w.evaluate(`document.documentElement.scrollWidth <= 360 &&
      document.querySelector('.mj-practice-answer').getBoundingClientRect().bottom <= innerHeight &&
      !document.querySelector('.mj-daily-all').open`));
    await w.click('.mj-daily-all summary');
    assert.ok(await w.evaluate("document.querySelector('.mj-daily-all').open && document.documentElement.scrollWidth <= 360"));
    await act('retry');
    assert.equal(await result(), null);
    assert.equal(await w.text('.mj-practice-heading time'), dateLabel);
    assert.deepEqual(await visibleHand(), hand);
  }
  for (const discard of best) await checkAnswer(discard, best.length > 1 ? /选中了并列首选/ : /选中了牌效首选/);
  if (lowerCopies) {
    await checkAnswer(actionFor(lowerCopies.tile), new RegExp(`多 ${bestValue.effectiveCopies - lowerCopies.value.effectiveCopies} 张有效牌`));
  }
  if (higherShanten) {
    await checkAnswer(actionFor(higherShanten.tile), new RegExp(`少 ${higherShanten.value.shanten - bestValue.shanten} 向听`));
  }
  const lastDiscard = best.at(-1)!;
  await act('tile:' + lastDiscard);
  const savedFeedback = await result();
  assert.match(savedFeedback ?? '', /选中了/);
  await sleep(1000);
  assert.equal(await snapshot(), raw);
  assert.equal(await w.evaluate<string>(`document.querySelector('[data-mj-practice="back"]').click();
    localStorage.getItem(${JSON.stringify(key)})`), raw);
  await w.click('[data-mj="resume"]');
  await wait(async () => await snapshot() !== raw, 'original CPU advances after return');
  await w.click('[data-record-tool="library"]');
  await w.click('[data-table-open]');
  await wait(async () => (await w.text('.mj-replay-state'))?.includes('决策前'), 'original SQLite record opens');
  await w.click('.desk-bottom [data-route="practice"]');
  await w.click('main [data-route="variant-daily-discard"]');
  await wait(async () => (await w.text('.mj-practice-heading h1')) === '每日何切', 'daily puzzle from practice menu');
  assert.equal(await w.text('.mj-practice-heading time'), dateLabel);
  assert.deepEqual(await visibleHand(), hand);
  assert.equal(await result(), savedFeedback);
  assert.equal(await w.evaluate<string>("document.querySelector('.mj-practice-choice').dataset.mjPractice"), 'tile:' + lastDiscard);
  await act('back');
  await wait(() => w.count('.shell[data-page="practice"][data-desk="mahjong"]'), 'daily practice returns to the Mahjong practice menu');
  await closeWindow(app);
  w.ws.close();

  port = await openPort();
  app = spawnPreview(resolve(exe), profile, port);
  client = await connectToApp(port);
  await prepareWebview(client);
  await switchTable(client, 'mahjong');
  const reopened = client;
  const openDaily = async () => {
    await reopened.click('.desk-bottom [data-route="practice"]');
    await reopened.click('main [data-route="variant-daily-discard"]');
    await wait(() => reopened.count('.mj-practice-heading time'), 'daily practice after restart');
  };
  await openDaily();
  assert.equal(await reopened.text('.mj-practice-heading time'), dateLabel);
  assert.equal(await reopened.text('.mj-practice-answer'), savedFeedback);
  await reopened.click('[data-mj-practice="retry"]');
  assert.equal(await reopened.text('.mj-practice-answer'), null);
  await reopened.click('[data-mj-practice="back"]');
  await openDaily();
  assert.equal(await reopened.text('.mj-practice-answer'), null);
  await closeWindow(app);
  process.stdout.write(`PASS Mahjong daily discard ${dateLabel}, 360px offline, ${best.length} best choices, cross-entry and restart recovery, retry clears, original round and SQLite replay\n`);
} finally {
  clearTimeout(watchdog);
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
