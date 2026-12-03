import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { validateArchive, type ArchivePreview } from "../src/archive-data";
import type { DailyChallenge } from "../src/daily";
import { commitMove, createGame, endGame, findLegalMove, positionOf, type Mode } from "../src/game";
import { exportOriginalKifu } from "../src/record-io";
import { Replay } from "../src/replay";
import type { HistoryEntry } from "../src/replay-ui";
import { BLACK, WHITE } from "../src/shogi";
import { puzzles } from "../src/training-content";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-history-management-"));
const sqlite = join(data, "games.sqlite");
const active = createGame({ mode: "local", human: BLACK, level: "normal", timed: true });
const records = Array.from({ length: 33 }, (_, index) => {
  const mode: Mode = index < 31 ? "local" : "cpu";
  const game = createGame({ mode, human: BLACK, level: "normal", timed: false });
  const position = positionOf(game);
  const moved = commitMove(game, position, findLegalMove(position, "7g7f")!, 0)!;
  return { ...endGame(moved, { winner: WHITE, reason: "resign" }, moved.turnLeft), finishedAt: 1_800_000_000_000 + index };
});
const oldest = records[0]!;
const cpuRecord = records.at(-1)!;
const daily: DailyChallenge = { date: "2026-12-02", puzzle: puzzles[0]!, moves: [], solved: false };

const db = new DatabaseSync(sqlite);
db.exec(`
  CREATE TABLE shogi_game (id TEXT PRIMARY KEY, mode TEXT NOT NULL, revision INTEGER NOT NULL,
    finished INTEGER NOT NULL, snapshot TEXT NOT NULL);
  CREATE UNIQUE INDEX shogi_active_mode ON shogi_game (mode) WHERE finished = 0;
  CREATE TABLE practice_completion (content_id TEXT NOT NULL, content_version INTEGER NOT NULL,
    completed_at INTEGER NOT NULL, PRIMARY KEY (content_id, content_version));
  CREATE TABLE daily_challenge (date TEXT NOT NULL, plies INTEGER NOT NULL, published INTEGER NOT NULL,
    snapshot TEXT NOT NULL, PRIMARY KEY (date, plies, published));
  INSERT INTO practice_completion VALUES ('tsume-1-01', 1, 1500);
  PRAGMA user_version = 5;
`);
const insert = db.prepare("INSERT INTO shogi_game VALUES (?, ?, ?, ?, ?)");
for (const game of [active, ...records]) insert.run(game.id, game.mode, game.revision, Number(Boolean(game.result)), JSON.stringify(game));
db.prepare("INSERT INTO daily_challenge VALUES (?, 1, 0, ?)").run(daily.date, JSON.stringify(daily));
db.close();

const port = await openPort();
let app = spawnPreview(executable, data, port);
let client: Awaited<ReturnType<typeof connectToApp>>;
const invoke = <T>(command: string, args: object = {}) =>
  client.evaluate<T>(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`);
const action = (name: string) => client.click(`[data-action="${name}"]`);
const withId = (name: string, id: string) => `[data-action="${name}"][data-id="${id}"]`;
const filter = (mode: string) => client.click(`[data-action="history-filter"][data-mode="${mode}"]`);
const waitRows = (count: number) => wait(async () => !await client.count(".pending-record") &&
  await client.count(".history-item") === count, `${count} visible history rows`);
const pressed = (selector: string, state: boolean) => wait(() => client.count(`${selector}[aria-pressed="${state}"]`), `pressed ${state}`);
const savedRecords = async (favoritesOnly = false, mode?: Mode, offset = 0) =>
  (await invoke<string[]>("finished_games", { favoritesOnly, mode, offset })).map(line => JSON.parse(line) as HistoryEntry);
const favorite = (id: string, marked: boolean) => invoke("set_finished_game_favorite", { id, favorite: marked });
const menu = () => client.click(`summary[data-id="${oldest!.id}"]`);
const deletion = async () => {
  await menu();
  await client.click(withId("history-delete", oldest!.id));
  assert.equal(await client.text("#choice-title"), "删除棋谱");
  assert.match((await client.text("#choice"))!, /同屏对弈.*1 手/s);
  assert.equal(await client.evaluate("document.activeElement.dataset.action"), "cancel-choice");
};

try {
  client = await connectToApp(port);
  await client.click('nav [data-route="history"]');
  await waitRows(30);
  assert((await savedRecords()).every(row => row.favorite === false));
  assert.deepEqual(await invoke("practice_progress"), ["tsume-1-01@1"]);
  assert.deepEqual(await invoke("list_daily_challenges"), [daily]);
  await filter("local");
  await action("history-next");
  await waitRows(1);
  await client.click(withId("open-record", oldest!.id));
  await pressed('[data-action="review-favorite"]', false);
  await action("review-favorite");
  await pressed('[data-action="review-favorite"]', true);
  await action("review-last");
  assert.equal(await client.count('[data-action="review-seek"][data-ply="1"][aria-current="step"]'), 1);
  await action("review-back");
  await waitRows(1);
  await pressed(withId("history-favorite", oldest!.id), true);
  await filter("cpu");
  await waitRows(2);
  await client.click(withId("history-favorite", cpuRecord.id));
  await pressed(withId("history-favorite", cpuRecord.id), true);
  await action("history-favorites-only");
  await waitRows(1);
  assert.equal(await client.count(withId("open-record", cpuRecord.id)), 1);
  await client.call("Emulation.setDeviceMetricsOverride", { mobile: true, width: 360, height: 800, deviceScaleFactor: 1 });
  assert(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth &&
    [...document.querySelectorAll('.record-icon')].every(button => button.offsetWidth >= 44 && button.offsetHeight >= 44)`));
  await client.call("Emulation.clearDeviceMetricsOverride");

  for (const record of records.slice(1, 31)) await favorite(record.id, true);
  await filter("local");
  await action("history-next");
  await waitRows(1);
  await client.click(withId("history-favorite", oldest!.id));
  await waitRows(30);
  assert.equal(await client.count(".history-pages"), 0);
  assert.equal((await savedRecords(true, "local")).length, 30);
  await action("history-favorites-only");
  await action("history-next");
  await waitRows(1);
  await client.click(withId("history-favorite", oldest!.id));
  await pressed(withId("history-favorite", oldest!.id), true);
  await deletion();
  await action("cancel-choice");
  assert.equal(await client.count(withId("open-record", oldest!.id)), 1);
  const backup = await invoke<string>("export_archive");
  validateArchive(backup);
  assert.equal(JSON.parse(backup).version, 5);
  assert.equal(JSON.parse(backup).favorites.length, 32);
  await client.evaluate(`(() => {
    const originalFetch = window.fetch;
    window.fetch = (url, options) => {
      if (!String(url).endsWith('/delete_finished_game')) return originalFetch.call(window, url, options);
      window.fetch = originalFetch;
      return Promise.resolve(Response.json('test write failure', { headers: { 'Tauri-Response': 'error' } }));
    };
  })()`);
  await deletion();
  await action("history-delete-confirm");
  await wait(() => client.count('.notice[role="alert"]'), "deletion reports the write failure");
  assert.equal(await client.count(withId("open-record", oldest.id)), 1);
  await deletion();
  await action("history-delete-confirm");
  await waitRows(30);
  assert.equal(await client.count(".history-pages"), 0);
  const postDelete = JSON.parse(await invoke<string>("export_archive"));
  assert(!postDelete.games.some((game: { id: string }) => game.id === oldest!.id));
  assert.deepEqual(postDelete.games.find((game: { id: string }) => game.id === active.id), active);
  assert.deepEqual(postDelete.daily, [daily]);
  const preview = await invoke<ArchivePreview>("preview_archive", { data: backup });
  assert.equal(preview.finished, 1);
  assert.equal(preview.favorites, 1);
  await invoke("import_archive", { data: backup, preview });
  await closeWindow(app);
  client.ws.close();

  app = spawnPreview(executable, data, port);
  client = await connectToApp(port);
  assert.equal((await savedRecords(true, "local", 30))[0]?.id, oldest!.id);
  await favorite(oldest!.id, false);
  const marksOnly = await invoke<ArchivePreview>("preview_archive", { data: backup });
  assert.equal(marksOnly.finished, 0);
  assert.equal(marksOnly.favorites, 1);
  await invoke("import_archive", { data: backup, preview: marksOnly });
  assert.equal((await savedRecords(true, "local", 30))[0]?.id, oldest!.id);

  await client.click('nav [data-route="history"]');
  await action("kifu-paste");
  const kifu = exportOriginalKifu(new Replay(oldest!));
  await client.evaluate(`(() => { const field = document.querySelector('#kifu-paste-form textarea');
    field.value = ${JSON.stringify(kifu)}; field.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#kifu-paste-form').requestSubmit(); })()`);
  await wait(() => client.count(".review-heading"), "temporary imported replay");
  assert.equal(await client.count('[data-action="review-favorite"]'), 0);
  await closeWindow(app);
  const report = { migratedFrom: 5, savedFavorites: 32, combinedFilters: true, touchTargets: true,
    cancelledDeletion: true, pagedBackAfterRemoval: true, restoredDeletedRecord: true, restoredFavoritesOnly: true, evidence: data };
  await writeFile(join(data, "result.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
