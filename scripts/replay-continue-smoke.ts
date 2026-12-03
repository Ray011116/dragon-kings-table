import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { commitMove, createGame, endGame, findLegalMove, positionOf, type Game } from "../src/game";
import { exportOriginalCsa, exportOriginalKifu } from "../src/record-io";
import { Replay } from "../src/replay";
import { BLACK, WHITE, type Move } from "../src/shogi";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const android = process.argv[2] === "--android";
const packageName = "com.ray011116.dragon_kings_table";
const port = await openPort();
const profile = android ? undefined : await mkdtemp(join(tmpdir(), "dkt-replay-continue-"));
const executable = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const adb = (...args: string[]) => execFileSync(process.argv[3]!, ["-s", process.argv[4]!, ...args],
  { encoding: "utf8", windowsHide: true, timeout: 15_000 }).trim();
let app: ReturnType<typeof spawnPreview> | undefined;
let c: Awaited<ReturnType<typeof connectToApp>>;
const connect = async () => {
  if (android) {
    assert(process.argv[3] && process.argv[4], "pass --android adb.exe serial");
    adb("shell", "am", "start", "-n", packageName + "/.MainActivity");
    const pid = await wait(async () => {
      try { return adb("shell", "pidof", packageName); } catch { return undefined; }
    }, "Android app PID");
    adb("forward", "tcp:" + port, "localabstract:webview_devtools_remote_" + pid);
  } else {
    app = spawnPreview(executable, profile!, port);
  }
  c = await connectToApp(port);
  if (!android) await c.call("Emulation.setFocusEmulationEnabled", { enabled: true });
};
const stop = async () => {
  if (android) adb("shell", "am", "force-stop", packageName);
  else if (app) await closeWindow(app);
  c.ws.close();
};
const invoke = <T>(name: string, args: object = {}) => c.evaluate<T>(
  `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(name)}, ${JSON.stringify(args)})`,
);
const records = async () => (await invoke<string[]>("active_games")).map(raw => JSON.parse(raw) as Game);
const action = (name: string) => c.click(`[data-action="${name}"]`);
const nav = (route: string) => c.click(`nav [data-route="${route}"]`);
const seek = (ply: number) => c.click(`[data-action="review-seek"][data-ply="${ply}"]`);
const currentPly = () => c.evaluate<number>('Number(document.querySelector(".review-moves [aria-current=step]")?.dataset.ply)');
const play = async (move: Move) => {
  await c.click(typeof move.from === "string"
    ? `[data-action="hand"][data-side="${move.color}"][data-type="${move.from}"]`
    : `[data-action="square"][data-index="${move.from.index}"]`);
  await c.click(`[data-action="square"][data-index="${move.to.index}"]`);
};

let original = createGame({ mode: "local", human: BLACK, level: "normal", timed: false });
for (const usi of ["7g7f", "3c3d", "8h2b+"]) {
  const position = positionOf(original);
  original = commitMove(original, position, findLegalMove(position, usi)!, 0)!;
}
original = endGame(original, { winner: WHITE, reason: "resign" }, 0);
const openSource = () => c.click(`[data-action="open-record"][data-id="${original.id}"]`);
let baseline: unknown;
let sourceSaved = false;
let testGameId: string | undefined;
let initialRotation: string[] | undefined;

try {
  await connect();
  assert(!(await records()).some(game => game.mode === "cpu"), "The smoke test requires a free CPU save slot");
  baseline = JSON.parse(await invoke<string>("export_archive"));
  await invoke("save_game", { snapshot: JSON.stringify(original), expectedRevision: -1 });
  sourceSaved = true;
  await nav("history");
  await openSource();
  await seek(3);
  await action("review-continue");
  assert.equal(await c.evaluate('document.querySelector("#review-continue-form [name=human]").value'), WHITE);
  await action("cancel-choice");
  assert.equal(await currentPly(), 3);
  assert(!(await records()).some(game => game.mode === "cpu"));

  const source = positionOf(original);
  await action("review-try");
  const capture = findLegalMove(source, "3a2b")!;
  await play(capture);
  if (await c.count("dialog[open]")) await action("keep");
  assert.equal(await currentPly(), 4);
  const branch = new Replay(original, true);
  branch.startVariation();
  assert(branch.play(capture.usi));
  const initial = branch.current.position.sfen;
  await action("review-continue");
  assert.equal(await c.evaluate('document.querySelector("#review-continue-form [name=human]").value'), BLACK);
  await c.evaluate(`(() => {
    const form = document.querySelector("#review-continue-form");
    form.elements.namedItem("level").value = "easy";
    form.elements.namedItem("timed").value = "yes";
    form.requestSubmit();
  })()`);
  const created = await wait(async () => (await records()).find(game => game.mode === "cpu" && game.initial === initial),
    "the branch position is saved as a new CPU game");
  testGameId = created.id;
  await wait(async () => (await c.text(".score"))?.includes("先手落子"), "the new branch game is on the human's turn");
  assert(created.id !== original.id);
  assert.equal(created.initial, initial);
  assert.deepEqual(created.moves, []);
  assert.equal(created.timed, true);
  assert.equal(await c.count('[data-action="hand"][data-type="bishop"]'), 2);
  const drop = findLegalMove(positionOf(created), "B*5e")!;
  await play(drop);
  const replied = await wait(async () => {
    const next = (await records()).find(game => game.id === created.id);
    return next?.moves.length === 2 ? next : undefined;
  }, "CPU replies to a drop from the custom position");
  assert.equal(replied.moves[0]!.usi, drop.usi);
  if (android) {
    initialRotation = adb("shell", "cmd", "window", "user-rotation").split(/\s+/);
    adb("shell", "cmd", "window", "user-rotation", "lock", "1");
    await wait(() => c.evaluate("innerWidth > innerHeight"), "Android landscape");
    assert.deepEqual((await records()).find(game => game.id === created.id)?.moves, replied.moves);
    adb("shell", "input", "keyevent", "KEYCODE_HOME");
    const paused = await wait(async () => {
      const latest = (await records()).find(game => game.id === created.id);
      return latest && latest.revision > replied.revision ? latest : undefined;
    }, "Android pauses and saves the clock in the background");
    adb("shell", "am", "start", "-n", packageName + "/.MainActivity");
    await wait(async () => (await c.text(".score"))?.includes("已暂停"), "Android shows the paused game");
    assert.deepEqual((await records()).find(game => game.id === created.id), paused);
    adb("shell", "cmd", "window", "user-rotation", ...initialRotation);
    initialRotation = undefined;
    await action("resume");
  }
  await action("return-to-replay");
  await wait(async () => await currentPly() === 4, "return to the same branch node");
  await action("review-continue");
  assert.match((await c.text("dialog[open]"))!, /已有一局未完的人机对弈/);
  await action("review-open-active");
  await wait(async () => (await c.text(".score"))?.includes("已暂停"), "the existing save opens paused");
  assert.equal((await records()).find(game => game.mode === "cpu")?.id, created.id);
  await stop();
  await connect();
  await nav("cpu");
  await action("open-save");
  assert.match((await c.text(".score"))!, /2 手/);
  await action("resume");
  await action("resign");
  await action("finish-resign");
  await wait(async () => await c.count('[data-action="review-finished"]'), "finish the continued game");
  await action("review-finished");
  await action("review-first");
  assert.equal(await currentPly(), 0);
  assert.equal(await c.count('[data-action="hand"][data-type="bishop"]'), 2);
  assert.deepEqual(JSON.parse(await invoke<string>("read_finished_game", { id: original.id })), original);
  await invoke("delete_finished_game", { id: created.id });
  testGameId = undefined;

  for (const notation of [exportOriginalKifu(new Replay(original)), exportOriginalCsa(new Replay(original))]) {
    await action("review-back");
    await action("kifu-paste");
    await c.evaluate(`(() => {
      const form = document.querySelector("#kifu-paste-form");
      const field = form.querySelector("textarea");
      field.value = ${JSON.stringify(notation)};
      field.dispatchEvent(new Event("input", { bubbles: true }));
      form.requestSubmit();
    })()`);
    await seek(3);
    await action("review-continue");
    assert.equal(await c.evaluate('document.querySelector("#review-continue-form [name=human]").value'), WHITE);
    await c.evaluate('document.querySelector("#review-continue-form").requestSubmit()');
    const imported = await wait(async () => (await records()).find(game => game.mode === "cpu" && game.initial === source.sfen),
      "the imported main line opens a new CPU game");
    testGameId = imported.id;
    assert.equal(imported.human, WHITE);
    assert.deepEqual(imported.moves, []);
    await action("resign");
    await action("finish-resign");
    await action("return-to-replay");
    await wait(async () => await currentPly() === 3, "return to the imported main line");
    await invoke("delete_finished_game", { id: imported.id });
    testGameId = undefined;
  }
  await invoke("delete_finished_game", { id: original.id });
  sourceSaved = false;
  assert.deepEqual(JSON.parse(await invoke<string>("export_archive")), baseline);
  console.log(JSON.stringify({ platform: android ? "Android" : "Windows", localAndImportedRecords: true,
    branchAndBothHands: true, cpuReply: true, slotProtected: true, survivesRestart: true, originalAndArchiveUnchanged: true }));
} finally {
  try {
    if (testGameId) {
      const game = (await records()).find(item => item.id === testGameId);
      if (game) {
        await invoke("save_game", { snapshot: JSON.stringify({ ...endGame(game, { winner: WHITE, reason: "resign" },
          game.turnLeft), revision: game.revision + 1 }), expectedRevision: game.revision });
      }
      await invoke("delete_finished_game", { id: testGameId });
    }
    if (sourceSaved) await invoke("delete_finished_game", { id: original.id });
  } finally {
    if (android) {
      if (initialRotation) adb("shell", "cmd", "window", "user-rotation", ...initialRotation);
      adb("forward", "--remove", "tcp:" + port);
    }
    else if (app?.exitCode === null) app.kill();
    c?.ws.close();
  }
}
// A force-stopped Android WebView can leave an old DevTools socket awaiting its close handshake.
if (android) process.exit(0);
