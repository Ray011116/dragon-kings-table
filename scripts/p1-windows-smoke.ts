import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { chooseEngineReply } from "../src/cpu";
import { commitMove, createGame, findLegalMove, positionOf, type Game } from "../src/game";
import { BLACK, WHITE, type Move } from "../src/shogi";
import { closeWindow as closeAppWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const evidence = await mkdtemp(join(tmpdir(), "dkt-p1-"));
const port = await openPort();

const enginePath = join(dirname(executable), "engine", "shogi-engine.exe");
const engine = spawn(enginePath, [], { cwd: dirname(enginePath), windowsHide: true });
const lines = createInterface({ input: engine.stdout })[Symbol.asyncIterator]();
async function usi(command: string, until: (line: string) => boolean) {
  engine.stdin.write(command + "\n");
  const result: string[] = [];
  while (true) {
    const line = await lines.next();
    if (line.done) throw new Error("Engine closed while processing " + command);
    result.push(line.value);
    if (until(line.value)) return result;
  }
}

const spawnApp = (path = executable) => spawnPreview(path, evidence, port);
let app = spawnApp();
const connect = async () => {
  const webview = await connectToApp(port);
  // Background pause is tested explicitly below. Keep other desktop focus changes out of the match.
  await webview.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  return webview;
};
let client: Awaited<ReturnType<typeof connect>>;
const text = (selector: string) => client.text(selector);
const count = (selector: string) => client.count(selector);
const click = (selector: string) => client.click(selector);
const action = (name: string) => click(`[data-action="${name}"]`);
const navigate = (route: string) => click(`nav [data-route="${route}"]`);
const active = () => client.evaluate<Game[]>(`(async () => {
  const saved = await window.__TAURI_INTERNALS__.invoke("active_games"); return saved.map(JSON.parse);
})()`);
const getGame = async (mode: Game["mode"]) => (await active()).find(game => game.mode === mode);
const take = (mode: Game["mode"], plies: number) => wait(async () => {
  const game = await getGame(mode);
  return game?.moves.length === plies ? game : undefined;
}, mode + " saved plies " + plies);

async function setup(mode: Game["mode"], timed = false, human = BLACK, level: Game["level"] = "normal") {
  await navigate(mode);
  await wait(() => count("#new-game"), mode + " setup");
  await client.evaluate(`(() => {
    const form = document.querySelector("#new-game");
    if (form.human) { form.human.value = ${JSON.stringify(human)}; form.level.value = "${level}"; }
    form.timed.value = "${timed ? "yes" : "no"}";
  })()`);
  await click('#new-game [type="submit"]');
  await wait(() => count(".board"), mode + " board");
}

async function moveOnBoard(move: Move) {
  if (typeof move.from === "string") await click(`[data-action="hand"][data-type="${move.from}"]:enabled`);
  else await click(`[data-index="${move.from.index}"]`);
  await click(`[data-index="${move.to.index}"]`);
  if (await count("dialog[open]")) await action(move.promote ? "promote" : "keep");
}

async function reply(game: Game) {
  const position = "position sfen " + game.initial + (game.moves.length ? " moves " + game.moves.map(ply => ply.usi).join(" ") : "");
  const output = await usi(position + "\ngo movetime 32", line => line.startsWith("bestmove "));
  const move = findLegalMove(positionOf(game), chooseEngineReply(output, false));
  assert(move, output.slice(-2).join("\n"));
  return move;
}

async function closeWindow() {
  await closeAppWindow(app);
  client.ws.close();
}

const watchdog = setTimeout(() => {
  app.kill();
  engine.kill();
  throw new Error("Windows smoke test exceeded time limit");
}, 300_000);

try {
  await usi("usi", line => line === "usiok");
  await usi("setoption name Threads value 1\nsetoption name BookFile value no_book\nsetoption name EnteringKingRule value NoEnteringKing\nisready",
    line => line === "readyok");
  client = await connect();
  await setup("local", true);
  const opening = await take("local", 0);
  const blackMove = findLegalMove(positionOf(opening), "7g7f")!;
  await moveOnBoard(blackMove);
  await take("local", 1);
  await action("flip");
  const flipped = await wait(async () => {
    const game = await getGame("local");
    return game?.bottom === WHITE ? game : undefined;
  }, "flipped orientation saved");
  await sleep(250);
  await closeWindow();

  app = spawnApp();
  client = await connect();
  await navigate("local");
  await action("open-save");
  assert.match((await text(".score"))!, /已暂停/);
  const saved = await take("local", 1);
  assert.equal(saved.bottom, WHITE);
  assert(saved.turnLeft < flipped.turnLeft, "normal close should checkpoint the active clock");
  await sleep(150);
  assert.equal((await take("local", 1)).turnLeft, saved.turnLeft);
  await action("resume");
  await sleep(150);
  await client.evaluate('window.dispatchEvent(new Event("blur"))');
  await wait(async () => (await text(".score"))?.includes("已暂停"), "background pause");
  const background = await wait(async () => {
    const game = await getGame("local");
    return game && game.revision > saved.revision ? game : undefined;
  }, "background checkpoint");
  assert(background.turnLeft < saved.turnLeft);
  await action("resume");
  await action("resign");
  await action("finish-resign");
  await wait(async () => (await text(".score"))?.includes("先手胜"), "resignation result");

  await action("new-setup");
  await setup("local");
  let local = await take("local", 0);
  const actions = { capture: 0, drop: 0, promote: 0 };
  let terminal = "";
  for (let ply = 0; ply < 500; ply++) {
    const move = await reply(local);
    if (move.capturedPieceType) actions.capture++;
    if (typeof move.from === "string") actions.drop++;
    if (move.promote) actions.promote++;
    await moveOnBoard(move);
    const outcome = commitMove(local, positionOf(local), move, 0)!;
    if (outcome.result) {
      terminal = outcome.result.reason;
      await wait(async () => (await count('[data-action="new-setup"]')) > 0, "local game ends");
      break;
    }
    local = await take("local", local.moves.length + 1);
  }
  assert(terminal, "full local game must terminate");
  assert(Object.values(actions).every(value => value > 0), "the full game includes captures, drops and promotions");
  console.log(JSON.stringify({ local: { moves: local.moves.length + 1, actions, terminal }, resumedClockMs: saved.turnLeft }));

  await client.call("Network.enable");
  await client.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await wait(() => client.evaluate('!navigator.onLine'), "network offline in the WebView");
  await setup("cpu", false, WHITE, "hard");
  await wait(async () => (await text(".score"))?.includes("CPU 思考中"), "CPU starts while human plays white");
  await action("pause");
  await wait(async () => (await text(".score"))?.includes("已暂停"), "pause during CPU calculation");
  await sleep(1650);
  await take("cpu", 0);
  await action("resume");
  let cpu = await take("cpu", 1);
  assert(!(await text(".panel"))?.includes("备用引擎"));
  await action("resign");
  await action("finish-resign");
  await wait(async () => (await text(".score"))?.includes("先手胜"), "finish white training game");

  await action("new-setup");
  await setup("cpu", false, BLACK, "normal");
  cpu = await take("cpu", 0);
  let cpuTerminal = "";
  for (let pair = 0; pair < 251; pair++) {
    const move = await reply(cpu);
    await moveOnBoard(move);
    await wait(async () => {
      const status = await text(".score");
      return (await count('[data-action="new-setup"]')) || (status?.includes("先手落子") && (await count(".match-moves li")) > cpu.moves.length);
    }, "CPU response or game finished");
    assert(!(await text(".panel"))?.includes("备用引擎"), "native YaneuraOu stayed active");
    if (await count('[data-action="new-setup"]')) {
      cpuTerminal = (await text(".score"))!;
      break;
    }
    cpu = await take("cpu", cpu.moves.length + 2);
  }
  assert(cpuTerminal, "full CPU game must terminate");
  const cpuMoves = await count(".match-moves li");
  const boardFits = await client.evaluate<number>('document.querySelector(".player:last-child").getBoundingClientRect().bottom');
  assert(boardFits <= await client.evaluate<number>("window.innerHeight"), "both hands fit in the default window");
  const screenshot = await client.call<{ data: string }>("Page.captureScreenshot", { format: "png" });
  await writeFile(join(evidence, "match.png"), Buffer.from(screenshot.data, "base64"));
  await action("new-setup");
  await setup("cpu", true, WHITE, "easy");
  await take("cpu", 1);
  assert(!(await text(".panel"))?.includes("备用引擎"), "beginner level uses native YaneuraOu");

  await closeWindow();
  const fallbackDir = join(evidence, "without-engine");
  await mkdir(fallbackDir);
  const fallbackExe = join(fallbackDir, "dragon-kings-table.exe");
  await copyFile(executable, fallbackExe);
  app = spawnApp(fallbackExe);
  client = await connect();
  await navigate("cpu");
  await action("open-save");
  await action("resume");
  const forFallback = await take("cpu", 1);
  await moveOnBoard(await reply(forFallback));
  await take("cpu", 3);
  assert((await text(".panel"))?.includes("备用引擎"), "the app plays a legal move when the Windows engine is unavailable");

  const report = { shutdownRestored: true, backgroundPaused: true, boardFits: true,
    local: { moves: local.moves.length + 1, actions, terminal },
    cpu: { offlineWebView: true, native: true, terminal: cpuTerminal, moves: cpuMoves,
      nativeLevels: ["easy", "normal", "hard"], fallback: true },
    evidence };
  await writeFile(join(evidence, "result.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  await closeWindow();
} finally {
  clearTimeout(watchdog);
  if (app.exitCode === null) app.kill();
  if (engine.exitCode === null) engine.stdin.end("quit\n");
}
