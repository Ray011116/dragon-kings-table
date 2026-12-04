import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";
import { cpuSlotKey, encodeCpu } from "../src/variants/chess/cpu";
import { ChessMatch } from "../src/variants/chess/game";

assert.ok(process.argv[2], "Usage: pnpm exec tsx tests/chess-cpu-windows-smoke.ts <stockfish.exe> [app.exe]");
const engine = resolve(process.argv[2]);
const exe = resolve(process.argv[3] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-chess-cpu-"));
const engines = join(data, "engines");
let app: ReturnType<typeof spawnPreview> | undefined;
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
const saved = "localStorage.getItem(" + JSON.stringify(cpuSlotKey) + ")";
const local = 'localStorage.getItem("dragon-kings-table.variant.chess")';
const action = (name: string) => browser!.click(`[data-chess-cpu-action="${name}"]`);
const square = (square: string, root = ".ch-cpu") => browser!.click(`${root} [data-chess-square="${square}"]`);
const slot = () => browser!.evaluate<{ human: string; paused: boolean; engine: string; archived: boolean; snapshot: string }>(
  `JSON.parse(${saved})`);
const moveCount = async () => JSON.parse((await slot()).snapshot).moves.length as number;

async function launch() {
  const port = await openPort();
  app = spawnPreview(exe, data, port);
  browser = await connectToApp(port);
  await switchTable(browser, "chess");
  await browser.click('main [data-action="navigate"][data-route="variant-play"]');
}

async function openCpu() {
  await browser!.click('[data-chess-cmd="cpu"]');
  await wait(() => browser!.count(".ch-cpu"), "CPU game");
}

try {
  await launch();
  await square("d2", ".chess-table");
  await square("d4", ".chess-table");
  const sameScreen = await browser!.evaluate<string>(local);
  await square("d7", ".chess-table");
  await square("d5", ".chess-table");
  await browser!.click('[data-chess-cmd="back"]');
  assert.equal(await browser!.count('[data-chess-cmd="undo"]:disabled'), 1);
  await browser!.click('[data-chess-cmd="live"]');
  await browser!.click('[data-chess-cmd="undo"]');
  assert.equal(await browser!.evaluate(local), sameScreen);
  await openCpu();
  await action("start-w");
  await square("e2");
  await square("e4");
  assert.match(await wait(() => browser!.text(".ch-cpu-error"), "missing engine message"), /未找到 Stockfish/);
  assert.equal(await moveCount(), 1);

  const network = (offline: boolean) => browser!.call("Network.emulateNetworkConditions",
    { offline, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await browser!.call("Network.enable");
  await network(true);
  await action("basic");
  await wait(async () => await moveCount() === 2, "offline basic response");
  assert.equal((await slot()).engine, "basic");
  assert.match((await browser!.text(".ch-cpu .ch-subtitle"))!, /基础电脑.*本机离线/);
  await network(false);

  await mkdir(engines);
  await copyFile(engine, join(engines, "stockfish.exe"));
  await browser!.evaluate(`(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (url, init) => {
      const result = await nativeFetch(url, init);
      if (String(url).endsWith("/chess_review_search") && !window.cpuFirstReleased) {
        window.cpuFirstReleased = true;
        await new Promise(resolve => { window.releaseCpu = resolve; });
      }
      return result;
    };
  })()`);
  await action("new");
  await action("engine-stockfish");
  await action("start-b");
  assert.equal((await slot()).human, "b");
  await wait(() => browser!.evaluate<boolean>("typeof window.releaseCpu === 'function'"), "real first Stockfish response");
  await action("pause");
  await browser!.evaluate("window.releaseCpu()");
  assert.equal(await moveCount(), 0);
  assert.ok((await slot()).paused);
  await action("exit");
  assert.equal(await browser!.evaluate(local), sameScreen);
  await closeWindow(app!);
  browser!.ws.close();

  await launch();
  await openCpu();
  assert.match((await browser!.text("[data-chess-cpu-status]"))!, /暂停/);
  assert.equal(await moveCount(), 0);
  assert.equal(await browser!.evaluate('document.querySelector(".ch-cpu .ch-cell").dataset.chessSquare'), "h1");
  await action("pause");
  await wait(async () => await moveCount() === 1, "resumed Stockfish opening");
  assert.match((await browser!.text(".ch-cpu .ch-subtitle"))!, /Stockfish/);
  await square("e7");
  await square("e5");
  await wait(async () => await moveCount() === 3, "Stockfish response to Black's move");
  await action("prev");
  assert.match((await browser!.text("[data-chess-cpu-status]"))!, /复盘.*第 2 手/);
  assert.equal(await browser!.count('[data-chess-cpu-action="undo"]:disabled'), 1);
  await action("live");
  await action("undo");
  assert.equal(await moveCount(), 2, "only the latest CPU move was removed");
  assert.ok((await slot()).paused);
  assert.match((await browser!.text('[data-chess-cpu-action="pause"]'))!, /继续对局/);
  await action("pause");
  await wait(async () => await moveCount() === 3, "Stockfish responds only after continuing from undo");

  await browser!.evaluate(`(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (url, init) => {
      const result = await nativeFetch(url, init);
      if (String(url).endsWith("/chess_review_search") && !window.releaseUndoCpu) {
        await new Promise(resolve => { window.releaseUndoCpu = resolve; });
      }
      return result;
    };
  })()`);
  await action("new");
  await action("start-w");
  await square("e2");
  await square("e4");
  await wait(() => browser!.evaluate<boolean>("typeof window.releaseUndoCpu === 'function'"), "real Stockfish response held after e4");
  await action("undo");
  await browser!.evaluate("new Promise(resolve => { window.releaseUndoCpu(); setTimeout(resolve, 300); })");
  assert.equal(await moveCount(), 0, "pending reply cannot overwrite the undone game");
  assert.ok((await slot()).paused);
  await action("exit");
  await closeWindow(app!);
  browser!.ws.close();

  await launch();
  await openCpu();
  assert.equal(await moveCount(), 0, "undo persisted across restart");
  assert.match((await browser!.text("[data-chess-cpu-status]"))!, /暂停/);
  await action("pause");
  await square("e2");
  await square("e4");
  await wait(async () => await moveCount() === 2, "Stockfish response to White's move");
  assert.equal((await slot()).engine, "stockfish");
  await action("exit");
  assert.equal(await browser!.evaluate(local), sameScreen);

  // A legal saved line just before mate exercises terminal handling without waiting
  // for Stockfish to play the intentionally weak White moves from the start.
  const game = new ChessMatch();
  for (const move of ["f2f3", "e7e5", "g2g4"]) assert.ok(game.play(move));
  const terminalFixture = encodeCpu({ game, human: "b", engine: "stockfish", difficulty: "standard", paused: false, archived: false });
  await browser!.evaluate(`localStorage.setItem(${JSON.stringify(cpuSlotKey)}, ${JSON.stringify(terminalFixture)})`);
  await openCpu();
  await square("d8");
  await square("h4");
  await wait(async () => (await slot()).archived, "automatic SQLite archive");
  assert.match((await browser!.text("[data-chess-cpu-status]"))!, /黑方胜/);
  assert.equal(await moveCount(), 4);
  await action("undo");
  assert.equal(await moveCount(), 3);
  assert.ok((await slot()).paused);
  assert.equal((await slot()).archived, false);

  // Let SQLite finish, but hold its response across a second undo of the mate.
  await browser!.evaluate(`(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (url, init) => {
      const result = await nativeFetch(url, init);
      if (String(url).endsWith("/store_table_record")) {
        await new Promise(resolve => { window.releaseUndoArchive = resolve; });
      }
      return result;
    };
  })()`);
  await action("pause");
  await square("d8");
  await square("h4");
  await wait(() => browser!.evaluate<boolean>("typeof window.releaseUndoArchive === 'function'"), "SQLite archive response held");
  await action("undo");
  await browser!.evaluate("window.releaseUndoArchive()");
  await wait(async () => (await browser!.text('[data-chess-cpu-action="archive"]')) === "保存到本桌棋谱", "undo survives archive response");
  assert.equal(await moveCount(), 3);
  assert.ok((await slot()).paused);
  assert.equal((await slot()).archived, false);
  await action("exit");
  await browser!.click('[data-record-tool="library"]');
  await browser!.click("[data-table-open]");
  await browser!.click('[data-chess-ply="4"]');
  assert.match((await browser!.text(".ch-status"))!, /黑方胜/);
  assert.equal(await browser!.count('[data-chess-cmd="undo"]'), 0);
  assert.match((await browser!.text(".ch-subtitle"))!, /电脑（白） 对 玩家（黑）/);
  assert.equal(await browser!.evaluate(`(async () => {
    const urls = performance.getEntriesByType("resource").filter(entry => entry.name.includes("/assets/chess-") && entry.name.endsWith(".js"));
    const modules = await Promise.all(urls.map(entry => import(entry.name)));
    const cpu = modules.find(module => typeof module.mountCpu === "function");
    const root = document.createElement("div");
    const cleanup = cpu.mountCpu(root);
    const mounted = root.querySelector(".ch-cpu") !== null;
    cleanup();
    return mounted && cpu.hasUnfinishedCpu() && root.childElementCount === 0;
  })()`), true);
  await closeWindow(app!);
  console.log("PASS: same-screen undo, missing engine and offline fallback, both colors, real Stockfish, pending undo/restart, terminal undo and SQLite replay");
} finally {
  browser?.ws.close();
  if (app?.exitCode === null) app.kill();
}
