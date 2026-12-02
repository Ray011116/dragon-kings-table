import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { validateArchive } from "../src/archive-data";
import { dailyPlies, dailyPosition, type DailyChallenge } from "../src/daily";
import { findLegalMove } from "../src/game";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-online-daily-"));
const port = await openPort();
let app = spawnPreview(executable, data, port);
let client: Awaited<ReturnType<typeof connectToApp>>;
const firstDay = "2026-12-02";
const nextDay = "2026-12-03";
const followingDay = "2026-12-04";
const action = (name: string) => client.click(`[data-action="${name}"]`);
const dates = () => client.evaluate<string[]>('Array.from(document.querySelectorAll("main h2 time"), date => date.dateTime)');
const cards = (day: string) => `[data-action="daily-start"][data-date="${day}"]`;
const games = () => client.evaluate<DailyChallenge[]>('window.__TAURI_INTERNALS__.invoke("list_daily_challenges")');
const verifySet = (day: string) => wait(async () => {
  const actual = await client.evaluate<number[]>(`Array.from(document.querySelectorAll(${JSON.stringify(cards(day))}), x => Number(x.dataset.plies))`);
  return actual.length === dailyPlies.length && actual;
}, `seven puzzles on ${day}`, 20_000);

async function network(offline: boolean) {
  await client.call("Network.emulateNetworkConditions", {
    offline, latency: 0, downloadThroughput: offline ? 0 : -1, uploadThroughput: offline ? 0 : -1,
  });
  await wait(() => client.evaluate(`navigator.onLine === ${!offline}`), "WebView2 network state");
}

async function connect(day: string, offline: boolean) {
  client = await connectToApp(port);
  await client.call("Network.enable");
  await network(offline);
  await client.evaluate(`{
    const DeviceDate = Date;
    window.testDay = new DeviceDate("${day}T00:00:00Z").getTime();
    window.Date = class extends DeviceDate {
      constructor(...args) { super(...(args.length ? args : [window.testDay])); }
    };
  }`);
}

async function playSource(challenge: DailyChallenge) {
  const position = dailyPosition(challenge).position;
  const move = findLegalMove(position, challenge.solution![challenge.moves.length]!);
  assert(move);
  await client.click(typeof move.from === "string" ? `[data-action="hand"][data-type="${move.from}"]:enabled`
    : `[data-action="square"][data-index="${move.from.index}"]`);
  await client.click(`[data-action="square"][data-index="${move.to.index}"]`);
  if (await client.count("dialog[open]")) await action(move.promote ? "promote" : "keep");
}

try {
  await connect(firstDay, true);
  await client.click('nav [data-route="daily"]');
  await wait(() => client.count('[data-action="daily-load"]'), "network retry button");
  assert.equal(await client.count(cards(firstDay)), 0);
  assert.deepEqual(await games(), []);

  await network(false);
  await action("daily-load");
  assert.deepEqual(await verifySet(firstDay), [...dailyPlies]);
  const initial = await games();
  assert.equal(initial.length, dailyPlies.length);
  assert(initial.every(challenge => challenge.puzzle.id.startsWith("shogigame-")));
  const one = initial.find(challenge => challenge.puzzle.plies === 1)!;
  await client.click(cards(firstDay) + '[data-plies="1"]');
  await playSource(one);
  await wait(async () => (await games()).some(challenge => challenge.puzzle.id === one.puzzle.id && challenge.solved),
    "saved one-ply solution");

  await client.evaluate("window.testDay += 86400000");
  await action("training-back");
  assert.deepEqual(await verifySet(nextDay), [...dailyPlies]);
  assert.deepEqual(await dates(), [nextDay, firstDay]);
  const records = await games();
  assert.equal(records.length, 2 * dailyPlies.length);
  assert.equal(new Set(records.map(challenge => challenge.puzzle.id)).size, records.length);

  await client.click(cards(nextDay) + '[data-plies="13"]');
  await wait(async () => (await client.text(".daily-source a")) === "shogigame.org", "source attribution");
  const thirteen = () => games().then(items => items.find(item => item.date === nextDay && item.puzzle.plies === 13)!);
  await playSource(await thirteen());
  await wait(async () => (await thirteen()).moves.length === 2, "thirteen-ply progress");
  await client.evaluate("window.testDay += 86400000");
  assert.equal(await client.text("main time"), nextDay);
  client.ws.close();
  await closeWindow(app);

  app = spawnPreview(executable, data, port);
  await connect(followingDay, true);
  await client.click('nav [data-route="daily"]');
  await wait(() => client.count('[data-action="daily-load"]'), "retry for the next uncached date");
  assert.equal(await client.count(cards(followingDay)), 0);
  assert.deepEqual(await dates(), [nextDay, firstDay]);
  await client.click(cards(nextDay) + '[data-plies="13"]');
  await wait(async () => (await client.text(".training-detail h2"))?.includes("已走 2 / 13"), "offline continuation");
  for (let count = 2; count < 13;) {
    await playSource(await thirteen());
    count = Math.min(count + 2, 13);
    const expected = count;
    await wait(async () => (await thirteen()).moves.length === expected, `saved ${expected} plies`);
  }
  assert((await thirteen()).solved);
  const backup = await client.evaluate<string>('window.__TAURI_INTERNALS__.invoke("export_archive")');
  validateArchive(backup);
  assert.equal(JSON.parse(backup).version, 4);
  client.ws.close();
  await closeWindow(app);

  const restored = await mkdtemp(join(tmpdir(), "dkt-full-daily-restore-"));
  app = spawnPreview(executable, restored, port);
  await connect(followingDay, true);
  const archive = await client.evaluate<{ daily: number }>(`window.__TAURI_INTERNALS__.invoke("preview_archive", {data: ${JSON.stringify(backup)}})`);
  assert.equal(archive.daily, records.length);
  await client.evaluate(`window.__TAURI_INTERNALS__.invoke("import_archive", ${JSON.stringify({ data: backup, preview: archive })})`);
  assert((await thirteen()).solved);
  client.ws.close();
  await closeWindow(app);
  console.log(JSON.stringify({ liveSource: true, sevenOnEachDay: true, newestFirst: true,
    coldOfflineRetry: true, cachedOffline: true, onePlySolved: true, thirteenPlySolved: true, restoredBackupVersion: 4 }));
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
