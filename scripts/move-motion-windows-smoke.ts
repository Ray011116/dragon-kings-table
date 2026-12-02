import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createGame, findLegalMove, positionOf, type Game } from "../src/game";
import { BLACK } from "../src/shogi";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const instant = process.argv.includes("--instant");
const data = await mkdtemp(join(tmpdir(), "dkt-move-motion-"));
const db = new DatabaseSync(join(data, "games.sqlite"));
db.exec("CREATE TABLE shogi_game (id TEXT PRIMARY KEY, mode TEXT NOT NULL, revision INTEGER NOT NULL, finished INTEGER NOT NULL, snapshot TEXT NOT NULL); PRAGMA user_version = 1;");
const local = createGame({ mode: "local", human: BLACK, level: "normal", timed: true }, "4k4/9/4s4/4P4/9/9/9/9/4K4 b - 1");
db.prepare("INSERT INTO shogi_game VALUES (?, ?, ?, 0, ?)").run(local.id, local.mode, local.revision, JSON.stringify(local));
db.close();

const port = await openPort();
const app = spawnPreview(executable, data, port);
let client: Awaited<ReturnType<typeof connectToApp>> | undefined;

try {
  client = await connectToApp(port);
  const c = client;
  await c.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  await c.evaluate(`{
    window.moveEvents = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function(frames, options) {
      const flight = animate.call(this, frames, options);
      if (this.classList.contains("move-sprite")) {
        const piece = this.querySelector(".piece");
        const target = document.querySelector(".moving-to");
        window.moveEvents.push({ type: "flight", time: performance.now(), duration: options.duration,
          sprites: document.querySelectorAll(".move-sprite").length, visible: getComputedStyle(this).position === "fixed",
          fromPromoted: piece.classList.contains("promoted"), toPromoted: target.querySelector(".piece").classList.contains("promoted"),
          hidden: getComputedStyle(target.querySelector(".piece")).visibility === "hidden", locked: target.disabled });
        flight.addEventListener("finish", () => window.moveEvents.push({ type: "land", time: performance.now() }));
      }
      return flight;
    };
    const fetch = window.fetch;
    window.fetch = function(url, options) {
      if (String(url).endsWith("/save_game")) {
        const game = JSON.parse(JSON.parse(options.body).snapshot);
        if (game.mode === "cpu" && game.moves.length === 2) window.moveEvents.push({ type: "cpu-save", time: performance.now() });
      }
      if (!String(url).endsWith("/cpu_search")) return fetch.call(this, url, options);
      const args = JSON.parse(options.body);
      if (args.level !== "easy") return fetch.call(this, url, options);
      const notation = args.moves.length === 1 ? "3c3d" : "8c8d";
      window.moveEvents.push({ type: "search", time: performance.now() });
      return new Promise(resolve => setTimeout(() => {
        window.moveEvents.push({ type: "reply", time: performance.now() });
        resolve(Response.json(["bestmove " + notation], { headers: { "Tauri-Response": "ok" } }));
      }, 15));
    };
  }`);
  const action = (name: string) => c.click(`[data-action="${name}"]`);
  const nav = (mode: string) => c.click(`nav [data-route="${mode}"]`);
  const game = async (mode: Game["mode"]) => (await c.evaluate<string[]>('window.__TAURI_INTERNALS__.invoke("active_games")'))
    .map(value => JSON.parse(value) as Game).find(item => item.mode === mode)!;
  const square = (index: number) => `[data-action="square"][data-index="${index}"]`;
  const events = () => c.evaluate<Array<{ type: string; time: number; duration?: number; sprites?: number;
    fromPromoted?: boolean; toPromoted?: boolean; hidden?: boolean; locked?: boolean; visible?: boolean }>>("window.moveEvents");
  const settled = (mode: Game["mode"], count: number) => wait(async () =>
    (await game(mode))?.moves.length === count && !(await c.count(".moving-to, .move-sprite")), `${mode} at ${count} plies`);
  const play = async (mode: Game["mode"], notation: string) => {
    const move = findLegalMove(positionOf(await game(mode)), notation);
    assert(move, notation);
    await c.click(typeof move.from === "string"
      ? `[data-action="hand"][data-type="${move.from}"]:enabled` : square(move.from.index));
    await c.click(square(move.to.index));
    if (await c.count("dialog[open]")) await action(move.promote ? "promote" : "keep");
  };

  await nav("local");
  await action("open-save");
  await action("resume");
  await play("local", "5d5c+");
  await settled("local", 1);
  const capture = (await events()).find(event => event.type === "flight");
  if (instant) assert.equal(capture, undefined);
  else {
    assert.equal(capture?.sprites, 2);
    assert(capture.hidden && capture.locked && capture.visible);
    assert.equal(capture.fromPromoted, false);
    assert.equal(capture.toPromoted, true);
  }
  await play("local", "5a4a");
  await settled("local", 2);
  await play("local", "S*1e");
  await settled("local", 3);
  assert.equal((await events()).filter(event => event.type === "flight").length, instant ? 0 : 3);

  await c.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await play("local", "4a3a");
  await settled("local", 4);
  assert.equal((await events()).filter(event => event.type === "flight").length, instant ? 0 : 3);
  await c.call("Emulation.setEmulatedMedia", { features: [] });

  await nav("cpu");
  await wait(() => c.count('#new-game select[name="level"]'), "CPU setup after saving local");
  await c.evaluate(`window.moveEvents = [];
    document.querySelector('select[name="level"]').value = "easy";
    document.querySelector('select[name="timed"]').value = "yes";
    document.querySelector("#new-game").requestSubmit();`);
  await settled("cpu", 0);
  await play("cpu", "7g7f");
  await settled("cpu", 2);
  const playback = await events();
  const flights = playback.filter(entry => entry.type === "flight");
  if (instant) {
    assert.equal(flights.length, 0);
    assert(playback.find(entry => entry.type === "cpu-save")!.time - playback.find(entry => entry.type === "reply")!.time < 165);
  }
  else {
    assert.deepEqual(flights.map(entry => entry.duration), [200, 240]);
    const humanLanding = playback.find(entry => entry.type === "land")!.time;
    assert(flights[1]!.time - humanLanding >= 235);
    assert(playback.find(entry => entry.type === "search")!.time < flights[1]!.time);
    assert(await c.count(".square.cpu-landing"));
    await play("cpu", "2g2f");
    await wait(async () => (await c.text(".score"))?.includes("CPU 待落子"), "CPU waiting to display its move");
    await action("pause");
    await c.evaluate("new Promise(resolve => setTimeout(resolve, 400))");
    assert.equal((await game("cpu")).moves.length, 3);
    await action("resume");
    await settled("cpu", 4);
  }
  const elapsed = (await game("cpu")).moves[1]!.elapsedMs!;
  assert(elapsed > 0 && elapsed < 175, "only the search should be charged: " + elapsed);
  await closeWindow(app);
  console.log(JSON.stringify({ instant, capturePromotion: true, drop: true, reducedMotion: true,
    cpuSearchElapsedMs: elapsed, cpuFlights: flights.length, pausedReplyDiscarded: !instant }));
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
