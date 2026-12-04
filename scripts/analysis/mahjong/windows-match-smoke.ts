import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Round, seats } from '../../../src/variants/mahjong/round';
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from '../../windows-app-test';
import { wall } from './fixture';

const executable = process.argv[2];
assert(executable, 'Pass the path to the Tauri Debug executable');
const profile = await mkdtemp(join(tmpdir(), 'dkt-mahjong-match-'));
const key = 'dragon-kings-table.variant.mahjong';
type Client = Awaited<ReturnType<typeof connectToApp>>;

async function launch(test: (w: Client) => Promise<void>) {
  const port = await openPort();
  const app = spawnPreview(resolve(executable!), profile, port);
  let web: Client | undefined;
  try {
    web = await connectToApp(port);
    await web.call('Network.enable');
    await web.call('Network.emulateNetworkConditions', {offline:true, latency:0, downloadThroughput:0, uploadThroughput:0});
    await web.call('Emulation.setDeviceMetricsOverride', {width:360, height:780, deviceScaleFactor:1, mobile:true});
    await wait(() => web!.evaluate('!navigator.onLine && innerWidth===360'), 'offline portrait WebView');
    await switchTable(web, 'mahjong');
    await test(web);
    await closeWindow(app);
  } finally {
    web?.ws.close();
    if (app.exitCode === null) app.kill();
  }
}

const open = (w: Client) => w.click('main .card[data-route="variant-play"]');
const click = (w: Client, action: string) => w.click(`[data-mj="${action}"]`);
const saved = (w: Client) => w.evaluate<string | null>(`localStorage.getItem(${JSON.stringify(key)})`);
const seed = (w: Client, raw: string) => w.evaluate(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(raw)})`);
const layout = wall();
const round = new Round(layout, 'east');

function exhaustHand() {
  while (!round.ended) {
    const seat = round.board.lunban;
    round.step(seats.map(s => round.phase !== 'dapai' && s === seat
      ? `discard:${round.board.shoupai[s]!._zimo}_` : 'pass'));
  }
}

await launch(async w => {
  await open(w);
  await wait(() => w.count('[data-mj^="start:"]').then(count => count === 3), 'three opening formats');
  assert.equal(await saved(w), null);
  await click(w, 'start:east-one');
  assert.equal(JSON.parse((await saved(w))!).version, 1);
  await click(w, 'new');
  const original = await saved(w);
  await click(w, 'cancel');
  assert.equal(await saved(w), original);
  await click(w, 'new');
  await click(w, 'start:south');
  assert.equal(JSON.parse((await saved(w))!).mode, 'south');
  assert.match(await w.text('.mj-header p') ?? '', /南风局（半庄）/);
  assert.ok(await w.evaluate('document.documentElement.scrollWidth <= 360'));
  await click(w, 'new');
  await click(w, 'start:east');
  assert.equal(JSON.parse((await saved(w))!).mode, 'east');

  exhaustHand();
  await seed(w, round.serialize());
});

await launch(async w => {
  await open(w);
  await wait(() => w.text('.mj-result h2'), 'restore first settlement');
  await click(w, 'advance-hand');
  assert.equal(JSON.parse((await saved(w))!).hands.length, 2);
  assert.equal(await w.text('.mj-center > strong'), '东二局 · 1 本场');
  assert.match(await w.text('.mj-seat-0 .mj-seat-head') ?? '', /北家你/);
  await wait(() => w.evaluate(`(() => {
    if (document.querySelector('button[data-mj^="discard:"]:enabled')) return true;
    document.querySelector('[data-mj="pass"]')?.click();
    return false;
  })()`), 'human gets a turn after dealer rotation');

  for (let n = 1; n < 4; n++) {
    round.advanceHand(layout);
    exhaustHand();
  }
  await seed(w, round.serialize());
});

await launch(async w => {
  await open(w);
  await click(w, 'advance-hand');
  assert.equal(JSON.parse((await saved(w))!).finished, true);
  assert.match(await w.text('[aria-label="终场排名"] h2') ?? '', /终场排名/);
  await w.click('[data-record-tool="library"]');
  await w.click('[data-table-open]');
  await wait(async () => (await w.text('.mj-header h1'))?.includes('东风局复盘'), 'archived full match opens');
  assert.ok(await w.evaluate(`[...document.querySelectorAll('[data-mj-replay="jump"] option')].some(o => o.textContent.includes('东四局'))`));
});

console.log('PASS Mahjong three formats, offline native portrait, restart, rotated human turn, final ranking and SQLite replay');
