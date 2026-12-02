import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { findLegalMove, positionOf, type Game, type Mode } from "../src/game";
import { WHITE, Square } from "../src/shogi";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const [executable] = process.argv.slice(2);
assert(executable, "Pass a Windows test host built with the Android frontend");
const evidence = await mkdtemp(join(tmpdir(), "dkt-p5-mobile-"));
const port = await openPort();
const start = () => spawnPreview(resolve(executable), evidence, port);
let app = start();
let client: Awaited<ReturnType<typeof connectToApp>> | undefined;

const watchdog = setTimeout(() => {
  app.kill();
  throw new Error("Mobile layout smoke test exceeded time limit");
}, 90_000);

async function viewport(width: number, height: number) {
  const portrait = height > width;
  await client!.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true,
    screenOrientation: { angle: portrait ? 0 : 90, type: portrait ? "portraitPrimary" : "landscapePrimary" } });
  await wait(() => client!.evaluate(`innerWidth === ${width} && innerHeight === ${height}`), "viewport applies to the app");
  assert(await client!.evaluate("document.documentElement.scrollWidth <= innerWidth"), "nothing overflows horizontally");
}

async function tap(selector: string) {
  const point = await wait(() => client!.evaluate<{ x: number; y: number } | false>(`(() => {
    const button = document.querySelector(${JSON.stringify(selector)});
    if (!button || button.disabled || button.getClientRects().length === 0) return false;
    button.scrollIntoView({ block: "nearest" });
    const box = button.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  })()`), "touch target " + selector);
  assert(point);
  await client!.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await client!.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

const action = (name: string) => tap(`[data-action="${name}"]`);
const nav = (route: string) => tap(`nav [data-route="${route}"]`);
const text = (selector: string) => client!.text(selector);
const css = (selector: string, property: string) => client!.evaluate<string>(
  `getComputedStyle(document.querySelector(${JSON.stringify(selector)}))[${JSON.stringify(property)}]`);
const hasPly = (ply: number) => client!.count(`[aria-current="step"][data-ply="${ply}"]`);
const boardFits = () => client!.evaluate<boolean>(`['.board-frame', '.player:first-child', '.player:last-child'].every(selector => {
  const box = document.querySelector(selector).getBoundingClientRect();
  return box.top >= 0 && box.bottom <= innerHeight;
})`);
const active = () => client!.evaluate<Game[]>(`(async () =>
  (await window.__TAURI_INTERNALS__.invoke("active_games")).map(JSON.parse))()`);

async function saved(mode: Mode, plies: number, revision = -1) {
  return wait(async () => (await active()).find(game => game.mode === mode &&
    game.moves.length === plies && game.revision > revision), `${mode} saved at ${plies} plies`);
}

async function setup(mode: Mode) {
  await nav(mode);
  await client!.evaluate(`(() => {
    const form = document.querySelector("#new-game");
    form.timed.value = "yes";
    if (form.human) { form.human.value = ${JSON.stringify(WHITE)}; form.level.value = "hard"; }
  })()`);
  await tap('#new-game [type="submit"]');
  await wait(() => client!.count(".board"), mode + " board");
}

async function resetScroll() {
  await client!.evaluate("window.scrollTo(0, 0)");
}

async function screenshot(label: string) {
  await resetScroll();
  const shot = await client!.call<{ data: string }>("Page.captureScreenshot", { format: "png" });
  await writeFile(join(evidence, label + ".png"), Buffer.from(shot.data, "base64"));
}

async function connect() {
  client = await connectToApp(port);
  await client.call("Emulation.setTouchEmulationEnabled", { enabled: true });
  await client.call("Network.enable");
  await client.call("Network.emulateNetworkConditions", {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  await wait(() => client!.evaluate("!navigator.onLine && matchMedia('(pointer: coarse)').matches"), "offline touch WebView");
  await viewport(390, 844);
}

try {
  await connect();
  await viewport(320, 640);
  assert.equal(await client!.count("main .card[data-route]"), 12);
  await viewport(390, 844);
  await setup("local");
  const opening = await saved("local", 0);
  const move = findLegalMove(positionOf(opening), "7g7f");
  assert(move && move.from instanceof Square);
  await tap(`[data-index="${move.from.index}"]`);
  assert.equal(await client!.count(".square.selected"), 1);
  await viewport(844, 390);
  await resetScroll();
  assert(await boardFits(), "landscape shows the whole board and both players together");
  assert.equal(await client!.count(".square.selected"), 1, "rotation keeps the selected piece");
  assert.equal((await css(".layout", "gridTemplateColumns")).split(" ").length, 2);
  await tap(`[data-index="${move.to.index}"]`);
  const before = await saved("local", 1);

  const currentClock = () => text(`[data-clock="${WHITE}"]`);
  const clockSeconds = async () => {
    const reading = await currentClock();
    assert.match(reading ?? "", /^\d+:\d{2}$/);
    const [minutes, seconds] = reading!.split(":").map(Number);
    return minutes! * 60 + seconds!;
  };
  await wait(async () => await clockSeconds() <= 598, "clock reaches a non-initial value before rotating");
  const reading = await clockSeconds();
  await viewport(390, 844);
  await client!.evaluate('window.dispatchEvent(new Event("blur"))');
  assert(await clockSeconds() <= reading, "rotation does not reset the clock");
  await wait(async () => await clockSeconds() < reading, "clock continues on the same turn after rotation and blur");
  assert.match(await text(".score") ?? "", /后手落子/);
  assert.deepEqual(await saved("local", 1), before, "rotation alone does not change the persisted match");
  assert.equal((await css(".layout", "gridTemplateColumns")).split(" ").length, 1);
  assert.equal(await css(".move-panel-content", "display"), "none");
  await screenshot("portrait-match");
  await action("toggle-moves");
  assert.equal(await css(".move-panel-content", "display"), "block");
  await viewport(844, 390);
  await screenshot("landscape-match");
  await viewport(390, 844);
  assert.equal(await css(".move-panel-content", "display"), "block", "expanded move list survives rotation");

  await client!.evaluate(`(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  })()`);
  const checkpoint = await saved("local", 1, before.revision);
  assert(checkpoint.turnLeft < before.turnLeft);
  assert.equal(checkpoint.id, before.id);
  await wait(async () => (await text(".score"))?.includes("已暂停"), "hidden view saves and pauses");
  const pausedClock = await currentClock();
  await sleep(1100);
  assert.equal(await currentClock(), pausedClock);
  await closeWindow(app);
  client!.ws.close();

  app = start();
  await connect();
  await nav("local");
  await action("open-save");
  assert.equal(await currentClock(), pausedClock, "restart restores the paused clock display");
  assert.deepEqual(await saved("local", 1), checkpoint);
  await action("resume");
  await action("resign");
  await action("finish-resign");
  await action("review-finished");
  await action("review-first");
  await wait(() => hasPly(0), "review seeks to the first position");
  await viewport(844, 390);
  assert.equal(await hasPly(0), 1);
  await viewport(390, 844);
  await action("review-next");
  await wait(() => hasPly(1), "replay can step after rotation");
  await screenshot("portrait-review");

  await setup("cpu");
  await viewport(844, 390);
  const cpu = await saved("cpu", 1);
  assert(findLegalMove(positionOf({ ...cpu, moves: [] }), cpu.moves[0]!.usi));
  assert(!(await text(".layout"))?.includes("备用引擎"), "Android frontend selects the local Worker as its main engine");

  const result = { offlineWebView: true, portrait: [390, 844], landscape: [844, 390], narrow: [320, 640],
    touchInput: true, switchedColumns: true, landscapeBoardFits: true, retainedSelection: true, clockContinuedOnRotation: true,
    savedBeforeMs: before.turnLeft, savedAfterMs: checkpoint.turnLeft, clockRestoredAfterRestart: true,
    replayCursorRetained: true, offlineCpuMove: cpu.moves[0]!.usi, evidence };
  await writeFile(join(evidence, "result.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  await closeWindow(app);
} finally {
  clearTimeout(watchdog);
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
