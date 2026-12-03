import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from '../../windows-app-test';
import { fixtureSave } from './fixture';

const exe = process.argv[2];
assert(exe, 'Pass the path to the Tauri Debug executable');
const profile = await mkdtemp(join(tmpdir(), 'dkt-mahjong-call-'));
const port = await openPort();
const app = spawnPreview(resolve(exe), profile, port);
const watchdog = setTimeout(() => { app.kill(); throw new Error('Mahjong call practice smoke timed out') }, 50_000);
let client: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  client = await connectToApp(port);
  const w = client;
  await w.call('Network.enable');
  await w.call('Network.emulateNetworkConditions', {offline:true, latency:0, downloadThroughput:0, uploadThroughput:0});
  await w.call('Emulation.setDeviceMetricsOverride', {width:360, height:780, deviceScaleFactor:1, mobile:true});
  await wait(() => w.evaluate('!navigator.onLine && innerWidth===360'), '360px offline WebView');

  const key = 'dragon-kings-table.variant.mahjong';
  const raw = fixtureSave();
  await w.evaluate(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(raw)})`);
  await w.click('main .card[data-route="mahjong"]');
  await w.click('[data-mj="naki"]');
  const snapshot = () => w.evaluate<string>(`localStorage.getItem(${JSON.stringify(key)})`);
  const control = (id: string) => w.click(`[data-mj-practice="${id}"]`);
  const result = () => w.text('.mj-practice-answer');
  assert.equal(await snapshot(), raw);
  assert.equal(await result(), null);
  assert.match(await w.text('.mj-hand h2') ?? '', /北家打出二万/);
  await control('answer:call:m12-3');
  assert.match(await result() ?? '', /还有牌效更好的选项/);
  assert.match(await result() ?? '', /合法后续弃牌/);
  await control('retry');
  assert.equal(await result(), null);
  await control('answer:pass');
  assert.match(await result() ?? '', /选中了牌效首选/);
  await control('next');
  await control('answer:call:m123-');
  assert.match(await result() ?? '', /选中了并列首选/);
  assert.match(await result() ?? '', /牌效优先弃牌 六万/);
  await control('next');
  assert.match(await w.text('.mj-practice-heading') ?? '', /已副露/);
  await control('answer:call:z555+');
  assert.match(await result() ?? '', /有效 6 张/);
  assert.ok(await w.evaluate('document.documentElement.scrollWidth <= 360'));
  await sleep(1100);
  assert.equal(await snapshot(), raw, 'CPU remains paused during practice');
  const onReturn = await w.evaluate<string>(`document.querySelector('[data-mj-practice="back"]').click(); localStorage.getItem(${JSON.stringify(key)})`);
  assert.equal(onReturn, raw);

  await w.click('[data-record-tool="library"]');
  await w.click('[data-table-open]');
  await wait(async () => (await w.text('.mj-replay-state'))?.includes('决策前'), 'migrated SQLite record opens');
  await w.click('[data-record-tool="live"]');
  await wait(() => w.count('.mj-board'), 'live board after leaving replay');
  await wait(async () => await snapshot() !== raw, 'resumed CPU advances original snapshot');
  await closeWindow(app);
  process.stdout.write('PASS Mahjong call practice, 360px offline native, answer/retry/ties, paused CPU and SQLite replay\n');
} finally {
  clearTimeout(watchdog);
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
