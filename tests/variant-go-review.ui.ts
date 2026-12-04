import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";

type Client = Awaited<ReturnType<typeof connectToApp>>;
type Browser = Pick<Client, "evaluate" | "click" | "text" | "count">;

export async function verifyGoReview(browser: Browser) {
  const { evaluate, click, text, count } = browser;
  const cmd = (name: string) => click(`[data-go-cmd="${name}"]`);
  const slot = () => evaluate<string | null>('localStorage.getItem("dragon-kings-table.variant.go")');
  const result = "[data-go-analysis-result]";
  const candidate = "[data-go-candidate]";
  const recommendation = "[data-go-recommendation]";
  const trial = "[data-go-trial]";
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
  assert.ok(current);
  await click('[data-record-tool="library"]');
  await evaluate(`document.querySelector('.table-import textarea').value = '(;FF[4]GM[1]SZ[9]KM[7.5];B[dd];W[];B[ff];W[];B[])'`);
  await click('.table-import button[type="submit"]');
  await wait(() => count(".go-replay"), "go record imported");
  await cmd("next");
  assert.equal(await text("[data-go-progress]"), "操作 1 / 5");
  await cmd("analyze");
  await waitResult();
  assert.match(await text(result) ?? "", /黑方视角.*目.*胜率.*访问/);
  assert.ok(await count(candidate));
  assert.ok(await count(recommendation));
  const mark = await evaluate<number>('Number(document.querySelector("[data-go-recommendation]").dataset.goPoint)');
  await click(recommendation);
  assert.match(await text(trial) ?? "", /临时试走 · 1 手/);
  assert.equal(await count(`[data-go-point="${mark}"] .go-stone`), 1);
  assert.equal(await text("[data-go-progress]"), "操作 1 / 5");
  assert.equal(await count(result), 0);
  await cmd("analyze");
  await waitResult();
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
  assert.equal(await slot(), current, "analysis and trial never write the live slot");

  await click('[data-record-tool="library"]');
  await wait(() => count("[data-table-open]"), "go library after analysis");
  assert.equal(await count("[data-table-open]"), 1, "analysis and trial never archive a branch");
  await click('[data-record-tool="live"]');
  assert.equal(await slot(), current);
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
    await client.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    await verifyGoReview(client);
    assert.ok(await client.evaluate("document.documentElement.scrollWidth <= 360"));
    await closeWindow(app);
    console.log("Native KataGo Go review, cancellation, trial and snapshot isolation passed.");
  } finally {
    client?.ws.close();
    if (app.exitCode === null) app.kill();
  }
}
