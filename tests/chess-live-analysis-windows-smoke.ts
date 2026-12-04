import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";

assert.ok(process.argv[2], "Usage: pnpm exec tsx tests/chess-live-analysis-windows-smoke.ts <stockfish.exe> [app.exe]");
const exe = resolve(process.argv[3] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-chess-live-analysis-"));
const engines = join(data, "engines");
const port = await openPort();
const app = spawnPreview(exe, data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;

try {
  browser = await connectToApp(port);
  const { click, count, text, evaluate } = browser;
  const local = '[data-chess-cmd="live-analyze"]';
  const result = '[data-chess-live-result]';
  const recommended = '[data-chess-recommendation]';
  const cmd = (id: string) => click(`[data-chess-cmd="${id}"]`);
  const cpu = (id: string) => click(`[data-chess-cpu-action="${id}"]`);
  const rawLocal = () => evaluate<string>('localStorage.getItem("dragon-kings-table.variant.chess")');
  const cpuMoves = () => evaluate<string[]>(`JSON.parse(JSON.parse(localStorage.getItem("dragon-kings-table.variant.chess.cpu")).snapshot).moves`);
  const play = async (from: string, to: string, scope = ".chess-table") => {
    for (const square of [from, to]) await click(`${scope} [data-chess-square="${square}"]`);
  };
  const afterPaint = () => evaluate("new Promise(resolve => setTimeout(resolve, 200))");
  const hold = () => evaluate("window.holdLiveSearch = true");
  const held = () => wait(() => evaluate<boolean>("typeof window.releaseLiveSearch === 'function'"), "real Stockfish response held");
  const release = () => evaluate("window.releaseLiveSearch(); delete window.releaseLiveSearch");
  const calls = () => evaluate<{ moves: string[] }[]>("window.liveSearches.slice()");

  await evaluate(`(() => {
    const original = window.fetch.bind(window);
    window.liveSearches = [];
    window.fetch = async (url, init) => {
      if (!String(url).endsWith("/chess_review_search")) return original(url, init);
      window.liveSearches.push(JSON.parse(init.body));
      const response = await original(url, init);
      if (window.holdLiveSearch) {
        window.holdLiveSearch = false;
        await new Promise(resolve => { window.releaseLiveSearch = resolve; });
      }
      return response;
    };
  })()`);
  await switchTable(browser, "chess");
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await click(local);
  assert.match(await wait(() => text("[data-chess-live-analysis] [role=alert]"), "missing desktop engine path"), /未找到 Stockfish.*stockfish\.exe/);
  await mkdir(engines);
  await copyFile(resolve(process.argv[2]), join(engines, "stockfish.exe"));
  const empty = await rawLocal();
  await click(local);
  assert.match(await wait(() => text(result), "white analysis"), /白方视角.*cp.*推荐/);
  assert.equal(await count(recommended), 2);
  assert.equal(await rawLocal(), empty);

  await play("e2", "e4");
  assert.equal(await count(recommended), 0);
  await click(local);
  assert.match(await wait(() => text(result), "black analysis"), /黑方视角.*cp.*推荐/);
  assert.deepEqual((await calls()).at(-1)?.moves, ["e2e4"]);

  await hold();
  await click(local);
  await held();
  await cmd("undo");
  await release();
  await afterPaint();
  assert.equal(await count(recommended), 0);
  await hold();
  await click(local);
  await held();
  await cmd("new");
  await cmd("replace");
  await release();
  await afterPaint();
  assert.equal(await count(result), 0);

  await cmd("cpu");
  await cpu("start-w");
  await hold();
  await cpu("live-analyze");
  await held();
  const beforeCpu = (await calls()).length;
  await play("e2", "e4", ".ch-cpu");
  await afterPaint();
  assert.equal((await calls()).length, beforeCpu, "CPU waits for the active analysis in the shared queue");
  await release();
  await wait(async () => (await cpuMoves()).length === 2, "Stockfish responds after queue release");
  assert.deepEqual((await calls()).at(-1)?.moves, ["e2e4"]);
  assert.equal(await count(result), 0);

  await cpu("prev");
  const game = await cpuMoves();
  await cpu("live-analyze");
  assert.match(await wait(() => text(result), "CPU review analysis"), /黑方视角.*推荐/);
  assert.deepEqual((await calls()).at(-1)?.moves, ["e2e4"]);
  assert.deepEqual(await cpuMoves(), game);
  await cpu("live");
  assert.equal(await count(recommended), 0);
  await hold();
  await cpu("live-analyze");
  await held();
  await cpu("exit");
  await release();
  await afterPaint();
  assert.equal(await count(result), 0);
  assert.equal(await count(recommended), 0);
  await closeWindow(app);
  console.log("PASS: live and CPU Stockfish analysis, desktop resource error, turn and recommendation, shared queue and stale response rejection");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
