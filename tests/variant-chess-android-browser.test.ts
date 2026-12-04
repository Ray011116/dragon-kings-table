import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { build } from "vite";

const browser = process.env.CHESS_ANDROID_BROWSER;
const fixture = String.raw`
import { mount, mountCpu, mountReplay, importRecord, exportRecord } from "/src/variants/chess/index.ts";
import { cpuSlotKey } from "/src/variants/chess/cpu.ts";

const root = document.querySelector("main");
const output = document.querySelector("output");
const searches = [];
const clipboard = [];
const pgnSaveDialogs = [];
const pgnWrites = [];
let pickPgnPath = () => null;
let denyPgnWrite = false;
let available = false;
let probes = 0;
let clipboardMode = "write";
let releaseClipboard;
window.__TAURI_INTERNALS__ = {
  invoke: async (command, args, options) => {
    if (command === "chess_stockfish_available") { probes++; return available; }
    if (command === "chess_review_search") return new Promise(resolve => searches.push({ args, resolve }));
    if (command === "plugin:clipboard-manager|write_text") {
      clipboard.push(args.text);
      if (clipboardMode === "deny") throw new Error("clipboard denied");
      if (clipboardMode === "hold") await new Promise(resolve => { releaseClipboard = resolve; });
      return;
    }
    if (command === "plugin:dialog|save") {
      pgnSaveDialogs.push(args.options);
      return pickPgnPath();
    }
    if (command === "plugin:fs|write_text_file") {
      pgnWrites.push([decodeURIComponent(options.headers.path), new TextDecoder("utf-8", { fatal: true }).decode(args)]);
      if (denyPgnWrite) throw new Error("PGN write denied");
      return;
    }
    throw new Error("Unexpected IPC " + command);
  }
};
const get = selector => root.querySelector(selector);
const eq = (actual, expected, what) => { if (actual !== expected) throw new Error(what + ": " + actual + " !== " + expected); };
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, what) {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (check()) return;
    await tick(10);
  }
  throw new Error("Timeout: " + what);
}
const click = selector => {
  const button = get(selector);
  if (!button || button.disabled) throw new Error("Disabled/missing button " + selector);
  button.click();
};
const cmd = id => click('[data-chess-cmd="' + id + '"]');
const focus = selector => get(selector).focus();
const key = (name, options = {}) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options });
  document.activeElement.dispatchEvent(event);
  return event.defaultPrevented;
};
const currentPly = () => get('[data-chess-ply][aria-current="step"]')?.dataset.chessPly ?? "0";
const fenText = () => get(".ch-fen");
const fenStatus = () => get("[data-chess-fen-status]").textContent;
const showFen = () => {
  cmd("fen");
  return fenText().value;
};
const cell = square => get('[data-chess-square="' + square + '"]');
const activeSquare = () => document.activeElement.dataset.chessSquare;
const firstSquare = () => get(".ch-board").firstElementChild.dataset.chessSquare;
const flip = () => {
  focus('[data-chess-cmd="flip"]');
  cmd("flip");
  eq(document.activeElement.dataset.chessCmd, "flip", "flip keeps keyboard focus");
};
const replayControls = '[data-chess-replay-controls]';
const cpu = id => click('[data-chess-cpu-action="' + id + '"]');
const play = (from, to) => [from, to].forEach(square => click('[data-chess-square="' + square + '"]'));
const result = () => get("[data-chess-live-result]");
const reply = (req, move, score = "cp 22") => req.resolve(["info depth 9 score " + score + " pv " + move, "bestmove " + move]);
const cpuSaved = () => JSON.parse(localStorage.getItem(cpuSlotKey));
const cpuMoves = () => JSON.parse(cpuSaved().snapshot).moves;
const visibility = hidden => {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  document.dispatchEvent(new Event("visibilitychange"));
};

void (async () => { try {
  let saved = null;
  const slot = { read: () => saved, write: value => { saved = value; } };
  const record = importRecord("1. e4 e5 2. Nf3 *");
  visibility(false);
  let unmount = mount(root, slot);
  await tick();
  eq(probes, 1, "Android asks its own availability command");
  eq(get('[data-chess-cmd="live-analyze"]'), null, "unavailable live analysis");
  play("e2", "e4");
  eq(JSON.parse(saved).moves.length, 1, "offline same-screen moves remain playable");
  focus('.ch-nav [data-chess-cmd="back"]');
  eq(key("ArrowLeft"), false, "same-screen toolbar retains its existing keyboard behavior");
  eq(currentPly(), "1", "same-screen cursor stays at the last move");
  unmount();
  unmount = mountReplay(root, record);
  await tick();
  eq(get(replayControls).getAttribute("aria-label"), "棋谱复盘控制", "named replay controls");
  eq(get(replayControls + ' [data-chess-cmd="next"]').getAttribute("aria-keyshortcuts"), "ArrowRight", "right shortcut is discoverable");
  focus(replayControls + ' [data-chess-cmd="next"]');
  eq(key("ArrowLeft", { ctrlKey: true }), false, "modified shortcut remains unhandled");
  eq(key("ArrowRight"), true, "right arrow handles replay navigation");
  eq(currentPly(), "1", "right arrow advances one move");
  eq(key("End"), true, "End is handled on the toolbar");
  eq(currentPly(), "3", "End reaches the final move");
  eq(document.activeElement.closest(replayControls) !== null, true, "focus survives next becoming disabled");
  eq(key("ArrowRight"), true, "right at the boundary remains scoped to the toolbar");
  eq(currentPly(), "3", "right at the boundary does not wrap");
  eq(key("ArrowLeft"), true, "left arrow handles replay navigation");
  eq(currentPly(), "2", "left arrow retreats one move");
  eq(key("Home"), true, "Home is handled on the toolbar");
  eq(currentPly(), "0", "Home returns to the opening");
  eq(document.activeElement.closest(replayControls) !== null, true, "focus survives first becoming disabled");
  focus('[data-chess-square="e2"]');
  eq(key("ArrowRight"), true, "board arrow keeps moving focus");
  eq(document.activeElement.dataset.chessSquare, "f2", "board focus reaches the next square");
  eq(key("End"), false, "board does not handle replay End");
  eq(currentPly(), "0", "board navigation never changes the replay cursor");
  click('[data-chess-ply="1"]');
  eq(get('[data-chess-ply="1"]').getAttribute("aria-current"), "step", "offline replay can seek");
  eq(get('[data-chess-cmd="analyze"]'), null, "offline replay shows unavailable");
  unmount();
  unmount = mountCpu(root);
  await tick();
  eq(get('[data-chess-cpu-action="engine-stockfish"]'), null, "no engine option without native assets");
  cpu("start-b");
  await until(() => cpuMoves().length === 1, "offline basic computer");
  eq(cpuSaved().engine, "basic", "new offline CPU uses basic");
  unmount();
  const fallback = { ...cpuSaved(), engine: "stockfish", snapshot: JSON.stringify({ version: 1, moves: [], decision: null, cursor: 0 }) };
  localStorage.setItem(cpuSlotKey, JSON.stringify(fallback));
  unmount = mountCpu(root);
  await until(() => cpuMoves().length === 1, "existing engine preference still plays without native capability");
  eq(root.textContent.includes("本局暂用基础电脑"), true, "fallback source is explicit");
  eq(cpuSaved().engine, "stockfish", "fallback preserves the preferred source");
  eq(searches.length, 0, "offline modes never call the search bridge");
  unmount();

  available = true;
  unmount = mount(root, slot);
  await until(() => get('[data-chess-cmd="live-analyze"]'), "Android live analysis after probing");
  cmd("live-analyze");
  await until(() => searches.length === 1, "live native bridge request");
  eq(searches[0].args.moves.join(), "e2e4", "match prefix sent");
  const before = saved;
  reply(searches[0], "e7e5", "cp -22 upperbound");
  await until(result, "legal recommendation");
  eq(result().textContent.includes("黑方视角 · ≤-22 cp · 推荐 e5"), true, "side, bound and SAN shown");
  eq(get('[data-chess-recommendation="from"]').dataset.chessSquare, "e7", "suggestion origin");
  eq(get('[data-chess-recommendation="to"]').dataset.chessSquare, "e5", "suggestion destination");
  eq(saved, before, "analysis does not play the move");
  cmd("live-analyze");
  await until(() => searches.length === 2, "response to be invalidated by undo");
  cmd("undo");
  reply(searches[1], "e7e5");
  await tick();
  eq(result(), null, "undo clears previous result and rejects pending one");
  unmount();

  localStorage.removeItem(cpuSlotKey);
  unmount = mountCpu(root);
  await until(() => get('[data-chess-cpu-action="engine-stockfish"]'), "Android native engine option");
  eq(get('[data-chess-cpu-action="engine-stockfish"]').getAttribute("aria-pressed"), "true", "native source defaults when available");
  cpu("start-w");
  cpu("live-analyze");
  await until(() => searches.length === 3, "first analysis occupies the native queue");
  play("e2", "e4");
  await tick(180);
  eq(searches.length, 3, "CPU waits for outstanding analysis to release Stockfish");
  reply(searches[2], "d2d4");
  await until(() => searches.length === 4, "native CPU searches after releasing analysis");
  eq(searches[3].args.moves.join(), "e2e4", "CPU sees only actual history");
  eq(result(), null, "CPU transition invalidates analysis");
  reply(searches[3], "e7e5");
  await until(() => cpuMoves().length === 2, "Android Stockfish move applied");
  cpu("live-analyze");
  await until(() => searches.length === 5, "CPU analysis before backgrounding");
  visibility(true);
  reply(searches[4], "g1f3");
  await tick();
  visibility(false);
  eq(result(), null, "backgrounded analysis is discarded");
  unmount();

  unmount = mountReplay(root, record);
  await until(() => get('[data-chess-cmd="analyze"]'), "archive Stockfish enabled");
  eq(firstSquare(), "a8", "archive starts with White below");
  click('[data-chess-ply="1"]');
  cmd("analyze");
  await until(() => searches.length === 6, "Android archive analysis");
  reply(searches[5], "e7e5");
  await until(() => get(".ch-analysis-result"), "archive analysis result");
  const archiveAnalysis = get(".ch-analysis-result");
  focus('[data-chess-square="e4"]');
  key("ArrowRight");
  eq(activeSquare(), "f4", "right goes right with White below");
  flip();
  eq(firstSquare(), "h1", "archive flips to Black below");
  eq(get(".ch-board").ariaLabel.includes("黑方在下"), true, "board announces the new orientation");
  eq(currentPly(), "1", "flip keeps the archive cursor");
  eq(cell("f4").tabIndex, 0, "flip keeps the current board tab stop");
  eq(get(".ch-analysis-result"), archiveAnalysis, "flip leaves the archive analysis in place");
  eq(searches.length, 6, "flip does not search again");
  cell("f4").focus();
  key("ArrowRight");
  eq(activeSquare(), "e4", "right goes right with Black below");
  key("ArrowDown");
  eq(activeSquare(), "e5", "down goes down with Black below");
  cmd("branch");
  eq(firstSquare(), "h1", "two-player trial inherits the archive orientation");
  cmd("branch-white");
  eq(firstSquare(), "a8", "a White player initially has White below");
  await until(() => searches.length === 7, "Android branch uses Stockfish");
  eq(searches[6].args.moves.join(), "e2e4", "branch preserves root history");
  flip();
  eq(firstSquare(), "h1", "the player can flip during the computer turn");
  eq(get(".ch-status").textContent.includes("正在思考"), true, "flip leaves the computer search pending");
  eq(searches.length, 7, "flip does not duplicate a pending computer search");
  visibility(true);
  reply(searches[6], "c7c5");
  await tick();
  eq(get(".ch-status").textContent.includes("试走 0 手"), true, "background branch discards late CPU move");
  cmd("mainline");
  visibility(false);
  eq(document.activeElement.dataset.chessCmd, "branch", "return restores focus to the trial entry");
  eq(firstSquare(), "h1", "return restores the independent archive orientation");
  eq(get('[data-chess-ply="1"]').getAttribute("aria-current"), "step", "return restores archive cursor");
  unmount();

  const fen = "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 7 34";
  const custom = importRecord('[Event "棋谱归档"]\n[Annotator "复盘练习"]\n[SetUp "1"]\n[FEN "' + fen + '"]\n\n34... O-O *');
  const exportText = exportRecord(custom);
  const activeBeforeCopy = saved;
  const cpuBeforeCopy = localStorage.getItem(cpuSlotKey);
  root.style.width = "320px";
  unmount = mountReplay(root, custom);
  await tick();
  eq(firstSquare(), "a8", "opening another archive resets the view");
  eq(showFen(), fen, "FEN view reads the black-to-move custom start and both counters");
  eq(fenText().readOnly, true, "position text is read only");
  eq(get("dialog[open]").textContent.includes("原谱走法与重复局面历史不会随 FEN 带入"), true, "view explains the scope of FEN");
  cmd("cancel");
  cmd("branch");
  cmd("branch-black");
  eq(firstSquare(), "h1", "a Black player initially has Black below");
  cmd("branch-both");
  cell("e8").click();
  eq(cell("c8").classList.contains("ch-target"), true, "the selected king can castle long");
  flip();
  eq(firstSquare(), "h1", "narrow trial flips");
  eq(cell("e8").ariaPressed, "true", "flip keeps the selected king");
  eq(cell("c8").classList.contains("ch-target"), true, "flip keeps the legal destination");
  const a8 = cell("a8").getBoundingClientRect();
  const h1 = cell("h1").getBoundingClientRect();
  eq(h1.left < a8.left && h1.top < a8.top, true, "visual corners rotate at narrow width");
  const actions = get(".ch-review-actions");
  eq(actions.getBoundingClientRect().right <= root.getBoundingClientRect().right, true, "review actions fit at 320px");
  eq(actions.scrollWidth <= actions.clientWidth, true, "review actions have no horizontal overflow");
  cell("c8").click();
  eq(get(".ch-variation").textContent, "O-O-O", "archived trial has a different move");
  focus('[data-chess-cmd="mainline"]');
  eq(key("End"), false, "trial controls keep their existing keyboard behavior");
  eq(get(".ch-variation").textContent, "O-O-O", "End leaves the trial in place");
  cmd("pgn");
  const pgn = () => get(".ch-pgn");
  const pgnStatus = () => get("[data-chess-pgn-status]").textContent;
  eq(pgn().readOnly, true, "original PGN remains read only");
  eq(pgn().value, exportText, "view shows the FEN record's mainline");
  eq(pgn().value.includes(fen), true, "custom FEN preserved");
  eq(pgn().value.includes("O-O-O"), false, "trial moves are excluded");
  pgn().focus();
  eq(key("Home"), false, "PGN textarea retains native Home behavior");
  eq(key("ArrowLeft", { shiftKey: true }), false, "PGN textarea retains keyboard selection");

  const path = "content://test/棋谱/我的复盘.pgn";
  pickPgnPath = () => path;
  cmd("save-pgn");
  await until(() => pgnStatus() === "已保存 PGN。", "visible PGN save success");
  eq(pgnSaveDialogs[0].defaultPath, "chess.pgn", "dialog suggests a PGN file");
  eq(pgnSaveDialogs[0].filters[0].extensions.join(), "pgn", "dialog filters for PGN");
  eq(pgnWrites[0][0], path, "writer uses the selected path unchanged");
  eq(pgnWrites[0][1], exportText, "writer receives the exact UTF-8 mainline and headers");
  eq(importRecord(pgnWrites[0][1]), custom, "the saved PGN reimports as the original FEN record");
  eq(clipboard.length, 0, "saving does not call the clipboard bridge");

  pickPgnPath = () => null;
  cmd("save-pgn");
  await until(() => pgnStatus() === "已取消保存。", "visible PGN save cancellation");
  eq(pgnWrites.length, 1, "cancelling the dialog does not write");

  pickPgnPath = () => path;
  denyPgnWrite = true;
  cmd("save-pgn");
  await until(() => pgnStatus().includes("保存 PGN 失败"), "a write error is visible");
  eq(pgnWrites.length, 2, "failing writer is invoked once");
  cmd("select-pgn");
  eq(pgn().selectionEnd, exportText.length, "manual selection is still available after a save error");

  let closePicker;
  pickPgnPath = () => new Promise(resolve => { closePicker = resolve; });
  cmd("save-pgn");
  await until(() => closePicker, "PGN save picker stays pending");
  eq(get('[data-chess-cmd="save-pgn"]').disabled, true, "picker holds the save button");
  eq(get('[data-chess-cmd="copy-pgn"]').disabled, true, "clipboard feedback cannot race the save result");
  eq(get('[data-chess-cmd="select-pgn"]').disabled, false, "manual selection is available during a pending save");
  cmd("cancel");
  cmd("pgn");
  closePicker(path);
  await tick();
  eq(pgnWrites.length, 2, "closing the PGN view before the picker answers prevents the write");
  eq(pgnStatus(), "", "a closed picker does not update a new dialog");

  cmd("copy-pgn");
  await until(() => pgnStatus() === "已复制 PGN。", "visible copy success");
  eq(clipboard[0], exportText, "exact archived text sent to the clipboard plugin");

  clipboardMode = "deny";
  cmd("copy-pgn");
  await until(() => pgnStatus().includes("手动复制"), "permission error offers manual selection");
  cmd("select-pgn");
  eq(pgn().selectionStart, 0, "manual selection starts at the beginning");
  eq(pgn().selectionEnd, exportText.length, "manual selection covers the full original PGN");
  eq(document.activeElement, pgn(), "textarea is ready for manual copy");

  const bridge = window.__TAURI_INTERNALS__;
  delete window.__TAURI_INTERNALS__;
  cmd("copy-pgn");
  await until(() => pgnStatus().includes("手动复制"), "missing clipboard bridge offers manual selection");
  cmd("select-pgn");
  eq(pgn().selectionEnd, exportText.length, "manual selection also works with no clipboard bridge");
  window.__TAURI_INTERNALS__ = bridge;

  clipboardMode = "hold";
  cmd("copy-pgn");
  await until(() => releaseClipboard, "clipboard request held");
  cmd("cancel");
  cmd("pgn");
  releaseClipboard();
  await tick();
  eq(pgnStatus(), "", "a closed dialog's response does not update a new dialog");
  cmd("cancel");
  eq(get(".ch-variation").textContent, "O-O-O", "PGN actions preserve the trial");
  cmd("mainline");
  eq(firstSquare(), "a8", "a trial flip does not change the archive orientation");
  eq(get(".ch-status").textContent.includes("初始局面"), true, "PGN actions preserve the mainline cursor");
  cmd("pgn");
  pgn().focus();
  eq(key("End"), false, "mainline PGN textarea retains native End behavior");
  cmd("cancel");
  eq(currentPly(), "0", "PGN input never navigates the mainline");
  cmd("next");
  const afterShortCastle = "r4rk1/8/8/8/8/8/8/R3K2R w KQ - 8 35";
  eq(showFen(), afterShortCastle, "FEN follows the mainline short castle and remaining rights");
  clipboardMode = "write";
  cmd("copy-fen");
  await until(() => fenStatus() === "已复制 FEN。", "copy FEN success");
  eq(clipboard.at(-1), afterShortCastle, "clipboard receives exactly the six FEN fields");
  const setup = JSON.parse(importRecord(clipboard.at(-1)));
  eq(setup.initialFen, afterShortCastle, "copied FEN reimports as the current position");
  eq(setup.moves.length, 0, "FEN reimports without the old move list");
  cmd("cancel");
  cmd("first");
  cmd("branch");
  play("e8", "c8");
  const afterLongCastle = "2kr3r/8/8/8/8/8/8/R3K2R w KQ - 8 35";
  eq(showFen(), afterLongCastle, "FEN follows the trial long castle");
  clipboardMode = "deny";
  cmd("copy-fen");
  await until(() => fenStatus().includes("全选 FEN"), "clipboard refusal offers FEN selection");
  cmd("select-fen");
  eq(document.activeElement, fenText(), "FEN is ready for manual copy");
  eq(fenText().selectionStart, 0, "FEN selection starts at the beginning");
  eq(fenText().selectionEnd, afterLongCastle.length, "manual selection covers the full FEN");
  cmd("cancel");
  eq(get(".ch-variation").textContent, "O-O-O", "FEN preserves the trial moves");
  cmd("mainline");
  eq(showFen(), fen, "FEN returns to the original mainline position");
  cmd("cancel");
  eq(saved, activeBeforeCopy, "archived copy never writes the active match");
  eq(localStorage.getItem(cpuSlotKey), cpuBeforeCopy, "archived FEN never writes the CPU match");
  unmount();
  root.style.removeProperty("width");

  const epStart = "4k3/3p4/8/4P3/8/8/8/4K3 b - - 9 23";
  const epRecord = importRecord('[SetUp "1"]\n[FEN "' + epStart + '"]\n\n23... d5 24. exd6 *');
  unmount = mountReplay(root, epRecord);
  await tick();
  cmd("next");
  eq(showFen(), "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 24", "FEN includes a legal en passant target");
  cmd("cancel");
  cmd("branch");
  play("e1", "e2");
  eq(showFen(), "4k3/8/8/3pP3/8/8/4K3/8 b - - 1 24", "trial FEN drops the expired en passant target");
  cmd("cancel");
  cmd("mainline");
  cmd("next");
  eq(showFen(), "4k3/8/3P4/8/8/8/8/4K3 b - - 0 24", "mainline FEN reflects the en passant capture");
  cmd("cancel");
  unmount();

  const pinnedEp = importRecord('[SetUp "1"]\n[FEN "4r1k1/3p4/8/4P3/8/8/8/4K3 b - - 9 23"]\n\n23... d5 *');
  unmount = mountReplay(root, pinnedEp);
  cmd("next");
  eq(showFen(), "4r1k1/8/8/3pP3/8/8/8/4K3 w - - 0 24", "an illegal pinned en passant capture does not appear in FEN");
  cmd("cancel");
  unmount();

  unmount = mountReplay(root, record);
  await until(() => get('[data-chess-cmd="analyze"]'), "archive analysis available for key cancellation");
  focus(replayControls + ' [data-chess-cmd="next"]');
  key("ArrowRight");
  const heldAnalysis = searches.length;
  cmd("analyze");
  await until(() => searches.length > heldAnalysis, "analysing the first replay step");
  eq(searches[heldAnalysis].args.moves.join(), "e2e4", "held search starts at the first step");
  focus(replayControls + ' [data-chess-cmd="next"]');
  key("ArrowRight");
  eq(currentPly(), "2", "keyboard navigation changes positions during analysis");
  reply(searches[heldAnalysis], "e7e5");
  await tick();
  eq(get(".ch-analysis-result"), null, "keyboard navigation discards the old analysis result");
  cmd("branch");
  cell("g1").click();
  const trialSearch = searches.length;
  cmd("analyze");
  await until(() => searches.length > trialSearch, "trial analysis starts");
  flip();
  eq(cell("g1").ariaPressed, "true", "trial selection survives a flip during analysis");
  const trialFen = showFen();
  reply(searches[trialSearch], "g1f3");
  await until(() => get(".ch-analysis-result"), "pending trial analysis resolves while FEN is open");
  eq(fenText().value, trialFen, "analysis does not close or change the FEN dialog");
  cmd("cancel");
  const trialAnalysis = get(".ch-analysis-result");
  flip();
  eq(get(".ch-analysis-result"), trialAnalysis, "completed trial result survives the flip");
  eq(searches.length, trialSearch + 1, "trial flips do not restart analysis");
  showFen();
  clipboardMode = "write";
  cmd("copy-fen");
  await until(() => fenStatus() === "已复制 FEN。", "copy the analysed trial position");
  cmd("cancel");
  eq(get(".ch-analysis-result"), trialAnalysis, "viewing and copying FEN preserves trial analysis");
  eq(cell("g1").ariaPressed, "true", "viewing and copying FEN keeps the selected piece");
  eq(searches.length, trialSearch + 1, "FEN copy does not restart analysis");
  cmd("practice");
  const practice = "dialog.ch-practice[open] ";
  const exercises = get(practice + "[data-practice-exercise]");
  const skewer = [...exercises.options].find(option => option.textContent.includes("串击"));
  eq(exercises.options[skewer.index - 1].textContent.includes("牵制"), true, "skewer follows the pin");
  exercises.value = skewer.value;
  exercises.dispatchEvent(new Event("change", { bubbles: true }));
  const exerciseAction = action => click(practice + '[data-practice="' + action + '"]');
  const exerciseMove = (from, to) => [from, to].forEach(square => click(practice + '[data-chess-square="' + square + '"]'));
  const exerciseFeedback = () => get(practice + "[data-practice-feedback]").textContent;
  exerciseMove("a1", "a5");
  eq(exerciseFeedback().includes("Kd6 后，白车下一手吃不到后"), true, "sideways check gives a refutation");
  exerciseAction("retry");
  exerciseMove("a1", "e1");
  eq(exerciseFeedback().includes("Re1+ · 达成目标"), true, "skewer counts as a solution");
  exerciseAction("demo");
  for (let ply = 0; ply < 3; ply++) exerciseAction("demo-next");
  eq(get(practice + "[data-practice-demo-conclusion]").textContent.includes("Rxe8"), true, "demonstration takes the queen");
  exerciseAction("demo-exit");
  eq(exerciseFeedback().includes("Re1+ · 达成目标"), true, "leaving the demonstration restores the answer");
  exerciseAction("close");
  await until(() => !get("dialog.ch-practice"), "return from the exercise");
  eq(cell("g1").ariaPressed, "true", "skewer exercise leaves trial selection intact");
  eq(currentPly(), "2", "skewer exercise leaves the archive cursor intact");
  eq(saved, activeBeforeCopy, "skewer exercise leaves the active match intact");
  eq(localStorage.getItem(cpuSlotKey), cpuBeforeCopy, "replay and trial FEN leave the CPU match intact");
  eq(searches.length, trialSearch + 1, "skewer exercise uses no engine");
  unmount();
  output.dataset.result = "pass";
} catch (error) {
  output.textContent = error.message;
  output.dataset.result = "fail";
} })();
`;

test("chess replay, PGN, current FEN and offline exercises with controlled Android IPC", { skip: !browser, timeout: 25000 }, async () => {
  const entry = "virtual:chess-android-smoke";
  const result = await build({
    configFile: false, logLevel: "silent",
    define: { "import.meta.env.TAURI_ENV_PLATFORM": '"android"' },
    plugins: [{ name: "chess-android-smoke", resolveId: id => id === entry ? "\0" + entry : undefined,
      load: id => id === "\0" + entry ? fixture : undefined }],
    build: { write: false, rollupOptions: { input: entry, output: { entryFileNames: "fixture.js" } } },
  });
  assert.ok("output" in result);
  const files = new Map(result.output.map(file => ["/" + file.fileName, file.type === "chunk" ? file.code : file.source]));
  const css = [...files.keys()].find(path => path.endsWith(".css"));
  assert.ok(css);
  files.set("/", `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="${css}"><main></main><output></output><script type="module" src="/fixture.js"></script></html>`);
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    const body = files.get(path);
    res.writeHead(body === undefined ? 404 : 200, {
      "Content-Security-Policy": "default-src 'self'; style-src 'self'",
      "Content-Type": path.endsWith(".css") ? "text/css" : path.endsWith(".js") ? "application/javascript" : "text/html; charset=utf-8",
    }).end(body);
  });
  const scratch = resolve(tmpdir());
  const profile = await mkdtemp(join(scratch, "chess-android-smoke-"));
  try {
    await new Promise<void>((ok, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", ok); });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const { stdout } = await promisify(execFile)(browser!, ["--headless", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--dump-dom",
      "--virtual-time-budget=5000", "--user-data-dir=" + profile, "http://127.0.0.1:" + address.port], { timeout: 18000, windowsHide: true });
    assert.match(stdout, /<output data-result="pass"><\/output>/, stdout.match(/<output[^>]*>.*?<\/output>/)?.[0] ?? stdout);
  } finally {
    server.closeAllConnections();
    server.close();
    assert.equal(dirname(profile), scratch);
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
});
