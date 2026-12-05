import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { build } from "vite";

const browser = process.env.GO_ANDROID_BROWSER;
const fixture = String.raw`
import { mount, mountCpu, mountReplay, restoreCpuMatch, goCpuStorageKey } from "/src/variants/go/index.ts";
import { mountLessons } from "/src/variants/go/lesson-ui.ts";
import { createLanBoard } from "/src/variants/go/lan-board.ts";
import { applyAction, createGame, restoreGame, saveGame, white } from "/src/variants/go/rules.ts";
import { newCpuMatch, saveCpuMatch } from "/src/variants/go/cpu.ts";
const root = document.querySelector("main"), result = document.querySelector("output");
const get = selector => root.querySelector(selector);
const getAllPoints = () => root.querySelectorAll("[data-go-point]").length;
const cmd = name => get('[data-go-cmd="' + name + '"]');
const assert = (condition, text) => { if (!condition) throw new Error(text); };
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
async function until(predicate, text) {
  for (let tries = 0; tries < 80; tries++) {
    if (predicate()) return;
    await tick();
  }
  throw new Error(text);
}
const record = saveGame(createGame(9));
const cpuMoves = () => restoreCpuMatch(localStorage.getItem(goCpuStorageKey) ?? "")?.game.moves;
const captures = [], cancellations = [];
let engine = false, failSearch = false;
let engineKey = "model-a", holdScan = false, releaseScan;
let holdReply = false, releaseReply;
Object.defineProperty(document, "hidden", {value:false});
window.__TAURI_INTERNALS__ = {
  async invoke(command, args) {
    if (command === "go_katago_available") return engine;
    if (command === "go_scan_engine_identity") return engine ? engineKey : null;
    if (command === "cancel_table_analysis") { cancellations.push(args.requestId); return null; }
    if (command !== "go_review_search") throw new Error("Unexpected IPC " + command);
    captures.push(args);
    if (failSearch) throw new Error("Engine exited");
    if (args.scanTurns) {
      if (holdScan && args.scanTurns[0] === 6) await new Promise(resolve => { releaseScan = resolve; });
      return args.scanTurns.map(turnNumber => ({
        turnNumber, isDuringSearch: false, moveInfos: [],
        rootInfo: {
          currentPlayer: turnNumber % 2 ? "W" : "B", visits: 32,
          scoreLead: turnNumber % 2 ? 2 : 11, winrate: 0.25,
        },
      }));
    }
    if (holdReply) await new Promise(resolve => { releaseReply = resolve; });
    const metrics = { scoreLead:1.2, winrate:.52, visits:args.cpuDifficulty === "beginner" ? 64 : 128 };
    const move = args.moves.includes("D4") ? "E5" : "D4";
    return {
      turnNumber:args.moves.length, isDuringSearch:false,
      rootInfo:{ ...metrics, currentPlayer:args.moves.length % 2 ? "W" : "B" },
      moveInfos:[{ ...metrics, move, order:0, pv:[move,"pass","C3"] }],
    };
  }
};

void (async () => { try {
  let unmount = mount(root, {read:() => record, write:() => {}});
  await until(() => get("[data-go-live-analysis-status]").textContent.includes("尚无本机 KataGo"), "missing engine on live board");
  assert(cmd("live-analyze").disabled, "live analysis must be disabled without the engine");
  unmount();
  unmount = mountReplay(root, record);
  await until(() => get("[data-go-analysis-notice]").textContent.includes("尚无本机 KataGo"), "missing engine in replay");
  assert(cmd("analyze").disabled, "read-only replay remains available without the engine");
  unmount();

  engine = true;
  unmount = mount(root, {read:() => record, write:() => {}});
  await until(() => !cmd("live-analyze").disabled, "native analysis button");
  cmd("live-analyze").click();
  await until(() => get("[data-go-live-analysis-result]"), "local engine analysis score");
  assert(captures.at(-1).cpuDifficulty === undefined, "live analysis does not use the CPU profile");
  unmount();
  unmount = mountReplay(root, record);
  await until(() => !cmd("analyze").disabled, "native replay analysis button");
  cmd("analyze").click();
  await until(() => get("[data-go-analysis-result]"), "replay engine analysis score");
  get("[data-go-trial-seat]").value = "2";
  cmd("trial").click();
  await until(() => get(".go-stone"), "native reply in replay branch");
  assert(get("[data-go-point='48'] .go-stone"), "native player uses reported D4 candidate");
  assert(captures.at(-1).cpuDifficulty === "standard", "replay trial defaults to standard");
  unmount();
  unmount = mountCpu(root);
  assert(get("[data-go-cpu-board-name]").textContent === "19 路棋盘" && !get("[data-go-cpu-size]"), "new CPU opens at 19 lines without a selector");
  get("[data-go-cpu-seat]").value = "2";
  get("[data-go-cpu-difficulty]").value = "beginner";
  cmd("start-cpu").click();
  await until(() => cpuMoves() === 1, "native reply in CPU game");
  assert(get("[data-go-point='288'] .go-stone") && captures.at(-1).size === 19, "new CPU game sends 19 lines and uses the reported D4 candidate");
  assert(captures.at(-1).cpuDifficulty === "beginner" && get("[data-go-cpu-budget]").textContent.includes("64"), "CPU uses and displays the selected beginner budget");
  unmount();
  localStorage.removeItem(goCpuStorageKey);
  failSearch = true;
  unmount = mountCpu(root);
  get("[data-go-cpu-seat]").value = "2";
  cmd("start-cpu").click();
  await until(() => cpuMoves() === 1, "failed native bridge falls back to a basic move");
  assert(root.textContent.includes("已切换到基础电脑"), "CPU fallback is identified in the UI");
  assert(captures.length === 5, "only engine-enabled views request native search");
  unmount();

  failSearch = false;
  const liveCpu = localStorage.getItem(goCpuStorageKey);
  const board = () => get("[data-go-board]").innerHTML;
  const heading = () => get("[data-go-trial] h2")?.textContent;
  const variation = () => get("[data-go-variation-progress]").textContent;
  const seat = value => {
    const select = get("[data-go-trial-seat]");
    select.value = value;
    select.dispatchEvent(new Event("change"));
  };
  const openPv = async () => {
    cmd("analyze").click();
    await until(() => get("[data-go-variation-open]"), "recommended line");
    get("[data-go-variation-open]").click();
  };
  unmount = mountReplay(root, record);
  await until(() => !cmd("analyze").disabled, "analysis before PV trial");
  await openPv();
  const previewBoard = board(), previewStep = variation(), previewCalls = captures.length;
  cmd("variation-trial").click();
  assert(get("[data-go-variation-setup] [data-go-trial-seat]"), "shared setup under the preview");
  seat("1");
  get("[data-go-trial-difficulty]").value = "beginner";
  get("[data-go-trial-engine]").value = "basic";
  cmd("variation-cancel-setup").click();
  assert(board() === previewBoard && variation() === previewStep, "cancelling keeps the variation position");
  assert(captures.length === previewCalls && !heading(), "setup and cancel cannot start a trial");
  cmd("variation-trial").click();
  assert(get("[data-go-trial-seat]").value === "manual" && get("[data-go-trial-engine]").value === "katago",
    "cancel restores the former selections");
  assert(get("[data-go-trial-difficulty]").value === "standard", "cancel restores the former difficulty");
  cmd("trial").click();
  assert(heading() === "临时试走 · 1 手" && captures.length === previewCalls, "manual starts from PV with no call");
  cmd("trial-undo").click();
  assert(heading() === "临时试走 · 0 手" && cmd("trial-undo").disabled, "undo stops at the original fork");
  cmd("clear-trial").click();

  await openPv();
  cmd("variation-trial").click();
  seat("1");
  get("[data-go-trial-difficulty]").value = "beginner";
  const beforeNative = captures.length;
  holdReply = true;
  cmd("trial").click();
  window.dispatchEvent(new Event("pageshow"));
  await until(() => releaseReply, "KataGo scheduled from PV");
  assert(captures.length === beforeNative + 1, "computer first must schedule exactly one request");
  assert(JSON.stringify(captures.at(-1).moves) === '["D4"]', "first reply sends the full PV prefix");
  assert(captures.at(-1).cpuDifficulty === "beginner", "PV trial sends its selected difficulty");
  holdReply = false;
  releaseReply();
  await until(() => heading() === "临时试走 · 2 手", "KataGo replied");
  cmd("trial-undo").click();
  assert(heading() === "临时试走 · 1 手" && !cmd("trial-continue").hidden, "undo the reply waits for Continue");
  await tick();
  assert(captures.length === beforeNative + 1, "undo cannot reissue a reply");
  releaseReply = undefined;
  holdReply = true;
  cmd("trial-continue").click();
  await until(() => releaseReply, "explicit Continue sends a new reply request");
  assert(captures.length === beforeNative + 2 && captures.at(-1).requestId !== captures.at(-2).requestId, "new reply identity");
  assert(captures.at(-1).cpuDifficulty === "beginner", "resuming PV trial retains its selected difficulty");
  cmd("clear-trial").click();
  holdReply = false;
  releaseReply();
  await tick();
  assert(cancellations.includes(captures.at(-1).requestId) && !heading() && !get(".go-stone"),
    "late CPU response cannot modify the original board");

  await openPv();
  cmd("variation-next").click();
  assert(variation().includes("停着"), "variation contains a pass");
  cmd("variation-trial").click();
  seat("2");
  get("[data-go-trial-engine]").value = "basic";
  const beforeBasic = captures.length;
  cmd("trial").click();
  await until(() => heading() === "临时试走 · 3 手", "basic computer replied from PV");
  assert(get("[data-go-trial]").textContent.includes("你执白 · 基础电脑"), "basic computer is labelled");
  assert(captures.length === beforeBasic, "basic player does not call KataGo");
  assert(localStorage.getItem(goCpuStorageKey) === liveCpu, "trial does not write the live CPU slot");
  unmount();

  const archive = offset => {
    const game = createGame(9);
    for (let i = 0; i < 8; i++) assert(!applyAction(game, {type:"play", point:i + offset}), "legal archive fixture");
    return saveGame(game);
  };
  const first = archive(0), other = archive(9);
  const openArchive = async raw => {
    unmount = mountReplay(root, raw);
    await until(() => !cmd("scan-start").disabled, "scan report checked");
  };
  const scanState = () => get("[data-go-scan-status]").textContent;
  const selectChart = step => {
    const range = get("[data-go-whole-game] input");
    range.value = step;
    range.dispatchEvent(new Event("input"));
  };
  await openArchive(first);
  holdScan = true;
  cmd("scan-start").click();
  await until(() => releaseScan, "the first scan batch completed");
  get('[data-go-scan-metric="winrate"]').click();
  const beforeReopen = captures.length;
  const oldScan = captures.at(-1).requestId;
  unmount();
  assert(cancellations.includes(oldScan), "leaving cancels the old scan immediately");
  await openArchive(other);
  assert(get("[data-go-scan-output]").hidden && captures.length === beforeReopen, "same size and length cannot reuse another report");
  unmount();
  await openArchive(first);
  assert(scanState().includes("已暂停 · 已处理 6 / 9"), "partial report is restored from the same record");
  assert(get('[data-go-scan-metric="winrate"]').getAttribute("aria-pressed") === "true", "report restores its chosen metric");
  selectChart(6);
  holdScan = false;
  releaseScan();
  await tick();
  assert(get("[data-go-scan-selection]").textContent.includes("暂未扫描"), "late old tail is discarded after reopen");
  assert(captures.length === beforeReopen, "reopening does not start a search");
  cmd("scan-start").click();
  await until(() => scanState().includes("扫描完成"), "resumed scan completes");
  assert(captures.length === beforeReopen + 1 &&
    captures.at(-1).scanTurns.join(",") === "6,7,8" && captures.at(-1).requestId !== oldScan, "resume searches only the tail");
  unmount();
  await openArchive(first);
  assert(scanState().includes("扫描完成"), "complete report is immediately available");
  get('[data-go-scan-metric="scoreLead"]').click();
  const key = get("[data-go-scan-key]");
  assert(key && key.textContent.includes("目"), "restored scores yield the original key moves");
  key.click();
  const keyPosition = get("[data-go-progress]").textContent;
  cmd("trial").click();
  cmd("trial-pass").click();
  assert(heading() === "临时试走 · 1 手" && get("[data-go-progress]").textContent === keyPosition,
    "a restored key move starts the correct trial");
  assert(captures.length === beforeReopen + 1, "reopen, chart switch and manual trial trigger no searches");
  unmount();
  engineKey = "model-b";
  await openArchive(first);
  assert(get("[data-go-scan-output]").hidden && captures.length === beforeReopen + 1, "a changed model invalidates the report");
  unmount();

  const beforeLesson = captures.length;
  unmount = mountLessons(root, () => {});
  const chooseLesson = index => {
    const picker = get("[data-go-lesson]");
    picker.selectedIndex = index;
    picker.dispatchEvent(new Event("change"));
  };
  const lessonPoint = point => get('.go-lessons [data-go-point="' + point + '"]');
  const lessonFeedback = () => get("[data-go-lesson-feedback]");
  chooseLesson(10);
  lessonPoint(40).click();
  assert(lessonFeedback().dataset.solved === "false" && !lessonPoint(40).querySelector(".go-stone"), "wrong atari leaves the board unchanged");
  cmd("retry-lesson").click();
  assert(!lessonFeedback().textContent, "retry clears the hint");
  lessonPoint(48).click();
  assert(lessonPoint(40).disabled && document.activeElement === cmd("show-lesson-move"), "scripted turn is stepped with the demonstration control");
  cmd("show-lesson-move").click();
  assert(lessonPoint(40).querySelector(".go-c2") && !lessonPoint(41).disabled, "one click advances exactly one ply");
  lessonPoint(41).click();
  for (let i = 0; i < 13; i++) cmd("show-lesson-move").click();
  lessonPoint(80).click();
  assert(lessonFeedback().dataset.solved === "true" && !get(".go-stone.go-c2"), "the edge capture removes the complete chain");
  cmd("next-lesson").click();
  lessonPoint(48).click();
  for (let i = 0; i < 10; i++) cmd("show-lesson-move").click();
  lessonPoint(69).click();
  assert(lessonFeedback().dataset.solved === "true" && lessonFeedback().textContent.includes("三口气"), "the same path connects to the breaker");
  assert(lessonPoint(39).querySelector(".go-c2") && lessonPoint(70).querySelector(".go-c2"), "the protected chain survives");
  cmd("next-lesson").click();
  assert(get("[data-go-lesson-prompt]").textContent.includes("已连续停着"), "scoring starts after two passes");
  assert(get(".go-count caption").textContent === "数子预览" && get("[data-go-lesson-confirm]").hidden, "review begins with marking");
  lessonPoint(70).click();
  assert(lessonFeedback().dataset.solved === "false" && !get(".go-dead"), "a wrong mark leaves the preview unchanged");
  cmd("retry-lesson").click();
  lessonPoint(2).click();
  assert(root.querySelectorAll(".go-dead").length === 2 && !get("[data-go-lesson-confirm]").hidden, "a single click marks both stones");
  cmd("confirm-white-lesson").click();
  assert(cmd("confirm-white-lesson").disabled && get(".go-count caption").textContent === "数子预览", "only one side has agreed");
  cmd("confirm-black-lesson").click();
  assert(lessonFeedback().dataset.solved === "true" && get(".go-count caption").textContent === "数子结果", "second confirmation reveals the final result");
  const scoring = get("[data-go-lesson-score]");
  assert(scoring.textContent.includes("42.25") && scoring.textContent.includes("白方胜 1.75 子"), "result explains komi and the margin");
  assert(root.clientWidth === 320 && root.scrollWidth === root.clientWidth && scoring.scrollWidth <= scoring.clientWidth,
    "the scoring table fits a narrow phone width");
  cmd("retry-lesson").click();
  assert(!get(".go-dead") && get(".go-count caption").textContent === "数子预览", "retry resets the score and markings");
  cmd("next-lesson").click();
  assert(get("[data-go-lesson-title]").textContent.includes("先手官子") && lessonPoint(75).disabled, "the first endgame move is guided");
  cmd("show-lesson-move").click();
  assert(lessonPoint(75).querySelector(".go-c1") && !lessonPoint(77).disabled, "a legal boundary move passes the turn to White");
  lessonPoint(8).click();
  assert(lessonFeedback().dataset.solved === "false" && !lessonPoint(8).querySelector(".go-stone"), "playing elsewhere does not meet the local goal");
  cmd("retry-lesson").click();
  assert(!lessonPoint(75).querySelector(".go-stone"), "retry restores the original boundary");
  cmd("show-lesson-move").click();
  lessonPoint(77).click();
  assert(lessonFeedback().dataset.solved === "true" && lessonPoint(77).querySelector(".go-c2"), "White connects and saves the chain");
  cmd("next-lesson").click();
  assert(get("[data-go-lesson-title]").textContent.includes("后手官子"), "the paired gote lesson follows");
  lessonPoint(2).click();
  assert(lessonFeedback().dataset.solved === "false" && !lessonPoint(2).querySelector(".go-stone"), "closing too narrowly leaves the exercise open");
  lessonPoint(3).click();
  assert(lessonPoint(3).querySelector(".go-c1") && !lessonPoint(77).disabled, "the requested black boundary lets White play elsewhere");
  lessonPoint(77).click();
  assert(lessonFeedback().dataset.solved === "true" && lessonPoint(77).querySelector(".go-c2"), "White collects the other corner");

  const hitLessonPoint = point => {
    const button = lessonPoint(point);
    button.scrollIntoView({block:"center", inline:"nearest"});
    const box = button.getBoundingClientRect();
    assert(box.width > 0 && box.height > 0, "the lesson point has a visible hit area");
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest("button");
    assert(hit === button, "the lesson point can be reached through its visible hit area");
    hit.click();
  };
  for (const width of [320, 360]) {
    root.style.width = width + "px";
    chooseLesson(15);
    const boardScroll = get(".go-lessons .go-scroll");
    assert(get("[data-go-lesson-size]").textContent === "19 路练习棋盘" && getAllPoints() === 361, "opening uses 19 lines");
    assert(root.clientWidth === width && root.scrollWidth === width && boardScroll.scrollWidth <= boardScroll.clientWidth,
      "19-line lesson fits without horizontal scrolling");
    lessonPoint(180).focus();
    lessonPoint(180).dispatchEvent(new KeyboardEvent("keydown", {key:"ArrowDown", bubbles:true, cancelable:true}));
    assert(document.activeElement === lessonPoint(199), "19-line lesson keyboard uses a 19-point row stride");
    hitLessonPoint(180);
    assert(lessonFeedback().dataset.solved === "false" && !lessonPoint(180).querySelector(".go-stone"), "the center misses the corner goal");
    cmd("retry-lesson").click();
    cmd("zoom").click();
    assert(boardScroll.scrollWidth > boardScroll.clientWidth && root.scrollWidth === width, "zoom scrolls inside the lesson board only");
    const corner = width === 320 ? 300 : 319; // Q4 star or Q3 small corner
    hitLessonPoint(corner);
    assert(boardScroll.scrollLeft > 0 && lessonFeedback().dataset.solved === "true" && lessonPoint(corner).querySelector(".go-c1"),
      "the far corner is reachable and accepts its shape");
    cmd("zoom").click();
    cmd("next-lesson").click();
    hitLessonPoint(width === 320 ? 43 : 97);
    cmd("show-lesson-move").click();
    assert(lessonPoint(72).querySelector(".go-c2"), "the same legal reply works after either low approach");
    hitLessonPoint(282);
    assert(lessonFeedback().dataset.solved === "true" && lessonPoint(282).querySelector(".go-c1"), "the enclosure is reachable at fit width");
  }
  root.style.removeProperty("width");
  chooseLesson(0);
  assert(get("[data-go-lesson-size]").textContent === "9 路练习棋盘" && getAllPoints() === 81, "switching back restores the 9-line lesson");
  assert(captures.length === beforeLesson, "lessons never dispatch KataGo requests");
  unmount();

  let localRaw = null;
  unmount = mount(root, {read:() => localRaw, write:value => { localRaw = value; }});
  assert(getAllPoints() === 361 && !get("[data-go-size]"), "new local board starts at 19 lines without a selector");
  cmd("start").click();
  assert(restoreGame(localRaw).size === 19, "new local snapshot records 19 lines");
  const scroll = get(".go-scroll");
  assert(root.clientWidth === 320 && scroll.scrollWidth <= scroll.clientWidth, "19-line board fits at 320 px");
  cmd("zoom").click();
  assert(scroll.scrollWidth > scroll.clientWidth && root.scrollWidth === root.clientWidth, "zoom scrolls the board within the narrow layout");
  scroll.scrollLeft = scroll.scrollWidth;
  assert(get('[data-go-point="360"]').getBoundingClientRect().right <= scroll.getBoundingClientRect().right + 1,
    "right corner can be exposed after zoom");
  cmd("zoom").click();
  unmount();

  localStorage.removeItem(goCpuStorageKey);
  unmount = mountCpu(root);
  await until(() => !get("[data-go-cpu-summary]").textContent.includes("正在检查"), "19-line black seat");
  cmd("start-cpu").click();
  get('[data-go-point="360"]').click();
  await until(() => cpuMoves() === 2, "19-line reply to the last corner");
  assert(captures.at(-1).size === 19 && captures.at(-1).moves.join() === "T1", "new CPU sends the 19-line corner from the black seat");
  unmount();

  for (const size of [9, 13]) {
    const legacy = createGame(size);
    assert(!applyAction(legacy, {type:"play", point:size * size - 1}), "legacy move");
    const snapshot = localRaw = saveGame(legacy);
    unmount = mount(root, {read:() => localRaw, write:value => { localRaw = value; }});
    assert(getAllPoints() === size * size && localRaw === snapshot, "old local board mounts unchanged");
    if (size === 13) {
      const savedCpu = localStorage.getItem(goCpuStorageKey);
      cmd("lessons").click();
      chooseLesson(16);
      lessonPoint(43).click();
      cmd("show-lesson-move").click();
      lessonPoint(282).click();
      assert(lessonFeedback().dataset.solved === "true", "the 19-line lesson can finish from a legacy local game");
      cmd("leave-lessons").click();
      assert(!get(".go-lessons") && get(".go-size-13") && localRaw === snapshot && localStorage.getItem(goCpuStorageKey) === savedCpu,
        "finishing the lesson and returning preserves the saved local and CPU games");
    }
    cmd("new").click();
    assert(get("dialog").textContent.includes("19 路") && !get("dialog select"), "new local confirmation has no size choice");
    cmd("cancel").click();
    assert(localRaw === snapshot, "cancelling local restart keeps the old game");
    cmd("new").click();
    cmd("accept-new").click();
    assert(getAllPoints() === 361 && restoreGame(localRaw).size === 19, "accepted local restart opens 19 lines");
    unmount();
    unmount = mountReplay(root, snapshot);
    cmd("next").click();
    assert(getAllPoints() === size * size && get('[data-go-point="' + (size * size - 1) + '"] .go-c1'),
      "old archive replays at its original size and coordinates");
    unmount();

    const match = {...newCpuMatch(white, size, "beginner"), game:legacy};
    const cpuRaw = size === 9 ? JSON.stringify({version:1,id:match.id,human:match.human,game:snapshot}) : saveCpuMatch(match);
    localStorage.setItem(goCpuStorageKey, cpuRaw);
    unmount = mountCpu(root);
    await until(() => !get("[data-go-cpu-summary]").textContent.includes("正在检查"), "legacy CPU mounted");
    assert(getAllPoints() === size * size && localStorage.getItem(goCpuStorageKey) === cpuRaw, "old CPU board mounts unchanged");
    cmd("new-cpu").click();
    assert(get("dialog").textContent.includes("19 路") && !get("[data-go-cpu-size]"), "CPU restart confirms 19 lines");
    assert(get("dialog [data-go-cpu-seat]").value === "2", "old CPU seat retained in confirmation");
    const expectedDifficulty = size === 9 ? "standard" : "beginner";
    assert(get("dialog [data-go-cpu-difficulty]").value === expectedDifficulty, "old difficulty retained in confirmation");
    cmd("cancel").click();
    assert(localStorage.getItem(goCpuStorageKey) === cpuRaw, "cancelling CPU restart keeps the old game");
    cmd("new-cpu").click();
    cmd("accept-new").click();
    await until(() => cpuMoves() === 1, "19-line replacement CPU reply");
    const fresh = restoreCpuMatch(localStorage.getItem(goCpuStorageKey));
    assert(fresh.id !== match.id && fresh.game.size === 19 && fresh.difficulty === expectedDifficulty, "accepted CPU restart changes only the new match settings");
    assert(captures.at(-1).size === 19 && captures.at(-1).moves.length === 0, "CPU first reply receives an empty 19-line board");
    unmount();
  }

  const lan = createLanBoard();
  const proposed = [];
  const renderLan = (side, active) => lan.render(root, side, active, action => proposed.push(action));
  const lanPoint = point => get('.go-lan [data-go-point="' + point + '"]');
  renderLan("second", true);
  assert(lanPoint(360).disabled && !cmd("pass"), "LAN White cannot move on Black's turn");
  renderLan("first", false);
  lanPoint(360).click();
  assert(lanPoint(360).disabled && proposed.length === 0, "paused LAN disables point input");
  renderLan("first", true);
  const oldPoint = lanPoint(360);
  renderLan("first", true);
  oldPoint.click();
  assert(proposed.length === 0, "replaced LAN view cannot submit actions");
  cmd("zoom").click();
  const lanScroll = get(".go-lan .go-scroll");
  assert(root.clientWidth === 320 && root.clientWidth === root.scrollWidth && lanScroll.scrollWidth > lanScroll.clientWidth,
    "LAN zoom scrolls within a narrow layout");
  lanScroll.scrollLeft = lanScroll.scrollWidth;
  renderLan("first", true);
  assert(get(".go-lan .go-scroll").scrollLeft > 0, "LAN rerender preserves zoom and scroll");
  lanPoint(360).scrollIntoView({block:"center", inline:"nearest"});
  const hitBox = lanPoint(360).getBoundingClientRect();
  const clickTarget = document.elementFromPoint(hitBox.x + hitBox.width / 2, hitBox.y + hitBox.height / 2);
  assert(clickTarget?.closest("button") === lanPoint(360), "the far corner remains touchable at 320 px");
  clickTarget.click();
  assert(proposed.join() === "play:360" && !lanPoint(360).querySelector(".go-stone"), "LAN UI emits once and awaits a shared commit");
  assert(lan.apply("first", proposed.pop()), "the shared caller commits Black's move");
  renderLan("second", true);
  cmd("pass").click();
  assert(proposed.pop() === "pass" && lan.apply("second", "pass") && lan.apply("first", "pass"), "LAN reaches review after two passes");
  renderLan("second", false);
  assert(lanPoint(360).disabled && !cmd("confirm") && !cmd("resume"), "paused LAN review is read-only");
  renderLan("second", true);
  lanPoint(360).click();
  assert(proposed.pop() === "mark:360" && lan.apply("second", "mark:360"), "LAN White can mark during review");
  renderLan("second", true);
  assert(lanPoint(360).querySelector(".go-dead"), "LAN renders the agreed action");
  cmd("confirm").click();
  assert(proposed.pop() === "confirm" && lan.apply("second", "confirm"), "LAN review confirmation comes from the seat");
  renderLan("first", true);
  assert(get(".go-lan").textContent.includes("白方已确认"), "both seats can read the shared confirmation");
  cmd("confirm").click();
  assert(proposed.pop() === "confirm" && lan.apply("first", "confirm"), "LAN second approval finalizes the count");
  renderLan("first", true);
  assert(lanPoint(360).disabled && get(".go-count caption").textContent === "数子结果", "finished LAN renders read-only scoring");
  root.replaceChildren();
  lan.reset();
  await openArchive(lan.snapshot("browser-room", "second"));
  cmd("next").click();
  assert(get(".go-status h2").textContent === "白方认输" && get(".go-status p").textContent === "黑方胜（白方认输）",
    "archive replay shows the off-turn LAN resignation for the right seat");
  unmount();

  result.dataset.result = "pass";
} catch (error) {
  result.textContent = error.message;
  result.dataset.result = "fail";
} })();
`;

test("Android Go preserves CPU and PV modes, reopens score reports and starts new games at 19 lines", { skip: !browser, timeout: 45000 }, async () => {
  const entry = "virtual:go-android";
  const built = await build({
    configFile: false, logLevel: "silent",
    define: { "import.meta.env.TAURI_ENV_PLATFORM": '"android"' },
    plugins: [{ name: "go-android", resolveId: id => id === entry ? "\0" + entry : undefined,
      load: id => id === "\0" + entry ? fixture : undefined }],
    build: { write:false, rollupOptions: { input:entry, output:{ entryFileNames:"fixture.js" } } },
  });
  assert("output" in built);
  const files = new Map(built.output.map(file => ["/" + file.fileName, file.type === "chunk" ? file.code : file.source]));
  const css = [...files.keys()].filter(name => name.endsWith(".css")).map(name => `<link rel="stylesheet" href="${name}">`).join("");
  files.set("/", `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${css}
    <style>*{box-sizing:border-box}body{margin:0}[hidden]{display:none!important}main{width:320px}</style>
    <main></main><output></output><script type="module" src="/fixture.js"></script>`);
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    const body = files.get(path);
    res.writeHead(body === undefined ? 404 : 200, {
      "Content-Type": path.endsWith(".js") ? "application/javascript" :
        path.endsWith(".css") ? "text/css" : "text/html; charset=utf-8",
    }).end(body);
  });
  const scratch = resolve(tmpdir());
  const profile = await mkdtemp(join(scratch, "go-android-smoke-"));
  try {
    await new Promise<void>((ok, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", ok); });
    const address = server.address();
    assert(address && typeof address === "object");
    const { stdout } = await promisify(execFile)(browser!, [
      "--headless", "--disable-gpu", "--no-first-run", "--dump-dom", "--virtual-time-budget=5000",
      "--window-size=360,780",
      "--user-data-dir=" + profile, "http://127.0.0.1:" + address.port,
    ], { timeout:30000, windowsHide:true });
    assert.match(stdout, /<output data-result="pass"><\/output>/, stdout.match(/<output[^>]*>.*?<\/output>/)?.[0] ?? stdout);
  } finally {
    server.closeAllConnections();
    server.close();
    assert.equal(dirname(profile), scratch);
    assert(basename(profile).startsWith("go-android-smoke-"));
    await rm(profile, { recursive:true, force:true, maxRetries:4 });
  }
});
