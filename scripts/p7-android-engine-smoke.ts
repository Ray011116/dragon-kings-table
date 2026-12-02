import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chooseEngineReply } from "../src/cpu";
import { findLegalMove, positionOf, type Game } from "../src/game";
import { afterMove, legalMoves, matchResult, readPosition, type Move } from "../src/shogi";
import { endgames } from "../src/training-content";
import { engineFixtures } from "./shogi-engine-fixtures";
import { connectToApp, openPort, wait } from "./windows-app-test";

const [, , adbPath, serial] = process.argv;
assert(adbPath && serial, "pass adb.exe and the offline Android test device");
const packageName = "com.ray011116.dragon_kings_table";
const adb = (...args: string[]) =>
  execFileSync(adbPath, ["-s", serial, ...args], { encoding: "utf8", windowsHide: true, timeout: 15_000 }).trim();
const packagePid = () => adb("shell", "pidof", packageName);
const processes = () => adb("shell", "ps", "-A", "-o", "PID,PPID,ARGS");
const childPid = () => processes().split(/\r?\n/).find(row => row.includes("libdkt_yaneuraou.so"))
  ?.trim().split(/\s+/)[0];
const port = await openPort();
let client: Awaited<ReturnType<typeof connectToApp>>;
const connect = async () => {
  const pid = await wait(async () => { try { return packagePid(); } catch { return undefined; } }, "Android app PID");
  adb("forward", "tcp:" + port, "localabstract:webview_devtools_remote_" + pid);
  client = await connectToApp(port);
};
const invoke = <T>(name: string, args: object = {}) =>
  client.evaluate<T>(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(name)}, ${JSON.stringify(args)})`);
const action = (name: string) => client.click(`[data-action="${name}"]`);
const nav = (route: string) => client.click(`nav [data-route="${route}"]`);
const view = () => client.evaluate<{ width: number; height: number }>("({ width: innerWidth, height: innerHeight })");
const game = async () => JSON.parse((await invoke<string[]>("active_games"))[0]!) as Game;
const count = (plies: number) => wait(async () =>
  (await client.text(".score"))?.endsWith(`${plies} 手`) && (await game()).moves.length === plies, `game at ${plies} plies`);
const fallback = async () => (await client.text("main"))?.includes("本手由内置备用引擎完成。");

async function play(move: Move) {
  const source = typeof move.from === "string" ? `[data-action="hand"][data-type="${move.from}"]:enabled`
    : `[data-action="square"][data-index="${move.from.index}"]`;
  await client.click(source);
  await client.click(`[data-action="square"][data-index="${move.to.index}"]`);
  if (await client.count("dialog[open]")) await action(move.promote ? "promote" : "keep");
}

function processMemory(pid: string) {
  const status = adb("shell", "run-as", packageName, "cat", `/proc/${pid}/status`);
  const size = (field: string) => Number(new RegExp(field + ":\\s+(\\d+)").exec(status)?.[1] ?? 0);
  return { peakRssKiB: size("VmHWM"), rssKiB: size("VmRSS") };
}

try {
  assert(adb("shell", "dumpsys", "connectivity").includes("Active default network: none"));
  await connect();
  assert(await invoke<boolean>("cpu_native_enabled"));
  await nav("endgame");
  const endgame = endgames[1]!;
  await client.click(`[data-action="training-open"][data-id="${endgame.id}"]`);
  const firstReply = performance.now();
  await play(findLegalMove(readPosition(endgame.initial), "R*6b")!);
  await wait(async () => (await client.text(".training-detail h2"))?.includes("2 手"), "native endgame reply");
  const firstReplyMs = Math.round(performance.now() - firstReply);
  assert(childPid());
  assert(!await fallback());

  await nav("cpu");
  await client.evaluate(`(() => {
    document.querySelector('select[name="level"]').value = "hard";
    document.querySelector('select[name="timed"]').value = "yes";
    document.querySelector('#new-game').requestSubmit();
  })()`);
  await count(0);
  await play(findLegalMove(positionOf(await game()), "7g7f")!);
  await count(2);
  assert(!await fallback());
  const nativePid = childPid();
  assert(nativePid);
  const memory = processMemory(nativePid);

  const portrait = await view();
  adb("shell", "cmd", "window", "user-rotation", "lock", "1");
  const landscape = await wait(async () => {
    const next = await view();
    return next.width > next.height ? next : undefined;
  }, "Android landscape");
  await count(2);
  assert(portrait.width < portrait.height);
  adb("shell", "cmd", "window", "user-rotation", "lock", "0");
  await wait(async () => (await view()).width < (await view()).height, "Android portrait");

  adb("shell", "run-as", packageName, "kill", "-9", nativePid);
  await play([...legalMoves(positionOf(await game()))][0]!);
  await count(4);
  assert(await fallback());

  await play([...legalMoves(positionOf(await game()))][0]!);
  await wait(async () => (await client.text(".score"))?.includes("CPU 思考中"), "native CPU thinking");
  adb("shell", "input", "keyevent", "KEYCODE_HOME");
  await wait(async () => (await client.text(".score"))?.includes("已暂停"), "paused in background");
  await count(5);
  await wait(async () => !childPid(), "cancelled engine exit");
  adb("shell", "am", "start", "-n", packageName + "/.MainActivity");
  await wait(() => client.evaluate("!document.hidden"), "foreground");
  await action("resume");
  await count(6);
  assert(childPid());
  assert(!await fallback());

  client.ws.close();
  adb("shell", "am", "force-stop", packageName);
  await wait(async () => !childPid(), "force-stop engine exit");
  adb("shell", "am", "start", "-n", packageName + "/.MainActivity");
  await connect();
  await nav("cpu");
  await action("open-save");
  await count(6);

  const workerUrl = await client.evaluate<string>(`(async () => {
    const script = document.querySelector('script[type="module"]');
    const source = await (await fetch(script.src)).text();
    return [...new Set(source.match(/\\/assets\\/engine\\.worker-[\\w-]+\\.js/g))][0];
  })()`);
  assert(workerUrl);
  const searches = [];
  let request = 1000;
  let coldSearchMs = 0;
  for (const fixture of engineFixtures) {
    for (const [level, budget] of [["easy", 110], ["normal", 350], ["hard", 1500]] as const) {
      const position = readPosition(fixture.sfen);
      const started = performance.now();
      const lines = await invoke<string[]>("cpu_search", {
        initial: fixture.sfen, moves: [], request: ++request, game: fixture.name, level, budgetMs: budget,
      });
      const nativeMs = Math.round(performance.now() - started);
      if (request === 1001) coldSearchMs = nativeMs;
      const native = findLegalMove(position, chooseEngineReply(lines, false));
      assert(native, fixture.name + " native");
      const startedWorker = performance.now();
      const workerMove = await client.evaluate<string>(`new Promise((resolve, reject) => {
        const worker = new Worker(${JSON.stringify(workerUrl)}, { type: "module" });
        const timeout = setTimeout(() => { worker.terminate(); reject(new Error("Worker timeout")); }, 5500);
        worker.onmessage = event => {
          clearTimeout(timeout);
          worker.terminate();
          if (event.data.error) reject(new Error(event.data.error));
          else resolve(event.data.value);
        };
        worker.postMessage(${JSON.stringify({ kind: "cpu", sfen: fixture.sfen, level, budget })});
      })`);
      const workerMs = Math.round(performance.now() - startedWorker);
      const fallbackMove = findLegalMove(position, workerMove);
      assert(fallbackMove, fixture.name + " worker");
      if (fixture.name === "mate in one") {
        assert.equal(matchResult(fixture.sfen, [], afterMove(position, native))?.reason, "mate");
        assert.equal(matchResult(fixture.sfen, [], afterMove(position, fallbackMove))?.reason, "mate");
      }
      searches.push({ fixture: fixture.name, level, nativeMs, workerMs, native: native.usi,
        worker: fallbackMove.usi, depth: Number(lines.join("\n").match(/.*\bdepth (\d+).*\n?bestmove /s)?.[1] ?? 0) });
    }
  }
  const data = JSON.stringify({ serial, offline: true, nativeEndgame: true, pliesSaved: 6, cleanRestart: true,
    nativeFaultFallback: true, cancelledInBackground: true, memory, firstReplyMs, coldSearchMs, portrait, landscape, searches });
  await new Promise<void>(resolve => process.stdout.write(data + "\n", () => resolve()));
} finally {
  client?.ws.close();
  adb("forward", "--remove", "tcp:" + port);
}
// Android force-stop can leave a DevTools socket awaiting a close handshake.
process.exit(0);
