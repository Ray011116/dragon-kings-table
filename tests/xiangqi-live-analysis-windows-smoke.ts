import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";
import { cpuStorageKey } from "../src/variants/xiangqi/cpu";
import { iccsPoint, importRecord } from "../src/variants/xiangqi/record";
import { XiangqiGame } from "../src/variants/xiangqi/rules";

const data = await mkdtemp(join(tmpdir(), "dkt-xiangqi-live-analysis-"));
const port = await openPort();
const app = spawnPreview(resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe"), data, port);
const withoutEngine = process.argv[3] === "--without-engine";
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  browser = await connectToApp(port);
  const { call, click, count, evaluate, text } = browser;
  await switchTable(browser, "xiangqi");
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await call("Network.enable");
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  assert.equal(await evaluate("navigator.onLine"), false);
  await call("Emulation.setDeviceMetricsOverride", { width: 360, height: 850, deviceScaleFactor: 1, mobile: true });
  await wait(() => evaluate("innerWidth === 360"), "360px viewport");

  const live = ".xq-table:not([hidden])";
  const saved = (key: string) => evaluate<string | null>(`localStorage.getItem(${JSON.stringify(key)})`);
  const localSlot = () => saved("dragon-kings-table.variant.xiangqi");
  const cpuSlot = () => saved(cpuStorageKey);
  const analyze = () => click(live + " [data-xq-live-analyze]");
  const recommendation = async () => {
    if (withoutEngine) {
      await wait(async () => (await text(live + " [data-xq-live-status]"))?.includes("皮卡鱼分析不可用"), "missing-engine message");
      assert.equal(await count(live + " [data-xq-live-candidates] li"), 0);
      assert.equal(await count(live + " .xq-recommend-to"), 0);
      return;
    }
    await wait(() => count(live + " .xq-recommend-to"), "legal recommendation");
    assert.equal(await count(live + " .xq-recommend-from"), 1);
    assert.match(await text(live + " [data-xq-live-candidates]") ?? "", /推荐.*[+-]?\d+ cp/);
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  };
  async function move(from: string, to: string) {
    await click(`${live} [data-xq-point="${iccsPoint(from)}"]`);
    await click(`${live} [data-xq-point="${iccsPoint(to)}"]`);
  }

  const opening = new XiangqiGame().serialize();
  await move("b2", "e2");
  assert.equal(await localSlot(), importRecord("b2e2"));
  await analyze();
  await recommendation();
  assert.equal(await localSlot(), importRecord("b2e2"));
  await click('[data-xq-cmd="undo"]');
  assert.equal(await count(live + " .xq-recommend-to"), 0);
  assert.equal(await localSlot(), opening);

  await click('[data-xq-cmd="cpu"]');
  await click('[data-xq-cpu="start"]');
  const before = await cpuSlot();
  await analyze();
  await recommendation();
  assert.equal(await cpuSlot(), before);
  await move("b2", "e2");
  await wait(async () => (await text(live + " .xq-round"))?.includes("2 手"), "one CPU reply");
  const source = await text(live + " [data-xq-cpu-source]");
  if (withoutEngine) assert.match(source ?? "", /基础电脑/);
  else assert.equal(source, "对手 · 皮卡鱼");
  assert.equal(await count(live + " .xq-recommend-to"), 0);
  await click('[data-xq-cpu="back"]');
  assert.equal(await localSlot(), opening);

  if (!withoutEngine) {
    await click('[data-record-tool="library"]');
    await evaluate('document.querySelector(".table-import textarea").value = "b2b9 a9b9"');
    await click('.table-import [type="submit"]');
    await wait(() => count("[data-xq-compare]"), "archived comparison control");
    const compare = () => click("[data-xq-compare]");
    const comparison = () => text("[data-xq-comparison]");
    await compare();
    await wait(async () => (await comparison())?.includes("第 1 手 · 红方行棋视角"), "red move comparison");
    assert.match(await comparison() ?? "", /正谱实走 · 炮八进七 · (?:[上下]界 )?[+-]?\d+ cp/);
    assert.match(await comparison() ?? "", /Pikafish 首选 ·/);
    assert.doesNotMatch(await comparison() ?? "", /实走即首选/);
    await click('[data-xq-ply="1"]');
    assert.equal(await comparison(), "");
    await compare();
    await wait(async () => (await comparison())?.includes("第 2 手 · 黑方行棋视角"), "black move comparison");
    const reused = await comparison() ?? "";
    assert.match(reused, /正谱实走 · 车1平2 · (?:[上下]界 )?\+\d+ cp · 实走即首选/);
    assert.doesNotMatch(reused, /Pikafish 首选 ·/);
    if (/[上下]界 /.test(reused)) assert.doesNotMatch(reused, /首选 − 实走/);
    else assert.match(reused, /首选 − 实走 · 0 cp/);
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
    await click('[data-xq-seek="last"]');
    assert.equal(await count("[data-xq-compare]:not([hidden])"), 0);
    await click('[data-xq-ply="1"]');
    await click("[data-xq-analyze]");
    await wait(() => count("[data-xq-candidate]"), "archived replay candidates");
    await click("[data-xq-candidate]");
    await click("[data-xq-return]");
    assert.equal(await count('[data-xq-ply="1"][aria-current="step"]'), 1);
    assert.equal(await localSlot(), opening);
  }
  await closeWindow(app);
  console.log(withoutEngine ? "PASS: no-engine analysis status, local play and basic CPU fallback" :
    "PASS: offline Pikafish live marks, unchanged slots, CPU reply, archived replay and Red/Black move comparisons");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
