import assert from "node:assert/strict";
import { copyFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { commitMove, createGame, endGame, findLegalMove, positionOf, type Game, type GameOptions } from "../src/game";
import type { HistoryEntry } from "../src/replay-ui";
import { BLACK, WHITE, Square, legalMoves, pieceGlyph, readPosition, type Move } from "../src/shogi";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const archive = process.argv[3];
assert(archive, "Pass the database from a closed P1 app as the third argument");
const evidence = await mkdtemp(join(tmpdir(), "dkt-p2-"));
await copyFile(resolve(archive), join(evidence, "games.sqlite"));
const port = await openPort();
let app = spawnPreview(executable, evidence, port);
let client: Awaited<ReturnType<typeof connectToApp>>;
const action = (name: string) => client.click(`[data-action="${name}"]`);
const nav = (route: string) => client.click(`nav [data-route="${route}"]`);
const currentPly = () => client.evaluate<number>('Number(document.querySelector("[aria-current=step]")?.dataset.ply ?? -1)');
const invoke = <T>(command: string, args = {}) =>
  client.evaluate<T>(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`);
const record = (id: string) => invoke<string>("read_finished_game", { id });
const countRows = () => client.count('[data-action="open-record"]');
const filter = (mode: string) => client.click(`[data-action="history-filter"][data-mode="${mode}"]`);
const openRecord = (id: string) => client.click(`[data-action="open-record"][data-id="${id}"]`);
const boardIndex = () => client.evaluate<number>('Number(document.querySelector(".square").dataset.index)');

async function saveScreenshot(name: string) {
  const shot = await client.call<{ data: string }>("Page.captureScreenshot", { format: "png" });
  await writeFile(join(evidence, name + ".png"), Buffer.from(shot.data, "base64"));
}

async function boardMatches(sfen: string) {
  const expected = readPosition(sfen);
  const pieces = Square.all.map(square => {
    const piece = expected.board.at(square);
    return piece ? pieceGlyph(piece.type, piece.color) : "";
  });
  const actual = await client.evaluate<string[]>(`[...document.querySelectorAll(".square")]
    .sort((a,b) => a.dataset.index - b.dataset.index).map(node => node.textContent.trim())`);
  assert.deepEqual(actual, pieces);
}

async function play(move: Move) {
  const from = typeof move.from === "string"
    ? `[data-action="hand"][data-type="${move.from}"]:enabled`
    : `[data-action="square"][data-index="${move.from.index}"]`;
  await client.click(from);
  await client.click(`[data-action="square"][data-index="${move.to.index}"]`);
  if (await client.count("dialog[open]")) await action(move.promote ? "promote" : "keep");
}

const watchdog = setTimeout(() => {
  app.kill();
  throw new Error("P2 Windows smoke test exceeded time limit");
}, 90_000);

try {
  client = await connectToApp(port);
  await client.call("Network.enable");
  await client.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await wait(() => client.evaluate('!navigator.onLine'), "WebView offline");
  const rows = (await invoke<string[]>("finished_games", { mode: null, offset: 0 }))
    .map(row => JSON.parse(row) as HistoryEntry);
  assert(rows.some(row => row.mode === "local") && rows.some(row => row.mode === "cpu"));
  const local = rows.find(row => row.mode === "local" && row.moveCount > 20);
  assert(local, "the P1 archive should contain a full local game");
  const original = await record(local.id);
  const game = JSON.parse(original) as Game;
  await nav("history");
  await wait(async () => await countRows() === rows.length, "list all P1 records");
  await saveScreenshot("history");
  await filter("cpu");
  await wait(async () => await countRows() === rows.filter(row => row.mode === "cpu").length, "CPU filter");
  assert(!(await client.text(".history-list"))?.includes("同屏对弈"));
  await filter("local");
  await openRecord(local.id);
  await wait(async () => await currentPly() === 0, "replay opens at the initial position");
  await boardMatches(game.initial);
  assert.equal(await client.count(".square:disabled"), 81);
  await action("review-next");
  assert.equal(await currentPly(), 1);
  await action("review-last");
  assert.equal(await currentPly(), game.moves.length);
  await boardMatches(positionOf(game).sfen);
  const midpoint = Math.floor(game.moves.length / 2);
  await client.click(`[data-action="review-seek"][data-ply="${midpoint}"]`);
  assert.equal(await currentPly(), midpoint);
  await boardMatches(game.moves[midpoint - 1]!.position);
  await client.evaluate('document.querySelector("[data-action=review-next]").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}))');
  assert.equal(await currentPly(), midpoint + 1);
  const beforeFlip = await boardIndex();
  await action("review-flip");
  assert.notEqual(await boardIndex(), beforeFlip);
  await action("review-first");

  await action("review-try");
  const alternative = [...legalMoves(readPosition(game.initial))].find(move => move.usi !== game.moves[0]?.usi);
  assert(alternative);
  await play(alternative);
  assert.equal(await currentPly(), 1);
  await action("review-prev");
  const another = [...legalMoves(readPosition(game.initial))].find(move => move.usi !== alternative.usi);
  assert(another);
  await play(another);
  assert.equal(await client.count(".review-lines button"), 3);
  await saveScreenshot("review");
  await client.click('[data-action="review-line"][data-variation="1"]');
  await action("review-last");
  assert((await client.text('.review-moves [aria-current="step"]'))?.includes("1"));
  await client.click('[data-action="review-line"][data-variation=""]');
  assert.equal(await currentPly(), 0);
  await action("review-last");
  await boardMatches(positionOf(game).sfen);
  assert.equal(await record(local.id), original);

  await nav("local");
  await client.click('#new-game button[type="submit"]');
  await play(findLegalMove(readPosition(game.initial), "7g7f")!);
  await action("resign");
  await action("finish-resign");
  await action("review-finished");
  await wait(async () => await currentPly() === 1, "new match opens replay at its last move");
  assert((await client.text(".review-side"))?.includes("认输"));

  await closeWindow(app);
  client.ws.close();
  app = spawnPreview(executable, evidence, port);
  client = await connectToApp(port);
  const options: GameOptions = { mode: "local", human: BLACK, level: "normal", timed: false };
  const drawStart = "4k4/9/9/9/9/9/9/9/4K4 b - 1";
  let draw = createGame(options, drawStart);
  for (let repeat = 0; repeat < 3; repeat++) {
    for (const usi of ["5i4i", "5a4a", "4i5i", "4a5a"]) {
      const pos = positionOf(draw);
      draw = commitMove(draw, pos, findLegalMove(pos, usi)!, 0)!;
    }
  }
  assert.deepEqual(draw.result, { winner: null, reason: "repetition" });
  for (let index = 0; index < 30; index++) {
    const entry = endGame(createGame(options), { winner: WHITE, reason: "resign" }, 0);
    await invoke("save_game", { snapshot: JSON.stringify(entry), expectedRevision: -1 });
  }
  draw.finishedAt = Date.now() + 1;
  await invoke("save_game", { snapshot: JSON.stringify(draw), expectedRevision: -1 });
  await nav("history");
  await wait(async () => await countRows() === 30, "first of two history pages");
  assert((await client.text(".history-row"))?.includes("无胜负"));
  await action("history-next");
  await wait(async () => await countRows() === rows.length + 2, "remaining history entries");
  await openRecord(local.id);
  await wait(async () => await currentPly() === 0, "reopen the original after restart");
  assert.equal(await client.count(".review-lines button"), 1);
  assert.equal(await record(local.id), original);
  await closeWindow(app);
  client.ws.close();

  const report = { p1FinishedGames: rows.length, restoredPlies: game.moves.length,
    offline: true, readOnlyOriginal: true, branchCount: 2, branchDiscardedOnRestart: true,
    resultEntry: true, filters: true, pagination: true, drawInHistory: true, evidence };
  await writeFile(join(evidence, "result.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  clearTimeout(watchdog);
  if (app.exitCode === null) app.kill();
}
