import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";
import { chooseCpuCandidate, goCpuStorageKey, kataGoCpuVisits, newCpuMatch, restoreCpuMatch, type CpuDifficulty } from "../src/variants/go/cpu";
import { readReviewResult } from "../src/variants/go/review-analysis";
import { black, saveGame, undoLastTurn, white, type Color, type Size } from "../src/variants/go/rules";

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

interface Search { size: Size; cpuDifficulty?: CpuDifficulty; response: unknown }
const lastSearch = (w: Client) => w.evaluate<Search>("window.goBudgetSearches.at(-1)");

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
    else await client.evaluate(`(() => {
      const fetch = window.fetch.bind(window);
      window.goBudgetSearches = [];
      window.fetch = async (url, init) => {
        const native = fetch(url, init);
        if (!String(url).endsWith("/go_review_search")) return native;
        const { size, cpuDifficulty } = await new Request(url, init).json();
        const response = await native;
        if (response.headers.get("tauri-response") === "ok") {
          window.goBudgetSearches.push({ size, cpuDifficulty, response: await response.clone().json() });
        }
        return response;
      };
    })()`);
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

async function choose(w: Client, scope: string, seat: Color, difficulty: CpuDifficulty) {
  await w.evaluate(`(() => {
    const scope = document.querySelector(${JSON.stringify(scope)});
    for (const [field, value] of Object.entries(${JSON.stringify({ seat, difficulty })})) {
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
  if (!basic) {
    const search = await lastSearch(w);
    const position = undoLastTurn(match.game);
    assert(position);
    assert.equal(search.size, size);
    assert.equal(search.cpuDifficulty, match.difficulty);
    const { root, candidates } = readReviewResult(search.response, position);
    assert.equal(root.visits, kataGoCpuVisits[match.difficulty]);
    assert.deepEqual(match.game.actions.at(-1), chooseCpuCandidate(candidates.map(candidate => candidate.action), match.difficulty));
    assert.match(await w.text("[data-go-cpu-budget]") ?? "", new RegExp(String(root.visits)));
  }
  return match;
}

{
  const size = 19;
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
    await choose(w, "[data-go-cpu-controls]", black, "beginner");
    await checkBoard(w, size, "入门");
    assert.equal(await w.count("[data-go-cpu-size]"), 0);
    assert.equal(await raw(w), null);
    await cmd(w, "start-cpu");
    await w.click(`.go-cpu [data-go-point="${size ** 2 - 1}"]`);
    const first = await reply(w, size, black, 2);
    assert.equal(first.difficulty, "beginner");
    assert.equal(first.game.board[size ** 2 - 1], black);
    const firstRaw = await raw(w);
    if (!basic) {
      await w.click('.go-cpu [data-go-cmd="live-analyze"]');
      await wait(async () => {
        const notice = await w.text(".go-cpu [data-go-live-analysis-status]");
        if (notice?.includes("分析失败")) throw new Error(notice);
        return w.count(".go-cpu [data-go-live-analysis-result]");
      }, "analysis stays separate from beginner CPU", 29_000);
      const analysis = await lastSearch(w);
      assert.equal(analysis.cpuDifficulty, undefined);
      assert.equal(readReviewResult(analysis.response, first.game).root.visits, 128);
    }

    await cmd(w, "new-cpu");
    assert.match(await w.text(".go-cpu dialog p") ?? "", /19 路/);
    assert.equal(await w.count(".go-cpu dialog [data-go-cpu-size]"), 0);
    assert.equal(await w.evaluate('document.querySelector(".go-cpu dialog [data-go-cpu-difficulty]").value'), "beginner");
    await choose(w, ".go-cpu dialog", white, "standard");
    await w.click(".go-cpu dialog [data-go-cmd=cancel]");
    assert.equal(await raw(w), firstRaw);
    await checkBoard(w, size, "入门");

    await cmd(w, "new-cpu");
    await choose(w, ".go-cpu dialog", white, "standard");
    await cmd(w, "accept-new");
    const restarted = await reply(w, size, white, 1);
    assert.notEqual(restarted.id, first.id);
    assert.equal(restarted.difficulty, "standard");
    await checkBoard(w, size, "标准");
    assert.equal(await sameScreen(w), liveRaw);
    restartedRaw = await raw(w);
  });
  await launch(profile, async w => {
    await w.click('main [data-action="desk-resume"][data-route="variant-cpu"]');
    await wait(() => w.count(".go-cpu"), "Go CPU continuation");
    await checkBoard(w, size, "标准");
    assert.equal(await raw(w), restartedRaw);
    assert.equal(await sameScreen(w), liveRaw);
    const match = await readMatch(w);
    const point = match.game.board.lastIndexOf(0);
    assert(point >= size);
    const focused = await w.evaluate(`(() => {
      const button = document.querySelector('.go-cpu [data-go-point="${point}"]');
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      return Number(document.activeElement.dataset.goPoint);
    })()`);
    assert.equal(focused, point - size);
    await w.click(`.go-cpu [data-go-point="${point}"]`);
    const resumed = await reply(w, size, white, 3);
    assert.equal(resumed.id, match.id);
    assert.equal(resumed.game.board[point], white);
    assert.equal(await sameScreen(w), liveRaw);

    if (!basic) {
      await w.click('.desk-bottom [data-route="home"]');
      const legacy = newCpuMatch(white, 9);
      const snapshot = JSON.stringify({ version: 1, id: legacy.id, human: legacy.human, game: saveGame(legacy.game) });
      await w.evaluate(`localStorage.setItem(${JSON.stringify(goCpuStorageKey)}, ${JSON.stringify(snapshot)})`);
      await w.click('main [data-action="desk-resume"][data-route="variant-cpu"]');
      assert.equal((await reply(w, 9, white, 1)).difficulty, "standard");
      assert.equal(JSON.parse((await raw(w))!).version, 2);
      const migrated = await raw(w);
      await cmd(w, "new-cpu");
      await w.click(".go-cpu dialog [data-go-cmd=cancel]");
      assert.equal(await raw(w), migrated);
      await checkBoard(w, 9, "标准");
      await cmd(w, "new-cpu");
      await cmd(w, "accept-new");
      assert.notEqual((await reply(w, size, white, 1)).id, legacy.id);
    }
  });
  console.log("19-line CPU openings, budget, cancellation, restarts and legacy resume passed.");
}
