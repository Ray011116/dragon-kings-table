import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";

assert.ok(process.argv[2], "Usage: pnpm exec tsx tests/chess-compare-windows-smoke.ts <stockfish.exe> [app.exe]");
const exe = resolve(process.argv[3] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-chess-compare-"));
const engines = join(data, "engines");
await mkdir(engines);
await copyFile(resolve(process.argv[2]), join(engines, "stockfish.exe"));
const port = await openPort();
const app = spawnPreview(exe, data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  browser = await connectToApp(port);
  const { click, evaluate, text, count } = browser;
  const live = '[data-record-tool="live"]';
  const compare = '[data-chess-cmd="compare"]';
  const comparePly = (ply: number) => '[data-comparison-ply="' + ply + '"]';
  const ply = (n: number) => click('[data-chess-ply="' + n + '"]');
  const next = '[data-chess-replay-controls] [data-chess-cmd="next"]';
  const currentPly = () => evaluate<string>(`document.querySelector('[data-chess-ply][aria-current="step"]')?.dataset.chessPly ?? "0"`);
  const key = (key: string, selector?: string) => evaluate<boolean>(`(() => {
    const selector = ${JSON.stringify(selector ?? null)};
    if (selector) document.querySelector(selector).focus();
    const event = new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;
  })()`);
  type Request = { initialFen: string; moves: string[]; searchMove?: string };
  const requests = () => evaluate<Request[]>("window.chessCalls.slice()");
  const reset = () => evaluate("window.chessCalls.length = 0");

  async function importPgn(pgn: string) {
    await click('[data-record-tool="library"]');
    await wait(() => count(".table-import textarea"), "PGN import form");
    assert.equal(await key("ArrowRight", ".table-import textarea"), false);
    await evaluate("document.querySelector('.table-import textarea').value = " + JSON.stringify(pgn));
    await click(".table-import button[type=submit]");
    await wait(() => count(compare), "archive comparison control");
  }

  async function result(n: number) {
    return await wait(() => text(comparePly(n)), "Stockfish comparison " + n);
  }

  // Observe the original native IPC without changing its arguments or result.
  // For races, hold one real engine response until after the view has changed.
  assert.equal(await evaluate(`(() => {
    const fetchNative = window.fetch.bind(window);
    window.chessCalls = [];
    window.fetch = async (url, init) => {
      if (!String(url).endsWith("/chess_review_search")) return fetchNative(url, init);
      window.chessCalls.push(JSON.parse(init.body));
      const response = await fetchNative(url, init);
      if (window.holdChess) {
        window.holdChess = false;
        await new Promise(resolve => { window.releaseChess = resolve; });
      }
      return response;
    };
    return true;
  })()`), true);

  await switchTable(browser, "chess");
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await importPgn("1. f3 e5 2. g4 Qh4# 0-1");
  assert.equal(await key("End", next), true);
  assert.equal(await currentPly(), "4");
  assert.equal(await key("Home"), true, "focus stays in replay controls at the end");
  assert.equal(await currentPly(), "0");
  assert.equal(await key("ArrowRight", '[data-chess-square="e2"]'), true);
  assert.equal(await evaluate("document.activeElement.dataset.chessSquare"), "f2");
  assert.equal(await currentPly(), "0");
  await click('[data-chess-cmd="pgn"]');
  assert.equal(await key("Home", ".ch-pgn"), false);
  await click('[data-chess-cmd="cancel"]');
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(compare)}).disabled`), true);
  await ply(1);
  await click(compare);
  const opening = await result(1);
  assert.match(opening, /白方视角.*走前局面/);
  assert.match(opening, /实走 f3.*cp/);
  const [bestOpening, actualOpening] = await requests();
  assert.deepEqual(bestOpening?.moves, []);
  assert.equal(actualOpening?.searchMove, "f2f3");
  assert.equal(actualOpening?.initialFen, bestOpening?.initialFen);
  assert.deepEqual(actualOpening?.moves, bestOpening?.moves);

  await ply(3);
  await click(compare);
  assert.match(await result(3), /实走 g4.*mate -1.*无法计算精确兵值差/s);
  await reset();
  await ply(4);
  await click(compare);
  assert.match(await result(4), /黑方视角.*实走 Qh4#.*mate \+1.*与首选相同/s);
  assert.equal((await requests()).length, 1);

  await reset();
  await ply(1);
  await evaluate("window.holdChess = true");
  await click(compare);
  await wait(() => evaluate<boolean>("typeof window.releaseChess === 'function'"), "held Stockfish response");
  assert.equal(await key("ArrowRight", next), true);
  assert.equal(await currentPly(), "2");
  await click(compare);
  assert.equal(await count(comparePly(1)), 0);
  await evaluate("window.releaseChess(); delete window.releaseChess");
  assert.match(await result(2), /第 2 手 黑方视角/);
  assert.ok((await requests()).slice(1).every(request => request.moves.join() === "f2f3"));
  assert.equal(await count(comparePly(1)), 0);

  await click('[data-chess-cmd="branch"]');
  assert.equal(await count(compare), 0);
  await click('[data-chess-cmd="analyze"]');
  assert.match(await wait(() => text(".ch-analysis-result"), "branch position analysis"), /白方视角/);
  assert.deepEqual((await requests()).at(-1)?.moves, ["f2f3", "e7e5"]);
  await click('[data-chess-cmd="mainline"]');

  await ply(1);
  await evaluate("window.holdChess = true");
  await click(compare);
  await wait(() => evaluate<boolean>("typeof window.releaseChess === 'function'"), "held result before leaving");
  await click(live);
  await evaluate("window.releaseChess(); delete window.releaseChess");
  await wait(() => count('[data-chess-cmd="new"]'), "returned to live chess");
  assert.equal(await count(".ch-comparison"), 0);

  await reset();
  const fen = "7k/8/8/8/8/8/4p3/K7 b - - 0 23";
  await importPgn(`[SetUp "1"]\n[FEN "${fen}"]\n\n23... e1=N 1/2-1/2`);
  await ply(1);
  await click(compare);
  assert.match(await result(1), /黑方视角.*实走 e1=N/s);
  const promotion = await requests();
  assert.equal(promotion[1]?.searchMove, "e2e1n");
  assert.ok(promotion.every(request => request.initialFen === fen && request.moves.length === 0));
  await click(live);
  await importPgn("1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Nf6 5. Nc3 *");
  await ply(9);
  await click(compare);
  const exact = await result(9);
  const scores = /首选 Nxf6\+ · \+(\d+) cp.*实走 Nc3 · (-?\d+) cp.*兵值差（首选减实走） \+(\d+) cp/s.exec(exact);
  assert.ok(scores, exact);
  assert.equal(Number(scores[1]) - Number(scores[2]), Number(scores[3]));
  await closeWindow(app);
  console.log("PASS: real Stockfish comparisons, equal move reuse, FEN and promotion, stale requests, branch analysis");
  console.log(opening);
  console.log(exact);
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
