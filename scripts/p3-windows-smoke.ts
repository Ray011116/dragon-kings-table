import assert from "node:assert/strict";
import { copyFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { findLegalMove, type Game } from "../src/game";
import { BLACK, Square, afterMove, legalMoves, readPosition, type Move } from "../src/shogi";
import { endgames, lessons, puzzles, rules, type Content, type TrainingRoute } from "../src/training-content";
import { analyzeMate, solveMate } from "../src/tsume";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const executable = resolve(process.argv[2] ?? "src-tauri/target/release/dragon-kings-table.exe");
const archive = process.argv[3];
const evidence = await mkdtemp(join(tmpdir(), "dkt-p3-"));
const dbFile = join(evidence, "games.sqlite");
if (archive) await copyFile(resolve(archive), dbFile);

function databaseSnapshot(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return {
      version: db.prepare("PRAGMA user_version").get()?.user_version,
      games: db.prepare("SELECT snapshot FROM shogi_game ORDER BY id").all().map(row => row.snapshot),
    };
  } finally {
    db.close();
  }
}

const original = archive ? databaseSnapshot(dbFile) : undefined;
if (original) assert.equal(original.version, 1);
let port = await openPort();
const start = () => spawnPreview(executable, evidence, port);
let app = start();
let client: Awaited<ReturnType<typeof connectToApp>>;
const action = (name: string) => client.click(`[data-action="${name}"]`);
const nav = (route: string) => client.click(`nav [data-route="${route}"]`);
const choose = (id: string) => client.click(`[data-action="training-open"][data-id="${id}"]`);
const resumeButton = '[data-action="training-resume"]';
const visible = (selector: string) => Boolean(client) && client.count(selector);
const completed = () => client.evaluate<string[]>('window.__TAURI_INTERNALS__.invoke("practice_progress")');
const hasProgress = (item: Content) => wait(async () => (await completed()).includes(item.id + "@" + item.version), item.id + " progress");
const notice = (wording: string) => wait(async () => (await client.text('.training-detail [role="status"]'))?.includes(wording), wording);

async function play(move: Move) {
  const source = typeof move.from === "string" ? `[data-action="hand"][data-type="${move.from}"]:enabled` :
    `[data-action="square"][data-index="${move.from.index}"]`;
  await client.click(source);
  await client.click(`[data-action="square"][data-index="${move.to.index}"]`);
  if (await client.count("dialog[open]")) await action(move.promote ? "promote" : "keep");
}

async function screenshot(name: string) {
  const shot = await client.call<{ data: string }>("Page.captureScreenshot", { format: "png" });
  await writeFile(join(evidence, name + ".png"), Buffer.from(shot.data, "base64"));
}

const watchdog = setTimeout(() => {
  app.kill();
  throw new Error("P3 Windows smoke test exceeded time limit");
}, 180_000);

try {
  client = await connectToApp(port);
  await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  await client.call("Network.enable");
  await client.call("Network.emulateNetworkConditions",
    { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await wait(() => client.evaluate('!navigator.onLine'), "offline WebView2");
  await nav("tsume");
  await wait(async () => await visible(".training-card") === puzzles.length, "tsume puzzle bank");
  const first = puzzles[0]!;
  await choose(first.id);
  const initial = readPosition(first.initial);
  const wrong = [...legalMoves(initial)].find(move => !afterMove(initial, move).checked);
  assert(wrong);
  await play(wrong);
  await notice("没有形成王手");
  await action("training-guide");
  assert((await client.text('[data-action="training-guide"]'))?.includes("关"));
  await action("training-guide");
  await action("training-hint");
  await notice("可试");
  assert(await client.count(".square.hint") > 0);
  await screenshot("tsume");
  await action("training-answer");
  await client.click('[data-action="training-seek"][data-ply="1"]');
  assert((await client.text(".training-detail h2"))?.includes("第 1 / 1 手"));
  assert.equal((await completed()).includes(first.id + "@1"), false);
  await action("training-answer-close");
  await action("training-retry");
  await wait(async () => (await client.text(".training-detail h2"))?.includes("已走 0"), "start puzzle again");
  await action("training-back");

  let testedAlternative = false;
  for (const puzzle of puzzles) {
    await choose(puzzle.id);
    let position = readPosition(puzzle.initial);
    let solution = solveMate(position, BLACK, puzzle.plies);
    assert(solution);
    if (!testedAlternative) {
      for (const move of legalMoves(position)) {
        if (move.usi === solution[0]) continue;
        const next = afterMove(position, move);
        if (!next.checked) continue;
        const mate = analyzeMate(next, BLACK, puzzle.plies - 1);
        if (mate.status === "mate") {
          solution = [move.usi, ...mate.line];
          testedAlternative = true;
          break;
        }
      }
    }
    for (let index = 0; index < solution.length; index++) {
      const move = findLegalMove(position, solution[index]!);
      assert(move);
      if (index % 2 === 0) {
        await play(move);
        const expected = Math.min(index + 2, solution.length);
        await wait(async () => (await client.text(".training-detail h2"))?.includes("已走 " + expected + " /"),
          puzzle.id + " automatic defender");
      }
      position = afterMove(position, move);
    }
    await hasProgress(puzzle);
    await action("training-back");
  }
  assert(testedAlternative);

  for (const [route, collection] of [["rules", rules], ["lessons", lessons]] as const) {
    await nav(route);
    await wait(async () => await visible(".training-card") === collection.length, route + " curriculum");
    assert.equal(await visible(resumeButton), 0);
    if (route === "lessons") {
      for (const [id, topic] of [["tactic-fork", "手筋"], ["opening-mino", "围玉"], ["opening-against-fourth-file", "序盘"],
        ["opening-fourth-file-rook", "序盘"], ["middlegame-immediate-threat", "中盘"], ["middlegame-attack-defense-speed", "中盘"]] as const) {
        const group = await client.evaluate<string>(`document.querySelector('[data-id="${id}"]')
          ?.closest('section')?.querySelector('h2')?.textContent`);
        assert(group?.trim().startsWith(topic));
      }
    }
    for (const lesson of collection) {
      await choose(lesson.id);
      for (const [index, step] of lesson.steps.entries()) {
        const position = readPosition(step.initial);
        if (step.mistake) {
          await play(findLegalMove(position, step.mistake.usi)!);
          await notice(step.mistake.explanation);
          assert.equal(await visible('[data-action="training-step"]'), 0);
          if (["tactic-tataki-pawn", "tactic-pawn-renda", "opening-high-mino", "opening-yagura", "opening-anaguma",
            "opening-fourth-file-rook"].includes(lesson.id)) {
            assert(!(await completed()).includes(lesson.id + "@" + lesson.version));
          }
        }
        if (lesson.id === "opening-boat" && index === 3) {
          await play(findLegalMove(position, "8f8g")!);
          await notice("这一步可以走");
          assert(!(await completed()).includes(lesson.id + "@" + lesson.version));
        }
        if (lesson.id === "opening-mino" && index === 0) {
          await play(findLegalMove(position, "3h4h")!);
          await notice("这一步可以走");
          assert.equal(await visible('[data-action="training-step"]'), 0);
        }
        if (lesson.id === "opening-against-fourth-file" && index === 3) {
          await play(findLegalMove(position, "4g4f")!);
          await notice("这一步可以走");
          assert(!(await completed()).includes(lesson.id + "@" + lesson.version));
        }
        if (lesson.id === "tactic-interpose") {
          if (index === 0) {
            await play(findLegalMove(position, "5i4i")!);
            await notice("这一步可以走");
            assert.equal(await visible('[data-action="training-step"]'), 0);
          } else {
            await client.click('[data-action="hand"][data-type="gold"]:enabled');
            assert.equal(await visible(".square.target"), 0);
            await client.click(`[data-action="square"][data-index="${new Square(5, 8).index}"]`);
            assert(!(await client.text(".training-detail"))?.includes(step.explanation));
            assert(!(await completed()).includes(lesson.id + "@" + lesson.version));
          }
        }
        const move = findLegalMove(position, step.accepted.at(lesson.id === "tactic-interpose" ? -1 : 0)!);
        assert(move);
        await play(move);
        await notice(step.explanation);
        if (lesson.id === "tactic-tataki-pawn" && index === 0) {
          const square = (file: number, rank: number) => `.square[data-index="${new Square(file, rank).index}"]`;
          assert.equal(await client.text(square(5, 4)), "金");
          assert.equal(await client.text(square(5, 3)), "");
          assert(!(await completed()).includes(lesson.id + "@" + lesson.version));
        }
        if (lesson.id === "tactic-pawn-renda" && index < 2) {
          const square = (file: number, rank: number) => `.square[data-index="${new Square(file, rank).index}"]`;
          const hand = `[data-action="hand"][data-side="${BLACK}"][data-type="pawn"]`;
          assert.equal(await client.text(square(index === 0 ? 2 : 1, 2)), "飛");
          assert.equal(await client.text(`${hand} .piece-count`), index === 0 ? "1" : null);
          if (index === 1) assert.equal(await client.text(square(2, 3)), "歩");
          assert(!(await completed()).includes(lesson.id + "@" + lesson.version));
        }
        if (index + 1 < lesson.steps.length) await action("training-step");
      }
      await hasProgress(lesson);
      if (lesson.id === "tactic-pawn") await screenshot("lesson");
      if (["tactic-tataki-pawn", "tactic-pawn-renda", "tactic-interpose", "opening-mino", "opening-high-mino",
        "opening-against-fourth-file", "opening-boat", "opening-yagura", "opening-anaguma", "opening-fourth-file-rook"].includes(lesson.id)) {
        await action("training-retry");
        await wait(async () => (await client.text(".training-detail h2"))?.includes(`第 1 / ${lesson.steps.length} 步`), "restart " + lesson.id);
      }
      if (lesson.id === "tactic-tataki-pawn") {
        const [drop, capture] = lesson.steps;
        assert(drop && capture);
        await play(findLegalMove(readPosition(drop.initial), "P*5d")!);
        await action("training-step");
        await play(findLegalMove(readPosition(capture.initial), "1f4c")!);
        await notice(capture.explanation);
        assert.equal(await client.text(`.square[data-index="${new Square(4, 3).index}"]`), "角");
      }
      if (lesson.id === "tactic-pawn-renda") {
        for (const [index, usi] of ["P*2b", "P*2c", "4g5h"].entries()) {
          const step = lesson.steps[index]!;
          await play(findLegalMove(readPosition(step.initial), usi)!);
          await notice(step.explanation);
          if (index < 2) await action("training-step");
        }
        assert.equal(await client.text(`.square[data-index="${new Square(5, 8).index}"]`), "銀");
      }
      await action("training-back");
    }
  }

  await nav("endgame");
  await wait(async () => await visible(".training-card") === 5, "five endgame scenarios");
  const firstMoves = ["R*8d", "R*6b", "2e3e", "1b2b+", "R*8a"];
  for (const [index, item] of endgames.entries()) {
    await choose(item.id);
    const move = findLegalMove(readPosition(item.initial), firstMoves[index]!);
    assert(move);
    await play(move);
    if (index === 0) {
      await notice("将死");
      await hasProgress(item);
      await screenshot("endgame");
    } else {
      await wait(async () => (await client.text(".training-detail h2"))?.includes("2 手"), item.id + " CPU responds");
      assert(!(await client.text(".training-detail"))?.includes("备用引擎"));
    }
    await action("training-back");
  }
  const continuingLesson = lessons.find(lesson => lesson.id === "opening-mino")!;
  await nav("lessons");
  await choose(continuingLesson.id);
  const opening = continuingLesson.steps[0]!;
  await play(findLegalMove(readPosition(opening.initial), "3h4h")!);
  await notice("这一步可以走");
  await action("training-back");
  await wait(async () => (await client.text(resumeButton))?.includes("第 1 步"), "wrong move keeps the first checkpoint");
  await action("training-resume");
  await play(findLegalMove(readPosition(opening.initial), opening.accepted[0]!)!);
  await notice(opening.explanation);
  await action("training-back");
  await wait(async () => (await client.text(resumeButton))?.includes("第 2 步"), "first correct move saves the next checkpoint");
  await nav("daily");
  await wait(() => client.count('[data-action="daily-start"]:enabled, [data-action="daily-load"]'), "daily puzzle entry");
  await closeWindow(app);
  client.ws.close();
  await wait(async () => {
    try {
      await fetch("http://127.0.0.1:" + port + "/json/list");
      return false;
    } catch {
      return true;
    }
  }, "first WebView2 debugger closes");
  port = await openPort();
  app = start();
  client = await connectToApp(port);
  await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  const marks = await completed();
  assert.equal(marks.length, puzzles.length + rules.length + lessons.length + 1);
  for (const [route, count] of [["tsume", puzzles.length], ["rules", rules.length], ["lessons", lessons.length], ["endgame", 1]] as [TrainingRoute, number][]) {
    await nav(route);
    await wait(async () => await client.count(".training-card .card-meta") === count, route + " badges after restart");
  }
  await nav("lessons");
  await wait(async () => (await client.text(resumeButton))?.includes(continuingLesson.title), "checkpoint survives restart");
  await action("training-resume");
  await wait(async () => (await client.text(".training-detail h2"))?.includes("第 2 / 3 步"), "resume at second step");
  for (const [index, step] of continuingLesson.steps.entries()) {
    if (index === 0) continue;
    await play(findLegalMove(readPosition(step.initial), step.accepted[0]!)!);
    await notice(step.explanation);
    if (index + 1 < continuingLesson.steps.length) await action("training-step");
  }
  await action("training-back");
  assert.equal(await visible(resumeButton), 0);
  const oldGames = original?.games.map(raw => JSON.parse(String(raw)) as Game) ?? [];
  const ongoing = oldGames.find(game => !game.result);
  if (ongoing) {
    await nav(ongoing.mode);
    await action("open-save");
    await wait(async () => (await client.text(".score"))?.includes("已暂停"), "open the preserved game");
  }
  const finished = oldGames.find(game => game.result);
  if (finished) {
    await nav("history");
    await client.click(`[data-action="open-record"][data-id="${finished.id}"]`);
    await wait(() => client.count(".review-position"), "open the preserved replay");
  }
  await closeWindow(app);
  client.ws.close();
  const after = databaseSnapshot(dbFile);
  assert.equal(after.version, 6);
  assert.deepEqual(after.games, original?.games ?? []);
  const courses = [...rules, ...lessons];
  const report = { puzzlesSolved: puzzles.length, alternativeSolution: true,
    lessonSteps: courses.reduce((total, lesson) => total + lesson.steps.length, 0), coursesCompleted: courses.length,
    interpositionAndRetry: true, minoAndRetry: true, fourthFileRookAndRetry: true, boatAndRetry: true, tatakiPawnAndRetry: true,
    pawnRendaAndRetry: true, highMinoAndRetry: true, yaguraAndRetry: true, anagumaAndRetry: true, fourthFileSideAndRetry: true,
    endgamesPlayed: 5, endgamesWon: 1, nativeEndgameResponses: 4, persistedCompletions: marks.length,
    migratedFrom: original?.version, preservedMatchRows: after.games.length,
    openedPreservedGame: Boolean(ongoing), openedPreservedReplay: Boolean(finished), offline: true, evidence };
  await writeFile(join(evidence, "result.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  clearTimeout(watchdog);
  if (app.exitCode === null) app.kill();
}
