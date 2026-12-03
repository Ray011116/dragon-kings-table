import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const [exePath, dataPath, screenshotPath] = process.argv.slice(2);
assert(exePath && dataPath, "Pass an installed executable and an isolated test data directory");
const data = resolve(dataPath);
await mkdir(data, { recursive: true });
const port = await openPort();
const app = spawnPreview(resolve(exePath), data, port);
const routes = [
  ["local", "同屏对弈", "#new-game, [data-action=open-save]"],
  ["cpu", "人机对弈", "#new-game, [data-action=open-save]"],
  ["history", "本机棋谱", ".history-filters"],
  ["tsume", "诘将棋", ".training-card"],
  ["endgame", "残局练习", ".training-card"],
  ["rules", "新手规则", ".training-card"],
  ["lessons", "将棋教程", ".training-card"],
  ["daily", "每日诘将棋", "[data-action=daily-load], [data-action=daily-start]"],
  ["chess", "国际象棋", "[data-table-root][data-ready] button"],
  ["go", "围棋", "[data-table-root][data-ready] button"],
  ["xiangqi", "中国象棋", "[data-table-root][data-ready] button"],
  ["mahjong", "日本麻将", "[data-table-root][data-ready] button"],
] as const;

const watchdog = setTimeout(() => {
  app.kill();
  throw new Error("P4 Windows smoke test exceeded time limit");
}, 90_000);

let client: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  client = await connectToApp(port);
  const window = client;
  await window.call("Network.enable");
  await window.call("Network.emulateNetworkConditions", {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  await wait(() => window.evaluate("!navigator.onLine"), "WebView2 offline");
  assert.equal(await window.count("main .card[data-route]"), routes.length);
  if (screenshotPath) {
    const shot = await window.call<{ data: string }>("Page.captureScreenshot", { format: "png" });
    await writeFile(resolve(screenshotPath), Buffer.from(shot.data, "base64"));
  }

  for (const [route, title, content] of routes) {
    await window.click(`main [data-route=${route}]`);
    await wait(async () => await window.text("main h1") === title, route + " heading");
    await wait(() => window.count(`main :is(${content})`), route + " content");
    if (route === "daily") {
      if (await window.count("[data-action=daily-load]")) assert((await window.text("main .notice"))?.includes("检查网络"));
    } else assert.equal(await window.evaluate(
      "Array.from(document.querySelectorAll('main [role=alert]')).filter(el => el.getClientRects().length).length"
    ), 0);
    await window.click('nav [data-route="home"]');
    await wait(async () => await window.count("main .card[data-route]") === routes.length, "back to the table");
  }

  const games = await window.evaluate<string[]>('window.__TAURI_INTERNALS__.invoke("active_games")');
  const progress = await window.evaluate<string[]>('window.__TAURI_INTERNALS__.invoke("practice_progress")');
  await closeWindow(app);
  const report = { offlineWebView: true, routes: routes.map(([route]) => route),
    activeMatches: games.length, practiceCompletions: progress.length };
  await writeFile(join(data, "home-result.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  clearTimeout(watchdog);
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
