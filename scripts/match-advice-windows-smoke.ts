import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findLegalMove, positionOf, type Game } from "../src/game";
import { BLACK, WHITE } from "../src/shogi";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const expectedEngine = process.argv[3] ?? "内置引擎";
const data = await mkdtemp(join(tmpdir(), "dkt-live-advice-"));
const port = await openPort();
const app = spawnPreview(executable, data, port);
let client: Awaited<ReturnType<typeof connectToApp>> | undefined;

try {
  client = await connectToApp(port);
  await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  const c = client;
  const action = (name: string) => c.click(`[data-action="${name}"]`);
  const moves = async (mode: Game["mode"]) => {
    const games = await c.evaluate<string[]>('window.__TAURI_INTERNALS__.invoke("active_games")');
    return games.map(value => JSON.parse(value) as Game).find(game => game.mode === mode);
  };
  const plies = (mode: Game["mode"], number: number) =>
    wait(async () => (await moves(mode))?.moves.length === number && (await c.text(".score"))?.endsWith(`${number} 手`),
      `${mode} at ${number} plies`);
  const score = () => wait(async () => {
    const text = await c.text(".match-evaluation");
    return text?.includes("先手视角") && text.includes(expectedEngine) && text;
  }, "first-player shape score");
  const hint = () => wait(async () => {
    const text = await c.text(".match-hint");
    return text?.includes(expectedEngine) && text.startsWith("建议") && text;
  }, "engine move hint");
  const square = (index: number) => `[data-action="square"][data-index="${index}"]`;

  await c.click('nav [data-route="local"]');
  await c.evaluate(`document.querySelector('select[name="timed"]').value = "yes"; document.querySelector("#new-game").requestSubmit()`);
  await plies("local", 0);
  assert.equal(await c.count(".match-evaluation"), 0);
  const before = await c.text(`[data-clock="${BLACK}"]`);
  await action("match-hint");
  await hint();
  assert((await c.count(".square.hint")) > 0);
  assert.equal(await c.count(".match-evaluation"), 0);
  await wait(async () => (await c.text(`[data-clock="${BLACK}"]`)) !== before, "clock kept running");
  assert.equal((await moves("local"))?.moves.length, 0);
  await action("match-evaluation");
  await score();

  const first = findLegalMove(positionOf((await moves("local"))!), "7g7f")!;
  assert(typeof first.from !== "string");
  await c.click(square(first.from.index));
  await c.click(square(first.to.index));
  await plies("local", 1);
  await score();
  assert.equal(await c.count(".square.hint"), 0);
  assert.equal(await c.count(".match-hint"), 0);

  await action("match-evaluation");
  const second = findLegalMove(positionOf((await moves("local"))!), "3c3d")!;
  assert(typeof second.from !== "string");
  await c.evaluate(`{
    document.querySelector('[data-action="match-hint"]').click();
    document.querySelector(${JSON.stringify(square(second.from.index))}).click();
    document.querySelector(${JSON.stringify(square(second.to.index))}).click();
  }`);
  await plies("local", 2);
  await c.evaluate("new Promise(resolve => setTimeout(resolve, 500))");
  assert.equal(await c.count(".square.hint, .match-hint, .match-evaluation"), 0);

  await c.click('nav [data-route="cpu"]');
  await wait(() => c.count('#new-game select[name="human"]'), "CPU setup");
  await c.evaluate(`{
    window.hintLockedOnCpu = false;
    new MutationObserver(() => {
      const status = document.querySelector(".score");
      if (status?.textContent.includes("CPU 思考中") && document.querySelector('[data-action="match-hint"]')?.disabled) {
        window.hintLockedOnCpu = true;
      }
    }).observe(document.querySelector("#app"), { childList: true, subtree: true });
    document.querySelector('select[name="human"]').value = ${JSON.stringify(WHITE)};
    document.querySelector('select[name="level"]').value = "hard";
    document.querySelector("#new-game").requestSubmit();
  }`);
  await plies("cpu", 1);
  assert(await c.evaluate("window.hintLockedOnCpu"));
  await action("match-evaluation");
  await score();
  await action("match-hint");
  await hint();
  assert.equal((await moves("cpu"))?.moves.length, 1);
  await action("match-hint");
  assert.equal(await c.count(".square.hint, .match-hint"), 0);

  await closeWindow(app);
  console.log(JSON.stringify({ engine: expectedEngine, clockContinued: true, localHintDidNotPlay: true,
    oldHintDiscarded: true, cpuHintUnavailableWhileThinking: true, cpuHintDidNotPlay: true }));
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
