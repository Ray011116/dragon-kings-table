import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";
import { goCpuStorageKey } from "../src/variants/go/cpu";

type Client = Awaited<ReturnType<typeof connectToApp>>;
type Browser = Pick<Client, "evaluate" | "click" | "text" | "count">;

export async function verifyGoReview(browser: Browser) {
  const { evaluate, click, text, count } = browser;
  const cmd = (name: string) => click(`[data-go-cmd="${name}"]`);
  const slot = () => evaluate<(string | null)[]>(`[localStorage.getItem("dragon-kings-table.variant.go"),
    localStorage.getItem(${JSON.stringify(goCpuStorageKey)})]`);
  const records = () => evaluate<{ id: number }[]>('window.__TAURI_INTERNALS__.invoke("list_table_records", { variant: "go" })');
  const record = (id: number) => evaluate<string>(`window.__TAURI_INTERNALS__.invoke("read_table_record", { variant: "go", id: ${id} })`);
  const result = "[data-go-analysis-result]";
  const candidate = "[data-go-candidate]";
  const recommendation = "[data-go-recommendation]";
  const trial = "[data-go-trial]";
  const variation = "[data-go-variation]:not([hidden])";
  const openVariation = "[data-go-variation-open]";
  const searchCount = () => evaluate<number>("window.goReviewSearchCount");
  const lastBudget = () => evaluate<{ difficulty?: string; visits: number }>("window.goReviewBudgets.at(-1)");
  const variationProgress = () => text("[data-go-variation-progress]");
  const chooseSeat = (seat: "manual" | "1" | "2") => evaluate(`(() => {
    const select = document.querySelector("[data-go-trial-seat]");
    select.value = ${JSON.stringify(seat)};
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  const chooseDifficulty = (difficulty: "beginner" | "standard") =>
    evaluate(`document.querySelector("[data-go-trial-difficulty]").value = ${JSON.stringify(difficulty)}`);
  const waitResult = () => wait(async () => {
    const error = await text("[data-go-analysis-output] .go-feedback");
    if (error) throw new Error(error);
    return count(result);
  }, "KataGo review result", 29_000);

  await click(".mobile-desk");
  await click('.desk-picker[open] [data-desk="go"]');
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await wait(() => count(".go-table [data-go-board]"), "go live mounted");
  await cmd("start");
  await click('[data-go-point="1"]');
  const current = await slot();
  assert.ok(current[0]);
  await click('[data-record-tool="library"]');
  await evaluate(`document.querySelector('.table-import textarea').value = '(;FF[4]GM[1]SZ[9]KM[7.5];B[dd];W[];B[ff];W[];B[])'`);
  await click('.table-import button[type="submit"]');
  await wait(() => count(".go-replay"), "go record imported");
  const archive = (await records())[0]!;
  const original = await record(archive.id);
  await evaluate(`(() => {
    window.goReviewSearchCount = 0;
    window.goReviewBudgets = [];
    const fetch = window.fetch.bind(window);
    window.fetch = async (url, init) => {
      const native = fetch(url, init);
      if (!String(url).endsWith("/go_review_search")) return native;
      window.goReviewSearchCount++;
      const { cpuDifficulty } = await new Request(url, init).json();
      const response = await native;
      if (response.headers.get("tauri-response") === "ok") {
        const body = await response.clone().json();
        window.goReviewBudgets.push({ difficulty: cpuDifficulty, visits: body.rootInfo.visits });
      }
      return response;
    };
  })()`);
  await cmd("next");
  assert.equal(await text("[data-go-progress]"), "操作 1 / 5");
  await cmd("analyze");
  await waitResult();
  assert.deepEqual(await lastBudget(), { visits: 128 });
  assert.match(await text(result) ?? "", /黑方视角.*目.*胜率.*访问/);
  assert.ok(await count(candidate));
  assert.ok(await count(recommendation));
  const searched = await searchCount();
  assert.ok(searched > 0);
  await click(openVariation);
  assert.equal(await count(variation), 1);
  assert.equal(await count("button[data-go-point]:enabled"), 0);
  assert.match(await variationProgress() ?? "", /推荐变化 · 1 \/ [1-8] · 白/);
  assert.equal(await text("[data-go-progress]"), "正谱 · 操作 1 / 5");
  await cmd("variation-prev");
  assert.match(await variationProgress() ?? "", /0 \/ [1-8] · 正谱起点/);
  await cmd("variation-next");
  assert.match(await variationProgress() ?? "", /1 \/ [1-8] · 白/);
  const length = Number((await variationProgress())?.match(/1 \/ ([1-8])/)?.[1]);
  assert.ok(length >= 1 && length <= 8);
  for (let ply = 2; ply <= length; ply++) {
    await cmd("variation-next");
    assert.ok((await variationProgress())?.includes(`· ${ply} / ${length} ·`));
  }
  assert.equal(await count('[data-go-cmd="variation-next"]:disabled'), 1);
  assert.equal(await searchCount(), searched);
  await cmd("variation-return");
  assert.equal(await count(variation), 0);
  assert.equal(await text("[data-go-progress]"), "操作 1 / 5");
  assert.equal(await count(result), 1, "return keeps the original search result");
  assert.equal(await searchCount(), searched);
  const mark = await evaluate<number>('Number(document.querySelector("[data-go-recommendation]").dataset.goPoint)');
  await click(recommendation);
  assert.match(await text(trial) ?? "", /临时试走 · 1 手/);
  assert.equal(await count(`[data-go-point="${mark}"] .go-stone`), 1);
  assert.equal(await text("[data-go-progress]"), "操作 1 / 5");
  assert.equal(await count(result), 0);
  await cmd("analyze");
  await waitResult();
  assert.equal(await count(openVariation), 0, "a manual branch has its own search results");
  await cmd("clear-trial");
  assert.equal(await count(trial), 0);
  assert.equal(await count(`[data-go-point="${mark}"] .go-stone`), 0);
  assert.equal(await text("[data-go-progress]"), "操作 1 / 5");

  await cmd("analyze");
  await cmd("next");
  assert.equal(await count(result), 0);
  assert.equal(await text("[data-go-progress]"), "操作 2 / 5");
  assert.equal(await count('[data-go-cmd="cancel-analysis"]:not([hidden])'), 0);
  await cmd("analyze"); // The IPC prefix now includes a real pass.
  await waitResult();
  const nonPassVariation = `${openVariation}:not([data-go-variation-open="pass"])`;
  await click(nonPassVariation);
  const fromPass = await searchCount();
  const previewStep = await variationProgress();
  await cmd("variation-trial");
  await chooseSeat("2");
  await cmd("variation-cancel-setup");
  assert.equal(await variationProgress(), previewStep);
  assert.equal(await count(variation), 1);
  assert.equal(await searchCount(), fromPass);
  await cmd("variation-trial");
  await chooseSeat("manual");
  await cmd("trial");
  assert.match(await text(trial) ?? "", /临时试走 · 1 手/);
  assert.equal(await count(variation), 0);
  assert.equal(await searchCount(), fromPass);
  await cmd("trial-undo");
  assert.match(await text(trial) ?? "", /临时试走 · 0 手/);
  await cmd("clear-trial");
  assert.equal(await text("[data-go-progress]"), "操作 2 / 5");
  await cmd("analyze");
  await waitResult();
  await click(nonPassVariation);
  await cmd("variation-trial");
  await chooseSeat("1");
  await chooseDifficulty("beginner");
  const beforeOpponent = await searchCount();
  await cmd("trial");
  await wait(async () => (await text(trial))?.includes("临时试走 · 2 手"), "real KataGo replies from PV", 29_000);
  assert.match(await text(trial) ?? "", /你执黑 · 本机 KataGo/);
  assert.equal(await searchCount(), beforeOpponent + 1);
  assert.deepEqual(await lastBudget(), { difficulty: "beginner", visits: 64 });
  await cmd("trial-undo");
  assert.match(await text(trial) ?? "", /临时试走 · 1 手.*电脑落子已暂停/s);
  assert.equal(await searchCount(), beforeOpponent + 1);
  await cmd("trial-undo");
  assert.match(await text(trial) ?? "", /临时试走 · 0 手/);
  assert.equal(await count('[data-go-cmd="trial-undo"]:disabled'), 1);
  await cmd("clear-trial");
  await chooseSeat("2");
  await chooseDifficulty("standard");
  await cmd("trial");
  await wait(async () => (await text(trial))?.includes("临时试走 · 1 手"), "standard KataGo replies from the recorded position", 29_000);
  assert.deepEqual(await lastBudget(), { difficulty: "standard", visits: 128 });
  await cmd("clear-trial");
  await cmd("analyze");
  await waitResult();
  await click(openVariation);
  await cmd("previous");
  assert.equal(await count(variation), 0, "moving in the record closes the old variation");
  assert.equal(await count(openVariation), 0);
  assert.equal(await text("[data-go-progress]"), "操作 1 / 5");
  await cmd("next");
  await chooseSeat("manual");
  await cmd("trial");
  await click('[data-go-point="30"]');
  assert.match(await text("[data-go-analysis-notice]") ?? "", /已有棋子/);
  await cmd("trial-pass");
  assert.equal(await count('[data-go-cmd="analyze"]:disabled'), 1);
  assert.match(await text("[data-go-analysis-notice]") ?? "", /死子确认/);
  await cmd("clear-trial");
  await cmd("last");
  assert.equal(await count('[data-go-cmd="analyze"]:disabled'), 1);
  assert.equal(await count(candidate), 0);
  assert.deepEqual(await slot(), current, "analysis and trial never write the live slots");
  assert.equal(await record(archive.id), original);

  await click('[data-record-tool="library"]');
  await wait(() => count("[data-table-open]"), "go library after analysis");
  assert.equal(await count("[data-table-open]"), 1, "analysis and trial never archive a branch");
  await click('[data-record-tool="live"]');
  assert.deepEqual(await slot(), current);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [exe, engineDir, weights] = process.argv.slice(2);
  assert(exe && engineDir && weights, "Pass the Windows app executable, the official engine directory, and weights");
  const profile = await mkdtemp(join(tmpdir(), "dkt-go-review-"));
  const destination = join(profile, "engines", "katago");
  await mkdir(destination, { recursive: true });
  await cp(resolve(engineDir), destination, { recursive: true });
  await copyFile(resolve(weights), join(destination, "model.txt.gz"));
  const port = await openPort();
  const app = spawnPreview(resolve(exe), profile, port);
  let client: Client | undefined;
  try {
    client = await connectToApp(port);
    await client.call("Network.enable");
    await client.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    assert.equal(await client.evaluate("navigator.onLine"), false);
    await client.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    await verifyGoReview(client);
    assert.ok(await client.evaluate("document.documentElement.scrollWidth <= 360"));
    await closeWindow(app);
    console.log("Native KataGo Go review: PV setup cancel, manual and computer trials, single first reply and archive isolation passed.");
  } finally {
    client?.ws.close();
    if (app.exitCode === null) app.kill();
  }
}
