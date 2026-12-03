import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { findLegalMove, positionOf, type Game } from "../src/game";
import { Square } from "../src/shogi";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const evidence = await mkdtemp(join(tmpdir(), "dkt-five-tables-"));
const port = await openPort();
const start = () => spawnPreview(executable, evidence, port);
let app = start();
let web: Awaited<ReturnType<typeof connectToApp>>;
let portrait = false;
const watchdog = setTimeout(() => { app.kill(); throw new Error("Five table shell smoke test timed out"); }, 120_000);

const visible = (selector: string) => web.evaluate<boolean>(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`);
const waitVisible = (selector: string) => wait(() => visible(selector), selector);
const ui = (page: string, desk: string) => waitVisible(`.shell[data-page="${page}"][data-desk="${desk}"]`);
const action = (id: string) => web.click(`main [data-action="${id}"]`);
const go = (id: string) => web.click(`[data-go-cmd="${id}"]`);

async function tap(selector: string) {
  const point = await wait(() => web.evaluate<{ x: number; y: number } | false>(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element || element.disabled || !element.getClientRects().length) return false;
    element.scrollIntoView({ block: "nearest" });
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  })()`), "touch " + selector);
  await web.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await web.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function select(selector: string, value: string) {
  await web.evaluate(`(() => {
    const select = document.querySelector(${JSON.stringify(selector)});
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
}

async function switchDesk(id: string) {
  const opener = portrait ? ".mobile-desk" : ".desktop-desk";
  await (portrait ? tap : web.click)(opener);
  await waitVisible(".desk-picker[open]");
  assert.equal(await web.count(".desk-picker [data-desk]"), 5);
  await (portrait ? tap : web.click)(`.desk-picker [data-desk="${id}"]`);
  await ui("home", id);
}

async function screenshot(label: string) {
  const { data } = await web.call<{ data: string }>("Page.captureScreenshot", { format: "png" });
  await writeFile(join(evidence, label + ".png"), Buffer.from(data, "base64"));
}

async function nativeTitle(expected: string) {
  await wait(async () => execFileSync("powershell.exe", ["-NoProfile", "-Command",
    `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); ([Diagnostics.Process]::GetProcessById(${app.pid})).MainWindowTitle`],
    { windowsHide: true, encoding: "utf8" }).trim() === expected, expected);
}

async function back() {
  await web.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await web.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
}

const getLocal = () => web.evaluate<Game>(`(async () => (await window.__TAURI_INTERNALS__.invoke("active_games"))
  .map(JSON.parse).find(game => game.mode === "local"))()`);

async function viewport(width: number) {
  await web.call("Emulation.setTouchEmulationEnabled", { enabled: true });
  await web.call("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(() => web.evaluate(`innerWidth === ${width} && document.documentElement.scrollWidth <= innerWidth`), "viewport " + width);
}

try {
  web = await connectToApp(port);
  await ui("home", "shogi");
  assert.equal(await web.text("main h1"), "对弈");
  assert.equal(await web.text(".desktop-desk strong"), "龙王之桌");
  assert.equal(await web.evaluate("document.documentElement.lang"), "zh-CN");
  await nativeTitle("龙王之桌");
  await screenshot("desktop-shogi");

  await web.click('.sidebar [data-route="local"]');
  await select('[name="timed"]', "yes");
  await web.click('#new-game [type="submit"]');
  await waitVisible(".match-primary-controls");
  const opening = await wait(getLocal, "saved shogi opening");
  const move = findLegalMove(positionOf(opening), "7g7f");
  assert(move && move.from instanceof Square);
  await web.click(`[data-action="square"][data-index="${move.from.index}"]`);
  await web.click(`[data-action="square"][data-index="${move.to.index}"]`);
  const before = await wait(async () => {
    const saved = await getLocal();
    return saved?.moves.length === 1 && saved;
  }, "saved shogi move");
  await waitVisible('[data-action="resign"]:enabled');
  await action("resign");
  await waitVisible("#choice[open]");
  await back();
  assert.equal(await web.count("#choice[open]"), 0);

  const database = new DatabaseSync(join(evidence, "games.sqlite"));
  database.exec("CREATE TRIGGER shell_test_write_error BEFORE UPDATE ON shogi_game " +
    "BEGIN SELECT RAISE(ABORT, 'controlled write error'); END");
  await web.click(".desktop-desk");
  await web.click('.desk-picker [data-desk="go"]');
  await waitVisible('main [role="alert"] [data-action="retry"]');
  assert.equal(await web.count('.shell[data-desk="shogi"][data-detail]'), 1);
  database.exec("DROP TRIGGER shell_test_write_error");
  database.close();
  await action("retry");
  await wait(async () => (await getLocal()).revision > before.revision, "retry saves paused match");

  await switchDesk("go");
  assert.equal(await web.text(".desktop-desk strong"), "天元之桌");
  assert.equal(await web.count('.sidebar [data-route="cpu"], .sidebar [data-route="daily"]'), 0);
  await nativeTitle("天元之桌");
  await screenshot("desktop-go");
  await web.click('.sidebar [data-route="settings"]');
  await select('[name="defaultDesk"]', "go");
  await select('[name="language"]', "ja");
  await ui("settings", "go");
  assert.equal(await web.text(".desktop-desk strong"), "天元の卓");
  assert.equal(await web.text(".desktop-desk small"), "囲碁");
  assert.equal(await web.text("main h1"), "設定");
  await select('[name="language"]', "en");
  assert.equal(await web.text(".desktop-desk strong"), "Tengen Table");
  assert.equal(await web.text(".desktop-desk small"), "Go");
  await action("shell-back");

  await switchDesk("shogi");
  assert.equal(await web.text(".desktop-desk strong"), "Dragon King’s Table");
  await waitVisible('main [data-action="desk-resume"][data-route="local"]');
  await action("desk-resume");
  await waitVisible('[data-action="pause"]');
  const beforeNavigation = await getLocal();
  assert.equal(beforeNavigation.moves.length, 1);
  await web.evaluate(`(() => {
    document.querySelector('.sidebar [data-route="practice"]').click();
    document.querySelector('.sidebar [data-route="settings"]').click();
  })()`);
  await ui("settings", "shogi");
  assert.equal((await getLocal()).revision, beforeNavigation.revision + 1);
  assert.equal(await web.evaluate('document.querySelector("[name=defaultDesk]").value'), "go");
  await closeWindow(app);
  web.ws.close();

  app = start();
  web = await connectToApp(port);
  await ui("home", "go");
  assert.equal(await web.text("main h1"), "Play");
  assert.equal(await web.text(".desktop-desk strong"), "Tengen Table");
  await web.click('.sidebar [data-route="settings"]');
  await action("restore-preferences");
  assert.equal(await web.text("main h1"), "设置");
  assert.equal(await web.evaluate('document.querySelector("[name=defaultDesk]").value'), "shogi");
  await ui("settings", "go");
  await action("shell-back");

  portrait = true;
  await viewport(320);
  assert.equal(await web.count(".desk-bottom button"), 3);
  assert(await visible(".desk-bottom"));
  assert.equal(await visible(".sidebar"), false);
  await viewport(390);
  await screenshot("portrait-go-overview");
  await tap('.desk-bottom [data-route="practice"]');
  await tap('main [data-route="variant-practice"]');
  await waitVisible(".go-lessons");
  await back();
  await ui("practice", "go");
  await tap('.desk-bottom [data-route="home"]');
  await tap('main [data-route="variant-play"]');
  await waitVisible('[data-go-cmd="start"]');
  await tap('[data-go-cmd="start"]');
  await tap('[data-go-point="0"]');
  await waitVisible('[data-go-point="0"] .go-stone');
  await viewport(320);
  await viewport(430);
  await viewport(390);
  await waitVisible('[data-go-point="0"] .go-stone');
  const atBottom = await web.evaluate(`Math.abs(document.querySelector(".go-live-actions").getBoundingClientRect().bottom - innerHeight) < 2`);
  assert(atBottom, "the Go play bar reaches the viewport bottom");
  assert.equal(await visible(".desk-bottom"), false);
  await screenshot("portrait-go-match");

  await go("resign");
  await waitVisible(".go-dialog[open]");
  await back();
  assert.equal(await web.count(".go-dialog[open]"), 0);
  await tap(".mobile-deskbar [data-action=shell-back]");
  await ui("home", "go");
  await waitVisible('main [data-action="desk-resume"]');
  await tap('main [data-action="desk-resume"]');
  await waitVisible('[data-go-point="0"] .go-stone');
  await web.click('[data-record-tool="save"]');
  await wait(async () => (await web.text(".table-record-feedback"))?.includes("已保存"), "Go SQLite record");
  await web.click('[data-record-tool="library"]');
  await ui("variant-records", "go");
  await waitVisible("[data-table-open]");
  await select("[data-record-filter]", "no");
  await waitVisible("[data-table-open]");
  await web.click("[data-table-open]");
  await waitVisible(".go-replay");
  await tap(`[data-go-cmd="next"]`);
  await tap(`[data-go-cmd="previous"]`);
  await go("trial");
  await waitVisible('[data-go-cmd="clear-trial"]');
  await back();
  assert.equal(await visible('[data-go-cmd="clear-trial"]'), false);
  await waitVisible(".go-replay");
  await screenshot("portrait-go-review");
  await back();
  await waitVisible(".record-library");
  assert.equal(await web.evaluate('document.querySelector("[data-record-filter]").value'), "no");

  await tap('.desk-bottom [data-route="home"]');
  await tap('main [data-route="variant-cpu"]');
  await ui("variant-cpu", "go");
  await waitVisible('[data-go-cmd="start-cpu"]');
  await tap(".mobile-deskbar [data-action=shell-back]");
  await ui("home", "go");

  await switchDesk("shogi");
  await screenshot("portrait-shogi-overview");
  await tap('main [data-action="desk-resume"][data-route="local"]');
  await waitVisible(".match-primary-controls");
  assert.equal(await visible(".desk-bottom"), false);
  await viewport(320);
  await viewport(430);
  await viewport(390);
  assert.equal((await getLocal()).moves.length, 1);
  await screenshot("portrait-shogi-match");
  await tap(".mobile-deskbar [data-action=shell-back]");
  await ui("home", "shogi");
  await tap('.desk-bottom [data-route="practice"]');
  await tap('main [data-route="rules"]');
  await ui("rules", "shogi");
  await tap('.desk-bottom [data-route="history"]');
  await ui("history", "shogi");

  for (const [id, practice, rules, cpu] of [
    ["chess", ".ch-practice[open]", ".ch-practice", ".ch-cpu"],
    ["xiangqi", ".xq-daily", ".xq-rule-lessons", ".xq-cpu"],
    ["mahjong", ".mj-practice-heading", ".mj-practice-heading", undefined],
  ] as const) {
    await switchDesk(id);
    if (cpu) {
      await tap('main [data-route="variant-cpu"]');
      await ui("variant-cpu", id);
      await waitVisible(cpu);
      await tap(".mobile-deskbar [data-action=shell-back]");
      await ui("home", id);
    } else {
      assert.equal(await web.count('main .desk-cards [data-action="navigate"]'), 1);
      assert.equal(await web.text('main .desk-cards [data-route="variant-play"] strong'), "人机对弈");
    }
    await tap('.desk-bottom [data-route="practice"]');
    await tap('main [data-route="variant-rules"]');
    await ui("variant-rules", id);
    await waitVisible(rules);
    await back();
    await ui("practice", id);
    await tap('main [data-route="variant-practice"]');
    await waitVisible(practice);
    await back();
    await ui("practice", id);
    await tap('.desk-bottom [data-route="variant-records"]');
    await waitVisible(".record-library");
    if (id === "mahjong") await ui("variant-records", "mahjong");
  }
  await closeWindow(app);
  web.ws.close();

  app = start();
  web = await connectToApp(port);
  await ui("home", "shogi");
  assert.equal(await web.evaluate("document.documentElement.lang"), "zh-CN");
  await closeWindow(app);
  console.log("Windows WebView2 five-table smoke passed. Screenshots and isolated data:", evidence);
} finally {
  clearTimeout(watchdog);
  web?.ws.close();
  if (app.exitCode === null) app.kill();
}
