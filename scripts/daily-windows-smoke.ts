import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { validateArchive } from "../src/archive-data";
import { dailyPosition, type DailyChallenge } from "../src/daily";
import { BLACK } from "../src/shogi";
import { puzzles } from "../src/training-content";
import { solveMate } from "../src/tsume";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const schema = process.argv[3] === "4" ? 4 : 3;
const data = await mkdtemp(join(tmpdir(), "dkt-daily-migration-"));
const puzzle = puzzles.find(item => item.id === "tsume-3-01")!;
const savedPuzzle = schema === 4 ? { ...puzzle, id: "shogigame-migration-test" } : puzzle;
const first: DailyChallenge = { date: "2026-12-02", puzzle: savedPuzzle, moves: [], solved: false };
const solution = solveMate(dailyPosition(first).position, BLACK, 3)!;
first.moves = solution.slice(0, 2);
if (schema === 4) first.solution = solution;
const database = new DatabaseSync(join(data, "games.sqlite"));
database.exec(`
  CREATE TABLE shogi_game (id TEXT PRIMARY KEY, mode TEXT NOT NULL, revision INTEGER NOT NULL,
    finished INTEGER NOT NULL, snapshot TEXT NOT NULL);
  CREATE UNIQUE INDEX shogi_active_mode ON shogi_game (mode) WHERE finished = 0;
  CREATE TABLE practice_completion (content_id TEXT NOT NULL, content_version INTEGER NOT NULL,
    completed_at INTEGER NOT NULL, PRIMARY KEY (content_id, content_version));
  INSERT INTO practice_completion VALUES ('tsume-1-01', 1, 1500);
  PRAGMA user_version = ${schema};
`);
if (schema === 4) {
  database.exec(`
    CREATE TABLE daily_challenge (
      date TEXT NOT NULL, plies INTEGER NOT NULL CHECK (plies IN (1, 3, 5, 7, 9)), published INTEGER NOT NULL,
      snapshot TEXT NOT NULL, PRIMARY KEY (date, plies, published)
    );
  `);
  database.prepare("INSERT INTO daily_challenge VALUES (?, 3, 1, ?)").run(first.date, JSON.stringify(first));
} else {
  database.exec("CREATE TABLE daily_challenge (date TEXT PRIMARY KEY NOT NULL, snapshot TEXT NOT NULL)");
  database.prepare("INSERT INTO daily_challenge VALUES (?, ?)").run(first.date, JSON.stringify(first));
}
database.close();

const port = await openPort();
let app = spawnPreview(executable, data, port);
let client: Awaited<ReturnType<typeof connectToApp>>;
const call = <T>(name: string, args?: object) => client.evaluate<T>(
  `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(name)}, ${JSON.stringify(args ?? {})})`,
);

async function connect() {
  client = await connectToApp(port);
  await client.call("Network.enable");
  await client.call("Network.emulateNetworkConditions",
    { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await wait(() => client.evaluate("!navigator.onLine"), "offline WebView2");
}

try {
  await connect();
  assert.deepEqual(await call("list_daily_challenges"), [first]);
  assert.deepEqual(await call("practice_progress"), ["tsume-1-01@1"]);
  const backup = await call<string>("export_archive");
  validateArchive(backup);
  assert.equal(JSON.parse(backup).version, schema - 1);
  client.ws.close();
  await closeWindow(app);

  const restored = await mkdtemp(join(tmpdir(), "dkt-daily-restored-"));
  app = spawnPreview(executable, restored, port);
  await connect();
  const preview = await call<{ daily: number }>("preview_archive", { data: backup });
  assert.equal(preview.daily, 1);
  await call("import_archive", { data: backup, preview });
  await client.click('nav [data-route="daily"]');
  await client.click(`[data-action="daily-start"][data-date="${first.date}"][data-id="${savedPuzzle.id}"]`);
  await wait(async () => (await client.text(".training-detail h2"))?.includes("已走 2 / 3"), "resumed legacy puzzle");
  client.ws.close();
  await closeWindow(app);
  console.log(JSON.stringify({ migratedFromSchema: schema, preservedPractice: true, restoredLegacyBackupOffline: true }));
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
