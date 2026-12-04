import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from '../../windows-app-test';
import { fixtureSave } from './fixture';

const exe = process.argv[2];
assert(exe, 'Pass the path to the Tauri Debug executable');
const profile = await mkdtemp(join(tmpdir(), 'dkt-mahjong-beginner-'));
const port = await openPort();
const app = spawnPreview(resolve(exe), profile, port);
const watchdog = setTimeout(() => { app.kill(); throw new Error('Mahjong beginner smoke timed out') }, 50_000);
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
  await switchTable(w, 'mahjong');
  await w.click('main .card[data-route="variant-play"]');
  await w.click('[data-mj="beginner"]');
  const snapshot = () => w.evaluate<string>(`localStorage.getItem(${JSON.stringify(key)})`);
  const act = (id: string) => w.click(`[data-mj-practice="${id}"]`);
  const result = () => w.text('.mj-practice-answer');
  assert.equal(await snapshot(), raw);
  assert.equal(await result(), null);
  await act('answer:discard:m1');
  assert.match(await result() ?? '', /打一万也合法.*手切/);
  await act('retry');
  await act('answer:discard:z7_');
  assert.match(await result() ?? '', /答对了.*摸切/s);
  await act('next');
  await act('answer:riichi:m1');
  assert.match(await result() ?? '', /不能用它宣告立直/);
  await act('retry');
  await act('answer:riichi:z7_');
  assert.match(await result() ?? '', /1,000 点供托/);
  await act('next');
  await act('answer:win');
  assert.match(await result() ?? '', /自己打过一索.*仍可自摸/);
  await act('retry');
  await act('answer:pass');
  assert.match(await result() ?? '', /答对了/);
  assert.ok(await w.evaluate('document.documentElement.scrollWidth <= 360'));
  await sleep(1000);
  assert.equal(await snapshot(), raw);

  // Return and reopen the adjacent lessons in the same browser turn to keep
  // the deliberately paused CPU position fixed until these checks finish.
  for (const entry of ['practice','naki']) {
    const restored = await w.evaluate<string>(`document.querySelector('[data-mj-practice="back"]').click();
      document.querySelector('[data-mj="${entry}"]').click(); localStorage.getItem(${JSON.stringify(key)})`);
    assert.equal(restored, raw);
    assert.match(await w.text('.mj-practice-heading h1') ?? '', entry === 'practice' ? /何切/ : /何鸣/);
  }
  await act('back');
  await w.click('[data-record-tool="library"]');
  await w.click('[data-table-open]');
  await wait(async () => (await w.text('.mj-replay-state'))?.includes('决策前'), 'original SQLite record opens');
  await w.click('[data-record-tool="live"]');
  await w.click('[data-mj="resume"]');
  await wait(async () => await snapshot() !== raw, 'original CPU advances after return');
  await closeWindow(app);
  process.stdout.write('PASS Mahjong beginner lessons, 360px offline native, three lessons, original round and SQLite replay\n');
} finally {
  clearTimeout(watchdog);
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
