import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";

type Client = Awaited<ReturnType<typeof connectToApp>>;
type Browser = Pick<Client, "evaluate" | "click" | "text" | "count">;

export async function verifyGoReplay(browser: Browser) {
  const { evaluate, click, text, count } = browser;
  const go = (cmd: string) => click(`[data-go-cmd="${cmd}"]`);
  const point = (index: number) => click(`[data-go-point="${index}"]`);
  const tool = (cmd: string) => click(`[data-record-tool="${cmd}"]`);
  const slot = () => evaluate<string | null>('localStorage.getItem("dragon-kings-table.variant.go")');
  const change = async (selector: string, value: string, event: string) => {
    await evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      input.value = ${JSON.stringify(value)};
      input.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true }));
    })()`);
  };

  await click("main .card[data-route=go]");
  await wait(() => count("[data-table-root][data-ready]"), "go mounted");
  await change("[data-go-size]", "19", "change");
  await go("start");
  await point(0);
  await point(360);
  await go("pass");
  await go("pass");
  await point(360);
  await go("agree-1");
  await go("agree-2");
  const winner = await text(".go-status h2");
  assert.equal(winner, "黑方胜 176.75 子");
  await tool("library");
  await wait(() => count("[data-table-open]"), "automatically archived Go result");
  assert.match(await text("[data-record-list]") ?? "", /黑方胜 176\.75 子/);
  await tool("live");

  await go("new");
  await change("dialog [data-go-size]", "13", "change");
  await go("accept-new");
  await point(84);
  const current = await slot();
  assert.ok(current);
  assert.equal(JSON.parse(current).size, 13);

  await tool("library");
  await click("[data-table-open]");
  await wait(() => count(".go-replay"), "read-only Go replay");
  assert.equal(await text(".go-status h2"), "空枰开局");
  assert.equal(await count("[data-go-point]:disabled"), 361);
  assert.equal(await count(".go-stone"), 0);
  await go("next");
  assert.equal(await count(".go-stone"), 1);
  await change(".go-timeline input", "6", "input");
  assert.equal(await text(".go-status h2"), "黑方确认死子");
  assert.match(await text(".go-status") ?? "", /黑方已确认 · 白方待确认/);
  assert.equal(await count(".go-dead"), 1);
  await go("previous");
  assert.match(await text(".go-status") ?? "", /黑方待确认 · 白方待确认/);
  await go("last");
  assert.match(await text(".go-status") ?? "", /黑方胜 176\.75 子/);
  assert.equal(await text(".go-count caption"), "数子结果");
  await go("first");
  assert.equal(await count(".go-stone"), 0);
  assert.equal(await slot(), current);

  await tool("library");
  await change(".table-import textarea", "(;FF[4]SZ[9]RU[Japanese];B[aa])", "input");
  await click(".table-import button");
  await wait(async () => (await text(".table-import [role=status]"))?.includes("RU"), "SGF rejection");
  await change(".table-import textarea", "(;FF[4]GM[1]SZ[9]KM[7.5];B[aa];W[ii];B[];W[tt])", "input");
  await click(".table-import button");
  await wait(() => count(".go-replay"), "SGF replay imported");
  await go("last");
  assert.match(await text(".go-status") ?? "", /白方停着.*待确认死子/s);
  assert.equal(await count("[data-go-point]:disabled"), 81);
  assert.equal(await slot(), current);
  await tool("live");
  assert.equal(await count("[data-go-point]"), 169);
  assert.equal(await text(".go-status h2"), "白方落子");
  assert.equal(await slot(), current);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const exe = process.argv[2];
  assert(exe, "Pass the path to the current Windows executable");
  const profile = await mkdtemp(join(tmpdir(), "dkt-go-replay-"));
  const port = await openPort();
  const app = spawnPreview(resolve(exe), profile, port);
  let client: Client | undefined;
  try {
    client = await connectToApp(port);
    await client.call("Emulation.setDeviceMetricsOverride", {
      width: 360, height: 780, deviceScaleFactor: 1, mobile: true,
    });
    await verifyGoReplay(client);
    assert.ok(await client.evaluate("document.documentElement.scrollWidth <= 360"));
    await closeWindow(app);
    console.log("Go replay, SGF and live snapshot isolation passed");
  } finally {
    client?.ws.close();
    if (app.exitCode === null) app.kill();
  }
}
