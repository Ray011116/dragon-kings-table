import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { build } from "vite";

const browser = process.env.XIANGQI_REPLAY_BROWSER;
const fixture = String.raw`
import { describeRecord, hasUnfinishedCpu, importRecord, mount, mountCpu, mountReplay } from "/src/variants/xiangqi/index.ts";
import { createLanBoard } from "/src/variants/xiangqi/lan-board.ts";
import { iccsPoint } from "/src/variants/xiangqi/record.ts";

const root = document.querySelector("main");
const result = document.querySelector("output");
const get = selector => root.querySelector(selector);
const eq = (actual, expected, what) => {
  if (actual !== expected) throw new Error(what + ": " + actual + " !== " + expected);
};
const point = index => get('[data-xq-point="' + index + '"]');
const seek = step => get('[data-xq-seek="' + step + '"]');
const status = () => get(".xq-status h2").textContent;
const text = index => point(index).textContent;
const ply = index => get('[data-xq-ply="' + index + '"]');
const analyze = () => get("[data-xq-analyze]").click();
const candidate = rank => get('[data-xq-candidate="' + rank + '"]');
const analysisStatus = () => get("[data-xq-analysis-status]").textContent;
const searches = [];
const comparisons = [];
const cancelled = [];
const saveDialogs = [];
const savedFiles = [];
let pickSavePath = () => null;
let denyFileWrite = false;
const android = import.meta.env.TAURI_ENV_PLATFORM === "android";
const installed = import.meta.env.XIANGQI_TEST_PIKAFISH;
const native = !android || installed;
let capabilityCalls = 0;
let nextProbe;
window.__TAURI_INTERNALS__ = {
  invoke: (command, args, options) => {
    if (command === "plugin:dialog|save") {
      saveDialogs.push(args.options);
      return pickSavePath();
    }
    if (command === "plugin:fs|write_text_file") {
      if (denyFileWrite) throw new Error("test write failure");
      savedFiles.push([decodeURIComponent(options.headers.path), new TextDecoder().decode(args)]);
      return;
    }
    if (command === "xiangqi_pikafish_available") {
      capabilityCalls++;
      const probe = nextProbe;
      nextProbe = undefined;
      return probe ? probe() : Promise.resolve(installed);
    }
    if (command === "xiangqi_review_search") {
      return new Promise((resolve, reject) => searches.push({ ...args, resolve, reject }));
    }
    if (command === "xiangqi_compare_move") {
      return new Promise((resolve, reject) => comparisons.push({ ...args, resolve, reject }));
    }
    if (command !== "cancel_table_analysis") throw new Error("Unexpected IPC command " + command);
    cancelled.push(args.requestId);
  }
};
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

void (async () => { try {
  root.style.width = "304px";
  let release = mountReplay(root, importRecord("1. B2-B9 ; 红炮吃马\n\n1... a9b9"));
  eq(get("h1").textContent, "中国象棋棋谱", "heading");
  eq(status(), "红方行棋", "start turn");
  eq(text(1), "马", "initial black horse");
  eq(text(64), "炮", "initial red cannon");
  eq(seek("first").disabled, true, "start boundary");
  eq(root.querySelectorAll(".xq-point:disabled").length, 90, "read-only board");
  seek("next").click();
  eq(status(), "黑方行棋", "turn after Red");
  eq(text(1), "炮", "red cannon captures");
  eq(text(64), "", "origin cleared");
  eq(ply(1).textContent, "1 · 红方炮八进七", "red notation");
  eq(ply(1).getAttribute("aria-current"), "step", "current ply");
  seek("last").click();
  eq(text(1), "车", "black chariot recaptures");
  eq(ply(2).textContent, "2 · 黑方车1平2", "black notation");
  eq(seek("next").disabled, true, "end boundary");
  seek("prev").click();
  eq(text(1), "炮", "previous restores capture");
  get(".xq-replay-controls").dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  eq(text(1), "马", "Home restores opening");
  ply(2).click();
  eq(seek("last").disabled, true, "move list seeks");
  seek("first").click();
  eq(text(1), "马", "first button restores opening");
  eq(root.scrollWidth <= root.clientWidth, true, "304px host has no overflow");
  release();
  eq(root.childElementCount, 0, "replay unload");

  const shuffle = "b9c7 b0c2 c7b9 c2b0";
  const raw = importRecord("a3a4 " + [shuffle, shuffle, shuffle].join(" "));
  release = mountReplay(root, raw);
  ply(9).click();
  eq(status(), "黑方行棋", "third occurrence stays live");
  seek("last").click();
  eq(status(), "和棋 · 四次重复", "fourth occurrence is a draw");
  eq(get("[data-xq-analyze]").disabled, true, "analysis stops at the table adjudication");
  eq(get("[data-xq-branch]").disabled, true, "trial cannot start after table game ends");
  point(27).click();
  eq(status(), "和棋 · 四次重复", "cannot play in replay");
  seek("prev").click();
  eq(status(), "红方行棋", "stepping back leaves draw");
  release();

  const saved = [];
  let failWrite = false;
  let slot = {
    read: () => saved.at(-1)?.raw ?? null,
    write: (raw, finished) => {
      if (failWrite) throw new Error("test storage failure");
      saved.push({ raw, finished });
    },
  };
  release = mount(root, slot);
  const undoLive = () => get('[data-xq-cmd="undo"]');
  eq(undoLive().disabled, true, "no undo at the opening");
  for (const [from, to] of JSON.parse(raw).moves) { point(from).click(); point(to).click(); }
  eq(status(), "和棋 · 四次重复", "live table still renders draw");
  eq(saved.length, 14, "start plus 13 legal writes");
  eq(saved.filter(entry => entry.finished).length, 1, "one terminal write");
  eq(saved.at(-1).finished, true, "notify the slot of a terminal write");
  eq(saved.at(-1).raw, raw, "live and imported raw agree");
  eq(describeRecord(saved.at(-1).raw).finished, true, "archived snapshot describes a terminal game");
  release();
  release = mountReplay(root, saved.at(-1).raw);
  seek("last").click();
  release();
  release = mount(root, slot);
  eq(status(), "和棋 · 四次重复", "live table restores after review");
  eq(saved.length, 14, "review and reopening do not write the slot");
  failWrite = true;
  undoLive().click();
  eq(status(), "和棋 · 四次重复", "failed undo leaves the terminal position intact");
  eq(saved.length, 14, "failed undo does not change storage");
  failWrite = false;
  undoLive().click();
  eq(status(), "红方行棋", "undo terminal move restores the turn");
  eq(saved.at(-1).finished, false, "undo persists a live game");
  eq(JSON.parse(saved.at(-1).raw).moves.length, 12, "undo removes exactly one move");
  release();
  release = mount(root, slot);
  eq(status(), "红方行棋", "undone terminal can resume after remount");
  const [lastFrom, lastTo] = JSON.parse(raw).moves.at(-1);
  point(lastFrom).click(); point(lastTo).click();
  eq(status(), "和棋 · 四次重复", "replaying the last move retains the repetition count");
  release();

  release = mountReplay(root, importRecord("b2b9 a9b9"));
  await tick();
  if (native) {
    ply(1).click();
    analyze();
    eq(searches[0].moves.join(" "), "b2b9", "analysis sends full mainline history");
    seek("next").click();
    eq(cancelled[0], searches[0].requestId, "navigating cancels obsolete search");
    analyze();
    eq(searches[1].moves.join(" "), "b2b9 a9b9", "new position has full history");
    eq(searches[0].requestId === searches[1].requestId, false, "requests have separate IDs");
    searches[0].resolve(["info depth 10 score cp 84 pv a9b9"]);
    await tick();
    eq(candidate(1), null, "stale reply is ignored during a new search");
    eq(analysisStatus(), "正在分析当前局面…", "newer search stays pending");
    get("[data-xq-cancel]").click();
    eq(cancelled[1], searches[1].requestId, "explicit cancel uses request ID");
    searches[1].reject("cancelled");
    await tick();
    eq(analysisStatus(), "已取消分析。", "cancelled reply cannot show an error");

    seek("prev").click();
    analyze();
    searches[2].resolve([
      "info depth 10 multipv 1 score cp 84 pv a9b9 b0c2",
      "info depth 10 multipv 2 score mate -3 pv b7e7",
      "info depth 10 multipv 3 score cp -8 pv h9g7 a9b9",
      "bestmove a9b9",
    ]);
    await tick();
    eq(candidate(1).closest("li").textContent.includes("车1平2 · -84 cp"), true, "Black's score is shown from Red");
    eq(candidate(2).closest("li").textContent.includes("红方将杀 3 步"), true, "mate is labeled from Red");
    eq(candidate(3), null, "invalid continuation has no trial control");
    candidate(1).click();
    eq(text(1), "车", "candidate capture applied in trial");
    eq(ply(1).getAttribute("aria-current"), "step", "record stays at trial root");
    get("[data-xq-branch-next]").click();
    eq(text(82), "", "trial can continue along candidate");
    analyze();
    eq(searches[3].moves.join(" "), "b2b9 a9b9 b0c2", "trial analysis includes mainline and branch");
    get("[data-xq-return]").click();
    eq(cancelled[2], searches[3].requestId, "leaving trial cancels search");
    eq(text(1), "炮", "return restores the original capture");
    eq(text(82), "马", "return removes trial continuation");
    eq(root.querySelectorAll(".xq-point:disabled").length, 90, "mainline stays read-only");
    searches[3].resolve(["info depth 8 score cp 1 pv h9g7", "bestmove h9g7"]);
    await tick();
    eq(candidate(1), null, "late trial reply cannot leak to mainline");

    seek("first").click();
    get("[data-xq-branch]").click();
    point(64).click();
    point(67).click();
    analyze();
    eq(searches[4].moves.join(" "), "b2e2", "free trial sends the entered move");
    release();
    eq(cancelled[3], searches[4].requestId, "unmount cancels active search");
    eq(saved.length, 16, "engine trials do not change saved records");
  } else {
    eq(get("[data-xq-analyze]").disabled, true, "unavailable Android engine disables replay analysis");
    eq(analysisStatus().includes("暂无可用的皮卡鱼"), true, "replay explains missing engine");
    ply(1).click();
    eq(text(1), "炮", "old replay is readable without the engine");
    eq(searches.length, 0, "unavailable replay engine sends no search");
    release();
  }

  const trial = command => get("[data-xq-" + command + "]");
  const trialBoard = () => get(".xq-round").textContent;
  release = mountReplay(root, raw);
  ply(9).click();
  trial("branch").click();
  eq(trial("branch-undo").disabled, true, "undo stops at the mainline root");
  const repeatTail = JSON.parse(raw).moves.slice(9);
  for (const [from, to] of repeatTail) { point(from).click(); point(to).click(); }
  eq(status(), "和棋 · 四次重复", "trial inherits prior mainline repetitions");
  trial("branch-undo").click();
  eq(status(), "红方行棋", "terminal trial can be undone");
  const [repeatFrom, repeatTo] = repeatTail.at(-1);
  point(repeatFrom).click(); point(repeatTo).click();
  eq(status(), "和棋 · 四次重复", "trial undo rebuilds repetition history");
  trial("return").click();
  eq(ply(9).getAttribute("aria-current"), "step", "return preserves exact replay cursor");
  eq(status(), "黑方行棋", "return restores mainline turn");
  release();

  release = mountReplay(root, importRecord("b2b9 a9b9"));
  await tick();
  const openingSearch = searches.length;
  trial("trial-seat").value = "black";
  trial("branch").click();
  if (native) {
    eq(searches[openingSearch].moves.length, 0, "computer Red can open the trial");
    searches[openingSearch].resolve(["bestmove b2e2"]);
  }
  await tick();
  eq(trialBoard().includes("+1 手 红方"), true, "computer Red played one move");
  trial("branch-undo").click();
  eq(status(), "等待继续电脑落子", "undo pauses computer at trial root");
  window.dispatchEvent(new Event("pagehide"));
  window.dispatchEvent(new Event("pageshow"));
  await tick();
  eq(trialBoard().includes("+1 手"), false, "foreground does not clear undo pause");
  const resumedSearch = searches.length;
  trial("branch-continue").click();
  if (native) searches[resumedSearch].resolve(["bestmove b2e2"]);
  await tick();
  eq(trialBoard().includes("+1 手 红方"), true, "explicit continue plays the restored turn");
  eq(trial("trial-status").textContent.includes(native ? "皮卡鱼" : "基础电脑"), true, "actual engine label");
  trial("return").click();
  eq(trialBoard().includes("初始局面"), true, "return to original opening");

  ply(1).click();
  trial("trial-seat").value = "red";
  const blackSearch = searches.length;
  trial("branch").click();
  if (native) {
    const hidden = searches[blackSearch];
    eq(hidden.moves.join(" "), "b2b9", "computer Black gets arbitrary mainline prefix");
    window.dispatchEvent(new Event("pagehide"));
    eq(cancelled.at(-1), hidden.requestId, "trial cancels CPU search when entering background");
    window.dispatchEvent(new Event("pageshow"));
    const pending = searches[blackSearch + 1];
    hidden.resolve(["bestmove a9b9"]);
    await tick();
    eq(text(1), "炮", "old CPU response cannot land during replacement search");
    trial("return").click();
    eq(cancelled.at(-1), pending.requestId, "return cancels CPU search");
    pending.resolve(["bestmove a9b9"]);
  } else {
    await tick();
    eq(trialBoard().includes("+1 手 黑方"), true, "basic CPU also plays Black");
    trial("return").click();
  }
  await tick();
  eq(text(1), "炮", "CPU trial leaves the record unchanged");
  eq(ply(1).getAttribute("aria-current"), "step", "CPU trial preserves the anchor");
  eq(root.scrollWidth <= root.clientWidth, true, "trial controls fit a 304px host");
  trial("trial-seat").value = "black";
  trial("branch").click();
  point(0).click(); point(1).click();
  const undoneSearch = searches.at(-1);
  trial("branch-undo").click();
  if (native) {
    eq(undoneSearch.moves.join(" "), "b2b9 a9b9", "CPU sees the latest trial move");
    eq(cancelled.at(-1), undoneSearch.requestId, "undo cancels the trial reply");
    undoneSearch.resolve(["bestmove b0c2"]);
  }
  await tick();
  eq(trialBoard().includes("+1 手"), false, "late reply cannot restore a move after undo");
  eq(status(), "黑方行棋", "undoing the human move gives the turn back to the player");
  release();

  const initialSlot = importRecord("b2b9 a9b9");
  let liveWrites = 0;
  const RealDate = Date;
  window.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [2026, 11, 4, 23])); }
  };
  const searchesBeforeDaily = searches.length;
  release = mount(root, { read: () => initialSlot, write: () => liveWrites++ });
  point(54).click();
  get('[data-xq-cmd="practice"]').click();
  const practice = get(".xq-practice");
  const exercise = practice.querySelector("[data-xq-exercise]");
  exercise.value = "three-mate";
  exercise.dispatchEvent(new Event("change", { bubbles: true }));
  const practiceButton = name => practice.querySelector('[data-xq-practice="' + name + '"]');
  const practiceHint = () => practice.querySelector("[data-xq-practice-feedback]").textContent;
  const practiceMove = (from, to) => {
    for (const square of [from, to]) practice.querySelector('[data-xq-point="' + square + '"]').click();
  };
  practiceMove(33, 16);
  eq(practiceHint().includes("将6平5"), true, "wrong check shows the refuting defense");
  practiceButton("retry").click();
  practiceButton("answers").click();
  eq(practice.querySelector(".xq-record").textContent.includes("兵四进一、马三进五"), true, "both first moves are explained");
  practiceMove(33, 22);
  eq(practiceHint().includes("士4进5、将6平5"), true, "the drill names both legal defenses");
  practiceMove(22, 11);
  practiceMove(42, 6);
  eq(practiceHint().includes("答对了"), true, "three checking moves complete the drill");
  eq(root.scrollWidth <= root.clientWidth, true, "three-move drill fits a 304px host");
  exercise.value = "opening";
  exercise.dispatchEvent(new Event("change", { bubbles: true }));
  const openingStep = () => practice.querySelector(".xq-round").textContent;
  practiceMove(64, 67);
  eq(practiceHint().includes("左炮平中也能形成中炮"), true, "legal deviation has a concrete explanation");
  eq(openingStep().includes("1 / 6 手 · 红方"), true, "legal deviation leaves current step intact");
  practiceMove(70, 67);
  eq(openingStep().includes("2 / 6 手 · 黑方"), true, "lesson waits for the learner to play Black");
  for (const [from, to] of [[7, 24], [88, 69], [8, 7], [89, 88], [1, 20]]) practiceMove(from, to);
  eq(openingStep(), "练习完成", "alternating six moves complete the opening lesson");
  eq(practiceHint().includes("两匹正马"), true, "final explanation names the screen horses");
  eq(root.scrollWidth <= root.clientWidth, true, "opening fits a 304px host");
  exercise.value = "endgame-win";
  exercise.dispatchEvent(new Event("change", { bubbles: true }));
  eq(openingStep(), "红方先行", "same-board win begins with Red");
  practiceMove(12, 3);
  eq(practiceHint().includes("黑方还可走将4退1"), true, "forcing the pawn forward leaves a concrete escape");
  practiceMove(12, 11);
  eq(openingStep(), "红方胜 · 困毙", "sideways soldier locks the palace without check");
  exercise.value = "endgame-draw";
  exercise.dispatchEvent(new Event("change", { bubbles: true }));
  eq(openingStep(), "黑方先行", "same-board draw begins with Black");
  practiceMove(21, 12);
  eq(openingStep(), "仅余将帅 · 固定重复示范", "capture itself is not yet a table draw");
  for (const count of [2, 3, 4]) {
    practiceButton("draw-round").click();
    eq(practiceHint().includes("第 " + count + " 次出现"), true, "fixed demo counts each occurrence");
  }
  eq(openingStep(), "和棋 · 四次重复", "table adjudicates on the fourth occurrence");
  eq(practice.querySelector("[data-xq-draw-rule]").textContent.includes("长将判负"), true, "draw lesson states the perpetual-check rule");
  eq(root.scrollWidth <= root.clientWidth, true, "endgame pair fits a 304px host");
  practiceButton("return").click();
  eq(point(54).getAttribute("aria-pressed"), "true", "three-move drill preserves live selection");
  eq(liveWrites, 0, "three-move drill leaves the game slot untouched");
  get('[data-xq-cmd="daily"]').click();
  const daily = get(".xq-daily");
  const dailyButton = name => daily.querySelector('[data-xq-daily="' + name + '"]');
  const dailyPoint = number => daily.querySelector('[data-xq-point="' + number + '"]');
  const dailyFeedback = () => daily.querySelector('[role="status"]').textContent;
  eq(daily.querySelector("time").dateTime, "2026-12-04", "local date used each time");
  eq(daily.querySelector(".xq-header p").textContent.startsWith("本机每日题"), true, "day is marked local");
  eq(root.scrollWidth <= root.clientWidth, true, "daily fits a 304px host");
  dailyPoint(18).click();
  dailyPoint(19).click();
  eq(dailyFeedback().includes("未将死"), true, "legal non-mate gives feedback");
  dailyButton("answers").click();
  eq(daily.querySelectorAll(".xq-record li").length, 2, "answers explain both mates");
  eq(daily.querySelector(".xq-record p").textContent.length > 0, true, "answer includes an explanation");
  dailyButton("retry").click();
  eq(daily.querySelector(".xq-record").hidden, true, "retry hides answers and resets");
  dailyPoint(18).click();
  dailyPoint(22).click();
  eq(dailyFeedback().includes("答对了"), true, "sideways mate solves the puzzle");
  dailyButton("retry").click();
  dailyPoint(18).click();
  dailyPoint(0).click();
  eq(dailyFeedback().includes("答对了"), true, "forward mate is also accepted");
  dailyButton("return").click();
  eq(get(".xq-daily"), null, "return removes the exercise");
  eq(point(54).getAttribute("aria-pressed"), "true", "live selection preserved");
  eq(text(1), "车", "live board preserved");
  eq(liveWrites, 0, "daily exercise does not write the game slot");
  eq(searches.length, searchesBeforeDaily, "daily exercise uses no engine");
  get('[data-xq-cmd="daily"]').click();
  eq(get(".xq-daily time").dateTime, "2026-12-04", "reentering keeps the same puzzle date");
  eq(get(".xq-daily .xq-status h2").textContent, "车马两路", "reentering keeps the same puzzle");
  release();
  eq(root.childElementCount, 0, "leaving the table also cleans up the exercise");
  window.Date = RealDate;

  eq(hasUnfinishedCpu(), false, "clean CPU slot");
  const previousSearchCount = searches.length;
  const previousCancelCount = cancelled.length;
  release = mountCpu(root);
  await tick();
  get(".xq-cpu-setup select").value = "black";
  eq(get(".xq-cpu-setup [data-xq-cpu-level]").value, "standard", "new match defaults to standard");
  get(".xq-cpu-setup [data-xq-cpu-level]").value = "beginner";
  get('[data-xq-cpu="start"]').click();
  const cpuSlot = "dragon-kings-table.cpu.xiangqi";
  const played = () => JSON.parse(JSON.parse(localStorage.getItem(cpuSlot)).game).moves.length;
  const difficulty = () => JSON.parse(localStorage.getItem(cpuSlot)).difficulty;
  eq(difficulty(), "beginner", "opening uses the selected difficulty");
  const source = () => get("[data-xq-cpu-source]").textContent;
  if (native) {
    const beforePause = searches[previousSearchCount];
    eq(beforePause.moves.length, 0, "Red starts from the opening");
    window.dispatchEvent(new Event("pagehide"));
    eq(cancelled[previousCancelCount], beforePause.requestId, "background cancels native CPU request");
    beforePause.resolve(["bestmove b2e2"]);
    await tick();
    eq(played(), 0, "late native result cannot play while hidden");
    window.dispatchEvent(new Event("pageshow"));
    const resumed = searches[previousSearchCount + 1];
    eq(resumed.requestId === beforePause.requestId, false, "return starts a fresh request");
    release();
    eq(cancelled[previousCancelCount + 1], resumed.requestId, "leaving CPU cancels native request");
    resumed.resolve(["bestmove b2e2"]);
    await tick();
    eq(played(), 0, "late native result cannot play after leaving");
    release = mountCpu(root);
    await tick();
    searches[previousSearchCount + 2].reject("engine unavailable");
    await tick();
    await tick();
    eq(source(), "对手 · 基础电脑（皮卡鱼不可用）", "failed native engine fallback label");
  } else {
    await tick();
    eq(source(), "对手 · 基础电脑", "Android fallback label");
    eq(searches.length, previousSearchCount, "Android CPU never calls Pikafish");
  }
  eq(status(), "轮到你", "basic opponent plays Red");
  eq(hasUnfinishedCpu(), true, "public continuation check");
  const own = localStorage.getItem(cpuSlot);
  eq(played(), 1, "basic opponent commits one ply");
  release();
  release = mountCpu(root);
  eq(localStorage.getItem(cpuSlot), own, "CPU slot resumes on current turn");
  const cpu = name => get('[data-xq-cpu="' + name + '"]');
  const beforeUndo = searches.length;
  cpu("undo").click();
  eq(played(), 0, "undo removes the CPU opening");
  eq(status(), "等待继续电脑落子", "CPU waits for explicit continuation");
  eq(cpu("undo").disabled, true, "opening cannot be undone again");
  release();
  release = mountCpu(root);
  window.dispatchEvent(new Event("pageshow"));
  await tick();
  eq(played(), 0, "CPU wait survives remount and foreground");
  eq(difficulty(), "beginner", "undo and remount retain difficulty");
  eq(searches.length, beforeUndo, "paused CPU makes no IPC request");
  cpu("continue").click();
  if (native) {
    searches[beforeUndo].resolve(["bestmove b2e2"]);
    await tick();
    point(27).click(); point(36).click();
    const stale = searches[beforeUndo + 1];
    eq(stale.moves.join(" "), "b2e2 a6a5", "human move starts a new request");
    cpu("undo").click();
    eq(cancelled.at(-1), stale.requestId, "undo cancels the pending native CPU request");
    eq(status(), "轮到你", "undo of human move returns to the human");
    point(29).click(); point(38).click();
    const fresh = searches[beforeUndo + 2];
    stale.resolve(["bestmove b0c2"]);
    await tick();
    eq(played(), 2, "old result cannot play even on another CPU turn");
    eq(fresh.moves.join(" "), "b2e2 c6c5", "fresh search follows the replacement move");
    fresh.resolve(["bestmove b0c2"]);
  }
  await tick();
  eq(played(), native ? 3 : 1, "continue plays only the new CPU move");
  eq(difficulty(), "beginner", "continued CPU move retains difficulty");
  release();
  if (!native) {
    const position = importRecord("b2b9 a9b9");
    const old = { version: 1, human: "black", game: position };
    for (const [savedMatch, expectedTarget, label] of [
      [old, 67, "标准"],
      [{ ...old, difficulty: "beginner" }, 7, "入门"],
    ]) {
      localStorage.setItem(cpuSlot, JSON.stringify(savedMatch));
      release = mountCpu(root);
      await tick();
      await tick();
      const moves = JSON.parse(JSON.parse(localStorage.getItem(cpuSlot)).game).moves;
      eq(moves.length, 3, "resumed basic CPU plays one legal reply");
      eq(moves.at(-1)[1], expectedTarget, "basic CPU actually plays a different reply by level");
      eq(get(".xq-round").textContent.includes(label), true, "restored CPU displays selected level");
      release();
    }
  }

  const liveAnalyze = () => get("[data-xq-live-analyze]");
  const liveStatus = () => get("[data-xq-live-status]").textContent;
  const liveCandidates = () => get("[data-xq-live-candidates]");
  const latest = () => searches.at(-1);
  const command = name => get('[data-xq-cmd="' + name + '"]').click();
  let liveRaw = importRecord("b2e2");
  release = mount(root, { read: () => liveRaw, write: value => { liveRaw = value; } });
  await tick();
  if (!native) {
    eq(liveAnalyze().disabled, true, "analysis unavailable on Android without native engine");
    eq(liveStatus().includes("暂无可用的皮卡鱼"), true, "platform status names the unavailable engine");
    point(1).click(); point(20).click();
    eq(JSON.parse(liveRaw).moves.length, 2, "analysis availability does not stop local play");
  } else {
    liveAnalyze().click();
    eq(latest().moves.join(" "), "b2e2", "live analysis uses the entire position history");
    latest().resolve([
      "info depth 10 multipv 1 score cp -27 pv b9c7 b0c2",
      "info depth 10 multipv 2 score mate -3 pv b7e7",
      "info depth 10 multipv 3 score cp 10 pv b0c2",
      "bestmove b9c7",
    ]);
    await tick();
    eq(liveCandidates().childElementCount, 2, "live list excludes illegal candidates");
    eq(liveCandidates().textContent.includes("+27 cp"), true, "Black evaluation is flipped to the Red side");
    eq(liveCandidates().textContent.includes("红方将杀 3 步"), true, "mate remains a distinct score");
    eq(point(1).classList.contains("xq-recommend-from"), true, "board identifies the suggested origin");
    eq(point(20).classList.contains("xq-recommend-to"), true, "board identifies the suggested destination");
    eq(liveRaw, importRecord("b2e2"), "recommendation does not submit or save a move");

    liveAnalyze().click();
    const beforeMove = latest();
    point(1).click(); point(20).click();
    eq(cancelled.at(-1), beforeMove.requestId, "live legal move cancels analysis");
    beforeMove.resolve(["bestmove b9c7"]);
    await tick();
    eq(liveCandidates().childElementCount, 0, "late reply cannot mark a changed position");
    eq(point(20).classList.contains("xq-recommend-to"), false, "old board recommendation cleared");

    liveAnalyze().click();
    const beforeUndo = latest();
    command("undo");
    eq(cancelled.at(-1), beforeUndo.requestId, "live undo cancels analysis");
    liveAnalyze().click();
    const beforeRestart = latest();
    command("restart");
    eq(cancelled.at(-1), beforeRestart.requestId, "restart dialog cancels analysis");
    command("confirm");
    liveAnalyze().click();
    eq(latest().moves.length, 0, "new game analyzes its own opening");
    window.dispatchEvent(new Event("pagehide"));
    eq(cancelled.at(-1), latest().requestId, "background cancels live analysis");
    window.dispatchEvent(new Event("pageshow"));
    liveAnalyze().click();
    latest().reject("缺少 pikafish.nnue");
    await tick();
    eq(liveStatus().includes("皮卡鱼分析不可用"), true, "failed engine is identified");
    eq(liveCandidates().childElementCount, 0, "engine failure displays no fake score");

    liveAnalyze().click();
    command("rules");
    eq(cancelled.at(-1), latest().requestId, "opening a table activity cancels old analysis");
  }
  release();

  if (native) {
    localStorage.removeItem(cpuSlot);
    release = mountCpu(root);
    await tick();
    const cpuButton = name => get('[data-xq-cpu="' + name + '"]');
    eq(liveAnalyze().disabled, true, "CPU analysis waits for a game");
    cpuButton("start").click();
    liveAnalyze().click();
    const humanAnalysis = latest();
    point(64).click(); point(67).click();
    const cpuReply = latest();
    eq(cancelled.at(-1), humanAnalysis.requestId, "human analysis is cancelled before the CPU reply");
    eq(cpuReply.moves.join(" "), "b2e2", "CPU searches the committed move");
    eq(liveAnalyze().disabled, true, "analysis is disabled during CPU turn");
    humanAnalysis.resolve(["bestmove b2e2"]);
    cpuReply.resolve(["bestmove b9c7"]);
    await tick();
    eq(played(), 2, "only the CPU reply lands");
    eq(liveCandidates().childElementCount, 0, "cancelled player analysis stays cleared");
    eq(liveAnalyze().disabled, false, "analysis is available on the next human turn");
    liveAnalyze().click();
    const onLeave = latest();
    release();
    eq(cancelled.at(-1), onLeave.requestId, "leaving the CPU table cancels live analysis");
    onLeave.resolve(["bestmove b0c2"]);
    await tick();
    eq(played(), 2, "late player analysis cannot save anything");
  }

  if (android) {
    const oldMatch = JSON.stringify({ version: 1, human: "red", game: importRecord("b2e2") });
    localStorage.setItem(cpuSlot, oldMatch);
    eq(hasUnfinishedCpu(), true, "legacy slot readable before any engine probe");
    const beforeProbe = searches.length;
    let resolveProbe;
    nextProbe = () => new Promise(resolve => { resolveProbe = resolve; });
    release = mountCpu(root);
    eq(liveAnalyze().disabled, true, "analysis waits for the capability reply");
    eq(source(), "对手 · 正在检查皮卡鱼…", "pending engine check is visible");
    eq(searches.length, beforeProbe, "awaiting capability does not search yet");
    eq(localStorage.getItem(cpuSlot), oldMatch, "pending capability does not rewrite old slot");
    release();
    resolveProbe(true);
    await tick();
    eq(searches.length, beforeProbe, "capability arriving after unmount cannot start a search");

    nextProbe = () => new Promise(resolve => { resolveProbe = resolve; });
    release = mountCpu(root);
    window.dispatchEvent(new Event("pagehide"));
    resolveProbe(true);
    await tick();
    eq(searches.length, beforeProbe, "capability arriving in background cannot start a search");
    eq(localStorage.getItem(cpuSlot), oldMatch, "old slot stays intact until a move is committed");
    window.dispatchEvent(new Event("pageshow"));
    eq(searches.length, beforeProbe + 1, "newly available engine resumes exactly once");
    eq(latest().moves.join(" "), "b2e2", "installed engine gets legacy position with full prefix");
    latest().resolve(["bestmove b9c7"]);
    await tick();
    eq(played(), 2, "engine adds a single legal reply to legacy slot");
    eq(difficulty(), "standard", "upgraded app keeps the legacy difficulty policy");
    eq(source(), "对手 · 皮卡鱼", "confirmed engine labels its actual move");
    release();

    nextProbe = () => Promise.reject("unknown command");
    release = mountCpu(root);
    await tick();
    eq(source(), "对手 · 基础电脑", "older Android bridge falls back to basic CPU");
    eq(liveAnalyze().disabled, true, "older Android bridge cannot start analysis");
    eq(played(), 2, "capability failure preserves the readable game");
    release();
    eq(capabilityCalls > 0, true, "Android checks the native capability");
  } else {
    eq(capabilityCalls, 0, "desktop behavior does not query the Android capability");
  }
  const exportRaw = importRecord("b2b9 a9b9");
  const saveIccs = extension => get('[data-xq-iccs-save="' + extension + '"]');
  const iccsText = () => get("[data-xq-iccs-text]");
  const iccsStatus = () => get("[data-xq-iccs-status]").textContent;
  release = mountReplay(root, exportRaw);
  ply(1).click();
  get("[data-xq-branch]").click();
  point(19).click(); point(22).click();
  get(".xq-iccs-export summary").click();
  eq(status(), "红方行棋", "interactive trial has a real branch move");
  eq(iccsText().value, "b2b9 a9b9", "preview is the entire mainline even in a branch");
  eq(iccsText().readOnly, true, "viewing cannot edit the mainline");
  eq(root.scrollWidth <= root.clientWidth, true, "ICCS details fit a 304px host");
  saveIccs("iccs").click();
  await tick();
  eq(iccsStatus(), "已取消保存。", "file picker cancellation is reported");
  eq(savedFiles.length, 0, "cancellation writes no file");
  for (const extension of ["iccs", "txt"]) {
    pickSavePath = () => "/test/选择的 棋谱." + extension;
    saveIccs(extension).click();
    await tick();
    eq(iccsStatus(), "已保存 ICCS 正谱。", "file save status");
    eq(saveDialogs.at(-1).defaultPath, "xiangqi." + extension, "selected extension sets filename");
    eq(saveDialogs.at(-1).filters[0].extensions.join(","), extension, "selected extension sets filter");
    eq(savedFiles.at(-1)[0], pickSavePath(), "file write uses the returned path");
    eq(savedFiles.at(-1)[1], iccsText().value, "file bytes match the plain preview");
    eq(importRecord(savedFiles.at(-1)[1]), exportRaw, "saved text round-trips to the mainline");
  }
  denyFileWrite = true;
  saveIccs("iccs").click();
  await tick();
  eq(iccsStatus().includes("失败"), true, "failed native write is actionable");
  eq(saveIccs("txt").disabled, false, "failed write allows retry");
  denyFileWrite = false;
  let finishPicker;
  pickSavePath = () => new Promise(resolve => { finishPicker = resolve; });
  saveIccs("iccs").click();
  eq(saveIccs("txt").disabled, true, "only one picker at a time");
  release();
  finishPicker("/test/离开后.iccs");
  await tick();
  eq(savedFiles.length, 2, "unmount prevents a stale picker from writing");
  release = mountReplay(root, '{"version":1,"moves":[]}');
  get(".xq-iccs-export summary").click();
  eq(iccsText().hidden, true, "empty game has no empty export field");
  eq(get("[data-xq-iccs-empty]").hidden, false, "empty game has a visible explanation");
  eq(saveIccs("iccs").disabled && saveIccs("txt").disabled, true, "empty game cannot be saved as ICCS");
  eq(get("[data-xq-compare]").hidden, true, "empty game has no next move to compare");
  release();

  release = mountReplay(root, importRecord("b2e2 h9g7"));
  await tick();
  const compare = () => get("[data-xq-compare]");
  const comparison = () => get("[data-xq-comparison]");
  const blackReply = [
    ["info depth 9 score cp 21 pv b9c7", "bestmove b9c7"],
    ["info depth 11 score cp 10 pv h9g7", "bestmove h9g7"],
  ];
  eq(comparisons.length, 0, "opening a record does not evaluate it");
  eq(compare().disabled, !native, "only Pikafish can score moves");
  if (native) {
    compare().click();
    const redSearch = comparisons.at(-1);
    eq(redSearch.moves.length, 0, "opening comparison sends empty history");
    eq(redSearch.actual, "b2e2", "opening comparison sends the red move separately");
    eq(get("[data-xq-analyze]").disabled, true, "comparison and analysis share one request");
    ply(1).click();
    eq(cancelled.at(-1), redSearch.requestId, "changing moves cancels comparison");
    compare().click();
    const blackSearch = comparisons.at(-1);
    eq(blackSearch.moves.join(" "), "b2e2", "comparison sends the complete pre-move prefix");
    eq(blackSearch.actual, "h9g7", "comparison sends the actual black move");
    redSearch.resolve(blackReply);
    await tick();
    eq(comparison().textContent, "", "stale response cannot render");
    blackSearch.resolve(blackReply);
    await tick();
    eq(comparison().textContent.includes("黑方行棋视角"), true, "black scores are shown for Black");
    eq(comparison().textContent.includes("正谱实走 · 马8进7 · +10 cp"), true, "played score uses Chinese notation and Black sign");
    eq(comparison().textContent.includes("首选 − 实走 · +11 cp"), true, "same-budget exact difference is displayed");
    eq(comparison().textContent.includes("实走即首选"), false, "different moves are not marked as reused");
    compare().click();
    const bestMatches = [["info depth 11 score cp 10 pv h9g7", "bestmove h9g7"], null];
    comparisons.at(-1).resolve(bestMatches);
    await tick();
    eq(comparison().textContent.includes("正谱实走 · 马8进7 · +10 cp · 实走即首选"), true, "reused first choice is explicitly marked");
    eq(comparison().textContent.includes("首选 − 实走 · 0 cp"), true, "exact reused score displays a zero difference");
    eq(comparison().textContent.includes("Pikafish 首选 ·"), false, "reused first choice appears only once");
    eq(root.scrollWidth <= root.clientWidth, true, "comparison fits a 304px host");
    get("[data-xq-branch]").click();
    eq(compare().hidden, true, "trial branch has no recorded move to score");
    eq(comparison().textContent, "", "entering trial clears comparison");
    get("[data-xq-return]").click();
    compare().click();
    comparisons.at(-1).resolve([["bestmove b9c7"], null]);
    await tick();
    eq(comparison().textContent, "", "false reuse produces no result");
    eq(analysisStatus().includes("最终首选与正谱实走不符"), true, "false reuse reports the mismatch");
    seek("last").click();
    eq(compare().hidden, true, "last position has no next move to score");
    seek("prev").click();
    compare().click();
    const cancelledSearch = comparisons.at(-1);
    get("[data-xq-cancel]").click();
    eq(cancelled.at(-1), cancelledSearch.requestId, "manual cancellation targets comparison");
    cancelledSearch.resolve(bestMatches);
    await tick();
    eq(comparison().textContent, "", "manually cancelled response stays cleared");
    compare().click();
    const backgroundSearch = comparisons.at(-1);
    window.dispatchEvent(new Event("pagehide"));
    eq(cancelled.at(-1), backgroundSearch.requestId, "going to the background cancels comparison");
    backgroundSearch.resolve(blackReply);
    window.dispatchEvent(new Event("pageshow"));
    await tick();
    eq(comparison().textContent, "", "resuming does not restore discarded scores");
    compare().click();
    const leaving = comparisons.at(-1);
    release();
    eq(cancelled.at(-1), leaving.requestId, "leaving cancels comparison");
    leaving.resolve(blackReply);
    await tick();
    eq(root.childElementCount, 0, "late comparison cannot reopen replay");
  } else {
    compare().click();
    eq(comparisons.length, 0, "no engine means no scoring request");
    release();
  }

  const lan = createLanBoard();
  const actions = [];
  const onAction = action => actions.push(action);
  const renderLan = (seat, interactive, callback = onAction) => lan.render(root, seat, interactive, callback);
  const lanPoint = square => point(iccsPoint(square));
  const lanStatus = () => get(".xq-lan-board h2").textContent;
  const firstVisible = () => get(".xq-lan-board .xq-point");
  renderLan("first", true);
  const mounted = get(".xq-lan-board");
  const initial = lan.snapshot("lan-test");
  eq(lanStatus(), "红方行棋", "red starts the LAN game");
  eq(firstVisible(), lanPoint("a9"), "red sees black's base at the top");
  lanPoint("b2").click();
  eq(lanPoint("b9").classList.contains("xq-target"), true, "LAN marks a legal cannon capture");
  renderLan("first", true, action => actions.push("new:" + action));
  eq(get(".xq-lan-board"), mounted, "render reuses the mounted board");
  eq(get(".xq-lan-board").querySelectorAll(".xq-point").length, 90, "render does not duplicate cells");
  lanPoint("b9").click();
  eq(actions.join(" "), "new:b2b9", "coordinate callback fires once and uses the latest host callback");
  eq(lan.snapshot("lan-test"), initial, "submitting a proposed move leaves the position unchanged");
  for (const [seat, action] of [["second", "b2b9"], ["first", "b2b8"], ["first", "b2-b9"], ["first", "B2B9"], ["first", "b2b9\n"], ["first", "b0b0"]]) {
    eq(lan.apply(seat, action), false, "reject " + seat + " " + action);
    eq(lan.snapshot("lan-test"), initial, "rejected action is atomic");
  }
  const hostsBefore = searches.length;
  eq(lan.apply("first", "b2b9"), true, "accept the confirmed red capture");
  renderLan("first", true);
  eq(lanStatus(), "黑方行棋", "accepted capture advances the turn");
  eq(lanPoint("b9").textContent, "炮", "accepted capture advances the board");
  eq(lanPoint("b9").disabled, true, "the other seat's turn disables input");
  renderLan("second", true);
  eq(firstVisible(), lanPoint("i0"), "black perspective rotates both axes");
  eq(firstVisible().getAttribute("aria-label").startsWith("左起第1列，上起第1行"), true, "black perspective labels the visible square");
  lanPoint("a9").focus();
  lanPoint("a9").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  eq(document.activeElement, lanPoint("b9"), "arrow keys follow the rotated board");
  lanPoint("a9").click();
  renderLan("second", false);
  eq(lanPoint("a9").disabled, true, "host can pause the current seat");
  lanPoint("b9").click();
  renderLan("second", true);
  eq(lanPoint("a9").getAttribute("aria-pressed"), "false", "pause clears stale selection");
  lanPoint("a9").click();
  lanPoint("b9").click();
  eq(actions.join(" "), "new:b2b9 a9b9", "black actions keep canonical ICCS");
  eq(lan.apply("second", "a9b9"), true, "accept the confirmed black capture");
  const resignedSnapshot = lan.snapshot("lan-test", "first");
  eq(describeRecord(resignedSnapshot).result, "黑方胜 · 红方认输", "archive records a resigning seat");
  eq(lan.status().ended, false, "taking a resignation snapshot leaves the adapter unchanged");
  eq(root.scrollWidth <= root.clientWidth, true, "LAN board fits 304 px");
  eq(searches.length, hostsBefore, "LAN board does not invoke an engine");

  const quiet = ("a3a4 " + "b9c7 b0c2 c7b9 c2b0 ".repeat(3)).trim().split(" ");
  const checking = ("a3a4 d9e8 a4a5 e8d7 a0a4 f9e8 a4d4 e8f7 d4d7 a6a5 d7d8 i6i5 " +
    "d8e8 e9d9 e8d8 d9e9 ".repeat(3)).trim().split(" ");
  for (const [moves, ending, rejected] of [[quiet, "和棋 · 四次重复", "a6a5"], [checking, "黑方胜 · 单方长将", "d8e8"]]) {
    let expected;
    for (let pass = 0; pass < 2; pass++) {
      lan.reset();
      eq(lan.snapshot("lan-test"), initial, "reset restores the standard opening");
      moves.forEach((action, index) => eq(lan.apply(index % 2 ? "second" : "first", action), true, "replay " + action));
      eq(lan.status().text, ending, "apply retains the repetition verdict");
      eq(lan.status().ended, true, "terminal verdict freezes the LAN match");
      const snapshot = lan.snapshot("lan-test");
      eq(describeRecord(snapshot).result, ending, "terminal verdict restores in the library");
      if (expected) eq(snapshot, expected, "reset and replay reproduce the snapshot byte for byte");
      expected = snapshot;
      eq(lan.apply(moves.length % 2 ? "second" : "first", rejected), false, "reject a move after terminal");
    }
    renderLan(moves.length % 2 ? "second" : "first", true);
    eq(get(".xq-lan-board").querySelectorAll(".xq-point:disabled").length, 90, "terminal board disables every point");
  }
  const closeLanReplay = mountReplay(root, resignedSnapshot);
  eq(status(), "红方行棋", "resignation archive can be replayed from the opening");
  seek("last").click();
  eq(status(), "黑方胜 · 红方认输", "resignation shows at the last frame");
  eq(get("[data-xq-branch]").disabled, true, "a resigned archive's last frame is terminal");
  closeLanReplay();

  result.dataset.result = "pass";
} catch (error) {
  result.textContent = error.message;
  result.dataset.result = "fail";
} })().finally(() => fetch("/result", {
  method: "POST",
  body: JSON.stringify({ outcome: result.dataset.result, detail: result.textContent }),
}));
`;

test("Chromium plays Xiangqi exercises, reviews, and CPU with or without Pikafish", { skip: !browser, timeout: 60000 }, async t => {
  await t.test("Android without Pikafish", () => verifyBrowser("android", false));
  await t.test("Android with Pikafish", () => verifyBrowser("android", true));
  await t.test("Windows", () => verifyBrowser("windows", false));
});

async function verifyBrowser(platform: string, installed: boolean): Promise<void> {
  const entry = "virtual:xiangqi-replay-smoke";
  const result = await build({
    configFile: false, logLevel: "silent",
    define: {
      "import.meta.env.TAURI_ENV_PLATFORM": JSON.stringify(platform),
      "import.meta.env.XIANGQI_TEST_PIKAFISH": JSON.stringify(installed),
    },
    plugins: [{
      name: "xiangqi-replay-test",
      resolveId(id) { return id === entry ? "\0" + entry : undefined; },
      load(id) { return id === "\0" + entry ? fixture : undefined; },
    }],
    build: { write: false, rollupOptions: { input: entry, output: { entryFileNames: "fixture.js" } } },
  });
  assert.ok("output" in result);
  const files = new Map(result.output.map(file => ["/" + file.fileName, file.type === "chunk" ? file.code : file.source]));
  const css = [...files.keys()].find(path => path.endsWith(".css"));
  assert.ok(css);
  files.set("/", '<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="' + css +
    '"><main></main><output></output><script type="module" src="/fixture.js"></script></html>');
  type Outcome = { outcome: string; detail: string };
  let report!: (result: Outcome) => void;
  let fail!: (error: unknown) => void;
  const done = new Promise<Outcome>((resolve, reject) => { report = resolve; fail = reject; });
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    if (path === "/result" && req.method === "POST") {
      req.setEncoding("utf8");
      let body = "";
      req.on("data", chunk => { body += chunk; });
      req.on("end", () => {
        res.writeHead(204).end();
        try { report(JSON.parse(body)); } catch (error) { fail(error); }
      });
      return;
    }
    const body = files.get(path);
    res.writeHead(body === undefined ? 404 : 200, {
      "Content-Security-Policy": "default-src 'self'; style-src 'self'",
      "Content-Type": path.endsWith(".css") ? "text/css" : path.endsWith(".js") ? "application/javascript" : "text/html; charset=utf-8",
    }).end(body);
  });
  const scratch = resolve(tmpdir());
  const profile = await mkdtemp(join(scratch, "xq-replay-test-"));
  try {
    await new Promise<void>((ok, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", ok); });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const child = spawn(browser!, [
      "--headless", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
      "--user-data-dir=" + profile, "http://127.0.0.1:" + address.port,
    ], { stdio: "ignore", windowsHide: true });
    child.once("error", fail);
    const closed = new Promise<void>(resolve => child.once("close", () => {
      fail(new Error("Chromium exited before reporting the test result"));
      resolve();
    }));
    const timeout = setTimeout(() => fail(new Error("Chromium never reported the test result")), 15000);
    try {
      const result = await done;
      assert.equal(result.outcome, "pass", result.detail);
    } finally {
      clearTimeout(timeout);
      child.kill();
      await closed;
    }
  } finally {
    server.closeAllConnections();
    server.close();
    assert.equal(dirname(profile), scratch);
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
}
