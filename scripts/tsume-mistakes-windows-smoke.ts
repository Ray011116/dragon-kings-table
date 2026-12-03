import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { publishedDate, type DailyChallenge } from "../src/daily";
import { createGame, endGame, findLegalMove } from "../src/game";
import { afterMove, BLACK, legalMoves, readPosition } from "../src/shogi";
import { puzzles } from "../src/training-content";
import { solveMate } from "../src/tsume";
import { mistakeStorageKey, readMistakes } from "../src/tsume-mistakes";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-tsume-review-"));
const port = await openPort();
let app = spawnPreview(executable, data, port);
let client: Awaited<ReturnType<typeof connectToApp>>;

async function connect() {
  client = await connectToApp(port);
  await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  await client.call("Network.enable");
  await client.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await wait(() => client.evaluate("!navigator.onLine"), "offline WebView2");
}

const action = (name: string) => client.click(`[data-action="${name}"]`);
const nav = (route: string) => client.click(`nav [data-route="${route}"]`);
const staged = () => client.evaluate<string | null>(`localStorage.getItem(${JSON.stringify(mistakeStorageKey)})`).then(readMistakes);
const invoke = <T>(name: string, args = {}) => client.evaluate<T>(
  `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(name)}, ${JSON.stringify(args)})`,
);
const waitMessage = (text: string) => wait(async () => (await client.text(".training-detail"))?.includes(text), text);

async function play(position: ReturnType<typeof readPosition>, usi: string) {
  const move = findLegalMove(position, usi)!;
  await client.click(typeof move.from === "string" ? `[data-action="hand"][data-type="${move.from}"]:enabled`
    : `[data-action="square"][data-index="${move.from.index}"]:enabled`);
  await client.click(`[data-action="square"][data-index="${move.to.index}"]:enabled`);
  if (await client.count("dialog[open]")) await action(move.promote ? "promote" : "keep");
  return afterMove(position, move);
}

try {
  await connect();
  const options = { mode: "local", human: BLACK, level: "normal", timed: false } as const;
  for (const game of [createGame(options), endGame(createGame(options), { reason: "resign", winner: BLACK }, 0)]) {
    await invoke("save_game", { snapshot: JSON.stringify(game), expectedRevision: -1 });
  }
  const daily: DailyChallenge = { date: publishedDate(), puzzle: { ...puzzles.find(item => item.id === "tsume-3-01")!,
    id: "shogigame-mistakes-smoke" }, solved: false, moves: [] };
  const dailyInitial = readPosition(daily.puzzle.initial);
  daily.solution = solveMate(dailyInitial, BLACK, 3)!;
  await invoke("fill_daily_challenges", { date: daily.date, candidates: [daily] });
  const partial = { ...daily, moves: daily.solution.slice(0, 2) };
  await invoke("save_daily_challenge", { previous: daily, challenge: partial });
  const baseline = JSON.parse(await invoke<string>("export_archive"));

  const builtin = puzzles[0]!;
  const initial = readPosition(builtin.initial);
  const wrong = [...legalMoves(initial)].find(move => !afterMove(initial, move).checked)!;
  const right = solveMate(initial, BLACK, 1)![0]!;
  await nav("tsume");
  await client.click(`[data-action="training-open"][data-id="${builtin.id}"]`);
  await play(initial, wrong.usi);
  await waitMessage("没有形成王手");
  assert.equal((await staged()).length, 1);
  await nav("daily");
  await client.click(`[data-action="daily-start"][data-id="${daily.puzzle.id}"]`);
  await action("training-answer");
  await wait(() => client.count('[data-action="training-answer-close"]'), "daily answer opens");
  assert.equal((await staged()).length, 2);
  assert.deepEqual(JSON.parse(await invoke<string>("export_archive")), baseline);
  await closeWindow(app);
  client.ws.close();

  app = spawnPreview(executable, data, port);
  await connect();
  await nav("tsume");
  await action("mistake-list");
  assert.equal(await client.count('[data-action="mistake-open"]'), 2);
  const openMistake = (id: string) => client.evaluate(`[...document.querySelectorAll('[data-action="mistake-open"]')]
    .find(button => JSON.parse(button.dataset.id)[1] === ${JSON.stringify(id)}).click()`);
  await openMistake(builtin.id);
  await action("training-hint");
  await waitMessage("可试");
  await play(initial, right);
  await waitMessage("重新开始并独立解出");
  assert.equal((await staged()).find(item => item.puzzle.id === builtin.id)?.mastered, false);
  await action("training-retry");
  await play(initial, right);
  await waitMessage("已掌握");
  await action("training-back");
  await openMistake(daily.puzzle.id);
  await waitMessage("已走 0 / 3");
  let position = await play(dailyInitial, daily.solution[0]!);
  position = afterMove(position, findLegalMove(position, daily.solution[1]!)!);
  await waitMessage("已走 2 / 3");
  await play(position, daily.solution[2]!);
  await waitMessage("已掌握");
  await action("training-back");
  assert((await staged()).every(item => item.mastered));
  assert.deepEqual(JSON.parse(await invoke<string>("export_archive")), baseline);
  await closeWindow(app);
  console.log(JSON.stringify({ offline: true, failedAndRevealed: true, survivesRestart: true, independentMastery: true,
    dailyOriginalScoresAndGamesUnchanged: true }));
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
