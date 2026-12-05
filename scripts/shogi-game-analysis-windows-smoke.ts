import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { commitMove, createGame, endGame, findLegalMove, positionOf } from "../src/game";
import { exportOriginalCsa, exportOriginalKifu } from "../src/record-io";
import { Replay } from "../src/replay";
import { BLACK, WHITE } from "../src/shogi";
import { engineFixtures } from "./shogi-engine-fixtures";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

function fixture(moves: string[], initial?: string) {
  let game = createGame({ mode: "local", timed: false, human: BLACK, level: "normal" }, initial);
  for (const usi of moves) {
    const position = positionOf(game);
    game = commitMove(game, position, findLegalMove(position, usi)!, 0)!;
  }
  return endGame(game, { winner: WHITE, reason: "resign" }, 0);
}

const path = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const worker = process.argv[3] === "--worker";
const data = await mkdtemp(join(tmpdir(), "dkt-shogi-game-analysis-"));
const port = await openPort();
const app = spawnPreview(path, data, port);
let client: Awaited<ReturnType<typeof connectToApp>> | undefined;

try {
  const c = client = await connectToApp(port);
  await c.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  const button = (action: string) => `[data-action="${action}"]`;
  const click = (action: string) => c.click(button(action));
  const status = (value: string) => wait(() => c.count(`.review-game[data-status="${value}"]`), "analysis " + value, 30_000);
  const currentPly = () => c.evaluate<number>('Number(document.querySelector(".review-moves [aria-current=step]")?.dataset.ply)');
  const invoke = <T>(name: string, args: object) => c.evaluate<T>(
    `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(name)}, ${JSON.stringify(args)})`,
  );
  const paste = async (notation: string) => {
    await click("kifu-paste");
    await c.evaluate(`(() => {
      const form = document.querySelector("#kifu-paste-form");
      const field = form.querySelector("textarea");
      field.value = ${JSON.stringify(notation)};
      field.dispatchEvent(new Event("input", { bubbles: true }));
      form.requestSubmit();
    })()`);
  };

  const original = fixture(["7g7f", "3c3d", "8h2b+", "3a2b", "1i1h", "8c8d"]);
  await invoke("save_game", { snapshot: JSON.stringify(original), expectedRevision: -1 });
  await c.click('nav [data-route="history"]');
  await click("open-record");
  await click("review-last");
  await click("review-try");
  assert.equal(await currentPly(), 6);
  await click("review-game-start");
  await status("running");
  assert.equal(await c.count(button("review-analyze") + ":disabled"), 1);
  await wait(() => c.count(button("review-game-jump")), "at least one move has been scored");
  await click("review-game-cancel");
  await status("paused");
  const savedRows = await c.count(button("review-game-jump"));
  assert(savedRows > 0 && savedRows < 6);
  await delay(900);
  assert.equal(await c.count(button("review-game-jump")), savedRows);
  await click("review-back");
  await c.click(button("open-record") + `[data-id="${original.id}"]`);
  await status("paused");
  assert.equal(await c.count(button("review-game-jump")), savedRows);
  await click("review-last");
  await click("review-game-start");
  await status("complete");
  assert.equal(await currentPly(), 6);
  assert.equal(await c.count(button("review-game-jump")), 6);
  const rows = (await c.text(".review-game-rows"))!;
  assert.match(rows, /实走.*首选/s);
  assert.match(rows, worker ? /内置引擎/ : /YaneuraOu/);
  assert.match(rows, /分差 [+-]?\d+/);
  assert(await c.count(`.review-score-chart[data-score-source="${worker ? "worker" : "native"}"] [data-score-ply]`));
  await c.evaluate('document.querySelector(".review-game").scrollIntoView({ block: "center" })');
  const screenshot = await c.call<{ data: string }>("Page.captureScreenshot", { format: "png" });
  await writeFile(join(data, "game-analysis.png"), Buffer.from(screenshot.data, "base64"));
  await c.click(button("review-game-jump") + '[data-ply="3"]');
  assert.equal(await currentPly(), 2);
  assert.equal(await c.count(button("review-line") + '[data-variation=""][aria-pressed="true"]'), 1);
  assert.deepEqual(JSON.parse(await invoke<string>("read_finished_game", { id: original.id })), original);
  await click("review-back");
  await c.click(button("open-record") + `[data-id="${original.id}"]`);
  await status("complete");
  assert.equal(await c.text(".review-game-rows"), rows);
  await click("review-back");

  const mate = fixture(["R*5b"], engineFixtures[3]!.sfen);
  await paste(exportOriginalKifu(new Replay(mate)));
  await status("idle");
  await click("review-game-start");
  await status("complete");
  const mateRow = (await c.text(".review-game-rows"))!;
  assert.match(mateRow, /将杀比较/);
  assert.match(mateRow, /先手可在 1 手内将死/);
  if (!worker) assert.match(mateRow, /先手可在 3 手内将死.*走后估算/s);
  await click("review-back");

  if (!worker) {
    await c.evaluate(`(() => {
      const originalFetch = window.fetch;
      window.reviewTraffic = { requests: [], cancellations: [], late: false };
      window.fetch = function(url, options) {
        const command = String(url).split("/").at(-1);
        if (command === "cpu_cancel") window.reviewTraffic.cancellations.push(JSON.parse(options.body).request);
        if (command !== "cpu_search") return originalFetch.call(this, url, options);
        const args = JSON.parse(options.body);
        if (args.level !== "review") return originalFetch.call(this, url, options);
        const ply = args.moves.length;
        const prior = window.reviewTraffic.requests.some(item => item.ply === ply);
        window.reviewTraffic.requests.push({ ply, request: args.request });
        const result = (score, usi, alt) => Response.json([
          "info depth 8 multipv 1 score cp " + score + " pv " + usi, ...(alt ? [alt] : []), "bestmove " + usi,
        ], { headers: { "Tauri-Response": "ok" } });
        if (ply === 0) return Promise.resolve(result(400, "2g2f", "info depth 8 multipv 2 score cp 90 pv 7g7f"));
        if (prior) return Promise.resolve(result(230, "8c8d", "info depth 8 multipv 2 score cp 45 pv 3c3d"));
        return new Promise(resolve => setTimeout(() => {
          window.reviewTraffic.late = true;
          resolve(result(9876, "3c3d"));
        }, 1200));
      };
    })()`);
    await paste(exportOriginalCsa(new Replay(fixture(["7g7f", "3c3d"]))));
    await click("review-game-start");
    const secondRequest = await wait(() => c.evaluate<number>("window.reviewTraffic.requests.find(item => item.ply === 1)?.request"),
      "second request is active");
    await click("review-game-cancel");
    await status("paused");
    assert.equal(await c.count(button("review-game-jump")), 1);
    await click("review-game-start");
    await status("complete");
    await wait(() => c.evaluate("window.reviewTraffic.late"), "old result arrives after resume");
    assert(await c.evaluate(`window.reviewTraffic.cancellations.includes(${secondRequest})`));
    assert.match((await c.text(".review-game-rows"))!, /\+45 cp/);
    assert.doesNotMatch((await c.text(".review-game-rows"))!, /9876/);
    await click("review-last");
    await click("review-game-turning");
    assert.equal(await currentPly(), 0);
    await click("review-last");
    const practice = () => c.click(button("review-game-practice") + '[data-ply="2"]');
    await practice();
    await click("cancel-choice");
    assert.equal(await currentPly(), 2);
    await practice();
    await c.click('#review-practice-form [type="submit"]');
    assert.equal(await currentPly(), 1);
    assert.equal(await c.count(".trial-note"), 1);
    await click("review-show-original");
    assert.equal(await currentPly(), 2);
    await practice();
    await c.evaluate(`(() => {
      const form = document.querySelector("#review-practice-form");
      form.elements.start.value = "after";
      form.elements.opponent.value = "black";
      form.requestSubmit();
    })()`);
    const continued = await wait(async () => (await invoke<string[]>("active_games", {}))
      .map(raw => JSON.parse(raw)).find(game => game.mode === "cpu"), "CPU continuation");
    assert.equal(continued.continuationStart, 2);
    assert.equal(continued.human, BLACK);
    assert.deepEqual(continued.moves.map((move: { usi: string }) => move.usi), ["7g7f", "3c3d"]);
    await click("return-to-replay");
    await status("complete");
    assert.equal(await currentPly(), 2);
    await practice();
    assert.equal(await c.count('#review-practice-form [name="opponent"] option:disabled'), 2);
    await click("cancel-choice");
  }

  await closeWindow(app);
  console.log(JSON.stringify({
    engine: worker ? "worker without native binary" : "real YaneuraOu and controlled cancellation response",
    mainLineFromVariation: true, allRowsAndJump: true, originalPreserved: true, importedKifMate: true,
    realEnginePauseResume: true, reportsRestoredFromHistory: true, csaCancelResumeAndLateResult: !worker, data,
  }));
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
