import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { findLegalMove } from "../src/game";
import { afterMove, BLACK, legalMoves, readPosition } from "../src/shogi";
import { endgames, lessons as shogiLessons, puzzles, rules } from "../src/training-content";
import { publishedDate, type DailyChallenge } from "../src/daily";
import { solveMate } from "../src/tsume";
import { exercises, solutions } from "../src/variants/chess/practice";
import { ruleLessons as chessRules } from "../src/variants/chess/rule-lessons";
import { ruleLessons as xqRules, tryRuleMove } from "../src/variants/xiangqi/rule-lessons";
import { legalMoves as xqLegalMoves } from "../src/variants/xiangqi/rules";
import { dailyMate, mateAnswers } from "../src/variants/xiangqi/daily";
import { ExerciseGame, exerciseAnswers } from "../src/variants/xiangqi/practice";
import { openAndroidTest } from "./android-ui-test";
import { wait } from "./windows-app-test";

const [adb, serial, pkg] = process.argv.slice(2);
assert(adb && serial && pkg, "Pass adb, device serial and the disposable QA package.");
const online = process.argv.includes("--published-daily");
const app = await openAndroidTest(adb, serial, pkg, "com.ray011116.dragon_kings_table.MainActivity");
const { tap, desk, invoke, input, expectText, text, visible, page, key, count } = app;
const action = (id: string) => tap(`[data-action="${id}"]`);
const failures: string[] = [];
async function check(label: string, run: () => Promise<void>) {
  try { await run(); console.log("PASS " + label); }
  catch (error) {
    console.error("FAIL " + label, error);
    console.error((await text("main"))?.replace(/\s+/g, " ").slice(-700));
    failures.push(label);
  }
}
async function open(deskId: string, route: string) {
  await desk(deskId);
  await tap('.desk-bottom [data-route="practice"]');
  await page("practice");
  await tap(`main [data-route="${route}"]`);
  await page(route);
}
async function shogiMove(position: ReturnType<typeof readPosition>, usi: string) {
  const move = findLegalMove(position, usi)!;
  const source = typeof move.from === "string" ? `[data-action="hand"][data-type="${move.from}"]`
    : `[data-action="square"][data-index="${move.from.index}"]`;
  await tap(source);
  await tap(`[data-action="square"][data-index="${move.to.index}"]`);
  if (await visible("dialog[open]")) await action(move.promote ? "promote" : "keep");
}
async function xqMove(from: number, to: number) {
  for (const point of [from, to]) await tap(`[data-xq-point="${point}"]`);
}

async function verifyPublishedDaily() {
  await app.offline(false);
  await open("shogi", "daily");
  const date = publishedDate();
  const cards = `[data-action="daily-start"][data-date="${date}"]`;
  await wait(async () => {
    if ((await app.count(cards)) === 7) return true;
    const notice = await text("main");
    if (notice?.includes("获取今日题失败")) throw Error(notice);
    return false;
  }, "seven published daily puzzles", 40_000);
  await app.offline();
  await tap(cards + '[data-plies="1"]');
  await action("training-answer");
  await wait(() => visible('[data-action="training-answer-close"]'), "published answer loads offline");
  console.log("PASS Shogi seven published daily puzzles and offline answer " + date);
}

async function verifyOfflinePractice() {
  await app.offline();
  await check("Shogi tsume hints, answer, mistake review and offline daily cache", async () => {
    const original = puzzles[0]!;
    const position = readPosition(original.initial);
    const wrong = [...legalMoves(position)].find(move => !afterMove(position, move).checked)!;
    const right = solveMate(position, BLACK, 1)![0]!;
    await open("shogi", "tsume");
    await tap(`[data-action="training-open"][data-id="${original.id}"]`);
    await action("training-hint");
    await shogiMove(position, wrong.usi);
    await expectText(".training-detail", /没有形成王手/);
    await action("training-answer");
    await wait(() => visible('[data-action="training-answer-close"]'), "answer variation");
    await action("training-answer-close");
    await action("training-back");
    await action("mistake-list");
    await tap('[data-action="mistake-open"]');
    await shogiMove(position, right);
    await expectText(".training-detail", /解出|完成|答对|将死/);

    const daily: DailyChallenge = { date:publishedDate(), puzzle:{ ...original, id:"shogigame-android-qa-daily" },
      solution:[right], solved:false, moves:[] };
    await invoke("fill_daily_challenges", { date:daily.date, candidates:[daily] });
    await open("shogi", "daily");
    await tap('[data-action="daily-start"][data-id="shogigame-android-qa-daily"]');
    if ((await text(".training-detail"))?.includes("已完成")) await action("training-retry");
    await shogiMove(position, right);
    await expectText(".training-detail", /解出|完成|答对|将死/);
    await wait(() => visible('[data-action="training-back"]:enabled'), "daily practice write completes");
  });

  await check("Shogi rule, tactic and opening courses and endgame hints", async () => {
    for (const [route, content] of [["rules",rules], ["lessons",shogiLessons]] as const) {
      await open("shogi", route);
      for (const lesson of content) {
        await tap(`[data-action="training-open"][data-id="${lesson.id}"]`);
        for (const [index, step] of lesson.steps.entries()) {
          await expectText(".training-detail", new RegExp("第 " + (index + 1) + " /"));
          await shogiMove(readPosition(step.initial), step.accepted[0]!);
          if (index < lesson.steps.length - 1) await action("training-step");
        }
        await expectText(".training-detail", /已完成|完成教学|完成练习/);
        await action("training-back");
      }
    }
    await open("shogi", "endgame");
    for (const exercise of endgames) {
      await tap(`[data-action="training-open"][data-id="${exercise.id}"]`);
      await action("training-endgame-hint");
      await wait(() => visible(".square.hint, .hand-piece.hint"), "endgame hint " + exercise.id, 25_000);
      await action("training-back");
    }
  });

  await check("Go six 9x9 lessons including ko and scoring transition", async () => {
    await open("go", "variant-practice");
    for (const [index, points] of [[49], [50], [31], [0], [20, 61, 71, 20], ["pass", "pass"]].entries()) {
      await input("[data-go-lesson]", String(index));
      for (const point of points) {
        await tap(point === "pass" ? '[data-go-cmd="pass-lesson"]'
          : `[data-go-lesson-board] [data-go-point="${point}"]`);
      }
      await expectText("[data-go-lesson-feedback]", [/找到了/, /整串提走/, /两个真眼/, /是假眼/, /回提成功/, /死子确认/][index]!);
      await tap('[data-go-cmd="retry-lesson"]');
    }
  });

  await check("Go ladder and ladder breaker", async () => {
    const point = (index: number) => tap(`[data-go-lesson-board] [data-go-point="${index}"]`);
    const command = (name: string) => tap(`[data-go-cmd="${name}"]`);
    const feedback = "[data-go-lesson-feedback]";
    await input("[data-go-lesson]", "10");
    await point(40);
    await expectText(feedback, /先堵住下边/);
    await command("retry-lesson");
    await point(48);
    await command("show-lesson-move");
    await point(41);
    for (let step = 0; step < 13; step++) await command("show-lesson-move");
    await point(80);
    assert.equal(await count("[data-go-lesson-board] .go-stone.go-c2"), 0);

    await command("next-lesson");
    await point(48);
    for (let step = 0; step < 10; step++) await command("show-lesson-move");
    await point(69);
    await expectText(feedback, /三口气/);
  });

  await check("Go endgame scoring marks a group and applies komi after both confirmations", async () => {
    await tap('[data-go-cmd="next-lesson"]');
    await tap('[data-go-lesson-board] [data-go-point="70"]');
    assert.equal(await count("[data-go-lesson-board] .go-dead"), 0);
    await tap('[data-go-cmd="retry-lesson"]');
    await tap('[data-go-lesson-board] [data-go-point="1"]');
    assert.equal(await count("[data-go-lesson-board] .go-dead"), 2);
    await tap('[data-go-cmd="confirm-white-lesson"]');
    await expectText(".go-count caption", /数子预览/);
    await tap('[data-go-cmd="confirm-black-lesson"]');
    await expectText(".go-count caption", /数子结果/);
    await expectText("[data-go-lesson-score]", /白方胜 1\.75 子/);
  });

  await check("Go sente reply and gote endgame", async () => {
    const point = (index: number) => tap(`[data-go-lesson-board] [data-go-point="${index}"]`);
    const feedback = "[data-go-lesson-feedback]";
    await tap('[data-go-cmd="next-lesson"]');
    await tap('[data-go-cmd="show-lesson-move"]');
    await point(8);
    await expectText(feedback, /仍有被提的危险/);
    await point(77);
    await expectText(feedback, /化解了打吃/);
    await tap('[data-go-cmd="next-lesson"]');
    await point(2);
    await expectText(feedback, /缺口/);
    await point(3);
    await point(77);
    await expectText(feedback, /白方则先收了下一处/);
  });

  await check("Go 19-line opening selects an empty corner, approaches and defends", async () => {
    const point = (index: number) => tap(`[data-go-lesson-board] [data-go-point="${index}"]`);
    const fitsViewport = () => app.evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth");
    await tap('[data-go-cmd="next-lesson"]');
    await expectText("[data-go-lesson-size]", /19 路练习棋盘/);
    assert.equal(await count("[data-go-lesson-board] [data-go-point]"), 361);
    assert(await fitsViewport());
    await point(180);
    assert.equal(await count("[data-go-lesson-board] .go-stone"), 0);
    await tap('[data-go-cmd="retry-lesson"]');
    await tap('[data-go-cmd="zoom"]');
    await point(319);
    assert.equal(await count('[data-go-lesson-board] [data-go-point="319"] .go-stone'), 1);
    assert(await fitsViewport());
    await tap('[data-go-cmd="next-lesson"]');
    await point(97);
    await tap('[data-go-cmd="show-lesson-move"]');
    await point(282);
    assert.equal(await count('[data-go-lesson-board] [data-go-point="282"] .go-stone'), 1);
  });

  await check("Chess rules and tactics, hint, answer, retry and promotion", async () => {
    for (const [route, content] of [["variant-rules",chessRules], ["variant-practice",exercises]] as const) {
      await open("chess", route);
      for (const [index, exercise] of content.entries()) {
        await input("[data-practice-exercise]", String(index));
        await tap('[data-practice="hint"]');
        await tap('[data-practice="solution"]');
        await wait(() => visible("[data-practice-answer]"), exercise.title + " answer");
        await tap('[data-practice="retry"]');
        const san = solutions(exercise)[0]!;
        const move = new Chess(exercise.fen).move(san);
        for (const square of [move.from, move.to]) await tap(`[data-chess-square="${square}"]`);
        if (move.promotion) await tap(`[data-promote="${move.lan}"]`);
        await expectText("[data-practice-feedback]", /达成目标/);
      }
      await tap('[data-practice="close"]');
    }
  });

  await check("Xiangqi daily mate, check defense, endgame and beginner rules", async () => {
    await open("xiangqi", "variant-practice");
    const today = await app.evaluate<string>("new Date().toString()");
    await xqMove(...mateAnswers(dailyMate(new Date(today)))[0]!.move);
    await expectText(".xq-table", /答对|将死黑将/);
    await open("xiangqi", "variant-practice-extra");
    for (const id of ["defend", "mate"] as const) {
      await input("[data-xq-exercise]", id);
      const exercise = new ExerciseGame(id);
      while (exercise.phase !== "solved") {
        const move = exerciseAnswers(id, exercise.game.position, exercise.phase)[0]!;
        await xqMove(...move);
        exercise.play(move);
      }
      await expectText(".xq-table", /红帅解围|答对/);
    }
    await open("xiangqi", "variant-rules");
    for (const [index, rule] of xqRules.entries()) {
      await input("[data-xq-rule-lesson]", String(index));
      const move = [...xqLegalMoves(rule.position, rule.from)].find(([, to]) => "position" in tryRuleMove(rule, to));
      assert(move);
      await xqMove(...move);
      await wait(async () => (await text("[data-xq-rule-feedback]")) === rule.success, rule.title);
    }
  });

  await check("Mahjong active practice entries and drills", async () => {
    await desk("mahjong");
    await tap('.desk-bottom [data-route="practice"]');
    await page("practice");
    assert.equal(await app.count('[data-route="variant-daily-discard"]'), 0);
    for (const [route, choice] of [
      ["variant-practice", '[data-mj-practice^="tile:"]'],
      ["variant-practice-extra", '[data-mj-practice="answer:pass"]'],
      ["variant-rules", '[data-mj-practice^="answer:"]'],
    ]) {
      await open("mahjong", route!);
      await tap(choice!);
      await wait(() => visible(".mj-practice-answer"), route + " feedback");
      await tap('[data-mj-practice="retry"]');
      assert.equal(await visible(".mj-practice-answer"), false);
    }
    key("BACK");
    await page("practice");
  });
}

try {
  await (online ? verifyPublishedDaily() : verifyOfflinePractice());
} finally {
  app.close();
}
assert.deepEqual(failures, []);
