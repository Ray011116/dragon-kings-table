import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";
import { createGame, saveGame } from "../src/variants/go/rules";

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

  await click(".mobile-desk");
  await click('.desk-picker[open] [data-desk="go"]');
  await evaluate(`localStorage.setItem("dragon-kings-table.variant.go", ${JSON.stringify(saveGame(createGame(13)))})`);
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await wait(() => count(liveBoard), "live Go");
  await point(liveBoard, 0);
  const before = await slot();
  assert.ok(before);
  assert.equal(JSON.parse(before).size, 13);
  await tool("save");
  await wait(async () => (await text(".table-record-feedback"))?.includes("已保存"), "archived game");
  await tool("library");
  await wait(() => count("[data-table-open]"), "existing Go archive");
  const archiveId = await recordId();
  const archive = await details(archiveId);
  await tool("live");

  await command(liveBoard, "lessons");
  assert.equal(await count(liveBoard), 0);
  assert.equal(await text(`${teach} h1`), "围棋入门与局部练习");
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

  const prompt = () => text("[data-go-lesson-prompt]");
  const feedback = () => text("[data-go-lesson-feedback]");
  const stone = (i: number, color: number) =>
    count(`${teach} [data-go-point="${i}"] .go-stone.go-c${color}`);
  await command(teach, "next-lesson");
  assert.equal(await text("[data-go-lesson-title]"), "打劫与回提");
  assert.match(await prompt() ?? "", /C7.*立即回提/);
  await point(teach, 80);
  assert.equal(await count('[data-go-lesson-feedback][data-solved="false"]'), 1);
  assert.equal(await stone(80, 2), 0);
  await point(teach, 20);
  assert.match(await feedback() ?? "", /立即回提被禁止/);
  assert.equal(await stone(29, 1), 1);
  assert.equal(await stone(20, 2), 0);
  assert.match(await prompt() ?? "", /H3.*劫材/);
  await command(teach, "retry-lesson");
  assert.match(await prompt() ?? "", /C7.*立即回提/);
  assert.equal(await feedback(), "");
  await point(teach, 20);
  await point(teach, 61);
  assert.equal(await stone(61, 2), 1);
  await point(teach, 71);
  assert.equal(await stone(71, 1), 1);
  await point(teach, 20);
  assert.match(await feedback() ?? "", /回提成功/);
  assert.equal(await stone(29, 1), 0);
  assert.equal(await stone(20, 2), 1);
  assert.equal(await count('[data-go-lesson-feedback][data-solved="true"]'), 1);

  await command(teach, "next-lesson");
  assert.equal(await text("[data-go-lesson-title]"), "停着与死子确认");
  await command(teach, "pass-lesson");
  assert.match(await prompt() ?? "", /白方.*停着/);
  await point(teach, 0);
  assert.equal(await count('[data-go-lesson-feedback][data-solved="false"]'), 1);
  assert.equal(await stone(0, 2), 0);
  await command(teach, "pass-lesson");
  assert.match(await feedback() ?? "", /已进入死子确认/);
  assert.equal(await count(`${teach} [data-go-point]:disabled`), 81);
  assert.equal(await stone(40, 1), 1);
  assert.equal(await stone(30, 2), 1);
  await command(teach, "retry-lesson");
  assert.match(await prompt() ?? "", /黑方.*停着/);

  const title = () => text("[data-go-lesson-title]");
  const solved = (value: boolean) => count(`[data-go-lesson-feedback][data-solved="${value}"]`);
  await command(teach, "next-lesson");
  assert.equal(await title(), "连接斜邻的棋子");
  assert.equal(await count(`${teach} [data-go-point="30"][aria-label^="D6"]`), 1);
  await point(teach, 0);
  assert.equal(await solved(false), 1);
  assert.match(await feedback() ?? "", /没把两颗黑子接起来/);
  assert.equal(await stone(0, 1), 0);
  await command(teach, "retry-lesson");
  assert.equal(await feedback(), "");
  for (const bridge of [31, 39]) {
    await point(teach, bridge);
    assert.equal(await solved(true), 1);
    assert.equal(await stone(bridge, 1), 1);
    await command(teach, "retry-lesson");
  }

  await command(teach, "next-lesson");
  assert.equal(await title(), "切断斜邻的棋子");
  await point(teach, 0);
  assert.equal(await solved(false), 1);
  await point(teach, 31);
  assert.match(await feedback() ?? "", /切断了/);
  assert.equal(await solved(true), 1);
  assert.equal(await stone(30, 2), 1);
  assert.equal(await stone(40, 2), 1);

  await command(teach, "next-lesson");
  assert.equal(await title(), "边上做活");
  await point(teach, 1);
  assert.equal(await solved(false), 1);
  assert.match(await feedback() ?? "", /还没有两个分开的眼/);
  assert.equal(await stone(1, 1), 0);
  await command(teach, "retry-lesson");
  for (const eyeSplit of [2, 3]) {
    await point(teach, eyeSplit);
    assert.equal(await solved(true), 1);
    assert.match(await feedback() ?? "", /黑棋做活了/);
    assert.equal(await stone(eyeSplit, 1), 1);
    await command(teach, "retry-lesson");
  }

  await command(teach, "next-lesson");
  assert.equal(await title(), "提掉角上的一眼棋");
  await point(teach, 0);
  assert.equal(await solved(true), 1);
  assert.equal(await count(`${teach} .go-stone.go-c1`), 0);
  assert.equal(await stone(0, 2), 1);

  await command(teach, "next-lesson");
  assert.match(await title() ?? "", /征子/);
  await point(teach, 40);
  assert.equal(await solved(false), 1);
  assert.match(await feedback() ?? "", /先堵住下边/);
  assert.equal(await stone(40, 1), 0);
  await command(teach, "retry-lesson");
  assert.equal(await feedback(), "");
  await point(teach, 48);
  assert.equal(await count(`${teach} [data-go-point]:disabled`), 81);
  await command(teach, "show-lesson-move");
  assert.equal(await stone(40, 2), 1);
  await point(teach, 41);
  for (let i = 0; i < 13; i++) await command(teach, "show-lesson-move");
  assert.equal(await count(`${teach} .go-stone.go-c2`), 9);
  await point(teach, 80);
  assert.equal(await solved(true), 1);
  assert.equal(await count(`${teach} .go-stone.go-c2`), 0);

  await command(teach, "next-lesson");
  assert.match(await title() ?? "", /引征/);
  assert.equal(await stone(70, 2), 1);
  await point(teach, 48);
  for (let i = 0; i < 10; i++) await command(teach, "show-lesson-move");
  await point(teach, 69);
  assert.equal(await solved(true), 1);
  assert.match(await feedback() ?? "", /三口气/);
  assert.equal(await stone(39, 2), 1);
  assert.equal(await stone(69, 2), 1);
  assert.equal(await stone(70, 2), 1);

  await command(teach, "next-lesson");
  assert.match(await title() ?? "", /终局数子/);
  assert.match(await prompt() ?? "", /已连续停着/);
  await point(teach, 70);
  assert.equal(await solved(false), 1);
  assert.equal(await count(`${teach} .go-dead`), 0);
  await command(teach, "retry-lesson");
  await point(teach, 1);
  assert.equal(await count(`${teach} .go-dead`), 2);
  await command(teach, "confirm-black-lesson");
  assert.equal(await text(`${teach} .go-count caption`), "数子预览");
  await command(teach, "confirm-white-lesson");
  assert.equal(await solved(true), 1);
  assert.equal(await text(`${teach} .go-count caption`), "数子结果");
  assert.match(await text("[data-go-lesson-score]") ?? "", /白方胜 1\.75 子/);

  await command(teach, "next-lesson");
  assert.match(await title() ?? "", /先手官子/);
  await command(teach, "show-lesson-move");
  assert.equal(await stone(75, 1), 1);
  await point(teach, 8);
  assert.equal(await solved(false), 1);
  await command(teach, "retry-lesson");
  assert.equal(await stone(75, 1), 0);
  await command(teach, "show-lesson-move");
  await point(teach, 77);
  assert.equal(await stone(77, 2), 1);
  assert.equal(await solved(true), 1);
  await command(teach, "next-lesson");
  assert.match(await title() ?? "", /后手官子/);
  await point(teach, 2);
  assert.equal(await solved(false), 1);
  await point(teach, 3);
  assert.equal(await stone(3, 1), 1);
  await point(teach, 77);
  assert.equal(await stone(77, 2), 1);
  assert.equal(await solved(true), 1);

  await command(teach, "next-lesson");
  assert.match(await title() ?? "", /先占空角/);
  assert.equal(await text("[data-go-lesson-size]"), "19 路练习棋盘");
  assert.equal(await count(`${teach} .go-size-19 [data-go-point]`), 361);
  await point(teach, 180);
  assert.equal(await solved(false), 1);
  await command(teach, "retry-lesson");
  await point(teach, 319);
  assert.equal(await stone(319, 1), 1);
  assert.equal(await solved(true), 1);
  await command(teach, "next-lesson");
  assert.match(await title() ?? "", /挂角与守角/);
  await point(teach, 97);
  await command(teach, "show-lesson-move");
  assert.equal(await stone(72, 2), 1);
  await point(teach, 282);
  assert.equal(await stone(282, 1), 1);
  assert.equal(await solved(true), 1);

  await command(teach, "leave-lessons");
  assert.equal(await count(teach), 0);
  assert.equal(await slot(), before);
  assert.equal(await count(`${liveBoard} .go-size-13`), 1);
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
    console.log("Native offline Go lessons, including 19-line opening, retries, and 13-line live/archive isolation passed.");
  } finally {
    client?.ws.close();
    if (app.exitCode === null) app.kill();
  }
}
