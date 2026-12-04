import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview } from "./windows-app-test";

assert.ok(process.argv[2], "Usage: pnpm exec tsx scripts/chess-stockfish-windows-smoke.ts <stockfish.exe> [app.exe]");
const data = await mkdtemp(join(tmpdir(), "dkt-stockfish-ipc-"));
const engines = join(data, "engines");
const stockfish = join(engines, "stockfish.exe");
const exe = resolve(process.argv[3] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const port = await openPort();
const app = spawnPreview(exe, data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  browser = await connectToApp(port);
  const available = () => browser!.evaluate<boolean>('window.__TAURI_INTERNALS__.invoke("chess_stockfish_available")');
  const search = (searchMove?: string) => browser!.evaluate<string[]>(`window.__TAURI_INTERNALS__.invoke(
    "chess_review_search", ${JSON.stringify({
      initialFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      moves: ["f2f3", "e7e5", "g2g4"],
      searchMove,
    })}
  )`);
  assert.equal(await available(), false);
  const missing = await browser.evaluate<string>(`window.__TAURI_INTERNALS__.invoke("chess_review_search", {
    initialFen: "4k3/8/8/8/8/8/8/4K3 w - - 0 1", moves: []
  }).catch(String)`);
  assert.ok(missing.includes(stockfish), missing);

  await mkdir(engines);
  await copyFile(resolve(process.argv[2]), stockfish);
  assert.equal(await available(), true);
  const best = await search();
  assert.match(best.at(-1) ?? "", /^bestmove d8h4\b/);
  assert.ok(best.some(line => line.includes("score mate 1") && line.includes(" pv d8h4")));
  const actual = await search("a7a6");
  assert.match(actual.at(-1) ?? "", /^bestmove a7a6\b/);
  assert.ok(actual.some(line => line.includes(" score ") && line.includes(" pv a7a6")));

  await unlink(stockfish);
  assert.equal(await available(), false);
  await closeWindow(app);
  console.log("Stockfish IPC passed: unavailable, available, mate, restricted search, unavailable again.");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
