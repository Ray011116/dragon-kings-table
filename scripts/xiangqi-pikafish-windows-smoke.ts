import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview } from "./windows-app-test";

const [program, weights, executable = "src-tauri/target/debug/dragon-kings-table.exe"] = process.argv.slice(2);
assert.ok(program && weights, "Usage: pnpm exec tsx scripts/xiangqi-pikafish-windows-smoke.ts <pikafish.exe> <pikafish.nnue> [app.exe]");
const data = await mkdtemp(join(tmpdir(), "dkt-pikafish-ipc-"));
const engines = join(data, "engines", "pikafish");
const network = join(engines, "pikafish.nnue");
const port = await openPort();
const app = spawnPreview(resolve(executable), data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  browser = await connectToApp(port);
  const invoke = <T>(name: string, args = {}) => browser!.evaluate<T>(
    `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(name)}, ${JSON.stringify(args)})`,
  );
  const available = () => invoke<boolean>("xiangqi_pikafish_available");
  assert.equal(await available(), false);
  const moves = ["b2b9", "a9b9", "h2e2", "h9g7"];
  const missing = await browser.evaluate<string>(`window.__TAURI_INTERNALS__.invoke(
    "xiangqi_review_search", {moves: [], requestId: "missing-pikafish"}
  ).catch(String)`);
  assert.ok(missing.includes(engines), missing);

  await mkdir(engines, { recursive: true });
  await copyFile(resolve(program), join(engines, "pikafish.exe"));
  assert.equal(await available(), false);
  await copyFile(resolve(weights), network);
  assert.equal(await available(), true);

  const lines = await invoke<string[]>("xiangqi_review_search", { moves, requestId: "real-pikafish" });
  assert.match(lines.at(-1) ?? "", /^bestmove [a-i][0-9][a-i][0-9]\b/);
  for (const candidate of [1, 2, 3]) {
    assert.ok(lines.some(line => line.includes(` multipv ${candidate} score `) && line.includes(" pv ")));
  }
  await invoke("cancel_table_analysis", { requestId: "cancelled-pikafish" });
  const cancelled = await browser.evaluate<string>(`window.__TAURI_INTERNALS__.invoke(
    "xiangqi_review_search", {moves: [], requestId: "cancelled-pikafish"}
  ).catch(String)`);
  assert.match(cancelled, /已取消/);
  await unlink(network);
  assert.equal(await available(), false);
  await closeWindow(app);
  console.log("Pikafish IPC passed: file and weight checks, three scored lines,", lines.at(-1), "and cancellation.");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
