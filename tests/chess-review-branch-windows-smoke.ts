import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";

assert.ok(process.argv[2], "Usage: pnpm exec tsx tests/chess-review-branch-windows-smoke.ts <stockfish.exe> [app.exe]");
const exe = resolve(process.argv[3] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-chess-branch-"));
const engines = join(data, "engines");
await mkdir(engines);
await copyFile(resolve(process.argv[2]), join(engines, "stockfish.exe"));
const port = await openPort();
const app = spawnPreview(exe, data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;

try {
  browser = await connectToApp(port);
  const { click, count, evaluate, text, call } = browser;
  const cmd = (name: string) => click(`[data-chess-cmd="${name}"]`);
  const square = (square: string) => `[data-chess-square="${square}"]`;
  const play = async (from: string, to: string) => { await click(square(from)); await click(square(to)); };
  const piece = (at: string) => evaluate<string>(`document.querySelector(${JSON.stringify(square(at))}).ariaLabel`);
  const firstSquare = () => evaluate<string>('document.querySelector(".ch-board .ch-cell").dataset.chessSquare');
  const status = () => text(".ch-status");
  const activeSlot = 'localStorage.getItem("dragon-kings-table.variant.chess")';
  const undo = '[data-chess-cmd="branch-undo"]';
  const backToGame = '[data-record-tool="live"]';

  async function importText(source: string) {
    await click('[data-record-tool="library"]');
    await wait(() => count(".table-import textarea"), "PGN / FEN input form");
    await evaluate("document.querySelector('.table-import textarea').value = " + JSON.stringify(source));
    await click(".table-import button[type=submit]");
    await wait(() => count('[data-chess-cmd="branch"]'), "import opens read-only replay");
  }

  async function pgn() {
    await cmd("pgn");
    const contents = await evaluate<string>("document.querySelector('.ch-pgn').value");
    await cmd("cancel");
    return contents;
  }

  // Run real searches and hold selected replies before they reach the frontend.
  await evaluate(`(() => {
    const nativeFetch = window.fetch.bind(window);
    window.branchCalls = [];
    window.fetch = async (url, init) => {
      if (!String(url).endsWith("/chess_review_search")) return nativeFetch(url, init);
      window.branchCalls.push(JSON.parse(init.body));
      const response = await nativeFetch(url, init);
      if (window.holdBranch) {
        window.holdBranch = false;
        await new Promise(resolve => { window.releaseBranch = resolve; });
      }
      return response;
    };
  })()`);
  const hold = () => evaluate("window.holdBranch = true");
  const held = () => wait(() => evaluate<boolean>("typeof window.releaseBranch === 'function'"), "held real Stockfish reply");
  const release = () => evaluate("new Promise(resolve => { window.releaseBranch(); delete window.releaseBranch; setTimeout(resolve, 250); })");
  const requests = () => evaluate<{ initialFen: string; moves: string[] }[]>("window.branchCalls.slice()");

  await switchTable(browser, "chess");
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await play("d2", "d4");
  const saved = await evaluate(activeSlot);
  await importText("1. e4 a6 2. e5 d5 3. Nf3 *");
  await click('[data-chess-ply="4"]');
  assert.equal(await firstSquare(), "a8");
  await cmd("analyze");
  const evaluation = await wait(() => text(".ch-analysis-result"), "original Stockfish analysis");
  const beforeFlip = (await requests()).length;
  await call("Emulation.setDeviceMetricsOverride", { width: 320, height: 850, deviceScaleFactor: 1, mobile: true });
  await wait(() => evaluate("innerWidth === 320"), "320px viewport");
  await cmd("flip");
  assert.equal(await firstSquare(), "h1");
  assert.equal(await text(".ch-analysis-result"), evaluation);
  assert.equal((await requests()).length, beforeFlip);
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  const original = await pgn();
  await cmd("branch");
  assert.equal(await firstSquare(), "h1");
  assert.equal(await count(`${undo}:disabled`), 1);
  await click(square("e5"));
  await cmd("flip");
  assert.equal(await firstSquare(), "a8");
  await click(square("d6"));
  assert.match(await piece("d6"), /白方兵/);
  assert.match(await piece("d5"), /空格/);
  await cmd("branch-undo");
  assert.match(await piece("d5"), /黑方兵/);
  await play("g1", "f3");
  await play("g8", "f6");
  assert.match((await text(".ch-variation"))!, /Nf3.*Nf6/);
  await cmd("branch-undo");
  await cmd("branch-undo");
  await hold();
  await cmd("branch-black");
  await held();
  assert.deepEqual((await requests()).at(-1)?.moves, ["e2e4", "a7a6", "e4e5", "d7d5"]);
  await cmd("mainline");
  await release();
  assert.equal(await firstSquare(), "h1");
  assert.equal(await evaluate("document.activeElement.dataset.chessCmd"), "branch");
  assert.equal(await count("[data-chess-variation]"), 0);
  assert.equal(await count('[data-chess-ply="4"][aria-current="step"]'), 1);
  assert.equal(await pgn(), original);
  assert.equal(await evaluate(activeSlot), saved);

  await click(backToGame);
  const fen = "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 34";
  await importText(fen);
  assert.ok((await pgn()).includes(fen));
  await cmd("branch");
  await cmd("branch-black");
  assert.equal(await firstSquare(), "h1");
  await hold();
  await play("e8", "g8");
  await held();
  assert.deepEqual((await requests()).at(-1), { initialFen: fen, moves: ["e8g8"] });
  assert.match(await piece("g8"), /黑方王/);
  assert.match(await piece("f8"), /黑方车/);
  await cmd("branch-undo");
  await release();
  assert.match((await status())!, /试走 0 手/);
  assert.match(await piece("h8"), /黑方车/);

  await play("e8", "g8");
  await wait(async () => (await status())?.includes("试走 2 手"), "real move after Black castles");
  await cmd("branch-undo");
  assert.match((await status())!, /暂停.*试走 1 手/s);
  const beforeContinue = (await requests()).length;
  await cmd("branch-resume");
  await wait(async () => (await status())?.includes("试走 2 手"), "Stockfish resumes from the restored position");
  assert.equal((await requests()).length, beforeContinue + 1);

  await cmd("branch-undo");
  await call("Network.enable");
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await cmd("branch-engine");
  assert.match((await status())!, /暂停.*试走 1 手/s);
  await cmd("branch-resume");
  await wait(async () => (await status())?.includes("试走 2 手"), "offline basic reply");
  assert.match((await text("[data-chess-variation] .ch-subtitle"))!, /基础电脑.*本机离线/);
  assert.equal((await requests()).length, beforeContinue + 1);
  await cmd("branch-white");
  assert.match((await text("[data-chess-variation] .ch-subtitle"))!, /玩家执白/);
  assert.equal(await firstSquare(), "a8");
  await cmd("mainline");
  assert.match((await status())!, /初始局面/);
  assert.match(await piece("e8"), /黑方王/);
  assert.equal(await evaluate(activeSlot), saved);
  await closeWindow(app);
  console.log("PASS: 320px replay flip, preserved Stockfish analysis and selection, both trial seats, offline basic reply, stale responses, PGN/FEN, undo and isolated active slot");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
