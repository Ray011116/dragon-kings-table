import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "../scripts/windows-app-test";

const exe = resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const data = await mkdtemp(join(tmpdir(), "dkt-chess-pgn-copy-"));
const port = await openPort();
const app = spawnPreview(exe, data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;

try {
  browser = await connectToApp(port);
  const { click, evaluate, text } = browser;
  const action = (id: string) => click(`[data-chess-cmd="${id}"]`);
  const square = (point: string) => click(`[data-chess-square="${point}"]`);
  const slot = 'localStorage.getItem("dragon-kings-table.variant.chess")';
  const pgnText = () => evaluate<string>('document.querySelector(".ch-pgn").value');
  const feedback = () => text("[data-chess-pgn-status]");

  // Intercept both Tauri transports before clicking Copy, including WebView2's
  // native postMessage fallback, so this test cannot write the system clipboard.
  assert.equal(await evaluate(`(() => {
    const native = window.__TAURI_INTERNALS__;
    const command = "plugin:clipboard-manager|write_text";
    const address = native.convertFileSrc(command, "ipc");
    const send = window.fetch.bind(window);
    const webview = window.chrome.webview;
    const post = webview.postMessage.bind(webview);
    window.pgnClipboardWrites = [];
    const accept = payload => {
      window.pgnClipboardWrites.push(payload.text);
      return !window.denyPgnClipboard;
    };
    const copyFetch = (url, init) => {
      if (String(url) !== address) return send(url, init);
      const allowed = accept(JSON.parse(init.body));
      return Promise.resolve(new Response(JSON.stringify(allowed ? null : "Clipboard denied"), {
        headers: { "Content-Type": "application/json", "Tauri-Response": allowed ? "ok" : "error" }
      }));
    };
    const copyPost = message => {
      const request = JSON.parse(message);
      if (request.cmd !== command) return post(message);
      const allowed = accept(request.payload);
      queueMicrotask(() => native.runCallback(allowed ? request.callback : request.error, allowed ? null : "Clipboard denied"));
    };
    window.fetch = copyFetch;
    webview.postMessage = copyPost;
    return window.fetch === copyFetch && webview.postMessage === copyPost;
  })()`), true, "both clipboard IPC transports are isolated");

  await switchTable(browser, "chess");
  await click('main [data-action="navigate"][data-route="variant-play"]');
  await square("e2");
  await square("e4");
  const live = await evaluate(slot);

  await click('[data-record-tool="library"]');
  await wait(() => browser!.count(".table-import textarea"), "PGN import form");
  const fen = "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 34";
  const input = `[Event "PGN native smoke"]\n[SetUp "1"]\n[FEN "${fen}"]\n\n34... O-O *`;
  await evaluate("document.querySelector('.table-import textarea').value = " + JSON.stringify(input));
  await click(".table-import button[type=submit]");
  await action("branch");
  await square("e8");
  await square("c8");
  assert.equal(await text(".ch-variation"), "O-O-O");
  await action("pgn");
  const original = await pgnText();
  assert.ok(original.includes(fen));
  assert.ok(original.includes("O-O"));
  assert.ok(!original.includes("O-O-O"));

  await action("copy-pgn");
  await wait(async () => (await feedback()) === "已复制 PGN。", "clipboard success response");
  assert.deepEqual(await evaluate("window.pgnClipboardWrites"), [original]);
  await evaluate("window.denyPgnClipboard = true");
  await action("copy-pgn");
  await wait(async () => (await feedback())?.includes("手动复制"), "clipboard rejected response");
  assert.deepEqual(await evaluate("window.pgnClipboardWrites"), [original, original]);
  await action("select-pgn");
  assert.deepEqual(await evaluate(`(() => {
    const field = document.querySelector(".ch-pgn");
    return [field.selectionStart, field.selectionEnd, field === document.activeElement];
  })()`), [0, original.length, true]);

  await action("cancel");
  assert.equal(await text(".ch-variation"), "O-O-O");
  const trialFen = "2kr3r/8/8/8/8/8/8/R3K2R w KQ - 1 35";
  await action("fen");
  assert.equal(await evaluate('document.querySelector(".ch-fen").value'), trialFen);
  await action("copy-fen");
  await wait(async () => (await text("[data-chess-fen-status]"))?.includes("手动复制"), "FEN clipboard rejection");
  await action("select-fen");
  assert.deepEqual(await evaluate(`(() => {
    const field = document.querySelector(".ch-fen");
    return [field.selectionStart, field.selectionEnd, field === document.activeElement];
  })()`), [0, trialFen.length, true]);
  await evaluate("window.denyPgnClipboard = false");
  await action("copy-fen");
  await wait(async () => (await text("[data-chess-fen-status]")) === "已复制 FEN。", "FEN clipboard copied");
  assert.deepEqual(await evaluate("window.pgnClipboardWrites"), [original, original, trialFen, trialFen]);
  await action("cancel");
  await action("mainline");
  assert.match((await text(".ch-status"))!, /初始局面/);
  await action("fen");
  assert.equal(await evaluate('document.querySelector(".ch-fen").value'), fen);
  await action("cancel");
  await action("next");
  await action("fen");
  assert.equal(await evaluate('document.querySelector(".ch-fen").value'), "r4rk1/8/8/8/8/8/8/R3K2R w KQ - 1 35");
  await action("cancel");
  await action("pgn");
  assert.equal(await pgnText(), original);
  assert.equal(await evaluate(slot), live);
  await action("cancel");
  await closeWindow(app);
  console.log("PASS: Windows WebView2 clipboard success and rejection, manual select-all, mainline and trial FEN, unchanged PGN and live slot");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
