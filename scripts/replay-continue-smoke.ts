import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BYOYOMI, MAIN_TIME, commitMove, createGame, endGame, findLegalMove, positionOf, type Game } from "../src/game";
import { exportOriginalCsa, exportOriginalKifu } from "../src/record-io";
import { Replay } from "../src/replay";
import { BLACK, WHITE, type Move, type Ply } from "../src/shogi";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const android = process.argv[2] === "--android";
const worker = process.argv.includes("--worker");
const defaultPackage = "com.ray011116.dragon_kings_table";
const packageOption = process.argv.indexOf("--package");
const packageName = packageOption >= 0 ? process.argv[packageOption + 1]! : defaultPackage;
const component = packageName + "/" + defaultPackage + ".MainActivity";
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
    adb("shell", "am", "start", "-n", component);
    const pid = await wait(async () => {
      try { return adb("shell", "pidof", packageName); } catch { return undefined; }
    }, "Android app PID");
    adb("forward", "tcp:" + port, "localabstract:webview_devtools_remote_" + pid);
  } else {
    app = spawnPreview(executable, profile!, port);
  }
  c = await connectToApp(port);
  if (!android) {
    await c.call("Emulation.setFocusEmulationEnabled", { enabled: true });
    await c.call("Network.enable");
    await c.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await wait(() => c.evaluate("!navigator.onLine"), "offline WebView");
  }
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
const extraSources = new Set<string>();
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
  const created = await wait(async () => (await records()).find(game => game.mode === "cpu" && game.continuationStart === 4),
    "the branch position is saved as a new CPU game");
  testGameId = created.id;
  await wait(async () => (await c.text(".score"))?.includes("先手落子"), "the new branch game is on the human's turn");
  assert(created.id !== original.id);
  assert.equal(created.initial, original.initial);
  assert.equal(positionOf(created).sfen, initial);
  assert.deepEqual(created.moves.map(ply => ply.usi), branch.movesThroughCurrent.map(ply => ply.usi));
  assert.equal(created.timed, true);
  assert.equal(created.turnLeft, MAIN_TIME + BYOYOMI);
  assert.equal(await c.count('[data-action="match-undo"]:disabled'), 1);
  assert.equal(await c.count('[data-action="hand"][data-type="bishop"]'), 2);
  if (!android) await c.evaluate(`{
    const fetch = window.fetch;
    window.fetch = (url, options) => {
      if (String(url).endsWith('/cpu_search')) window.continuationUsi = JSON.parse(options.body);
      return fetch.call(window, url, options);
    };
    const Worker = window.Worker;
    window.Worker = class extends Worker {
      postMessage(...args) {
        if (args[0].kind === 'cpu') window.continuationWorker = args[0].history;
        return super.postMessage(...args);
      }
    };
  }`);
  const drop = findLegalMove(positionOf(created), "B*5e")!;
  await play(drop);
  const replied = await wait(async () => {
    const next = (await records()).find(game => game.id === created.id);
    return next?.moves.length === 6 ? next : undefined;
  }, "CPU replies to a drop from the custom position");
  assert.equal(replied.moves[4]!.usi, drop.usi);
  if (!android) {
    const expected = replied.moves.slice(0, 5).map(ply => ply.usi);
    const usi = await c.evaluate<{ initial: string; moves: string[] }>("window.continuationUsi");
    assert.equal(usi.initial, original.initial);
    assert.deepEqual(usi.moves, expected);
    const history = await c.evaluate<{ initial: string; moves: Ply[] } | undefined>("window.continuationWorker");
    assert.equal(Boolean(history), worker);
    if (worker) {
      assert.equal(history?.initial, original.initial);
      assert.deepEqual(history?.moves.map(ply => ply.usi), expected);
    }
  }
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
    adb("shell", "am", "start", "-n", component);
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
  await seek(4);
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
    const imported = await wait(async () => (await records()).find(game => game.mode === "cpu" && game.continuationStart === 3),
      "the imported main line opens a new CPU game");
    testGameId = imported.id;
    assert.equal(imported.human, WHITE);
    assert.equal(positionOf(imported).sfen, source.sfen);
    assert.deepEqual(imported.moves.map(ply => ply.usi), original.moves.map(ply => ply.usi));
    await action("resign");
    await action("finish-resign");
    await action("return-to-replay");
    await wait(async () => await currentPly() === 3, "return to the imported main line");
    await invoke("delete_finished_game", { id: imported.id });
    testGameId = undefined;
  }
  for (const scenario of [
    { initial: "4k4/9/9/9/9/9/9/9/4K4 b - 1", cycle: ["5i4i", "5a4a", "4i5i", "4a5a"], branch: false,
      result: { winner: null, reason: "repetition" } },
    { initial: "4k4/9/5R3/9/9/9/9/9/4K4 b - 1", cycle: ["4c5c", "5a4a", "5c4c", "4a5a"], branch: true,
      result: { winner: WHITE, reason: "perpetual" } },
  ] as const) {
    const all = [...scenario.cycle, ...scenario.cycle, ...scenario.cycle];
    const sourceLength = scenario.branch ? 8 : 11;
    let fixture = createGame({ mode: "local", human: BLACK, level: "normal", timed: false }, scenario.initial);
    for (const usi of all.slice(0, sourceLength)) {
      const board = positionOf(fixture);
      fixture = commitMove(fixture, board, findLegalMove(board, usi)!, 0)!;
    }
    fixture = endGame(fixture, { reason: "resign", winner: WHITE }, 0);
    await invoke("save_game", { snapshot: JSON.stringify(fixture), expectedRevision: -1 });
    extraSources.add(fixture.id);
    await action("review-back");
    await c.click(`[data-action="open-record"][data-id="${fixture.id}"]`);
    await seek(sourceLength);
    if (scenario.branch) {
      await action("review-try");
      const replay = new Replay(fixture, true);
      replay.startVariation();
      for (const usi of all.slice(sourceLength, 11)) {
        await play(findLegalMove(replay.current.position, usi)!);
        if (await c.count("dialog[open]")) await action("keep");
        assert(replay.play(usi));
        assert.equal(await currentPly(), replay.index);
      }
    }
    assert.equal(await currentPly(), 11);
    await action("review-continue");
    await c.evaluate('document.querySelector("#review-continue-form").requestSubmit()');
    const continued = await wait(async () => (await records()).find(game => game.continuationStart === 11), "initialized continuation");
    testGameId = continued.id;
    assert.equal(await c.count('[data-action="match-undo"]:disabled'), 1);
    await play(findLegalMove(positionOf(continued), all[11]!)!);
    await wait(() => c.count('[data-action="review-finished"]'), "automatic adjudication after the last repeated move");
    const stored = JSON.parse(await invoke<string>("read_finished_game", { id: continued.id })) as Game;
    assert.deepEqual(stored.result, scenario.result);
    assert.deepEqual(stored.moves.map(ply => ply.usi), all);
    await action("return-to-replay");
    assert.equal(await currentPly(), 11);
    assert.equal(scenario.branch, Boolean(await c.count('[data-action="review-undo"]:enabled')));
    assert.deepEqual(JSON.parse(await invoke<string>("read_finished_game", { id: fixture.id })), fixture);
    await action("review-back");
    await c.click(`[data-action="open-record"][data-id="${continued.id}"]`);
    await action("review-last");
    assert.equal(await currentPly(), 12);
    assert.equal(await c.count('[data-action="review-continue"]:disabled'), 1);
    await invoke("delete_finished_game", { id: continued.id });
    testGameId = undefined;
    await invoke("delete_finished_game", { id: fixture.id });
    extraSources.delete(fixture.id);
  }
  await invoke("delete_finished_game", { id: original.id });
  sourceSaved = false;
  assert.deepEqual(JSON.parse(await invoke<string>("export_archive")), baseline);
  console.log(JSON.stringify({ platform: android ? "Android" : "Windows", localAndImportedRecords: true,
    branchAndBothHands: true, cpuReply: true, slotProtected: true, survivesRestart: true, originalAndArchiveUnchanged: true,
    inheritedRepetitionAndPerpetualCheck: true }));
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
    for (const id of extraSources) await invoke("delete_finished_game", { id });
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
