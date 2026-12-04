import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Chess, type Square } from "chess.js";
import { goCpuStorageKey, restoreCpuMatch } from "../src/variants/go/cpu";
import { coordinateOf, tryReviewMove } from "../src/variants/go/review-analysis";
import { cpuSlotKey } from "../src/variants/chess/cpu";
import { cpuStorageKey, restoreCpu } from "../src/variants/xiangqi/cpu";
import { iccsPoint } from "../src/variants/xiangqi/record";
import { legalMoves } from "../src/variants/xiangqi/rules";
import { connectToApp, openPort, wait } from "./windows-app-test";

const [adbPath, serial, packageName, activity = "com.ray011116.dragon_kings_table.MainActivity"] = process.argv.slice(2);
assert(adbPath && serial && packageName, "Pass adb, a native ARM64 device serial, and the fresh test package.");
const adb = (...args: string[]) => execFileSync(adbPath, ["-s", serial, ...args], {
  encoding: "utf8", timeout: 15_000, windowsHide: true,
}).trim();
assert.equal(adb("shell", "getprop", "ro.product.cpu.abi"), "arm64-v8a");
const port = await openPort();
let connected: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  adb("shell", "am", "force-stop", packageName);
  adb("shell", "am", "start", "-n", packageName + "/" + activity);
  const pid = await wait(async () => {
    try { return adb("shell", "pidof", packageName).split(/\s+/)[0]; }
    catch { return undefined; }
  }, "test app process");
  adb("forward", "tcp:" + port, "localabstract:webview_devtools_remote_" + pid);
  const web = connected = await connectToApp(port);
  await web.call("Network.enable");
  await web.call("Network.emulateNetworkConditions", {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  assert.equal(await web.evaluate("navigator.onLine"), false);
  const viewport = await web.evaluate<{ width: number; height: number }>("({width:innerWidth,height:innerHeight})");
  assert(viewport.width < viewport.height, "Use portrait orientation.");
  console.log(JSON.stringify({ viewport, offlineWebView: true }));

  const storage = (key: string) => web.evaluate<string | null>(`localStorage.getItem(${JSON.stringify(key)})`);
  const attribute = (selector: string, name: string) => web.evaluate<string | null>(
    `document.querySelector(${JSON.stringify(selector)})?.getAttribute(${JSON.stringify(name)}) ?? null`,
  );
  async function tap(selector: string) {
    const point = await wait(() => web.evaluate<{ x: number; y: number } | false>(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      if (!node || node.disabled || !node.getClientRects().length) return false;
      node.scrollIntoView({block:"center", inline:"center"});
      const {left, top, width, height} = node.getBoundingClientRect();
      const x = left + width / 2, y = top + height / 2;
      return node.contains(document.elementFromPoint(x, y)) ? {x, y} : false;
    })()`), "touch " + selector);
    await web.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await web.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  async function open(desk: string, mode: "play" | "cpu") {
    if (!(await web.count(`.shell[data-desk="${desk}"][data-page="home"]`))) {
      await tap(".mobile-desk");
      await tap(`.desk-picker[open] [data-desk="${desk}"]`);
    }
    await tap(`main [data-route="variant-${mode}"]`);
    await wait(() => web.count(`.shell[data-desk="${desk}"][data-page="variant-${mode}"] [data-table-root][data-ready]`),
      desk + " " + mode);
  }
  async function back(desk: string) {
    adb("shell", "input", "keyevent", "KEYCODE_BACK");
    await wait(() => web.count(`.shell[data-desk="${desk}"][data-page="home"]`), desk + " home");
  }
  async function advice(button: string, output: string, mark: string, score: RegExp, slot: string) {
    const before = await storage(slot);
    const start = Date.now();
    await tap(button);
    const text = await wait(() => web.text(output), "analysis " + output, 30_000);
    assert.match(text, score);
    await wait(() => web.count(mark), "visible board recommendation " + mark);
    assert.equal(await storage(slot), before, "Analysis leaves the active game unchanged.");
    return { score: text.replace(/\s+/g, " "), ms: Date.now() - start };
  }

  await open("go", "play");
  await tap('[data-go-cmd="start"]');
  const goLocal = await advice('[data-go-cmd="live-analyze"]', "[data-go-live-analysis-result]",
    "[data-go-recommendation]", /黑方视角.*目差.*胜率/, "dragon-kings-table.variant.go");
  await back("go");
  await open("go", "cpu");
  const size = 19;
  for (const difficulty of ["standard", "beginner"]) {
    const restart = difficulty === "beginner";
    if (restart) await tap('[data-go-cmd="new-cpu"]');
    await web.evaluate(`(() => {
      const field = document.querySelector('.go-cpu ${restart ? "dialog " : ""}[data-go-cpu-difficulty]');
      field.value = "${difficulty}";
      field.dispatchEvent(new Event("change", {bubbles:true}));
    })()`);
    await tap(`[data-go-cmd="${restart ? "accept-new" : "start-cpu"}"]`);
    assert.equal(await web.count(".go-cpu [data-go-point]"), size * size);
    const start = Date.now();
    await tap(`.go-cpu [data-go-point="${(size * size - 1) / 2}"]`);
    const game = await wait(async () => {
      const match = restoreCpuMatch(await storage(goCpuStorageKey) ?? "");
      return match?.game.moves === 2 ? match.game : null;
    }, `KataGo ${size} 路 reply`, 30_000);
    assert.equal(game.size, size);
    const replyMs = Date.now() - start;
    assert.match(await web.text("[data-go-cpu-summary]") ?? "", /本机 KataGo/);
    const report = await advice('.go-cpu [data-go-cmd="live-analyze"]', "[data-go-live-analysis-result]",
      ".go-cpu [data-go-recommendation]", /黑方视角.*目差.*胜率/, goCpuStorageKey);
    const point = await attribute(".go-cpu [data-go-recommendation]", "data-go-point");
    assert(point !== null);
    assert(await web.count(`.go-cpu [data-go-live-candidate="${coordinateOf(Number(point), size)}"]`));
    tryReviewMove(game, { type: "play", point: Number(point) });
    console.log(JSON.stringify({ engine: "KataGo", size, difficulty, replyMs, local: goLocal, cpu: report }));
  }

  const chessSlot = "dragon-kings-table.variant.chess";
  const chessScore = /白方视角.*(?:cp|将杀).*推荐/;
  await back("go");
  await open("chess", "play");
  const chessLocal = await advice('[data-chess-cmd="live-analyze"]', "[data-chess-live-result]",
    '[data-chess-recommendation="to"]', chessScore, chessSlot);
  await back("chess");
  await open("chess", "cpu");
  const chessAction = (name: string) => `[data-chess-cpu-action="${name}"]`;
  await tap(chessAction("engine-stockfish"));
  await tap(chessAction("start-w"));
  const chessPosition = new Chess();
  const chessStart = Date.now();
  await tap('.ch-cpu [data-chess-square="e2"]');
  await tap('.ch-cpu [data-chess-square="e4"]');
  await wait(() => web.count(chessAction("seek-2")), "Stockfish reply", 30_000);
  const chessReplyMs = Date.now() - chessStart;
  assert.match(await web.text(".ch-cpu .ch-subtitle") ?? "", /Stockfish/);
  const chessMoves = JSON.parse(JSON.parse(await storage(cpuSlotKey) ?? "").snapshot).moves as string[];
  assert.equal(chessMoves.length, 2);
  for (const move of chessMoves) chessPosition.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
  const chessCpu = await advice(chessAction("live-analyze"), "[data-chess-live-result]",
    '[data-chess-recommendation="to"]', chessScore, cpuSlotKey);
  const square = (mark: string) => attribute(`[data-chess-recommendation="${mark}"]`, "data-chess-square");
  const from = await square("from") as Square;
  const to = await square("to") as Square;
  assert(chessPosition.moves({ verbose: true }).some(move => move.from === from && move.to === to));
  console.log(JSON.stringify({ engine: "Stockfish", move: chessMoves.at(-1), replyMs: chessReplyMs, local: chessLocal, cpu: chessCpu }));

  const xqAdvice = (slot: string) => advice("[data-xq-live-analyze]", "[data-xq-live-candidates]",
    ".xq-recommend-to", /推荐.*(?:cp|杀)/, slot);
  await back("chess");
  await open("xiangqi", "play");
  const xqLocal = await xqAdvice("dragon-kings-table.variant.xiangqi");
  await back("xiangqi");
  await open("xiangqi", "cpu");
  await tap('[data-xq-cpu="start"]');
  const xqStart = Date.now();
  for (const square of ["b2", "e2"]) await tap(`.xq-cpu [data-xq-point="${iccsPoint(square)}"]`);
  const match = await wait(async () => {
    const restored = restoreCpu(await storage(cpuStorageKey) ?? "");
    return restored?.game.history.length === 2 ? restored : null;
  }, "Pikafish reply", 30_000);
  const xqReplyMs = Date.now() - xqStart;
  assert.equal(await web.text("[data-xq-cpu-source]"), "对手 · 皮卡鱼");
  assert.deepEqual(match.game.history[0].move, [iccsPoint("b2"), iccsPoint("e2")]);
  const xqCpu = await xqAdvice(cpuStorageKey);
  const xqMark = (mark: string) => attribute(`.xq-recommend-${mark}`, "data-xq-point");
  const origin = Number(await xqMark("from") ?? -1);
  const target = Number(await xqMark("to") ?? -1);
  assert([...legalMoves(match.game.position, origin)].some(move => move[1] === target));
  assert.match(await web.text("[data-xq-live-status]") ?? "", /红方视角/);
  console.log(JSON.stringify({ engine: "Pikafish", replyMs: xqReplyMs, local: xqLocal, cpu: xqCpu }));
} finally {
  connected?.ws.close();
  try { adb("forward", "--remove", "tcp:" + port); } catch {}
}
