import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { advanceCpuMatch, goCpuStorageKey, newCpuMatch, restoreCpuMatch } from "../src/variants/go/cpu";
import { saveGame } from "../src/variants/go/rules";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";

const [exe, engineDir, weights] = process.argv.slice(2);
assert(exe && engineDir && weights, "Pass the Windows application, KataGo folder and weights.");
const profile = await mkdtemp(join(tmpdir(), "dkt-go-cpu-"));
const engine = join(profile, "engines", "katago");
type Client = Awaited<ReturnType<typeof connectToApp>>;

async function launch(check: (w: Client) => Promise<void>) {
  const port = await openPort();
  const app = spawnPreview(resolve(exe!), profile, port);
  let client: Client | undefined;
  try {
    client = await connectToApp(port);
    await client.call("Network.enable");
    await client.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await client.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    assert.equal(await client.evaluate("navigator.onLine"), false);
    await check(client);
    assert.ok(await client.evaluate("document.documentElement.scrollWidth <= 360"));
    await closeWindow(app);
  } finally {
    client?.ws.close();
    if (app.exitCode === null) app.kill();
  }
}

const cmd = (w: Client, name: string) => w.click(`[data-go-cmd="${name}"]`);
const tool = (w: Client, name: string) => w.click(`[data-record-tool="${name}"]`);
const sameScreen = (w: Client) => w.evaluate<string>('localStorage.getItem("dragon-kings-table.variant.go")');
const pending = async (w: Client) =>
  restoreCpuMatch(await w.evaluate<string>(`localStorage.getItem(${JSON.stringify(goCpuStorageKey)})`))!;
const go = async (w: Client) => {
  await w.click(".mobile-desk");
  await w.click('.desk-picker[open] [data-desk="go"]');
  await w.click('main [data-action="navigate"][data-route="variant-play"]');
  await wait(() => w.count("[data-table-root][data-ready]"), "Go table");
};
let liveRaw = "";
let whiteId = "";

await launch(async w => {
  await go(w);
  await cmd(w, "start");
  await w.click('[data-go-point="40"]');
  liveRaw = await sameScreen(w);
  assert.ok(liveRaw);
  await cmd(w, "open-cpu");
  await cmd(w, "start-cpu");
  await w.click('.go-cpu [data-go-point="40"]');
  await wait(async () => (await w.text("[data-go-cpu-feedback]"))?.includes("model.txt.gz"), "missing KataGo error");
  const black = await pending(w);
  assert.equal(black.human, 1);
  assert.equal(black.game.moves, 1);
  assert.equal(await sameScreen(w), liveRaw);

  await mkdir(engine, { recursive: true });
  await cp(resolve(engineDir), engine, { recursive: true });
  await copyFile(resolve(weights), join(engine, "model.txt.gz"));
  await cmd(w, "retry-cpu");
  const answered = await wait(async () => {
    const match = await pending(w);
    return match.game.moves === 2 ? match : null;
  }, "real white CPU reply", 29_000);
  assert.equal(answered.id, black.id);
  assert.equal(answered.game.turn, 1);
  assert.equal(answered.game.board[40], 1);

  await cmd(w, "save-cpu");
  await wait(async () => (await w.text("[data-go-cpu-feedback]"))?.includes("已保存"), "CPU archive saved");
  await tool(w, "library");
  await w.click("[data-table-open]");
  await cmd(w, "last");
  assert.equal(await w.text("[data-go-progress]"), "操作 2 / 2");
  assert.equal(await sameScreen(w), liveRaw);
  await tool(w, "live");
  await cmd(w, "open-cpu");
  assert.equal((await pending(w)).game.moves, 2);

  await cmd(w, "new-cpu");
  await w.evaluate(`(() => {
    document.querySelector(".go-cpu dialog [data-go-cpu-seat]").value="2";
    document.querySelector('.go-cpu [data-go-cmd="accept-new"]').click();
    document.querySelector('.go-cpu [data-go-cmd="leave-cpu"]').click();
  })()`);
  assert.equal(await w.count(".go-cpu"), 0);
  const white = await pending(w);
  assert.equal(white.human, 2);
  assert.notEqual(white.id, black.id);
  assert.equal(white.game.moves, 0);
  whiteId = white.id;
  assert.equal(await sameScreen(w), liveRaw);
});

await launch(async w => {
  await go(w);
  assert.equal(await sameScreen(w), liveRaw);
  assert.equal((await pending(w)).game.moves, 0);
  await cmd(w, "open-cpu");
  const resumed = await wait(async () => {
    const match = await pending(w);
    return match.game.moves === 1 ? match : null;
  }, "real black CPU reply after restart", 29_000);
  assert.equal(resumed.id, whiteId);
  assert.equal(resumed.game.turn, 2);
  await cmd(w, "pass-cpu");
  const passed = await pending(w);
  assert.equal(passed.game.actions[1]?.type, "pass");
  await w.click('.desk-bottom [data-route="home"]');
  await wait(async () => await w.count(".go-cpu") === 0, "left CPU table");
  assert.equal(await sameScreen(w), liveRaw);
  await go(w);
  assert.equal(await sameScreen(w), liveRaw);
  assert.equal((await pending(w)).id, whiteId);

  // Use the format from the original nine-line release for this local review.
  const scoring = advanceCpuMatch(newCpuMatch(1), { type: "play", point: 40 }, { type: "pass" }, { type: "pass" });
  const legacy = JSON.stringify({ version: 1, id: scoring.id, human: scoring.human, game: saveGame(scoring.game) });
  const slot = JSON.stringify(goCpuStorageKey);
  await w.evaluate(`localStorage.setItem(${slot}, ${JSON.stringify(legacy)})`);
  await cmd(w, "open-cpu");
  assert.equal(await w.text(".go-cpu .go-status h2"), "确认死子");
  assert.equal(await w.text("[data-go-cpu-summary]"), "9 路 · 本机 KataGo · 标准");
  await cmd(w, "score-cpu");
  assert.equal((await pending(w)).game.phase, "scored");
  assert.equal(await w.evaluate(`JSON.parse(localStorage.getItem(${slot})).version`), 2);
  assert.equal(await w.text(".go-cpu .go-count caption"), "数子结果");
  assert.equal(await sameScreen(w), liveRaw);
});
console.log("Native offline Go CPU: both seats, missing-engine retry, archive, cancellation, restart and legacy scoring migration passed.");
