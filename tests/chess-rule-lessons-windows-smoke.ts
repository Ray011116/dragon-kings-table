import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";

const exe = resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-chess-rules-"));
const port = await openPort();
const app = spawnPreview(exe, data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  browser = await connectToApp(port);
  const { click, evaluate, text, count, call } = browser;
  const lesson = ".ch-practice[open]";
  const feedback = lesson + " [data-practice-feedback]";
  const slot = 'localStorage.getItem("dragon-kings-table.variant.chess")';
  const rules = '[data-chess-cmd="rule-lessons"]';
  const square = (point: string, root = lesson) => root + ' [data-chess-square="' + point + '"]';
  const action = (name: string) => click(lesson + ' [data-practice="' + name + '"]');
  const label = (point: string) => evaluate<string>(
    "document.querySelector(" + JSON.stringify(square(point)) + ").getAttribute('aria-label')");
  const choose = (index: number) => evaluate(`(() => {
    const select = document.querySelector("${lesson} [data-practice-exercise]");
    select.value = "${index}";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  const network = (offline: boolean) => call("Network.emulateNetworkConditions",
    { offline, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });

  await switchTable(browser, "chess");
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await click(square("e2", ".chess-table"));
  await click(square("e4", ".chess-table"));
  const original = await evaluate<string>(slot);
  await call("Network.enable");
  await network(true);
  await click(rules);
  assert.equal(await text(lesson + " h2"), "新手规则");
  await click(square("e1"));
  assert.doesNotMatch(await label("g1"), /可落子/);
  await click(square("g1"));
  assert.match((await text(feedback))!, /黑车控制.*f1/);
  assert.match(await label("e1"), /白方王/);
  await click(square("c1"));
  assert.match((await text(feedback))!, /O-O-O.*达成目标/);
  assert.match(await label("d1"), /白方车/);

  await choose(1);
  await click(square("e5"));
  await click(square("d5"));
  assert.match((await text(feedback))!, /斜走到 d6/);
  await click(square("d6"));
  assert.match((await text(feedback))!, /exd6.*达成目标/);
  assert.match(await label("d5"), /空格/);
  await action("retry");
  assert.match(await label("d5"), /黑方兵/);

  await choose(2);
  assert.match((await text(feedback))!, /被将军/);
  await click(square("b7"));
  await click(square("b8"));
  assert.match((await text(feedback))!, /仍被黑车将军/);
  await click(square("a8"));
  assert.equal(await count(lesson + " [data-promote]"), 4);
  await click(lesson + ' [data-promote="b7a8n"]');
  assert.match((await text(feedback))!, /bxa8=N.*达成目标/);
  await action("close");
  assert.equal(await evaluate(slot), original);
  await click('[data-chess-cmd="practice"]');
  assert.equal(await text(lesson + " h2"), "离线练习");
  assert.match((await text(lesson + " select"))!, /底线一手杀/);
  await action("close");
  await network(false);

  await click('[data-record-tool="save"]');
  await wait(() => text(".table-record-feedback").then(value => value?.includes("已保存")), "save live game");
  await click('[data-record-tool="library"]');
  await click("[data-table-open]");
  await click('[data-chess-ply="1"]');
  assert.equal(await count('[data-chess-cmd="compare"]:not(:disabled)'), 1);
  await click('[data-chess-cmd="branch"]');
  await click(square("c7", ".chess-table"));
  await click(square("c5", ".chess-table"));
  await click(rules);
  await action("close");
  assert.match((await text(".ch-variation"))!, /c5/);
  await click('[data-chess-cmd="mainline"]');
  assert.equal(await evaluate(slot), original);

  assert.equal(await evaluate(`(async () => {
    const assets = performance.getEntriesByType("resource").filter(item => /assets\\/(?:chess|practice-ui)-[^/]+\\.js$/.test(item.name));
    const features = await Promise.all(assets.map(item => import(item.name)));
    const { mountRuleLessons } = features.find(feature => typeof feature.mountRuleLessons === "function");
    const root = document.createElement("div");
    document.body.append(root);
    let exited = false;
    const dispose = mountRuleLessons(root, () => { exited = true; });
    const mounted = root.querySelectorAll(".ch-cell").length === 64;
    root.querySelector('[data-practice="close"]').click();
    dispose();
    const cleared = root.childElementCount === 0;
    root.remove();
    return mounted && exited && cleared;
  })()`), true);
  await closeWindow(app);
  console.log("PASS: offline rule lessons, live and archive state preserved, standalone mount and cleanup");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
