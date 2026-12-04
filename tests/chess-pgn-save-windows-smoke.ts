import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";
import { exportRecord, importRecord } from "../src/variants/chess/record";

const exe = resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-chess-pgn-save-"));
const path = join(data, "chess.pgn");
const port = await openPort();
const app = spawnPreview(exe, data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;

try {
  browser = await connectToApp(port);
  const { call, click, count, evaluate, text } = browser;
  const action = (id: string) => click(`[data-chess-cmd="${id}"]`);
  const square = (point: string) => `[data-chess-square="${point}"]`;
  const label = (point: string) => evaluate<string>(`document.querySelector(${JSON.stringify(square(point))}).ariaLabel`);
  const liveSlot = () => evaluate<string | null>('localStorage.getItem("dragon-kings-table.variant.chess")');
  const pgnText = () => evaluate<string>('document.querySelector(".ch-pgn").value');
  const library = () => click('[data-record-tool="library"]');
  const importButton = () => click(".table-import button[type=submit]");
  const fen = "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 34";
  const input = `[Event "PGN 原生往返"]\n[Annotator "棋谱测试"]\n[SetUp "1"]\n[FEN "${fen}"]\n\n34... O-O *`;
  const raw = importRecord(input);
  const expected = exportRecord(raw);

  await switchTable(browser, "chess");
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await click(square("e2"));
  await click(square("e4"));
  const live = await liveSlot();
  assert.ok(live);

  await library();
  await wait(() => count(".table-import textarea"), "PGN import form");
  await evaluate(`document.querySelector(".table-import textarea").value = ${JSON.stringify(input)}`);
  await importButton();
  await action("branch");
  await click(square("e8"));
  await click(square("c8"));
  assert.equal(await text(".ch-variation"), "O-O-O");
  await action("pgn");
  assert.equal(await pgnText(), expected);

  // Seed the destination for this app's real Save dialog. Both its response
  // and the subsequent filesystem write take the normal native path.
  await evaluate(`(() => {
    const address = window.__TAURI_INTERNALS__.convertFileSrc("plugin:dialog|save", "ipc");
    const original = window.fetch.bind(window);
    window.pgnSaveRequests = [];
    window.fetch = async (url, options) => {
      if (String(url) !== address) return original(url, options);
      const request = JSON.parse(options.body);
      const result = { suggested: request.options.defaultPath, selected: undefined };
      request.options.defaultPath = ${JSON.stringify(path)};
      const reply = await original(url, { ...options, body: JSON.stringify(request) });
      if (reply.headers.get("tauri-response") === "ok") result.selected = await reply.clone().json();
      window.pgnSaveRequests.push(result);
      return reply;
    };
  })()`);
  console.log(`Confirm the Save dialog for test app PID ${app.pid}. Expected destination: ${path}`);
  await action("save-pgn");
  await wait(async () => (await text("[data-chess-pgn-status]")) === "已保存 PGN。", "native PGN save", 60_000);
  const requests = await evaluate<{ suggested: string; selected?: string }[]>("window.pgnSaveRequests");
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.suggested, "chess.pgn");
  const selected = requests[0]?.selected;
  assert.ok(selected, "the native picker returned a path");
  assert.equal(resolve(selected).toLowerCase(), path.toLowerCase(), "the native picker used the isolated destination");
  const contents = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path));
  assert.equal(contents, expected);
  assert.equal(importRecord(contents), raw);

  await action("cancel");
  assert.equal(await text(".ch-variation"), "O-O-O", "saving preserves the trial");
  assert.match(await label("c8"), /黑方王/);
  await action("mainline");
  assert.match((await text(".ch-status"))!, /初始局面/);
  await library();

  const fileInput = '.table-import input[type="file"]';
  await wait(() => count(fileInput), "PGN file input");
  await evaluate('document.querySelector(".table-import textarea").value = ""');
  const { root } = await call<{ root: { nodeId: number } }>("DOM.getDocument");
  const { nodeId } = await call<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector: fileInput });
  assert.ok(nodeId);
  await call("DOM.setFileInputFiles", { nodeId, files: [path] });
  await wait(() => evaluate<boolean>(`document.querySelector(".table-import textarea").value === ${JSON.stringify(contents)}`), "saved PGN read by the file importer");
  await importButton();
  await action("pgn");
  assert.equal(await pgnText(), expected, "the reopened record keeps the custom FEN and headers");
  await action("cancel");
  await action("next");
  assert.match(await label("g8"), /黑方王/);
  assert.match(await label("f8"), /黑方车/);
  assert.match(await label("c8"), /空格/);
  assert.equal(await liveSlot(), live);
  await closeWindow(app);
  console.log("PASS: native PGN picker and UTF-8 write, file reimport, original FEN and mainline, and live/trial isolation");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
