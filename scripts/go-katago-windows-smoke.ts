import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview } from "./windows-app-test";

const [source, weights, executable = "src-tauri/target/debug/dragon-kings-table.exe"] = process.argv.slice(2);
assert.ok(source && weights, "Usage: pnpm exec tsx scripts/go-katago-windows-smoke.ts <KataGo directory> <model> [app.exe]");
const data = await mkdtemp(join(tmpdir(), "dkt-katago-ipc-"));
const engines = join(data, "engines", "katago");
const model = join(engines, "model.txt.gz");
const port = await openPort();
const app = spawnPreview(resolve(executable), data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  browser = await connectToApp(port);
  const invoke = <T>(name: string, args = {}) => browser!.evaluate<T>(
    `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(name)}, ${JSON.stringify(args)})`,
  );
  const available = () => invoke<boolean>("go_katago_available");
  assert.equal(await available(), false);
  const missing = await browser.evaluate<string>(`window.__TAURI_INTERNALS__.invoke(
    "go_review_search", {size: 9, moves: [], requestId: "missing-katago"}
  ).catch(String)`);
  assert.ok(missing.includes(engines), missing);

  await mkdir(engines, { recursive: true });
  for (const name of await readdir(source)) {
    if (name === "katago.exe" || name.endsWith(".dll")) {
      await copyFile(join(source, name), join(engines, name));
    }
  }
  assert.equal(await available(), false);
  await copyFile(weights, model);
  assert.equal(await available(), true);

  type Analysis = {
    id: string;
    rootInfo: { currentPlayer: string; scoreLead: number; winrate: number; visits: number; thisHash: string };
    moveInfos: { move: string; visits: number }[];
  };
  const moves = ["D4", "pass"];
  const search = (size: number, onlyMove?: string) => invoke<Analysis>("go_review_search", {
    size, moves, onlyMove, requestId: `katago-${size}-${onlyMove ?? "free"}`,
  });
  for (const size of [9, 13, 19]) {
    const result = await search(size);
    assert.equal(result.id, "review");
    assert.equal(result.rootInfo.currentPlayer, "B");
    assert.ok(Number.isFinite(result.rootInfo.scoreLead));
    assert.ok(result.rootInfo.winrate >= 0 && result.rootInfo.winrate <= 1);
    assert.ok(result.rootInfo.visits >= 1 && result.rootInfo.visits <= 128);
    assert.ok(result.moveInfos.length > 0);
  }
  const [usual, restricted] = [await search(9), await search(9, "A9")];
  assert.equal(restricted.rootInfo.thisHash, usual.rootInfo.thisHash);
  assert.deepEqual(restricted.moveInfos.map(candidate => candidate.move), ["A9"]);
  assert.ok(restricted.moveInfos[0]!.visits > 0);

  const cancelled = await browser.evaluate<string>(`(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const requestId = "cancel-katago";
    const result = invoke("go_review_search", {size: 19, moves: [], requestId}).then(() => "", String);
    await new Promise(resolve => setTimeout(resolve, 15));
    await invoke("cancel_table_analysis", {requestId});
    return result;
  })()`);
  assert.match(cancelled, /已取消/);
  assert.ok((await search(9)).moveInfos.length > 0);
  await unlink(model);
  assert.equal(await available(), false);
  await closeWindow(app);
  console.log("KataGo IPC passed: resource checks, 9/13/19, root restriction, cancellation and retry.");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
