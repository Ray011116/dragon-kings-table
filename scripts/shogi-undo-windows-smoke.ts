import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { clockText } from "../src/board-ui";
import { BYOYOMI, commitMove, createGame, findLegalMove, positionOf, type Game } from "../src/game";
import { BLACK, WHITE, Square, pieceGlyph } from "../src/shogi";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const worker = process.argv.includes("--worker");
const data = await mkdtemp(join(tmpdir(), "dkt-shogi-undo-"));
const port = await openPort();
let app = spawnPreview(executable, data, port);
let client: Awaited<ReturnType<typeof connectToApp>> | undefined;
const action = (name: string) => client!.click(`[data-action="${name}"]`);
const nav = (name: string) => client!.click(`nav [data-route="${name}"]`);
const square = (index: number) => `[data-action="square"][data-index="${index}"]`;
const invoke = <T>(command: string, args = {}) =>
  client!.evaluate<T>(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`);

async function connect() {
  client = await connectToApp(port);
  await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  await client.call("Network.enable");
  await client.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await wait(() => client!.evaluate("!navigator.onLine"), "offline WebView");
}

async function restart() {
  await closeWindow(app);
  client!.ws.close();
  app = spawnPreview(executable, data, port);
  await connect();
}

async function snapshot(mode: Game["mode"]) {
  return (await invoke<string[]>("active_games")).map(row => JSON.parse(row) as Game).find(game => game.mode === mode);
}

const status = () => client!.text(".score strong");
const plies = (mode: Game["mode"], count: number) => wait(async () => {
  const game = await snapshot(mode);
  return game?.moves.length === count && (await client!.text(".score span")) === `${count} 手` && game;
}, `${mode} at ${count} plies`);

async function boardMatches(game: Game) {
  const position = positionOf(game);
  const pieces = Square.all.map(point => {
    const piece = position.board.at(point);
    return piece ? pieceGlyph(piece.type, piece.color) : "";
  });
  const board = await client!.evaluate<string[]>(`[...document.querySelectorAll(".square")]
    .sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index)).map(node => node.textContent.trim())`);
  assert.deepEqual(board, pieces);
}

async function play(mode: Game["mode"], usi: string) {
  const game = (await snapshot(mode))!;
  const position = positionOf(game);
  const move = findLegalMove(position, usi);
  assert(move, usi);
  await client!.click(typeof move.from === "string" ? `[data-action="hand"][data-type="${move.from}"][data-side="${position.color}"]`
    : square(move.from.index));
  await client!.click(square(move.to.index));
  if (await client!.count("dialog[open]")) await action(move.promote ? "promote" : "keep");
}

async function holdSearch(level: string, usi: string) {
  await client!.evaluate(`{
    const fetch = window.fetch;
    window.undoSearch = { cancelled: [] };
    window.fetch = (url, options) => {
      const command = String(url).split("/").at(-1);
      if (command === "cpu_cancel") window.undoSearch.cancelled.push(JSON.parse(options.body).request);
      if (command === "cpu_search") {
        const args = JSON.parse(options.body);
        if (args.level === ${JSON.stringify(level)} && !window.undoSearch.request) {
          window.undoSearch.request = args.request;
          return new Promise(resolve => window.undoSearch.release = () => {
            window.fetch = fetch;
            resolve(Response.json(["info depth 1 score cp 123 pv " + ${JSON.stringify(usi)}, "bestmove " + ${JSON.stringify(usi)}],
              { headers: { "Tauri-Response": "ok" } }));
          });
        }
      }
      return fetch.call(window, url, options);
    };
  }`);
}

async function undoWhileSearching(level: string, usi: string, start: () => Promise<unknown>) {
  await holdSearch(level, usi);
  await start();
  const request = await wait(() => client!.evaluate<number>("window.undoSearch.request"), `${level} request in flight`);
  await action("match-undo");
  await wait(() => client!.evaluate(`window.undoSearch.cancelled.includes(${request})`), `${level} cancellation`);
  await client!.evaluate("window.undoSearch.release()");
}

try {
  await connect();
  let seed = createGame({ mode: "local", human: BLACK, level: "normal", timed: true },
    "4k4/9/9/4+pP3/4R4/9/9/9/4K4 b - 1");
  for (const [usi, elapsed] of [["5e5d", 42_000], ["5a4a", 16_000], ["P*3e", 24_000]] as const) {
    const board = positionOf(seed);
    const move = findLegalMove(board, usi);
    assert(move);
    seed = commitMove(seed, board, move, seed.turnLeft - elapsed)!;
  }
  await invoke("save_game", { snapshot: JSON.stringify(seed), expectedRevision: -1 });
  await restart();
  await nav("local");
  await action("open-save");
  await plies("local", 3);
  assert.equal(await status(), "已暂停");
  await action("resume");
  await undoWhileSearching("analysis", "4a3a", () => action("match-hint"));
  const beforeDrop = await plies("local", 2);
  assert.equal(beforeDrop.turnLeft, seed.time[BLACK] + 24_000 + BYOYOMI);
  assert.equal(beforeDrop.time[WHITE], seed.time[WHITE]);
  assert.equal(positionOf(beforeDrop).hand(BLACK).count("pawn"), 1);
  await boardMatches(beforeDrop);
  await sleep(250);
  assert.equal(await client!.count(".square.hint, .hand-piece.hint, .match-hint"), 0);
  await play("local", "4d4c+");
  const promotion = await plies("local", 3);
  assert.equal(promotion.moves.at(-1)?.usi, "4d4c+");
  await action("match-undo");
  await boardMatches(await plies("local", 2));
  await action("match-undo");
  await plies("local", 1);
  await action("match-undo");
  const empty = await plies("local", 0);
  await boardMatches(empty);
  assert.equal(positionOf(empty).board.at(Square.newByUSI("5d")!)?.type, "promPawn");
  assert.equal(positionOf(empty).hand(BLACK).count("pawn"), 0);
  assert.equal(await client!.count('[data-action="match-undo"]:disabled'), 1);
  await play("local", "5e6e");
  await plies("local", 1);
  await action("resign");
  await action("finish-resign");
  await wait(() => client!.count('[data-action="review-finished"]'), "terminal local game");
  assert.equal(await client!.count('[data-action="match-undo"]'), 0);
  await action("review-finished");
  await wait(() => client!.text('.review-moves [aria-current="step"]'), "terminal replay at last move");
  const finished = await invoke<string>("read_finished_game", { id: seed.id });
  assert.deepEqual((JSON.parse(finished) as Game).moves.map(ply => ply.usi), ["5e6e"]);

  await nav("cpu");
  await wait(() => client!.count('#new-game select[name="timed"]'), "CPU setup");
  await client!.evaluate(`document.querySelector('#new-game select[name="timed"]').value = "yes"`);
  await client!.click('#new-game button[type="submit"]');
  await plies("cpu", 0);
  await undoWhileSearching("normal", "3c3d", () => play("cpu", "7g7f"));
  await plies("cpu", 0);
  await sleep(700);
  assert.equal((await snapshot("cpu"))?.moves.length, 0);
  await play("cpu", "2g2f");
  await plies("cpu", 2);
  assert.equal(Boolean((await client!.text(".panel"))?.includes("内置备用引擎")), worker);
  await action("match-undo");
  const paused = await plies("cpu", 1);
  assert.equal(await status(), "已暂停");
  assert.equal(positionOf(paused).color, WHITE);
  await wait(async () => (await client!.text(".panel"))?.includes("CPU 才会落子"), "undo confirmation after saving");
  await restart();
  await nav("cpu");
  await action("open-save");
  assert.deepEqual(await plies("cpu", 1), paused);
  await sleep(750);
  assert.equal(await status(), "已暂停");
  assert.equal(await client!.text(`[data-clock="${WHITE}"]`), clockText(paused.turnLeft));
  assert.equal((await snapshot("cpu"))?.moves.length, 1);
  assert.equal(await invoke<string>("read_finished_game", { id: seed.id }), finished);
  await action("resume");
  await plies("cpu", 2);
  await closeWindow(app);
  console.log(JSON.stringify({ data, offline: true, v1Save: true, timedUndo: true, promotionCaptureAndDrop: true,
    archivedContinuation: true, lateAnalysisAndCpuRepliesDiscarded: true, cpuWaitedAcrossRestart: true,
    engine: worker ? "built-in worker" : "real YaneuraOu" }));
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
