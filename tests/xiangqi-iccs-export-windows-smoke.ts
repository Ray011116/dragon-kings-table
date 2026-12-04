import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";
import { iccsPoint, importRecord, replayRecord } from "../src/variants/xiangqi/record";

const exe = resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-xiangqi-iccs-export-"));
const output = join(data, "export");
await mkdir(output);
const port = await openPort();
const app = spawnPreview(exe, data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;

try {
  browser = await connectToApp(port);
  const { call, click, count, evaluate, text } = browser;
  const raw = "b2b9 a9b9";
  const liveSlot = () => evaluate<string | null>('localStorage.getItem("dragon-kings-table.variant.xiangqi")');
  const point = (root: string, square: string) => click(`${root} [data-xq-point="${iccsPoint(square)}"]`);
  const piece = (square: string) => text(`.xq-replay [data-xq-point="${iccsPoint(square)}"]`);

  await switchTable(browser, "xiangqi");
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await point(".xq-table", "b2");
  await point(".xq-table", "e2");
  const live = await liveSlot();
  assert.equal(live, importRecord("b2e2"));
  await call("Network.enable");
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  assert.equal(await evaluate("navigator.onLine"), false);
  await call("Emulation.setDeviceMetricsOverride", { width: 320, height: 850, deviceScaleFactor: 1, mobile: true });
  await wait(() => evaluate("innerWidth === 320"), "320px viewport");

  const library = () => click('[data-record-tool="library"]');
  const importButton = () => click(".table-import button[type=submit]");
  const importFile = async (name: string, expected: string) => {
    await wait(() => count(".table-import input[type=file]"), "ICCS file input");
    const { root } = await call<{root: {nodeId: number}}>("DOM.getDocument");
    const { nodeId } = await call<{nodeId: number}>("DOM.querySelector", {
      nodeId: root.nodeId, selector: ".table-import input[type=file]",
    });
    assert.ok(nodeId);
    await call("DOM.setFileInputFiles", { nodeId, files: [join(data, name)] });
    await wait(() => evaluate(`document.querySelector(".table-import textarea").value === ${JSON.stringify(expected)}`), "read " + name);
  };
  await library();
  await wait(() => count(".table-import textarea"), "ICCS import form");
  await evaluate(`document.querySelector(".table-import textarea").value = "1. B2-B9 A9-B9 ; 两次吃子\\n\\n2. j0i0"`);
  await importButton();
  await wait(async () => (await text(".table-import [role=status]")).includes("第 3 手的坐标格式无效"), "invalid ICCS ply number");
  const numbered = "1. B2-B9 ; 红炮吃马\n\n1... A9-B9\n";
  const fixtures = join(data, "fixtures");
  await mkdir(fixtures);
  await writeFile(join(fixtures, "numbered.iccs"), numbered, "utf8");
  await importFile(join("fixtures", "numbered.iccs"), numbered);
  await importButton();
  await click('[data-xq-ply="1"]');
  await click("[data-xq-branch]");
  await point(".xq-replay", "b7");
  await point(".xq-replay", "e7");
  assert.equal(await piece("e7"), "砲");
  await click(".xq-iccs-export summary");
  assert.equal(await evaluate('document.querySelector("[data-xq-iccs-text]").value'), raw);
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);

  // Keep the native picker and write, but seed the temporary destination so
  // accepting the dialog needs no clipboard or input in another application.
  const nativePaths = await evaluate<string[]>(`(() => {
    const directory = ${JSON.stringify(output)};
    const original = window.fetch.bind(window);
    window.iccsNativePaths = [];
    window.fetch = async (url, options) => {
      if (decodeURIComponent(String(url).split("/").at(-1)) !== "plugin:dialog|save") return original(url, options);
      const request = JSON.parse(options.body);
      if (/^xiangqi[.](?:iccs|txt)$/.test(request.options.defaultPath)) {
        request.options.defaultPath = directory + String.fromCharCode(92) + request.options.defaultPath;
      }
      const reply = await original(url, { ...options, body: JSON.stringify(request) });
      if (reply.headers.get("tauri-response") === "ok") window.iccsNativePaths.push(await reply.clone().json());
      return reply;
    };
    return window.iccsNativePaths;
  })()`);
  assert.deepEqual(nativePaths, []);
  for (const extension of ["iccs", "txt"]) {
    const path = join(output, "xiangqi." + extension);
    console.log(`In the upcoming .${extension} dialog, save to: ${path}`);
    await click(`[data-xq-iccs-save="${extension}"]`);
    await wait(async () => (await text("[data-xq-iccs-status]")) === "已保存 ICCS 正谱。", extension + " native save", 120_000);
    const savedPath = await evaluate<string>('window.iccsNativePaths.at(-1)');
    assert.equal(savedPath?.toLowerCase(), path.toLowerCase(), "the native dialog returned the isolated path");
    const contents = await readFile(path, "utf8");
    assert.equal(contents, raw);
    assert.deepEqual(replayRecord(importRecord(contents)), replayRecord(importRecord(raw)));
    assert.equal(await piece("e7"), "砲", "saving does not alter the trial");
  }

  await library();
  await importFile(join("export", "xiangqi.iccs"), raw);
  await importButton();
  await wait(() => count(".xq-replay"), "reimported replay");
  assert.equal(await piece("b9"), "马");
  await click('[data-xq-seek="next"]');
  assert.equal(await piece("b9"), "炮");
  await click('[data-xq-seek="next"]');
  assert.equal(await piece("b9"), "车");
  assert.equal(await piece("e7"), "");
  assert.equal(await liveSlot(), live);
  await closeWindow(app);
  console.log("PASS: offline 320px numbered ICCS import, ply error, native .iccs/.txt saves, file reimport and unchanged live/trial state");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
