import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";
import { goCpuStorageKey, restoreCpuMatch } from "../src/variants/go/cpu";

const [exe] = process.argv.slice(2);
assert(exe, "Pass the Windows application executable.");
const profile = await mkdtemp(join(tmpdir(), "dkt-go-basic-"));
type Client = Awaited<ReturnType<typeof connectToApp>>;
const cmd = (w: Client, name: string) => w.click(`.go-cpu [data-go-cmd="${name}"]`);
const open = (w: Client) => w.click('[data-go-cmd="open-cpu"]');
const sameScreen = (w: Client) => w.evaluate<string | null>('localStorage.getItem("dragon-kings-table.variant.go")');
const match = async (w: Client) =>
  restoreCpuMatch(await w.evaluate<string>(`localStorage.getItem(${JSON.stringify(goCpuStorageKey)})`))!;

async function launch(check: (w: Client) => Promise<void>) {
  const port = await openPort();
  const app = spawnPreview(resolve(exe!), profile, port);
  let client: Client | undefined;
  try {
    client = await connectToApp(port);
    await client.call("Network.enable");
    await client.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await client.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    await client.call("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36" });
    assert.equal(await client.evaluate("navigator.onLine"), false);
    assert.match(await client.evaluate<string>("navigator.userAgent"), /Android/);
    await client.click(".mobile-desk");
    await client.click('.desk-picker[open] [data-desk="go"]');
    await client.click('main [data-action="navigate"][data-route="variant-play"]');
    await wait(() => client!.count("[data-table-root][data-ready]"), "Go table");
    await check(client);
    assert.ok(await client.evaluate("document.documentElement.scrollWidth <= 360"));
    await closeWindow(app);
  } finally {
    client?.ws.close();
    if (app.exitCode === null) app.kill();
  }
}

let liveRaw: string | null;
let firstId: string;

await launch(async w => {
  await w.click('[data-go-cmd="start"]');
  await w.click('[data-go-point="40"]');
  liveRaw = await sameScreen(w);
  assert.ok(liveRaw);
  await open(w);
  assert.equal(await w.text(".go-cpu header p"), "19 路 · 基础电脑 · 标准");
  await cmd(w, "start-cpu");
  const pending = await w.evaluate<string>(`(() => {
    document.querySelector('.go-cpu [data-go-point="180"]').click();
    return document.querySelector(".go-cpu .go-status h2").textContent;
  })()`);
  assert.equal(pending, "电脑思考中…");
  const replied = await wait(async () => {
    const next = await match(w);
    return next.game.moves === 2 ? next : null;
  }, "basic White reply");
  assert.equal(replied.human, 1);
  assert.equal(replied.game.turn, 1);
  assert.equal(replied.game.actions[1]?.type, "play");
  firstId = replied.id;
  assert.equal(await sameScreen(w), liveRaw);
});

await launch(async w => {
  await open(w);
  assert.equal(await w.text(".go-cpu header p"), "19 路 · 基础电脑 · 标准");
  const resumed = await match(w);
  assert.equal(resumed.id, firstId);
  assert.equal(resumed.game.moves, 2);
  await cmd(w, "new-cpu");
  await w.evaluate(`(() => {
    document.querySelector(".go-cpu dialog [data-go-cpu-seat]").value = "2";
    document.querySelector('.go-cpu [data-go-cmd="accept-new"]').click();
    document.querySelector('.go-cpu [data-go-cmd="leave-cpu"]').click();
  })()`);
  const white = await match(w);
  assert.equal(white.human, 2);
  assert.notEqual(white.id, firstId);
  await w.evaluate("new Promise(resolve => setTimeout(resolve, 250))");
  assert.equal((await match(w)).game.moves, 0);
  await open(w);
  const reply = await wait(async () => {
    const next = await match(w);
    return next.game.moves === 1 ? next : null;
  }, "basic Black opening");
  assert.equal(reply.id, white.id);
  assert.equal(reply.game.turn, 2);
  await cmd(w, "pass-cpu");
  const review = await wait(async () => {
    const next = await match(w);
    return next.game.phase === "review" ? next : null;
  }, "two passes to local scoring");
  assert.deepEqual(review.game.actions.slice(-2), [{ type: "pass" }, { type: "pass" }]);
  assert.equal(await w.text(".go-cpu .go-status h2"), "确认死子");
  await cmd(w, "score-cpu");
  assert.equal((await match(w)).game.phase, "scored");
  assert.equal(await w.text(".go-cpu .go-count caption"), "数子结果");
  assert.equal(await sameScreen(w), liveRaw);
});

console.log("Windows native, offline Android user agent: basic Go CPU, both seats, restart, cancellation and scoring passed.");
