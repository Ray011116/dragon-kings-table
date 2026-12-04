import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Round, seats } from '../../../src/variants/mahjong/round';
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from '../../windows-app-test';
import { fixtureSave, wall } from './fixture';

const executable = process.argv[2];
assert(executable, 'Pass the path to the Tauri Debug executable');
const profile = await mkdtemp(join(tmpdir(), 'dkt-mahjong-match-'));
const key = 'dragon-kings-table.variant.mahjong';
type Client = Awaited<ReturnType<typeof connectToApp>>;

async function launch(test: (w: Client, minimize: (minimized: boolean) => void) => Promise<void>, interrupt = false) {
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
    const minimize = (minimized: boolean) => {
      execFileSync('powershell.exe', ['-NoProfile', '-Command', `
        Add-Type 'using System; using System.Runtime.InteropServices; public static class SmokeWindow {
          [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int command);
          [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
        }'
        $window = (Get-Process -Id ${app.pid}).MainWindowHandle
        if ($window -eq 0) { exit 1 }
        [void][SmokeWindow]::ShowWindowAsync($window, ${minimized ? 6 : 9})
        for ($i = 0; $i -lt 20; $i++) {
          if ([SmokeWindow]::IsIconic($window) -eq ${minimized ? '$true' : '$false'}) { exit 0 }
          Start-Sleep -Milliseconds 50
        }
        exit 1
      `], {windowsHide:true});
    };
    await test(web, minimize);
    if (interrupt) {
      app.kill();
      await wait(async () => app.exitCode !== null || app.signalCode !== null, 'test process stopped');
    } else {
      await closeWindow(app);
    }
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
const east = new Round(layout, 'east');
const south = new Round(layout, 'south');

function exhaustHand(round: Round) {
  while (!round.ended) {
    const seat = round.board.lunban;
    round.step(seats.map(s => round.phase !== 'dapai' && s === seat
      ? `discard:${round.board.shoupai[s]!._zimo}_` : 'pass'));
  }
}

await launch(async w => {
  const dailyKey = key + '.daily-answer';
  const oldAnswer = JSON.stringify({version:1, date:'2026-12-11', discard:'p8'});
  await w.evaluate(`localStorage.setItem(${JSON.stringify(dailyKey)}, ${JSON.stringify(oldAnswer)})`);
  await w.click('.desk-bottom [data-route="practice"]');
  assert.equal(await w.count('[data-route="variant-daily-discard"]'), 0);
  await w.click('main [data-route="variant-rules"]');
  await wait(() => w.count('button[data-mj-practice^="answer:"]:enabled'), 'beginner drill');
  await w.click('button[data-mj-practice^="answer:"]:enabled');
  await wait(() => w.count('.mj-practice-answer'), 'beginner drill feedback');
  await w.click('[data-mj-practice="back"]');
  await w.click('.desk-bottom [data-route="home"]');
  await open(w);
  await wait(() => w.count('[data-mj^="start:"]').then(count => count === 3), 'three opening formats');
  assert.equal(await saved(w), null);
  await click(w, 'start:east-one');
  assert.equal(JSON.parse((await saved(w))!).version, 1);
  assert.equal(await w.count('[data-mj="daily"]'), 0);
  assert.equal(await w.evaluate(`localStorage.getItem(${JSON.stringify(dailyKey)})`), oldAnswer);
  await click(w, 'new');
  const original = await saved(w);
  await click(w, 'start:south');
  assert.equal(await saved(w), original);
  assert.match(await w.text('.mj-confirm h2') ?? '', /覆盖/);
  await click(w, 'back-format');
  assert.equal(await saved(w), original);
  await click(w, 'cancel');
  assert.equal(await saved(w), original);
  await click(w, 'new');
  await click(w, 'start:south');
  await click(w, 'confirm-start');
  assert.equal(JSON.parse((await saved(w))!).mode, 'south');
  assert.match(await w.text('.mj-header p') ?? '', /南风局（半庄）/);
  assert.ok(await w.evaluate('document.documentElement.scrollWidth <= 360'));
  await click(w, 'new');
  await click(w, 'start:east');
  await click(w, 'confirm-start');
  assert.equal(JSON.parse((await saved(w))!).mode, 'east');

  exhaustHand(east);
  await seed(w, east.serialize());
});

await launch(async w => {
  await open(w);
  await wait(async () => (await w.text('.mj-resume-summary'))?.match(/东风局.*东一局 · 0 本场/s), 'East match summary');
  assert.match(await w.text('.mj-resume-summary') ?? '', /本局已结算，等待继续比赛/);
  const settlement = await saved(w);
  await click(w, 'new');
  await click(w, 'start:south');
  await w.click('.mobile-deskbar .desk-back');
  await wait(() => w.count('.shell[data-page="home"]'), 'leave confirmation for desk overview');
  assert.equal(await saved(w), settlement);
  await open(w);
  await click(w, 'resume');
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
    east.advanceHand(layout);
    exhaustHand(east);
  }
  await seed(w, east.serialize());
});

await launch(async w => {
  await open(w);
  await click(w, 'resume');
  await click(w, 'advance-hand');
  assert.equal(JSON.parse((await saved(w))!).finished, true);
  assert.match(await w.text('[aria-label="终场排名"] h2') ?? '', /终场排名/);
  await w.click('[data-record-tool="library"]');
  await w.click('[data-table-open]');
  await wait(async () => (await w.text('.mj-header h1'))?.includes('东风局复盘'), 'archived full match opens');
  assert.ok(await w.evaluate(`[...document.querySelectorAll('[data-mj-replay="jump"] option')].some(o => o.textContent.includes('东四局'))`));

  for (let n = 0; n < 4; n++) {
    if (n) south.advanceHand(layout);
    exhaustHand(south);
  }
  await seed(w, south.serialize());
});

await launch(async w => {
  await open(w);
  await wait(async () => (await w.text('.mj-resume-summary'))?.includes('东四局'), 'restore South match at East Four');
  assert.match(await w.text('.mj-resume-summary') ?? '', /南风局（半庄）.*东四局 · 3 本场/s);
  assert.equal(await w.count('.mj-resume-summary .mj-balances b'), 4);
  assert.ok(await w.evaluate('document.documentElement.scrollWidth <= 360'));
  const original = await saved(w);
  await click(w, 'new');
  await click(w, 'start:east-one');
  await click(w, 'cancel');
  assert.equal(await saved(w), original);
  await click(w, 'resume');
  await click(w, 'advance-hand');
  assert.match(await w.text('.mj-center > strong') ?? '', /南一局/);
  assert.equal(JSON.parse((await saved(w))!).hands.length, 5);
});

await launch(async w => {
  await open(w);
  await wait(async () => (await w.text('.mj-resume-summary'))?.includes('南一局'), 'restart at South One');
  assert.equal(JSON.parse((await saved(w))!).hands.length, 5);
  await click(w, 'resume');
  await w.click('button[data-mj^="discard:"]:enabled');
});

let foregroundSnapshot: string | null = null;
await launch(async (w, minimize) => {
  const legacy = fixtureSave();
  await seed(w, legacy);
  await open(w);
  await wait(async () => (await w.text('.mj-resume-summary'))?.includes('东一局 · 0 本场'), 'restore v1 summary');
  await sleep(950);
  assert.equal(await saved(w), legacy, 'preview does not run CPU');
  await w.evaluate(`(() => {
    window.smokeLostFocus = false;
    window.addEventListener('blur', () => { window.smokeLostFocus = true });
  })()`);
  minimize(true);
  try {
    await wait(() => w.evaluate('document.hidden || window.smokeLostFocus'), 'minimized WebView leaves foreground');
    await click(w, 'resume');
    await sleep(950);
    assert.equal(await saved(w), legacy, 'background WebView does not run CPU');
  } finally {
    minimize(false);
  }
  await wait(() => w.evaluate('!document.hidden'), 'restored WebView is visible');
  // The test process cannot claim the Windows foreground for another process.
  // Give the restored WebView keyboard focus through its own debugger.
  await w.call('Emulation.setFocusEmulationEnabled', {enabled:true});
  await wait(async () => (await saved(w)) !== legacy, 'CPU resumes after foregrounding');
  await w.call('Emulation.setFocusEmulationEnabled', {enabled:false});
  await w.click('.mobile-deskbar .desk-back');
  await wait(() => w.count('.shell[data-page="home"]'), 'leave resumed table before shutdown');
  foregroundSnapshot = await saved(w);
  await sleep(700);
}, true);

await launch(async w => {
  assert.ok(foregroundSnapshot);
  assert.equal(await saved(w), foregroundSnapshot, 'foreground progress persists after interrupting the app');
  const damaged = '{"version":1,"wall":[]}';
  await seed(w, damaged);
  await open(w);
  await click(w, 'start:east-one');
  assert.equal(await saved(w), damaged);
  await click(w, 'back-format');
  assert.equal(await saved(w), damaged);
  await click(w, 'start:east-one');
  await w.evaluate(`(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key !== ${JSON.stringify(key)}) return original.call(this, key, value);
      Storage.prototype.setItem = original;
      throw new DOMException('Test write failure', 'QuotaExceededError');
    };
  })()`);
  await click(w, 'confirm-start');
  assert.equal(await saved(w), damaged);
  assert.match(await w.text('.mj-confirm [role="alert"]') ?? '', /新局未保存/);
  assert.equal(await w.count('.mj-board'), 0);
  await click(w, 'confirm-start');
  assert.equal(JSON.parse((await saved(w))!).version, 1);
  assert.equal(await w.count('.mj-board'), 1);
});

let westSnapshot: string | null = null;
await launch(async w => {
  await open(w);
  await click(w, 'new');
  const original = await saved(w);
  const pickWest = () => w.evaluate("document.querySelector('[data-mj-initial-seat]').value = '2'");
  assert.equal(await w.evaluate("document.querySelector('[data-mj-initial-seat]').value"), '0');
  await pickWest();
  await click(w, 'start:east-one');
  assert.match(await w.text('.mj-confirm') ?? '', /起始座位为西家/);
  await click(w, 'cancel');
  assert.equal(await saved(w), original);
  await click(w, 'new');
  await pickWest();
  await click(w, 'start:east-one');
  await w.evaluate(`(() => {
    const original = Math.random;
    let state = 219;
    Math.random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 2**32;
    };
    document.querySelector('[data-mj="confirm-start"]').click();
    Math.random = original;
  })()`);
  await wait(async () => {
    const raw = await saved(w);
    const data = raw ? JSON.parse(raw) : null;
    return data?.version === 3 && data.initialSeat === 2 && data.hands[0].turns.length > 0;
  }, 'dealer CPU moves in a West-seat game');
  await w.click('.mobile-deskbar .desk-back');
  await wait(() => w.count('.shell[data-page="home"]'), 'West-seat game closed to overview');
  westSnapshot = await saved(w);
});

await launch(async w => {
  await open(w);
  await wait(async () => (await w.text('.mj-resume-summary'))?.includes('西家 · 你'), 'v3 restart as West');
  assert.equal(await saved(w), westSnapshot);
  await click(w, 'resume');
  assert.match(await w.text('.mj-seat-0 .mj-seat-head') ?? '', /西家你/);
});

console.log('PASS Mahjong three formats, starting seat, guarded replacement, v1/v2/v3 restart, background pause, South One, ranking and SQLite replay');
