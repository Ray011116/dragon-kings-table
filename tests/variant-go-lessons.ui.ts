import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";

type Client = Awaited<ReturnType<typeof connectToApp>>;
type Browser = Pick<Client, "evaluate" | "click" | "text" | "count">;

export async function verifyGoLessons(browser: Browser) {
  const { evaluate, click, text, count } = browser;
  const liveBoard = ".go-table:not(.go-lessons):not([hidden])";
  const teach = ".go-lessons";
  const command = (scope: string, id: string) => click(`${scope} [data-go-cmd="${id}"]`);
  const point = (scope: string, i: number) => click(`${scope} [data-go-point="${i}"]`);
  const tool = (id: string) => click(`[data-record-tool="${id}"]`);
  const slot = () => evaluate<string | null>('localStorage.getItem("dragon-kings-table.variant.go")');
  const details = (id: number) => evaluate<string>(
    `window.__TAURI_INTERNALS__.invoke("read_table_record", {variant:"go",id:${id}})`);
  const recordId = () => evaluate<number>("Number(document.querySelector('[data-table-open]').dataset.tableOpen)");

  await click("main .card[data-route=go]");
  await wait(() => count(liveBoard), "live Go");
  await command(liveBoard, "start");
  await point(liveBoard, 0);
  const before = await slot();
  assert.ok(before);
  await tool("save");
  await wait(async () => (await text(".table-record-feedback"))?.includes("已保存"), "archived game");
  await tool("library");
  await wait(() => count("[data-table-open]"), "existing Go archive");
  const archiveId = await recordId();
  const archive = await details(archiveId);
  await tool("live");

  await command(liveBoard, "lessons");
  assert.equal(await count(liveBoard), 0);
  assert.equal(await count(`${teach} [data-go-point]`), 81);
  await point(teach, 48);
  assert.equal(await count('[data-go-lesson-feedback][data-solved="false"]'), 1);
  await command(teach, "retry-lesson");
  assert.equal(await text("[data-go-lesson-feedback]"), "");
  await evaluate(`(() => {
    const start = document.querySelector('.go-lessons [data-go-point][tabindex="0"]');
    start.focus();
    start.dispatchEvent(new KeyboardEvent("keydown", {key:"ArrowDown", bubbles:true}));
  })()`);
  assert.equal(await evaluate("document.activeElement.dataset.goPoint"), "49");
  await point(teach, 49);
  assert.equal(await count('[data-go-lesson-feedback][data-solved="true"]'), 1);
  await command(teach, "next-lesson");
  await point(teach, 50);
  assert.equal(await count(`${teach} .go-stone.go-c2`), 0);
  await command(teach, "retry-lesson");
  assert.equal(await count(`${teach} .go-stone.go-c2`), 2);
  await command(teach, "next-lesson");
  await point(teach, 31);
  assert.match(await text("[data-go-lesson-feedback]") ?? "", /两个真眼/);
  await command(teach, "next-lesson");
  await point(teach, 0);
  assert.match(await text("[data-go-lesson-feedback]") ?? "", /假眼/);

  await command(teach, "leave-lessons");
  assert.equal(await count(teach), 0);
  assert.equal(await slot(), before);
  assert.match(await text(`${liveBoard} .go-status h2`) ?? "", /白方落子/);
  await tool("library");
  await wait(() => count("[data-table-open]"), "Go archive after lesson");
  assert.equal(await count("[data-table-open]"), 1);
  assert.equal(await details(archiveId), archive);
  await tool("live");
  await point(liveBoard, 1);
  assert.notEqual(await slot(), before, "live game accepts the next move");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert(process.argv[2], "Pass the Windows application executable.");
  const profile = await mkdtemp(join(tmpdir(), "dkt-go-lessons-"));
  const port = await openPort();
  const app = spawnPreview(resolve(process.argv[2]), profile, port);
  let client: Client | undefined;
  try {
    client = await connectToApp(port);
    await client.call("Network.enable");
    await client.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await client.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    assert.equal(await client.evaluate("navigator.onLine"), false);
    await verifyGoLessons(client);
    assert.ok(await client.evaluate("document.documentElement.scrollWidth <= 360"));
    await closeWindow(app);
    console.log("Native offline Go lessons and live/archive isolation passed.");
  } finally {
    client?.ws.close();
    if (app.exitCode === null) app.kill();
  }
}
