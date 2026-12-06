import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { validateArchive } from "../src/archive-data";
import { dailyPosition, type DailyChallenge } from "../src/daily";
import { readDailyLinks } from "../src/online-daily";
import { findLegalMove } from "../src/game";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-online-daily-"));
const port = await openPort();
let app = spawnPreview(executable, data, port);
let client: Awaited<ReturnType<typeof connectToApp>>;
const firstDay = "2026-12-05";
const nextDay = "2026-12-06";
const followingDay = "2026-12-07";
const action = (name: string) => client.click(`[data-action="${name}"]`);
const dates = () => client.evaluate<string[]>('Array.from(document.querySelectorAll("main h2 time"), date => date.dateTime)');
const cards = (day: string) => `[data-action="daily-start"][data-date="${day}"]`;
const games = () => client.evaluate<DailyChallenge[]>('window.__TAURI_INTERNALS__.invoke("list_daily_challenges")');
const verifySet = async (day: string, excluded: number[] = []) => {
  const page = await client.evaluate<string>(`window.__TAURI_INTERNALS__.invoke("fetch_daily_page", {date: ${JSON.stringify(day)}})`);
  const expected = [...readDailyLinks(page, day).keys()].filter(plies => !excluded.includes(plies)).sort((a, b) => a - b);
  assert(expected.length > 0);
  await wait(async () => {
    const actual = await client.evaluate<number[]>(`Array.from(document.querySelectorAll(${JSON.stringify(cards(day))}), x => Number(x.dataset.plies))`);
    return JSON.stringify(actual) === JSON.stringify(expected);
  }, `published set on ${day}`, 50_000);
  return expected;
};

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
  // The historical 9-ply line leaves legal refutations under our shogi rules.
  const firstSet = await verifySet(firstDay, [9]);
  const initial = await games();
  assert.equal(initial.length, firstSet.length);
  assert(initial.every(challenge => challenge.puzzle.id.startsWith("shogigame-")));
  const one = initial.find(challenge => challenge.puzzle.plies === 1)!;
  await client.click(cards(firstDay) + '[data-plies="1"]');
  await playSource(one);
  await wait(async () => (await games()).some(challenge => challenge.puzzle.id === one.puzzle.id && challenge.solved),
    "saved one-ply solution");

  await client.evaluate("window.testDay += 86400000");
  await action("training-back");
  const nextSet = await verifySet(nextDay);
  assert(nextSet.includes(15));
  assert.deepEqual(await dates(), [nextDay, firstDay]);
  const records = await games();
  assert.equal(records.length, firstSet.length + nextSet.length);
  assert.equal(new Set(records.map(challenge => [challenge.date, challenge.puzzle.id].join("/"))).size, records.length);

  await client.click(cards(nextDay) + '[data-plies="15"]');
  await wait(async () => (await client.text(".daily-source a")) === "shogi.numberplace20.com", "source attribution");
  const fifteen = () => games().then(items => items.find(item => item.date === nextDay && item.puzzle.plies === 15)!);
  await playSource(await fifteen());
  await wait(async () => (await fifteen()).moves.length === 2, "fifteen-ply progress");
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
  await client.click(cards(nextDay) + '[data-plies="15"]');
  await wait(async () => (await client.text(".training-detail h2"))?.includes("已走 2 / 15"), "offline continuation");
  for (let count = 2; count < 15;) {
    await playSource(await fifteen());
    count = Math.min(count + 2, 15);
    const expected = count;
    await wait(async () => (await fifteen()).moves.length === expected, `saved ${expected} plies`);
  }
  assert((await fifteen()).solved);
  const backup = await client.evaluate<string>('window.__TAURI_INTERNALS__.invoke("export_archive")');
  validateArchive(backup);
  assert.equal(JSON.parse(backup).version, 6);
  client.ws.close();
  await closeWindow(app);

  const restored = await mkdtemp(join(tmpdir(), "dkt-full-daily-restore-"));
  app = spawnPreview(executable, restored, port);
  await connect(followingDay, true);
  const archive = await client.evaluate<{ daily: number }>(`window.__TAURI_INTERNALS__.invoke("preview_archive", {data: ${JSON.stringify(backup)}})`);
  assert.equal(archive.daily, records.length);
  await client.evaluate(`window.__TAURI_INTERNALS__.invoke("import_archive", ${JSON.stringify({ data: backup, preview: archive })})`);
  assert((await fifteen()).solved);
  client.ws.close();
  await closeWindow(app);
  console.log(JSON.stringify({ liveSource: true, sourceSetOnEachDay: true, newestFirst: true,
    coldOfflineRetry: true, cachedOffline: true, onePlySolved: true, fifteenPlySolved: true, restoredBackupVersion: 6 }));
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
