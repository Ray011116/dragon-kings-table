import assert from "node:assert/strict";
import { commitMove, createGame, endGame, findLegalMove, positionOf } from "../src/game";
import { exportOriginalCsa, exportOriginalKifu } from "../src/record-io";
import { Replay } from "../src/replay";
import { BLACK, WHITE } from "../src/shogi";
import { openAndroidTest } from "./android-ui-test";
import { wait } from "./windows-app-test";

const [adb, serial, pkg, activity = "com.ray011116.dragon_kings_table.MainActivity"] = process.argv.slice(2);
assert(adb && serial && pkg, "Pass adb, device serial and the disposable QA package.");
const app = await openAndroidTest(adb, serial, pkg, activity);
const { tap, desk, invoke, input, expectText, text, visible, evaluate, page, key, count } = app;
const action = (id: string) => tap(`[data-action="${id}"]`);
const failures: string[] = [];
async function check(label: string, run: () => Promise<void>) {
  try { await run(); console.log("PASS " + label); }
  catch (error) {
    console.error("FAIL " + label, error);
    console.error((await text("main"))?.replace(/\s+/g, " ").slice(-1000));
    failures.push(label);
  }
}

type Variant = "go" | "chess" | "xiangqi";
type Row = { id: number };
const tableRows = (variant: Variant) => invoke<Row[]>("list_table_records", { variant });
async function openRecords(deskId: string) {
  await desk(deskId);
  await tap('.desk-bottom [data-route="variant-records"]');
}
async function importTable(variant: Variant, raw: string, heading: string) {
  await openRecords(variant);
  await input(".table-import textarea", raw);
  await tap('.table-import [type="submit"]');
  await wait(() => visible(heading), variant + " imported replay");
  const row = (await tableRows(variant))[0];
  assert(row);
  const snapshot = () => invoke<string>("read_table_record", { variant, id:row.id });
  return { id: row.id, snapshot, before:await snapshot() };
}

try {
  await app.offline();
  await check("Go legacy SGF, native analysis, CPU trial and remembered report", async () => {
    const { id, snapshot, before } = await importTable("go", "(;FF[4]GM[1]SZ[9]KM[7.5];B[dd];W[ff];B[ee])", ".go-replay");
    const cmd = (id: string) => tap(`.go-replay [data-go-cmd="${id}"]`);
    await cmd("next");
    await cmd("analyze");
    await expectText("[data-go-analysis-result]", /黑方视角.*128 次访问/, 25_000);
    await cmd("compare");
    await wait(() => visible("[data-go-comparison]"), "compare recorded move", 30_000);
    await input("[data-go-trial-seat]", "1");
    await input("[data-go-trial-engine]", "katago");
    await cmd("trial");
    await expectText("[data-go-trial] h2", /1 手/, 25_000);
    await expectText("[data-go-trial]", /KataGo/);
    await cmd("trial-undo");
    await expectText("[data-go-trial]", /电脑落子已暂停/);
    await cmd("trial-continue");
    await expectText("[data-go-trial] h2", /1 手/, 25_000);
    await cmd("clear-trial");
    assert.equal(await text("[data-go-progress]"), "操作 1 / 3");
    await cmd("scan-start");
    await expectText("[data-go-scan-status]", /扫描完成/, 60_000);
    await tap('[data-go-scan-metric="winrate"]');
    await tap('[data-record-tool="library"]');
    await tap(`[data-table-open="${id}"]`);
    await expectText("[data-go-scan-status]", /扫描完成/);
    await expectText('[data-go-scan-metric][aria-pressed="true"]', /胜率/);
    assert.equal(await snapshot(), before);
  });

  await check("Chess PGN, score, move comparison, native CPU trial and undo", async () => {
    const { snapshot, before } = await importTable("chess", "1. e4 e5 2. Nf3 Nc6 *", ".chess-table");
    const cmd = (id: string) => tap(`[data-chess-cmd="${id}"]`);
    await tap('[data-chess-ply="1"]');
    await cmd("analyze");
    await expectText(".ch-analysis-result", /黑方视角.*首选/, 25_000);
    await cmd("compare");
    await wait(() => visible("[data-comparison-ply]"), "compare recorded move", 25_000);
    await cmd("branch");
    await cmd("branch-white");
    await expectText(".ch-variation", /[a-h][1-8]|O-O/, 25_000);
    await expectText("[data-chess-variation]", /Stockfish/);
    await cmd("branch-undo");
    await wait(() => visible('[data-chess-cmd="branch-resume"]'), "resume after undo");
    await cmd("branch-resume");
    await expectText(".ch-variation", /[a-h][1-8]|O-O/, 25_000);
    await cmd("mainline");
    assert.equal(await count('[data-chess-ply="1"][aria-current="step"]'), 1);
    assert.equal(await snapshot(), before);
    await cmd("flip");
    assert.equal(await evaluate('document.querySelector(".ch-board .ch-cell").dataset.chessSquare'), "h1");
    await cmd("fen");
    const position = await evaluate<string>('document.querySelector(".ch-fen").value');
    assert.match(position, / b KQkq - 0 1$/);
    await cmd("cancel");
    await openRecords("chess");
    await input(".table-import textarea", "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 34");
    await tap(".table-import [type=submit]");
    await cmd("pgn");
    await wait(() => evaluate<boolean>(`document.querySelector(".ch-pgn")?.value.includes("KQkq - 0 34")`), "FEN start");
    key("BACK");
  });

  await check("Xiangqi ICCS, score, native CPU trial, undo, and library removal", async () => {
    const { snapshot, before } = await importTable("xiangqi", "1. B2-B9 ; 红炮吃马\n1... A9-B9", ".xq-replay");
    const cmd = (name: string) => tap(`[data-xq-${name}]`);
    await cmd("compare");
    await expectText("[data-xq-comparison]", /红方行棋视角/, 35_000);
    await tap('[data-xq-ply="1"]');
    await cmd("compare");
    await expectText("[data-xq-comparison]", /黑方行棋视角.*实走即首选/, 35_000);
    await cmd("analyze");
    await wait(() => visible("[data-xq-candidate]"), "Pikafish candidate", 25_000);
    await input("[data-xq-trial-seat]", "red");
    await cmd("branch");
    await expectText(".xq-round", /\+1 手/, 25_000);
    await cmd("branch-undo");
    await expectText(".xq-status h2", /等待继续电脑落子/);
    await cmd("branch-continue");
    await expectText(".xq-round", /\+1 手/, 25_000);
    await cmd("return");
    assert.equal(await count('[data-xq-ply="1"][aria-current="step"]'), 1);
    assert.equal(await snapshot(), before);
    const initialRows = (await tableRows("xiangqi")).length;
    key("BACK");
    await tap("[data-table-remove]");
    await tap("[data-keep-record]");
    assert.equal((await tableRows("xiangqi")).length, initialRows);
    await tap("[data-table-remove]");
    await tap("[data-confirm-remove]");
    await wait(async () => (await tableRows("xiangqi")).length === initialRows - 1, "removed fixture only");
  });

  await check("Shogi history and favorites, YaneuraOu analysis, trial undo, KIF and CSA", async () => {
    await desk("shogi");
    let game = createGame({ mode:"local", human:BLACK, level:"normal", timed:false });
    for (const notation of ["7g7f", "3c3d", "2g2f", "8c8d"]) {
      const position = positionOf(game);
      game = commitMove(game, position, findLegalMove(position, notation)!, 0)!;
    }
    const record = endGame(game, { winner:WHITE, reason:"resign" }, 0);
    await invoke("save_game", { snapshot:JSON.stringify(record), expectedRevision:-1 });
    await tap('.desk-bottom [data-route="history"]');
    await page("history");
    await tap(`[data-action="history-favorite"][data-id="${record.id}"]`);
    await action("history-favorites-only");
    await tap(`[data-action="open-record"][data-id="${record.id}"]`);
    await action("review-next");
    assert.equal(await count('[data-action="review-game-start"]'), 1, "whole-game analysis is available on Android");
    await action("review-analyze");
    await expectText(".review-evaluation", /先手视角.*YaneuraOu/, 25_000);
    assert.equal(await count('[data-action="review-candidate"]'), 1);
    await action("review-candidate");
    await wait(() => count(".trial-note"), "recommendation opened a trial");
    if (await visible('[data-action="review-last"]:enabled')) await action("review-last");
    const tail = Number((await text(".review-position strong"))?.match(/\d+/)?.[0]);
    await action("review-undo");
    await expectText(".review-position", new RegExp("第 " + (tail - 1) + " 手"));
    if (!(await visible('[data-action="review-line"][data-variation=""]'))) await action("toggle-moves");
    await tap('[data-action="review-line"][data-variation=""]');
    assert.equal(await count('.review-moves [data-ply="4"]'), 1);
    const activeBefore = await invoke<string[]>("active_games");
    const cpuOccupied = activeBefore.some(raw => JSON.parse(raw).mode === "cpu");
    await action("review-continue");
    if (cpuOccupied) {
      await expectText("#choice", /已有一局未完的人机对弈/);
    } else {
      await wait(() => visible("#review-continue-form"), "continue dialog");
    }
    await action("cancel-choice");
    assert.deepEqual(await invoke<string[]>("active_games"), activeBefore);
    await action("review-back");
    const replay = new Replay(record);
    for (const data of [exportOriginalKifu(replay), exportOriginalCsa(replay)]) {
      await action("kifu-paste");
      await input("#kifu-paste-form textarea", data);
      await tap('#kifu-paste-form button[type="submit"]');
      await expectText(".review-meta", /4 手/);
      await action("review-back");
    }
  });
} finally {
  app.close();
}
assert.deepEqual(failures, []);
