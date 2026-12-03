import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findLegalMove } from "../src/game";
import { legalMoves, moveLabel, readPosition, type Move } from "../src/shogi";
import { endgames } from "../src/training-content";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const path = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const worker = process.argv.includes("--worker");
const data = await mkdtemp(join(tmpdir(), "dkt-endgame-hint-"));
const port = await openPort();
const app = spawnPreview(path, data, port);
let client: Awaited<ReturnType<typeof connectToApp>> | undefined;

try {
  const c = client = await connectToApp(port);
  await c.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  await c.call("Network.enable");
  await c.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await wait(() => c.evaluate("!navigator.onLine"), "offline WebView2");
  const button = (name: string) => `[data-action="${name}"]`;
  const hint = "training-endgame-hint";
  const click = (name: string) => c.click(button(name));
  const status = (text: string) => wait(async () => (await c.text(".training-detail [role=status]"))?.includes(text), text);
  const plies = (count: number) => wait(async () => (await c.text(".training-detail h2"))?.endsWith(`${count} 手`), `${count} plies`);
  const archive = () => c.evaluate<string>('window.__TAURI_INTERNALS__.invoke("export_archive")').then(raw => JSON.parse(raw));
  const marks = ".square.hint, .hand-piece.hint";
  const board = () => c.evaluate<string[]>(`Array.from(document.querySelectorAll(".square, .hand-piece"), element => element.getAttribute("aria-label"))`);
  const select = (id: string) => c.click(button("training-open") + `[data-id="${id}"]`);
  const square = (index: number) => button("square") + `[data-index="${index}"]`;
  const source = (move: Move) => typeof move.from === "string"
    ? button("hand") + `[data-side="${move.color}"][data-type="${move.from}"]` : square(move.from.index);
  const play = async (move: Move) => {
    await c.click(source(move));
    await c.click(square(move.to.index));
    if (await c.count("dialog[open]")) await click(move.promote ? "promote" : "keep");
  };
  const original = await archive();
  await c.click('nav [data-route="endgame"]');
  const verifySuggestion = async (item: typeof endgames[number]) => {
    await select(item.id);
    const before = await board();
    await click(hint);
    await status(worker ? "内置引擎" : "YaneuraOu");
    const message = (await c.text(".training-detail [role=status]"))!;
    assert.match(message, /建议走法/);
    assert.doesNotMatch(message, /将死/);
    const legal = await Promise.all([...legalMoves(readPosition(item.initial))]
      .filter(move => message.includes("建议走法 " + moveLabel(move) + "（"))
      .map(async move => await c.count(source(move) + ".hint") && await c.count(square(move.to.index) + ".hint")));
    assert(legal.some(Boolean), "the named move and both marks identify a legal player move");
    assert.deepEqual(await board(), before);
    await plies(0);
    assert.deepEqual(await archive(), original);
  };
  await verifySuggestion(endgames[2]!); // White must escape check.
  await click("training-retry");
  assert.equal(await c.count(marks), 0);
  await click("training-back");
  await verifySuggestion(endgames[1]!);
  await c.evaluate(`(() => {
    window.cpuHintLocked = false;
    new MutationObserver(() => {
      if (document.querySelector(".training-detail [role=status]")?.textContent.includes("CPU 思考中") &&
          document.querySelector('[data-action="training-endgame-hint"]:disabled') &&
          !document.querySelector(".square.hint, .hand-piece.hint")) window.cpuHintLocked = true;
    }).observe(document.querySelector("#app"), { childList: true, subtree: true });
  })()`);
  const move = findLegalMove(readPosition(endgames[1]!.initial), "R*6b")!;
  await play(move);
  await plies(2);
  assert(await c.evaluate("window.cpuHintLocked"));
  assert.equal(await c.count(marks), 0);
  assert.equal(await c.count(button(hint) + ":enabled"), 1);
  await click("training-back");
  assert.equal(await c.count(marks), 0);
  assert.deepEqual(await archive(), original);

  if (!worker) {
    const item = endgames[1]!;
    await select(item.id);
    await c.evaluate(`(() => {
      const originalFetch = window.fetch;
      const OriginalWorker = window.Worker;
      window.hintTest = { requests: [], cancels: [], replies: [] };
      window.hintFailure = enabled => {
        window.Worker = enabled ? class { constructor() { throw new Error("worker unavailable"); } } : OriginalWorker;
        window.hintTest.fail = enabled;
      };
      window.fetch = function(url, options) {
        const command = String(url).split("/").at(-1);
        if (command === "cpu_cancel") window.hintTest.cancels.push(JSON.parse(options.body).request);
        if (command !== "cpu_search") return originalFetch.call(this, url, options);
        const args = JSON.parse(options.body);
        if (args.level !== "analysis") return originalFetch.call(this, url, options);
        window.hintTest.requests.push(args.request);
        const result = lines => Response.json(lines, { headers: { "Tauri-Response": "ok" } });
        if (window.hintTest.fail) return Promise.resolve(result(["bestmove resign"]));
        return new Promise(resolve => window.hintTest.replies.push(() => resolve(result([
          "info depth 9 score cp 123 pv R*6b", "bestmove R*6b",
        ]))));
      };
    })()`);
    const interruptions = ["training-endgame-hint-cancel", "training-retry", "training-back", "window-blur"];
    for (const [index, action] of interruptions.entries()) {
      await click(hint);
      const request = await wait(() => c.evaluate<number>(`window.hintTest.requests[${index}]`), "hint request in flight");
      await status("正在分析下一手");
      if (action === "window-blur") {
        await c.evaluate('window.dispatchEvent(new Event("blur"))');
        await status("提示已暂停，可以重试");
      } else await click(action);
      await wait(() => c.evaluate(`window.hintTest.cancels.includes(${request})`), "CPU cancellation command");
      await c.evaluate(`window.hintTest.replies[${index}]()`);
      if (action === "training-back") await select(item.id);
      await plies(0);
      assert.equal(await c.count(marks), 0);
      assert.equal(await c.count(button(hint) + ":enabled"), 1);
    }
    await c.evaluate("window.hintFailure(true)");
    await click(hint);
    await status("暂时无法提供下一手提示，可以重试");
    assert.equal(await c.count(marks), 0);
    await c.evaluate("window.hintFailure(false)");
    await click(hint);
    await wait(() => c.evaluate(`window.hintTest.replies.length === ${interruptions.length + 1}`), "retry after unavailable engines");
    await c.evaluate(`window.hintTest.replies[${interruptions.length}]()`);
    await status("建议走法");
    assert.equal(await c.count(source(move) + ".hint"), 1);
    await plies(0);
    assert.deepEqual(await archive(), original);
  }
  await closeWindow(app);
  console.log(JSON.stringify({ engine: worker ? "built-in worker" : "real YaneuraOu", offline: true,
    legalWhiteAndBlackSuggestions: true, noMovesOrScoresFromHint: true, simulatedCancelRestartBackAndFailure: !worker }));
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
