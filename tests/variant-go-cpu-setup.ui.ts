import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";
import { goCpuStorageKey, restoreCpuMatch, type CpuDifficulty } from "../src/variants/go/cpu";
import { black, sizes, white, type Color, type Size } from "../src/variants/go/rules";

const [exe, engineDir, weights] = process.argv.slice(2);
assert(exe && Boolean(engineDir) === Boolean(weights), "Pass the Windows executable, optionally with KataGo folder and weights.");
const basic = !engineDir;
type Client = Awaited<ReturnType<typeof connectToApp>>;
const cmd = (w: Client, name: string) => w.click(`[data-go-cmd="${name}"]`);
const sameScreen = (w: Client) => w.evaluate<string>('localStorage.getItem("dragon-kings-table.variant.go")');
const raw = (w: Client) => w.evaluate<string | null>(`localStorage.getItem(${JSON.stringify(goCpuStorageKey)})`);
const readMatch = async (w: Client) => {
  const snapshot = await raw(w);
  assert(snapshot);
  const match = restoreCpuMatch(snapshot);
  assert(match);
  return match;
};

async function launch(profile: string, check: (w: Client) => Promise<void>) {
  const port = await openPort();
  const app = spawnPreview(resolve(exe!), profile, port);
  let client: Client | undefined;
  try {
    client = await connectToApp(port);
    await client.call("Network.enable");
    await client.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await client.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    if (basic) await client.call("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36" });
    assert.equal(await client.evaluate("navigator.onLine"), false);
    await client.click(".mobile-desk");
    await client.click('.desk-picker[open] [data-desk="go"]');
    await check(client);
    assert.ok(await client.evaluate("document.documentElement.scrollWidth <= 360"));
    await closeWindow(app);
  } finally {
    client?.ws.close();
    if (app.exitCode === null) app.kill();
  }
}

async function choose(w: Client, scope: string, size: Size, seat: Color, difficulty: CpuDifficulty) {
  await w.evaluate(`(() => {
    const scope = document.querySelector(${JSON.stringify(scope)});
    for (const [field, value] of Object.entries(${JSON.stringify({ size, seat, difficulty })})) {
      const select = scope.querySelector("[data-go-cpu-" + field + "]");
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  })()`);
}

async function checkBoard(w: Client, size: Size, difficulty: string) {
  assert.equal(await w.count(".go-cpu [data-go-point]"), size ** 2);
  assert.equal(await w.text("[data-go-cpu-board-name]"), size + " 路棋盘");
  assert.equal(await w.text("[data-go-cpu-summary]"), `${size} 路 · ${basic ? "基础电脑" : "本机 KataGo"} · ${difficulty}`);
  assert.match(await w.text(".go-cpu .go-status p") ?? "", /黑贴 3¾ 子（白贴 7.5 目）/);
}

async function reply(w: Client, size: Size, human: Color, moves: number) {
  const match = await wait(async () => {
    const match = await readMatch(w);
    const message = await w.text("[data-go-cpu-feedback]");
    if (message) throw new Error(message);
    return match.game.moves === moves ? match : null;
  }, `${size}-line CPU reply for seat ${human}`, 29_000);
  assert.equal(match.game.size, size);
  assert.equal(match.human, human);
  assert.equal(match.game.turn, human);
  return match;
}

for (const [index, firstSize] of sizes.entries()) {
  const nextSize = sizes[(index + 1) % sizes.length]!;
  const profile = await mkdtemp(join(tmpdir(), "dkt-go-cpu-setup-"));
  if (engineDir && weights) {
    const engine = join(profile, "engines", "katago");
    await mkdir(engine, { recursive: true });
    await cp(resolve(engineDir), engine, { recursive: true });
    await copyFile(resolve(weights), join(engine, "model.txt.gz"));
  }
  let liveRaw = "";
  let restartedRaw: string | null = null;
  await launch(profile, async w => {
    await w.click('main [data-action="navigate"][data-route="variant-play"]');
    await cmd(w, "start");
    await w.click('[data-go-point="40"]');
    liveRaw = await sameScreen(w);
    assert(liveRaw);
    await cmd(w, "open-cpu");
    await choose(w, "[data-go-cpu-controls]", firstSize, black, "beginner");
    await checkBoard(w, firstSize, "入门");
    assert.equal(await raw(w), null);
    await cmd(w, "start-cpu");
    await w.click(`.go-cpu [data-go-point="${firstSize ** 2 - 1}"]`);
    const first = await reply(w, firstSize, black, 2);
    assert.equal(first.difficulty, "beginner");
    assert.equal(first.game.board[firstSize ** 2 - 1], black);
    const firstRaw = await raw(w);

    await cmd(w, "new-cpu");
    assert.equal(await w.evaluate('document.querySelector(".go-cpu dialog [data-go-cpu-size]").value'), String(firstSize));
    assert.equal(await w.evaluate('document.querySelector(".go-cpu dialog [data-go-cpu-difficulty]").value'), "beginner");
    await choose(w, ".go-cpu dialog", nextSize, white, "standard");
    await w.click(".go-cpu dialog [data-go-cmd=cancel]");
    assert.equal(await raw(w), firstRaw);
    await checkBoard(w, firstSize, "入门");

    await cmd(w, "new-cpu");
    await choose(w, ".go-cpu dialog", nextSize, white, "standard");
    await cmd(w, "accept-new");
    const restarted = await reply(w, nextSize, white, 1);
    assert.notEqual(restarted.id, first.id);
    assert.equal(restarted.difficulty, "standard");
    await checkBoard(w, nextSize, "标准");
    assert.equal(await sameScreen(w), liveRaw);
    restartedRaw = await raw(w);
  });
  await launch(profile, async w => {
    await w.click('main [data-action="desk-resume"][data-route="variant-cpu"]');
    await wait(() => w.count(".go-cpu"), "Go CPU continuation");
    await checkBoard(w, nextSize, "标准");
    assert.equal(await raw(w), restartedRaw);
    assert.equal(await sameScreen(w), liveRaw);
    const match = await readMatch(w);
    const point = match.game.board.lastIndexOf(0);
    assert(point >= nextSize);
    const focused = await w.evaluate(`(() => {
      const button = document.querySelector('.go-cpu [data-go-point="${point}"]');
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      return Number(document.activeElement.dataset.goPoint);
    })()`);
    assert.equal(focused, point - nextSize);
    await w.click(`.go-cpu [data-go-point="${point}"]`);
    const resumed = await reply(w, nextSize, white, 3);
    assert.equal(resumed.id, match.id);
    assert.equal(resumed.game.board[point], white);
    assert.equal(await sameScreen(w), liveRaw);
  });
  console.log(`${firstSize} 路执黑开局、取消覆盖、${nextSize} 路执白重开与重启续局通过。`);
}
