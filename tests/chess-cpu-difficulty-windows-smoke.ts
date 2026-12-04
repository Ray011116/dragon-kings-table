import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";
import { cpuSlotKey } from "../src/variants/chess/cpu";
import { ChessMatch } from "../src/variants/chess/game";

assert.ok(process.argv[2], "Usage: pnpm exec tsx tests/chess-cpu-difficulty-windows-smoke.ts <Stockfish 19.exe> [app.exe]");
const engine = resolve(process.argv[2]);
const exe = resolve(process.argv[3] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-chess-cpu-difficulty-"));
const engines = join(data, "engines");
await mkdir(engines);
await copyFile(engine, join(engines, "stockfish.exe"));
let app: ReturnType<typeof spawnPreview> | undefined;
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
type SavedCpu = { version: number; human: string; paused: boolean; archived: boolean; engine: string; difficulty?: string; snapshot: string };
const storageKey = JSON.stringify(cpuSlotKey);
const action = (name: string) => browser!.click(`[data-chess-cpu-action="${name}"]`);
const slot = () => browser!.evaluate<SavedCpu>(`JSON.parse(localStorage.getItem(${storageKey}))`);
const writeSlot = (state: SavedCpu) => browser!.evaluate(`localStorage.setItem(${storageKey}, ${JSON.stringify(JSON.stringify(state))})`);
const moves = async () => JSON.parse((await slot()).snapshot).moves as string[];
const picked = (name: string) => browser!.count(`[data-chess-cpu-action="${name}"][aria-pressed="true"]`);
const subtitle = () => browser!.text(".ch-cpu .ch-subtitle");
const requests = () => browser!.evaluate<{ initialFen: string; moves: string[]; searchMove?: string }[]>("window.difficultyCalls.slice()");

async function launch() {
  const port = await openPort();
  app = spawnPreview(exe, data, port);
  browser = await connectToApp(port);
  await browser.evaluate(`(() => {
    const nativeFetch = window.fetch.bind(window);
    window.difficultyCalls = [];
    window.fetch = async (url, init) => {
      if (!String(url).endsWith("/chess_review_search")) return nativeFetch(url, init);
      const input = JSON.parse(init.body);
      window.difficultyCalls.push(input);
      const result = await nativeFetch(url, init);
      if (input.searchMove && window.holdRestrictedDifficulty) {
        window.holdRestrictedDifficulty = false;
        await new Promise(resolve => { window.releaseDifficulty = resolve; });
      }
      return result;
    };
  })()`);
  await switchTable(browser, "chess");
  await browser.click('main [data-action="navigate"][data-route="variant-play"]');
}

async function openCpu() {
  await browser!.click('[data-chess-cmd="cpu"]');
  await wait(() => browser!.count(".ch-cpu"), "CPU game");
}

async function play(from: string, to: string) {
  for (const square of [from, to]) await browser!.click(`.ch-cpu [data-chess-square="${square}"]`);
}

try {
  await launch();
  await openCpu();
  assert.equal(await picked("difficulty-standard"), 1);
  assert.equal(await picked("engine-stockfish"), 1);
  await action("difficulty-beginner");
  await action("start-b");
  await wait(async () => (await moves()).length === 1, "Stockfish beginner opens");
  assert.deepEqual(await moves(), ["b1c3"]);
  assert.deepEqual((await requests()).map(call => call.searchMove), [undefined, "b1c3"]);
  assert.match((await subtitle())!, /Stockfish.*入门/);

  const beginner = await slot();
  await action("new");
  assert.equal(await picked("difficulty-beginner"), 1);
  await action("difficulty-standard");
  await action("cancel");
  assert.deepEqual(await slot(), beginner);
  await closeWindow(app!);
  browser!.ws.close();

  await launch();
  await openCpu();
  assert.match((await subtitle())!, /Stockfish.*入门/);
  assert.deepEqual(await moves(), ["b1c3"]);
  await action("new");
  await action("difficulty-standard");
  await action("start-b");
  await wait(async () => (await moves()).length === 1, "Stockfish standard opens");
  assert.deepEqual(await moves(), ["e2e4"]);
  assert.deepEqual((await requests()).map(call => call.searchMove), [undefined]);

  const legacy = await slot();
  delete legacy.difficulty;
  await action("exit");
  await writeSlot(legacy);
  await openCpu();
  assert.match((await subtitle())!, /Stockfish.*标准/);
  assert.deepEqual(await moves(), ["e2e4"]);
  await action("prev");
  assert.equal((await slot()).difficulty, "standard");
  await action("live");

  await browser!.evaluate("window.holdRestrictedDifficulty = true");
  await action("new");
  await action("difficulty-beginner");
  await action("start-w");
  await play("e2", "e4");
  await wait(() => browser!.evaluate<boolean>("typeof window.releaseDifficulty === 'function'"), "real restricted Stockfish result held");
  assert.deepEqual((await requests()).at(-1), { initialFen: new ChessMatch().initialFen, moves: ["e2e4"], searchMove: "b8c6" });
  await action("undo");
  await browser!.evaluate("new Promise(resolve => { window.releaseDifficulty(); setTimeout(resolve, 250); })");
  assert.deepEqual(await moves(), []);
  assert.equal((await slot()).paused, true);
  assert.equal((await slot()).difficulty, "beginner");

  await browser!.call("Network.enable");
  await browser!.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  const root = new ChessMatch();
  for (const move of ["e2e4", "e7e5", "g1f3", "b8c6"]) assert.ok(root.play(move));
  const beforeBasic = (await requests()).length;
  for (const [difficulty, expected] of [["beginner", "f3e5"], ["standard", "b1c3"]] as const) {
    await action("new");
    await action("engine-basic");
    await action(`difficulty-${difficulty}`);
    await action("start-w");
    const selected = await slot();
    assert.equal(selected.engine, "basic");
    assert.equal(selected.difficulty, difficulty);
    await action("exit");
    // Both profiles are exercised against the same legal position, just before White's turn.
    await writeSlot({ ...selected, snapshot: root.save(), human: "b", paused: true });
    await openCpu();
    assert.match((await subtitle())!, /基础电脑.*本机离线/);
    await action("pause");
    await wait(async () => (await moves()).length === 5, "offline basic choice " + difficulty);
    assert.equal((await moves()).at(-1), expected);
  }
  assert.equal((await requests()).length, beforeBasic);
  await closeWindow(app!);
  console.log("PASS: Stockfish 19 and offline basic make different moves by difficulty, new/restart, legacy save, stale restricted result");
} finally {
  browser?.ws.close();
  if (app?.exitCode === null) app.kill();
}
