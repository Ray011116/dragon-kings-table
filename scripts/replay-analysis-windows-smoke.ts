import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { commitMove, createGame, endGame, findLegalMove, positionOf } from "../src/game";
import { exportOriginalCsa, exportOriginalKifu } from "../src/record-io";
import { Replay } from "../src/replay";
import { BLACK, WHITE } from "../src/shogi";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const androidUi = process.argv.includes("--android-ui");
const worker = process.argv.includes("--worker");
const engine = worker ? "内置引擎" : "YaneuraOu";
const dir = await mkdtemp(join(tmpdir(), "dkt-replay-analysis-"));
const port = await openPort();
const app = spawnPreview(executable, dir, port);
let client: Awaited<ReturnType<typeof connectToApp>> | undefined;

try {
  const c = client = await connectToApp(port);
  await c.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  if (androidUi) await c.call("Emulation.setDeviceMetricsOverride", { width: 430, height: 850, deviceScaleFactor: 2, mobile: true });
  await c.call("Network.enable");
  await c.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await wait(() => c.evaluate("!navigator.onLine"), "offline WebView");
  if (androidUi && worker) await c.evaluate(`{
    const fetch = window.fetch;
    window.mobileReplayIpc = [];
    window.fetch = (url, options) => {
      const command = String(url).split('/').at(-1);
      if (command === 'cpu_native_enabled' || command === 'cpu_search') window.mobileReplayIpc.push(command);
      if (command === 'cpu_native_enabled') return Promise.resolve(Response.json(false, { headers: { 'Tauri-Response': 'ok' } }));
      return fetch.call(window, url, options);
    };
  }`);
  const invoke = <T>(name: string, args: object) => c.evaluate<T>(
    `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(name)}, ${JSON.stringify(args)})`,
  );
  const button = (action: string) => `[data-action="${action}"]`;
  const action = (name: string) => c.click(button(name));
  const seek = (ply: number) => c.click(button("review-seek") + `[data-ply="${ply}"]`);
  const evaluated = (source: string) => wait(async () => (await c.text(".review-evaluation"))?.includes(source), `result from ${source}`);
  const currentPly = () => c.evaluate<number>('Number(document.querySelector(".review-moves [aria-current=step]")?.dataset.ply)');
  let match = createGame({ mode: "local", human: BLACK, level: "normal", timed: false });
  for (const notation of ["7g7f", "3c3d", "2g2f", "8c8d"]) {
    const position = positionOf(match);
    match = commitMove(match, position, findLegalMove(position, notation)!, 0)!;
  }
  const saved = endGame(match, { winner: WHITE, reason: "resign" }, 0);
  await invoke("save_game", { snapshot: JSON.stringify(saved), expectedRevision: -1 });
  await c.click('nav [data-route="history"]');
  await action("open-record");
  await seek(1);
  assert.equal(await c.count(button("review-game-start")), androidUi ? 0 : 1);
  await action("review-analyze");
  await evaluated(engine);
  const count = await c.count(button("review-candidate"));
  assert.equal(count, worker || androidUi ? 1 : 3);
  assert.match((await c.text(".review-evaluation"))!, /先手视角/);
  const screenshot = await c.call<{ data: string }>("Page.captureScreenshot", { format: "png" });
  await writeFile(join(dir, "analysis.png"), Buffer.from(screenshot.data, "base64"));
  await c.click(button("review-candidate") + '[data-candidate="0"]');
  assert.equal(await currentPly(), 2);
  if (!worker && !androidUi) {
    await action("review-next");
    assert.equal(await currentPly(), 3);
  }
  await evaluated(engine);
  assert.equal(await c.count(button("review-line")), 2);
  if (androidUi) {
    if (await c.count(button("review-last") + ":enabled")) await action("review-last");
    const last = await currentPly();
    await action("review-undo");
    assert.equal(await currentPly(), last - 1);
    assert.equal(await c.count(button("review-seek") + `[data-ply="${last}"]`), 0);
  }
  await c.click(button("review-line") + '[data-variation=""]');
  assert.equal(await currentPly(), 1);
  await action("review-analyze");
  assert.equal(await c.count(".review-analysis"), 0);
  assert.deepEqual(JSON.parse(await invoke<string>("read_finished_game", { id: saved.id })), saved);

  if (androidUi && worker) {
    await c.evaluate(`{
      window.RealReviewWorker = window.Worker;
      window.reviewWorkers = [];
      window.Worker = class extends EventTarget {
        postMessage(message) { window.reviewWorkers.push({ worker: this, message, stopped: false }); }
        terminate() { window.reviewWorkers.find(item => item.worker === this).stopped = true; }
      };
      window.reviewReply = (index, usi, value) => window.reviewWorkers[index].worker.dispatchEvent(new MessageEvent('message', {
        data: { value: { usi, evaluation: { kind: 'cp', value } } }
      }));
    }`);
    const workerAt = (i: number) => wait(() => c.evaluate<{ stopped: boolean; message: { budget: number } }>(
      `window.reviewWorkers[${i}]`), `Worker #${i}`);
    await seek(0);
    await action("review-analyze");
    assert.equal((await workerAt(0)).message.budget, 280);
    await action("review-try"); // Same board object, different line.
    await workerAt(1);
    assert((await workerAt(0)).stopped);
    await c.evaluate("window.reviewReply(1, '7g7f', 222); window.reviewReply(0, '7g7f', 9876)");
    await wait(async () => (await c.text(".review-evaluation"))?.includes("+222"), "current branch score");
    await action("review-candidate");
    await workerAt(2);
    await action("review-undo");
    await workerAt(3);
    assert((await workerAt(2)).stopped);
    await c.evaluate("window.dispatchEvent(new Event('pagehide'))");
    assert((await workerAt(3)).stopped);
    await c.evaluate("window.reviewReply(3, '7g7f', 9876); window.dispatchEvent(new Event('pageshow'))");
    await workerAt(4);
    assert.equal(await c.count(".review-evaluation"), 0);
    await action("review-back");
    assert((await workerAt(4)).stopped);
    await c.evaluate("window.reviewReply(4, '7g7f', 9876); window.Worker = window.RealReviewWorker");
    assert.equal(await c.count(".review-analysis"), 0);
    assert.deepEqual(await c.evaluate("window.mobileReplayIpc"), ["cpu_native_enabled"]);
  } else {
    await c.evaluate(`{
    const fetch = window.fetch;
    window.restoreReplayFetch = () => { window.fetch = fetch; };
    window.replayRequests = [];
    window.fetch = function(url, options) {
      const command = String(url).split('/').at(-1);
      if (command === 'cpu_cancel') window.replayRequests.push({ kind: 'cancel', id: JSON.parse(options.body).request });
      if (command !== 'cpu_search') return fetch.call(this, url, options);
      const args = JSON.parse(options.body);
      if (args.level !== ${JSON.stringify(androidUi ? "analysis" : "review")}) return fetch.call(this, url, options);
      const ply = args.moves.length;
      const move = ['7g7f', '3c3d', '2g2f'][ply];
      const cp = [9876, 5555, 222][ply];
      window.replayRequests.push({ kind: 'search', ply, id: args.request, budget: args.budgetMs });
      return new Promise(resolve => setTimeout(() => {
        window.replayRequests.push({ kind: 'result', ply, id: args.request });
        resolve(Response.json(['info depth 10 score cp ' + cp + ' pv ' + move, 'bestmove ' + move],
          { headers: { 'Tauri-Response': 'ok' } }));
      }, ply === 2 ? 40 : 600));
    };
    }`);
    const requests = () => c.evaluate<{ kind: string; id: number; ply?: number; budget?: number }[]>("window.replayRequests");
    const requested = (ply: number) => wait(async () => (await requests()).find(item => item.kind === "search" && item.ply === ply), `search ply ${ply}`);
    await seek(0);
    await action("review-analyze");
    const first = await requested(0);
    assert.equal(first.budget, androidUi ? 280 : 850);
    await c.evaluate(`document.querySelector('[data-action="review-seek"][data-ply="1"]').click();
      document.querySelector('[data-action="review-seek"][data-ply="2"]').click();`);
    await wait(async () => (await c.text(".review-evaluation"))?.includes("+222"), "new move's score arrives first");
    assert.equal(await currentPly(), 2);
    await wait(async () => (await requests()).some(item => item.kind === "result" && item.ply === 0), "old request returns late");
    assert.match((await c.text(".review-evaluation"))!, /\+222/);
    assert((await requests()).some(item => item.kind === "cancel" && item.id === first.id));
    assert(!(await requests()).some(item => item.kind === "search" && item.ply === 1));
    await seek(1);
    await requested(1);
    await action("review-analyze");
    await wait(async () => (await requests()).some(item => item.kind === "result" && item.ply === 1), "stopped request returns late");
    assert.equal(await c.count(".review-analysis"), 0);
    await action("review-analyze");
    const beforeBack = await wait(async () => (await requests()).filter(item => item.kind === "search" && item.ply === 1).at(1), "restart search");
    await action("review-back");
    await wait(async () => (await requests()).some(item => item.kind === "cancel" && item.id === beforeBack.id), "return cancels analysis");
    await delay(625);
    assert.equal(await c.count(".review-analysis"), 0);
    await c.evaluate("window.restoreReplayFetch()");
  }

  for (const text of [exportOriginalKifu(new Replay(saved)), exportOriginalCsa(new Replay(saved))]) {
    await action("kifu-paste");
    await c.evaluate(`(() => { const field = document.querySelector('#kifu-paste-form textarea');
      field.value = ${JSON.stringify(text)}; field.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#kifu-paste-form').requestSubmit(); })()`);
    await action("review-analyze");
    await evaluated(engine);
    assert.equal(await currentPly(), 0);
    await action("review-back");
  }

  await closeWindow(app);
  console.log(JSON.stringify({ androidUi, engine, candidates: count, candidateBranch: true, staleResultDiscarded: true,
    stopsOnReturn: true, importedKifAndCsa: true, screenshot: join(dir, "analysis.png") }));
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
