import { onBackButtonPress } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { validateArchive, type ArchivePreview } from "./archive-data";
import { openArchiveFile, openRecordFile, saveArchiveFile, saveRecordFile } from "./archive-files";
import { archiveHTML, fileNoticeHTML, type ArchiveView, type FileNotice } from "./archive-ui";
import { isPublishedDaily, publishedDate, type DailyChallenge } from "./daily";
import { fetchDailyChallenges } from "./online-daily";
import { DailyPublicDraw, type PublicGame } from "./daily-public-game";
import { clockText, escapeHTML, type Source } from "./board-ui";
import { analyzePosition, analyzeReview, searchCpu, type MatchAdvice } from "./cpu";
import {
  commitMove, createContinuationGame, createGame, endGame, findLegalMove, positionOf, timeLeft, timedOut, turnTime, undoLastMove,
  type Difficulty, type Game, type GameOptions, type Mode,
} from "./game";
import { exportFormats, exportOriginalCsa, exportOriginalKifu, importRecord, type ImportedRecord, type RecordExportFormat } from "./record-io";
import { isLanDesk } from "./lan/protocol";
import { LanRoom } from "./lan/room";
import { confirmHTML, matchHTML, promotionHTML, reviewContinueHTML, reviewPracticeHTML, setupHTML, type Route } from "./match-ui";
import { animateMove, captureMoveVisual, cpuReplyGap, waitForCpuReply, type MoveVisual } from "./move-animation";
import { android, desktopReviewAnalysis, mobile, positionReviewAnalysis } from "./platform";
import { Replay } from "./replay";
import { ReviewGameAnalysis, reviewGameKey } from "./replay-game-analysis";
import { historyDeleteHTML, historyHTML, historyPageSize, reviewHTML,
  type HistoryEntry, type HistoryView, type KifuImportView, type ReviewAnalysisView } from "./replay-ui";
import { Training } from "./training";
import { isTrainingRoute } from "./training-content";
import { dailyHTML, trainingHTML } from "./training-ui";
import {
  BLACK, WHITE, Square, canAgreeImpasse, declare, enteringKing, handTypes, legalMoves, movesFrom, readPosition, reverseColor,
  settleImpasse, sideName, type Color, type Move, type Position,
} from "./shogi";
import "./style.css";

import { deskIds, isDesk, isTable, type DeskId } from "./variants/catalog";
import { openTable, readUnfinishedGames, type UnfinishedGames } from "./variants/host";
import { deskPickerHTML, isVariantPage, isVariantPlay, isVariantPractice, overviewHTML, settingsHTML, shellHTML, type ShellView } from "./table-shell";
import { defaultPreferences, deskPlaque, preferencesKey, readPreferences, t, type Preferences } from "./table-preferences";

const root = document.querySelector<HTMLDivElement>("#app")!;
const lanRoom = new LanRoom();
const active: Partial<Record<Mode, Game>> = {};
let route: Route = "home";

let preferences = readPreferences({ getItem: key => localStorage.getItem(key) });
let desk = preferences.defaultDesk;
let table: ReturnType<typeof openTable> | undefined;
let detailReplay = false;
let navigationRequest = 0;
let settingsReturn: Route = "home";
let preferencesFailed = false;
let deferredDraw = false;
let practiceScroll = 0;
let historyScroll = 0;
let desktopTitle = "";
const unfinished = new Map<DeskId, UnfinishedGames>();
let game: Game | undefined;
let position: Position | undefined;
let selection: Source | undefined;
let targets: Move[] = [];
let promotion: Move[] = [];
let running = false;
let started: number | null = null;
let cpu: AbortController | undefined;
let cpuReplyLeft: number | undefined;
let cpuEarliest = 0;
interface MovePresentation { move: Move; byCpu: boolean; visual?: MoveVisual }
interface MoveMotion { presentation: MovePresentation; game: Game; stop?: () => void }
let moveMotion: MoveMotion | undefined;
let cpuLanding: Game | undefined;
let request = 0;
const showingEvaluation = new Set<Mode>();
let matchAdvice: { key?: string; wantsHint: boolean; result?: MatchAdvice; task?: AbortController; failed?: boolean } = {
  wantsHint: false,
};
let loading = true;
let loadError = "";
let gameNotice = "";
let saveError = "";
let writing: Promise<boolean> | undefined;
let pending: { next: Game; expectedRevision: number; resume: boolean; presentation?: MovePresentation } | undefined;
let replay: Replay | undefined;
let replayReturn: { gameId: string; replay: Replay; format: RecordExportFormat; movesExpanded: boolean; analysis?: ReviewGameAnalysis } | undefined;
let reviewAnalysis: ReviewAnalysisView & { position?: Position; variationId?: number; task?: AbortController } = { enabled: false };
let reviewGame: ReviewGameAnalysis | undefined;
const recentGameReports = new Map<string, ReviewGameAnalysis>();
const recentGameReportLimit = 3;
let movesExpanded = false;
let exportBusy = false;
let exportFormat: RecordExportFormat = "kifu";
let exportNotice: FileNotice | undefined;
const archiveView: ArchiveView = { busy: false };
let historyRequest = 0;
let history: HistoryView = { entries: [], favoritesOnly: false, offset: 0, more: false, busy: false, error: "" };
let recordEditing = false;
let recordNotice: FileNotice | undefined;
const kifuImport: KifuImportView = { busy: false, pasteOpen: false, draft: "", error: "" };
const dailyPublicGame = new DailyPublicDraw({
  fetch: (page, collection) => invoke<string>("fetch_public_game_directory", { page, collection: collection ?? null }),
  read: () => invoke<PublicGame | null>("read_daily_public_game"),
  commit: game => invoke<PublicGame>("save_daily_public_game", { game }),
});
let dailyPublicDay = "";
let dailyPublicRollover: number | undefined;
const training = new Training(root, draw, () => ++request);
let completeDailyDate: string | undefined;
let dailyView: { date: string; controller: AbortController; challenges?: DailyChallenge[]; error: string } | undefined;

const isMode = (value: Route): value is Mode => value === "local" || value === "cpu";
const humanTurn = () => game && position && (game.mode === "local" || game.human === position.color);
const canPlay = () => Boolean(running && humanTurn() && !writing && !pending && !moveMotion);
const canContinueReplay = () => !loading && !loadError && !pending && !exportBusy && !recordEditing;
function playablePosition() {
  if (replay) return replay.variationId !== undefined ? replay.current.position : undefined;
  if (training.session) return training.playable ? training.frame?.position : undefined;
  return canPlay() ? position : undefined;
}

function syncMatchAdvice() {
  const current = game;
  const board = position;
  const key = current && route === current.mode && !current.result ? current.id + "/" + current.moves.length : undefined;
  if (matchAdvice.key !== key) {
    matchAdvice.task?.abort();
    matchAdvice = { key, wantsHint: false };
  }
  const view = matchAdvice;
  if (!key || !current || !board || document.hidden || pending || writing || moveMotion || (running && !humanTurn()) ||
      !(showingEvaluation.has(current.mode) || (view.wantsHint && canPlay()))) {
    view.task?.abort();
    view.task = undefined;
    return;
  }
  if (view.result || view.task || view.failed) return;
  const task = new AbortController();
  view.task = task;
  void analyzePosition(current, board, ++request, task.signal).then(result => {
    if (!task.signal.aborted) view.result = result;
  }).catch(() => {
    if (!task.signal.aborted) view.failed = true;
  }).finally(() => {
    if (matchAdvice !== view || view.task !== task) return;
    view.task = undefined;
    drawAfterChoice();
  });
}

function resetReviewAnalysis(enabled = false) {
  reviewAnalysis.task?.abort();
  reviewAnalysis = { enabled };
}

function resetReviewGame() {
  reviewGame?.pause();
  if (reviewGame?.rows.length) {
    recentGameReports.delete(reviewGame.key);
    recentGameReports.set(reviewGame.key, reviewGame);
    if (recentGameReports.size > recentGameReportLimit) {
      recentGameReports.delete(recentGameReports.keys().next().value!);
    }
  }
  reviewGame = positionReviewAnalysis && replay
    ? recentGameReports.get(reviewGameKey(replay.record)) ?? new ReviewGameAnalysis(replay)
    : undefined;
}

function runReviewGame() {
  const view = reviewGame;
  if (!view || !view.total || view.status === "running" || view.status === "complete" || pending || document.hidden) return;
  resetReviewAnalysis();
  void view.run((line, board, signal) => analyzeReview(line, board, ++request, signal), () => {
    if (reviewGame !== view) return;
    const render = !android || view.status !== "running" || view.rows.length <= 1 || view.rows.length % 4 === 0;
    if (render) drawAfterChoice();
  });
  root.querySelector<HTMLButtonElement>('[data-action="review-game-cancel"]')?.focus({ preventScroll: true });
}

function syncReviewAnalysis() {
  const current = replay;
  if (!positionReviewAnalysis || !current || !reviewAnalysis.enabled || pending || reviewGame?.status === "running") return;
  const position = current.current.position;
  if (reviewAnalysis.position !== position || reviewAnalysis.variationId !== current.variationId) {
    resetReviewAnalysis(true);
    reviewAnalysis.position = position;
    reviewAnalysis.variationId = current.variationId;
  }
  const view = reviewAnalysis;
  if (view.task || view.result || view.failed || document.hidden || legalMoves(position).next().done) return;
  const task = new AbortController();
  view.task = task;
  const timer = window.setTimeout(() => {
    const { id, initial } = current.record;
    void analyzeReview({ id, initial, moves: current.movesThroughCurrent }, position, ++request, task.signal).then(result => {
      if (!task.signal.aborted) view.result = result;
    }).catch(() => {
      if (!task.signal.aborted) view.failed = true;
    }).finally(() => {
      if (reviewAnalysis !== view || view.task !== task) return;
      view.task = undefined;
      drawAfterChoice();
    });
  }, 150);
  task.signal.addEventListener("abort", () => window.clearTimeout(timer), { once: true });
}

function drawAfterChoice() {
  const dialog = root.querySelector<HTMLDialogElement>("dialog[open]");
  if (dialog) {
    dialog.addEventListener("close", () => { if (dialog.isConnected) draw(); }, { once: true });
  } else draw();
}


function shellView(): ShellView {
  const detail = replay || detailReplay ? "detailReplay" : game || isVariantPlay(route) ? "detailMatch"
    : route === "lan" ? "lan" : undefined;
  return { desk, route, preferences, detail };
}

function updateTitle(view: ShellView) {
  const title = deskPlaque(preferences.language, desk) +
    (view.detail ? " · " + t(preferences.language, view.detail) : "");
  if (desktopTitle === title) return;
  desktopTitle = title;
  document.title = title;
  if (desktopReviewAnalysis) void getCurrentWindow().setTitle(title).catch(() => {});
}

function renderShell(content: string, notice = "") {
  const view = shellView();
  document.documentElement.lang = preferences.language;
  const localized = route === "home" || route === "practice" || route === "settings";
  const fallback = preferences.language !== "zh-CN" && !localized
    ? `<p class="desk-language-note">${t(preferences.language, "fallbackPage")}</p>` : "";
  root.innerHTML = shellHTML(view, content, fallback + notice);
  updateTitle(view);
  updateAndroidBack();
}

function setVariantReplay(open: boolean) {
  detailReplay = open;
  const shell = root.querySelector<HTMLElement>(".shell")!;
  if (open) shell.dataset.detail = "detailReplay";
  else delete shell.dataset.detail;
  shell.querySelector(".topbar strong")!.textContent = t(preferences.language, open ? "detailReplay" : "records");
  updateTitle(shellView());
}

function draw() {
  syncMatchAdvice();
  syncReviewAnalysis();
  if (table) return;
  if (root.querySelector(".desk-picker[open]")) {
    deferredDraw = true;
    return;
  }
  if (route === "lan" && isLanDesk(desk)) {
    renderShell(`<header class="page-heading"><h1>${t(preferences.language, "lan")}</h1></header><div data-lan-room lang="zh-CN"></div>`);
    lanRoom.mount(root.querySelector<HTMLElement>("[data-lan-room]")!, desk, next => {
      if (route === "lan" && next !== desk) { desk = next; draw(); }
    });
    return;
  }
  if (isVariantPage(route) && isTable(desk)) {
    const page = route;
    renderShell(`<div data-table-root><p role="status">${t(preferences.language, "loading")}</p></div>`);
    table = openTable(desk, root.querySelector<HTMLElement>("[data-table-root]")!, {
      page, language: preferences.language, onReplay: setVariantReplay,
      openPlay: () => void navigate("variant-play"),
      openRecords: () => void navigate("variant-records"),
      leavePractice: () => void navigate("practice"),
    });
    return;
  }
  const mainFocused = document.activeElement === root.querySelector(".main");
  const focus = document.activeElement instanceof HTMLButtonElement ? document.activeElement.dataset : undefined;
  const analysisScroll = root.querySelector(".review-game-rows")?.scrollTop;
  const boardIndex = focus?.action === "square" ? focus.index : undefined;
  const notice = loading && desk === "shogi" ? `<p class="notice" role="status">${t(preferences.language, "loadingSaves")}</p>`
    : loadError || saveError ? `<div class="notice" role="alert">${escapeHTML(loadError || saveError)}
      <button class="button" type="button" data-action="${loadError ? "retry-load" : "retry"}">重试</button></div>` : "";
  const progressNotice = training.saveError ? `<div class="notice" role="alert">${escapeHTML(training.saveError)}
    <button class="button" type="button" data-action="training-save">重试</button></div>` : "";
  const mistakeNotice = (route === "daily" || route === "tsume") && training.mistakes.error
    ? `<div class="notice" role="alert">${escapeHTML(training.mistakes.error)}
      ${training.mistakes.saveFailed ? '<button class="button" type="button" data-action="mistake-save">重试保存</button>' : ""}</div>` : "";
  let content: string;
  if (replay) {
    content = `<div${pending ? " inert" : ""}>` + fileNoticeHTML(recordNotice) + fileNoticeHTML(exportNotice) +
      reviewHTML(replay, selection, targets, movesExpanded, exportBusy, exportFormat, recordEditing,
        canContinueReplay(), positionReviewAnalysis ? reviewAnalysis : undefined, reviewGame) + "</div>";
  } else if (route === "history") {
    dailyPublicDay = dailyPublicGame.day;
    content = fileNoticeHTML(recordNotice) + historyHTML(history, kifuImport, recordEditing, dailyPublicGame);
  } else if (route === "settings") {
    content = settingsHTML(preferences, preferencesFailed);
  } else if (route === "archive") {
    content = archiveHTML(archiveView);
  } else if (route === "daily") {
    content = training.session ? trainingHTML(training, route, selection, targets)
      : dailyHTML(dailyView?.date ?? publishedDate(), dailyView?.challenges, dailyView?.error ?? "");
  } else if (isTrainingRoute(route)) {
    content = trainingHTML(training, route, selection, targets);
  } else if (game && position) {
    const ply = game.moves.at(-1);
    const before = game.moves.at(-2)?.position ?? game.initial;
    const last = ply ? readPosition(before).createMoveByUSI(ply.usi) ?? undefined : undefined;
    content = matchHTML({ game, position, selected: selection, moves: targets, last, running,
      canPlay: canPlay(), busy: Boolean(pending || writing), thinking: Boolean(cpu && cpuReplyLeft === undefined),
      movingTo: moveMotion?.presentation.move.to.index, cpuLanding: cpuLanding === game,
      clock: game.timed ? (side => clockLeft(side, performance.now())) : undefined, notice: gameNotice, movesExpanded,
      advice: matchAdvice.result, analyzing: Boolean(matchAdvice.task), analysisFailed: Boolean(matchAdvice.failed),
      showEvaluation: showingEvaluation.has(game.mode), showHint: matchAdvice.wantsHint,
      canReturnToReplay: replayReturn?.gameId === game.id });
  } else {
    content = isMode(route) ? setupHTML(route, active[route], Boolean(loading || loadError || pending))
      : overviewHTML(shellView(), active, unfinished.get(desk));
  }

  const nativeContent = route === "home" || route === "practice" || route === "settings";
  renderShell(nativeContent ? content : `<div lang="zh-CN">${content}</div>`, notice + progressNotice + mistakeNotice);
  if (mainFocused) root.querySelector<HTMLElement>(".main")?.focus({ preventScroll: true });
  const moves = root.querySelector(".match-moves");
  if (moves) moves.scrollTop = moves.scrollHeight;
  if (boardIndex) root.querySelector<HTMLButtonElement>(`[data-action="square"][data-index="${boardIndex}"]`)?.focus({ preventScroll: true });
  if (focus?.action === "toggle-moves") root.querySelector<HTMLButtonElement>(".move-panel-toggle")?.focus({ preventScroll: true });
  if (focus?.action === "match-evaluation" || focus?.action === "match-hint") {
    root.querySelector<HTMLButtonElement>(`[data-action="${focus.action}"]`)?.focus({ preventScroll: true });
  }
  if (replay) {
    const list = root.querySelector<HTMLOListElement>(".review-moves");
    const scores = root.querySelector(".review-game-rows");
    if (scores && analysisScroll !== undefined) scores.scrollTop = analysisScroll;
    const current = list?.querySelector<HTMLButtonElement>('[aria-current="step"]');
    if (list && current) list.scrollTop = current.offsetTop - list.clientHeight / 2;
    const focusAction = focus?.action;
    if (focusAction?.startsWith("review-")) {
      Array.from(root.querySelectorAll<HTMLButtonElement>("button[data-action]")).find(button =>
        !button.disabled && button.dataset.action === focusAction &&
        (!["review-seek", "review-game-jump", "review-game-turning", "review-game-practice"].includes(focusAction) || button.dataset.ply === focus?.ply) &&
        (focusAction !== "review-line" || button.dataset.variation === focus?.variation),
      )?.focus({ preventScroll: true });
    }
  }
}

function clearSelection() {
  selection = undefined;
  targets = [];
  dismissChoice();
}

function dismissChoice() {
  promotion = [];
  root.querySelector<HTMLDialogElement>("#choice")?.close();
}

function showChoice(html: string) {
  const dialog = root.querySelector<HTMLDialogElement>("#choice");
  if (!dialog) return;
  dialog.innerHTML = html;
  dialog.addEventListener("cancel", () => { promotion = []; }, { once: true });
  dialog.showModal();
}

function showGame(value: Game, play: boolean) {
  game = value;
  position = positionOf(value);
  route = value.mode;
  clearSelection();
  running = play && !value.result;
  started = running && value.timed ? performance.now() : null;
  cpuReplyLeft = undefined;
  cpuEarliest = 0;
}

function cancelCpu() {
  cpu?.abort();
  cpu = undefined;
}

function cancelMoveMotion() {
  moveMotion?.stop?.();
  moveMotion = undefined;
}

function moveLanded(current: Game, presentation: MovePresentation) {
  if (game !== current) return;
  cancelMoveMotion();
  if (presentation.byCpu) {
    cpuLanding = current;
    window.setTimeout(() => {
      if (cpuLanding !== current) return;
      cpuLanding = undefined;
      for (const square of root.querySelectorAll(".cpu-landing")) square.classList.remove("cpu-landing");
    }, 620);
  }
  const now = performance.now();
  started = running && current.timed ? now : null;
  if (running && current.mode === "cpu" && !presentation.byCpu) cpuEarliest = now + cpuReplyGap;
  draw();
  if (running) void startCpu();
}

function savePending(): Promise<boolean> {
  if (writing) return writing;
  const item = pending;
  if (!item) return Promise.resolve(true);
  saveError = "";
  let presentation: MovePresentation | undefined;
  writing = invoke("save_game", { snapshot: JSON.stringify(item.next), expectedRevision: item.expectedRevision })
    .then(() => {
      pending = undefined;
      if (item.next.result) delete active[item.next.mode];
      else active[item.next.mode] = item.next;
      if (replay) leaveReplayForGame(item.next);
      showGame(item.next, item.resume && !document.hidden);
      if (!document.hidden) presentation = item.presentation;
      if (presentation?.visual) {
        moveMotion = { game: item.next, presentation };
        started = null;
      }
      return true;
    })
    .catch(error => {
      item.resume = false;
      item.presentation = undefined;
      saveError = (replay ? "无法保存续弈对局，请重试。 " : "存档失败。已暂停对局，请重试。 ") + String(error);
      return false;
    })
    .finally(() => {
      writing = undefined;
      const motion = moveMotion;
      const visual = presentation?.visual;
      if (motion && visual) {
        draw();
        motion.stop = animateMove(root, motion.presentation.move, visual, motion.presentation.byCpu, () => {
          if (moveMotion === motion) moveLanded(motion.game, motion.presentation);
        });
        if (!motion.stop) moveLanded(motion.game, motion.presentation);
      } else if (presentation) {
        moveLanded(item.next, presentation);
      } else {
        draw();
        if (running) void startCpu();
      }
    });
  draw();
  return writing;
}

function persist(next: Game, resume: boolean, expectedRevision = next.revision, presentation?: MovePresentation): Promise<boolean> {
  cancelMoveMotion();
  running = false;
  started = null;
  cpuReplyLeft = undefined;
  clearSelection();
  pending = { next: { ...next, revision: expectedRevision + 1 }, expectedRevision, resume, presentation };
  return savePending();
}

function leftNow(now = performance.now()): number {
  return game?.timed ? cpuReplyLeft ?? turnTime(game, started, now) : 0;
}

function clockLeft(side: Color, now: number): number {
  if (side === position!.color && cpuReplyLeft !== undefined) return cpuReplyLeft;
  return timeLeft(game!, side, position!.color, started, now);
}

function pause(): Promise<boolean> {
  cancelCpu();
  const moving = Boolean(moveMotion);
  cancelMoveMotion();
  dismissChoice();
  if (pending) {
    pending.resume = false;
    pending.presentation = undefined;
    return writing ?? Promise.resolve(false);
  }
  if (!running || !game || !position) {
    if (moving) draw();
    return Promise.resolve(true);
  }
  const left = leftNow();
  const timeout = timedOut(game, position, left);
  return persist(timeout ?? { ...game, turnLeft: game.timed ? left : game.turnLeft }, false);
}

function resume() {
  if (pending || !game || game.result || running || document.hidden) return;
  running = true;
  started = game.timed ? performance.now() : null;
  gameNotice = "";
  draw();
  void startCpu();
}

function undoMove() {
  if (!game || pending || writing) return;
  const next = undoLastMove(game);
  if (!next) return;
  const cpuTurn = next.mode === "cpu" && positionOf(next).color !== next.human;
  cancelCpu();
  cpuLanding = undefined;
  matchAdvice.task?.abort();
  matchAdvice = { wantsHint: false };
  dismissChoice();
  gameNotice = "";
  void persist(next, running && !cpuTurn).then(saved => {
    if (!saved || game?.id !== next.id || game.revision !== next.revision + 1) return;
    gameNotice = cpuTurn ? "已撤回一手。点击继续对局后，CPU 才会落子。" : "已撤回一手。";
    drawAfterChoice();
  });
}

function play(move: Move) {
  if (!game || !position || !running || pending || moveMotion) return;
  const next = commitMove(game, position, move, leftNow());
  if (!next) return;
  const presentation = next.moves.length > game.moves.length
    ? { move, byCpu: !humanTurn(), visual: captureMoveVisual(root, move) }
    : undefined;
  void persist(next, !next.result, next.revision, presentation);
}

function finish(result: ReturnType<typeof declare>) {
  if (!game || !position || !running || pending) return;
  const left = leftNow();
  const next = timedOut(game, position, left) ?? endGame(game, result, game.timed ? left : game.turnLeft);
  void persist(next, false);
}

async function startCpu() {
  if (!game || !position || !running || pending || moveMotion || humanTurn() || cpu || document.hidden) return;
  const current = game;
  const turn = position;
  if (current.moves.length < 500 && enteringKing(turn, turn.color)) {
    const declaration = declare(turn);
    if (declaration.reason === "declaration") {
      finish(declaration);
      return;
    }
  }
  const controller = new AbortController();
  cpu = controller;
  const requestId = ++request;
  const budget = current.level === "hard" ? 1500 : current.level === "normal" ? 350 : 110;
  const allowed = current.timed ? Math.max(1, Math.min(budget, leftNow() - 50)) : budget;
  gameNotice = "";
  draw();
  const stillCurrent = () => cpu === controller && game === current && running && !pending;
  try {
    const reply = await searchCpu(current, turn, allowed, requestId, controller.signal,
      notation => Boolean(findLegalMove(turn, notation)));
    if (!stillCurrent()) return;
    cpuReplyLeft = leftNow();
    started = null;
    if (!current.timed || cpuReplyLeft > 0) {
      if (performance.now() < cpuEarliest) draw();
      await waitForCpuReply(cpuEarliest, controller.signal);
      if (!stillCurrent()) return;
    }
    cpu = undefined;
    if (reply.fallback) gameNotice = "本手由内置备用引擎完成。";
    if (reply.usi === "resign") {
      finish({ reason: "resign", winner: current.human });
      return;
    }
    const move = findLegalMove(turn, reply.usi);
    if (!move) throw new Error("CPU 未返回可走着法");
    play(move);
  } catch (error) {
    if (!stillCurrent()) return;
    gameNotice = "CPU 未能落子。继续对局可重试。 " + String(error);
    await pause();
  }
}

async function loadActive() {
  loading = true;
  loadError = "";
  draw();
  try {
    const stored = await invoke<string[]>("active_games");
    for (const json of stored) {
      const saved = JSON.parse(json) as Game;
      if (!isMode(saved.mode) || saved.rulesVersion !== 1 || saved.result) throw new Error("对局格式无效");
      positionOf(saved);
      active[saved.mode] = saved;
    }
  } catch (error) {
    loadError = "无法读取本地存档。 " + String(error);
  } finally {
    loading = false;
    draw();
  }
}


async function navigate(target: Route, nextDesk = desk): Promise<boolean> {
  if (target === "lan" && !isLanDesk(nextDesk)) return false;
  if (route === "lan" && lanRoom.inRoom) {
    lanRoom.explainNavigation();
    return false;
  }
  if (archiveView.busy || exportBusy || kifuImport.busy || recordEditing || training.savingDaily ||
      root.querySelector("main dialog[open]") || table?.canLeave() === false) return false;
  const token = ++navigationRequest;
  if (!(await pause()) || token !== navigationRequest || pending || training.savingDaily || recordEditing) return false;

  if (route === "lan") lanRoom.unmount();

  if (route === "practice") practiceScroll = window.scrollY;
  if (target === "settings" && route !== "settings" && route !== "archive") {
    settingsReturn = isVariantPlay(route) || isMode(route) ? "home" : route;
  }
  if (desk !== nextDesk) {
    practiceScroll = 0;
    replayReturn = undefined;
  }
  table?.close();
  table = undefined;
  detailReplay = false;
  desk = nextDesk;
  training.leave();
  dailyView?.controller.abort();
  dailyView = undefined;
  historyRequest++;
  replay = undefined;
  resetReviewAnalysis();
  resetReviewGame();
  exportNotice = undefined;
  recordNotice = undefined;
  archiveView.incoming = undefined;
  archiveView.tablePreview = undefined;
  archiveView.notice = undefined;
  kifuImport.pasteOpen = false;
  kifuImport.draft = "";
  kifuImport.error = "";
  movesExpanded = false;
  game = undefined;
  position = undefined;
  clearSelection();
  gameNotice = "";
  route = target;
  refreshDailyPublicGame();
  if (route === "history") void loadHistory(history.mode, history.offset);
  else if (route === "daily") void loadDaily();

  else draw();
  if (route === "home") void updateDeskOverview(desk);
  if (route !== "history") window.scrollTo(0, route === "practice" ? practiceScroll : 0);
  root.querySelector<HTMLElement>(".main")?.focus({ preventScroll: true });
  return true;
}

async function updateDeskOverview(id: DeskId) {
  if (!isTable(id)) return;
  const token = navigationRequest;
  const saved = await readUnfinishedGames(id);
  if (token !== navigationRequest || desk !== id || route !== "home") return;
  const previous = unfinished.get(id);
  unfinished.set(id, saved);
  if (saved.local === Boolean(previous?.local) && saved.cpu === Boolean(previous?.cpu)) return;
  draw();
}

function openDeskPicker() {
  const picker = root.querySelector<HTMLDialogElement>(".desk-picker")!;
  if (picker.open) return;
  unfinished.set("shogi", { local: Boolean(active.local), cpu: Boolean(active.cpu) });
  const withSaves = new Set(deskIds.filter(id => {
    const saved = unfinished.get(id);
    return saved?.local || saved?.cpu;
  }));
  picker.innerHTML = deskPickerHTML(shellView(), withSaves);
  picker.addEventListener("close", () => {
    if (!picker.isConnected) return;
    if (deferredDraw) { deferredDraw = false; draw(); }
    updateAndroidBack();
  }, { once: true });
  picker.showModal();
  updateAndroidBack();
  void Promise.all(deskIds.filter(isTable).map(async id => [id, await readUnfinishedGames(id)] as const)).then(states => {
    if (!picker.isConnected || !picker.open) return;
    for (const [id, saved] of states) {
      // The home page owns its own refresh so picker results cannot swallow its update.
      if (route !== "home" || desk !== id) unfinished.set(id, saved);
      const option = picker.querySelector<HTMLButtonElement>(`[data-desk="${id}"]`);
      const badge = option?.querySelector(".desk-unfinished");
      if (!saved.local && !saved.cpu) badge?.remove();
      else if (option && !badge) {
        const label = document.createElement("small");
        label.className = "desk-unfinished";
        label.textContent = t(preferences.language, "unfinished");
        option.insertBefore(label, option.children[2] ?? null);
      }
    }
  });
}

function savePreferences(next: Preferences, focus?: string) {
  try {
    localStorage.setItem(preferencesKey, JSON.stringify(next));
    preferences = next;
    preferencesFailed = false;
  } catch { preferencesFailed = true; }
  draw();
  if (focus) root.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
}

function goBack(): boolean {
  const dialog = root.querySelector<HTMLDialogElement>("dialog[open]");
  if (dialog) {
    if (dialog.id === "choice") dismissChoice(); else dialog.close();
    return true;
  }
  const menu = root.querySelector<HTMLElement>(".record-menu[open], .desk-more[open]");
  if (menu) {
    menu.removeAttribute("open");
    menu.querySelector("summary")?.focus();
    return true;
  }
  if (table?.back()) return true;
  if (route === "lan" && lanRoom.back()) return true;
  if (replay?.variationId !== undefined) {
    root.querySelector<HTMLButtonElement>('[data-action="review-line"][data-variation=""]')?.click();
    return true;
  }
  if (route === "home") return false;
  if (route === "settings") void navigate(settingsReturn);
  else if (route === "archive") void navigate("settings");
  else if (replay) void navigate("history");
  else if (training.session || training.reviewingMistakes) {
    root.querySelector<HTMLButtonElement>('[data-action="training-back"], [data-action="mistake-exit"]')?.click();
  } else if (isVariantPractice(route) || route === "daily" || isTrainingRoute(route)) {
    void navigate("practice");
  } else void navigate("home");
  return true;
}

let backListener: Awaited<ReturnType<typeof onBackButtonPress>> | undefined;
let backRegistration = Promise.resolve();
function updateAndroidBack() {
  if (!android) return;
  backRegistration = backRegistration.then(async () => {
    const wantsBack = route !== "home" || Boolean(root.querySelector(".desk-picker[open]"));
    if (wantsBack && !backListener) backListener = await onBackButtonPress(() => goBack());
    else if (!wantsBack && backListener) {
      await backListener.unregister();
      backListener = undefined;
    }
  }).catch(error => console.error("Android back listener", error));
}

async function loadDaily(date = publishedDate()) {
  dailyView?.controller.abort();
  const controller = new AbortController();
  const view: NonNullable<typeof dailyView> = { date, controller, error: "" };
  dailyView = view;
  draw();
  try {
    const saved = await invoke<DailyChallenge[]>("list_daily_challenges");
    if (dailyView !== view) return;
    view.challenges = saved;
    const today = saved.filter(challenge => challenge.date === date && isPublishedDaily(challenge));
    if (completeDailyDate !== date) {
      if (!navigator.onLine) throw new Error("当前离线，请联网后重试。");
      const { challenges: candidates, incomplete } = await fetchDailyChallenges(
        date, today.map(challenge => challenge.puzzle.plies), controller.signal,
      );
      if (dailyView !== view) return;
      if (candidates.length) {
        view.challenges = await invoke<DailyChallenge[]>("fill_daily_challenges", { date, candidates });
      }
      if (dailyView !== view) return;
      if (incomplete) view.error = "今日题有部分暂未取得，可稍后重试。";
      else completeDailyDate = date;
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    const reason = error instanceof Error ? error.message : String(error);
    view.error = reason === "rate-limited" ? "来源暂时限制访问，请稍后重试。" :
      (view.challenges ? "获取今日题失败。 " : "无法读取每日题。 ") + reason;
  }
  if (dailyView === view) draw();
}

function refreshDaily() {
  if (route !== "daily" || training.session) return;
  const today = publishedDate();
  if (dailyView?.date !== today) void loadDaily(today);
}

function startDaily(date: string | undefined, id: string | undefined) {
  const view = dailyView;
  if (route !== "daily" || !view || training.session) return;
  const challenge = view.challenges?.find(item => item.date === date && item.puzzle.id === id);
  if (!challenge) return;
  try {
    clearSelection();
    training.openDaily(challenge);
  } catch (error) {
    view.error = "无法打开每日题。 " + String(error);
    draw();
  }
}

function refreshDailyPublicGame() {
  window.clearTimeout(dailyPublicRollover);
  if (desk !== "shogi" || route !== "history") return;
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  dailyPublicRollover = window.setTimeout(refreshDailyPublicGame, Math.max(1, midnight - now.getTime()) + 50);
  const previous = dailyPublicGame.previous;
  void dailyPublicGame.refresh().catch(() => {}).then(() => {
    if (desk === "shogi" && route === "history" && !replay &&
        (dailyPublicDay !== dailyPublicGame.day || previous !== dailyPublicGame.previous)) drawAfterChoice();
  });
}

function requestDailyPublicGame() {
  if (desk !== "shogi" || route !== "history" || replay || dailyPublicGame.pending) return;
  const pending = dailyPublicGame.draw();
  drawAfterChoice();
  void pending.then(() => {
    if (desk === "shogi" && route === "history" && !replay) drawAfterChoice();
  });
}

function openDailyPublicGame() {
  const selected = dailyPublicGame.previous;
  if (!selected || desk !== "shogi" || route !== "history" || replay) return;
  void invoke("open_daily_public_game", { id: selected.id }).catch(() => {
    dailyPublicGame.notice = "无法打开系统浏览器，请稍后重试。";
    if (desk === "shogi" && route === "history" && !replay) drawAfterChoice();
  });
}

async function loadHistory(mode: Mode | undefined, offset: number, favoritesOnly = history.favoritesOnly) {
  if (kifuImport.busy || recordEditing) return;
  const request = ++historyRequest;
  history = { entries: [], mode, favoritesOnly, offset, more: false, busy: true, error: "" };
  draw();
  const stillCurrent = () => request === historyRequest && route === "history" && !replay;
  try {
    const loadPage = () => invoke<string[]>("finished_games", { mode: mode ?? null, offset, favoritesOnly });
    let rows = await loadPage();
    while (stillCurrent() && offset && !rows.length) {
      offset = Math.max(0, offset - historyPageSize);
      rows = await loadPage();
    }
    if (stillCurrent()) {
      history.offset = offset;
      history.entries = rows.slice(0, historyPageSize).map(json => JSON.parse(json) as HistoryEntry);
      history.more = rows.length > historyPageSize;
    }
  } catch (error) {
    if (stillCurrent()) history.error = "无法读取棋谱列表。 " + String(error);
  } finally {
    if (stillCurrent()) {
      history.busy = false;
      draw();
      window.scrollTo(0, historyScroll);
    }
  }
}

function showReplay(record: Game | ImportedRecord, atEnd: boolean, favorite = false) {
  if (!replay) historyScroll = window.scrollY;
  replay = new Replay(record, atEnd, favorite);
  resetReviewAnalysis();
  resetReviewGame();
  exportFormat = !("rulesVersion" in record) && record.kifText === undefined ? "csa" : "kifu";
  exportNotice = undefined;
  recordNotice = undefined;
  movesExpanded = false;
  clearSelection();
  game = undefined;
  position = undefined;
  gameNotice = "";
  route = "history";
}

function leaveReplayForGame(next: Game) {
  if (!replay) return;
  reviewGame?.pause();
  replayReturn = { gameId: next.id, replay, format: exportFormat, movesExpanded, analysis: reviewGame };
  replay = undefined;
  resetReviewAnalysis();
  resetReviewGame();
  exportNotice = recordNotice = undefined;
  movesExpanded = false;
}

async function returnToReplay() {
  const saved = replayReturn;
  if (!saved || game?.id !== saved.gameId || pending || !(await pause()) || game?.id !== saved.gameId) return;
  replay = saved.replay;
  reviewGame = saved.analysis;
  exportFormat = saved.format;
  movesExpanded = saved.movesExpanded;
  game = position = undefined;
  clearSelection();
  route = "history";
  draw();
  root.querySelector<HTMLButtonElement>('[data-action="review-continue"]')?.focus({ preventScroll: true });
}

async function exportReplay(destination: "file" | "clipboard") {
  if (exportBusy || !replay) return;
  exportBusy = true;
  exportNotice = undefined;
  draw();
  const copy = destination === "clipboard";
  try {
    if (copy) {
      await writeText(exportOriginalKifu(replay));
      exportNotice = { text: "KIF 已复制到剪贴板。" };
    } else {
      const contents = exportFormat === "csa" || exportFormat === "csa22"
        ? exportOriginalCsa(replay, exportFormat === "csa22" ? "2.2" : "3.0")
        : exportOriginalKifu(replay, exportFormat);
      if (await saveRecordFile(contents, replay.record.id, exportFormat)) exportNotice = { text: "正谱已导出。" };
    }
  } catch (error) {
    exportNotice = { text: (copy ? "复制棋谱失败。" : "导出棋谱失败。") + (error instanceof Error ? error.message : String(error)), error: true };
  } finally {
    exportBusy = false;
    draw();
  }
}

async function openImportedRecord(pasted?: string) {
  if (route !== "history" || replay || history.busy || kifuImport.busy || recordEditing) return;
  kifuImport.error = "";
  kifuImport.busy = true;
  if (pasted === undefined) draw();
  try {
    const text = pasted ?? await openRecordFile();
    if (text === undefined) return;
    showReplay(importRecord(text), false);
    kifuImport.draft = "";
    kifuImport.pasteOpen = false;
  } catch (error) {
    kifuImport.error = "无法导入棋谱。" + (error instanceof Error ? error.message : String(error));
  } finally {
    kifuImport.busy = false;
    draw();
    if (pasted !== undefined && kifuImport.error) root.querySelector<HTMLTextAreaElement>("#kifu-paste-form textarea")?.focus();
  }
}

async function transferArchive(action: "archive-export" | "archive-select" | "archive-import") {
  if (route !== "archive" || archiveView.busy || loading || loadError) return;
  archiveView.busy = true;
  archiveView.notice = { text: "正在处理档案…" };
  draw();
  try {
    if (action === "archive-export") {
      const contents = await invoke<string>("export_archive");
      archiveView.notice = await saveArchiveFile(contents) ? { text: "本机档案已导出。" } : undefined;
    } else if (action === "archive-select") {
      const data = await openArchiveFile();
      archiveView.notice = undefined;
      if (data === undefined) return;
      archiveView.incoming = undefined;
      archiveView.tablePreview = undefined;
      validateArchive(data);
      const preview = await invoke<ArchivePreview>("preview_archive", { data });
      archiveView.incoming = { data, preview };
    } else {
      const incoming = archiveView.incoming;
      if (!incoming) { archiveView.notice = undefined; return; }
      const imported = await invoke<ArchivePreview>("import_archive", { ...incoming });
      archiveView.incoming = undefined;
      archiveView.notice = { text: `已导入 ${imported.finished + imported.active} 局对局、${imported.progress} 条练习进度和 ${imported.daily} 道每日题。` +
        (imported.favorites ? `已恢复 ${imported.favorites} 个棋谱收藏。` : "") };
      await loadActive();
      await training.loadProgress();
    }
  } catch (error) {
    if (action === "archive-import") archiveView.incoming = undefined;
    archiveView.notice = { text: "处理档案失败。" + (error instanceof Error ? error.message : String(error)), error: true };
  } finally {
    archiveView.busy = false;
    draw();
  }
}

async function transferTables(action: "tables-export" | "tables-select" | "tables-import") {
  if (route !== "archive" || archiveView.busy) return;
  archiveView.busy = true;
  archiveView.notice = { text: "正在处理四桌备份…" };
  draw();
  try {
    const { exportTables, applyTables, prepareTableBackup, previewTables } = await import("./variants/table-backup");
    if (action === "tables-export") {
      const text = await exportTables(localStorage);
      archiveView.notice = await saveArchiveFile(text, "tables") ? { text: "四桌备份已导出。" } : undefined;
    } else if (action === "tables-select") {
      const text = await openArchiveFile("选择四桌备份");
      archiveView.notice = undefined;
      if (text === undefined) return;
      archiveView.tablePreview = undefined;
      archiveView.incoming = undefined;
      archiveView.tablePreview = await previewTables(await prepareTableBackup(text), localStorage);
    } else if (archiveView.tablePreview) {
      const preview = archiveView.tablePreview;
      try {
        const result = await applyTables(preview, localStorage);
        archiveView.tablePreview = undefined;
        const text = `已新增 ${result.added} 份棋谱，跳过 ${result.existing} 份已有棋谱。已恢复 ${result.restored} 个续局。` +
          (result.conflicts ? `保留了 ${result.conflicts} 个不同的本机续局，来档副本可在本桌棋谱查看。` : "");
        archiveView.notice = { text };
        if (result.failed.length) {
          // The SQLite merge has committed. Keep that result visible even when a
          // second preview cannot be loaded (for example, inaccessible WebView storage).
          archiveView.tablePreview = await previewTables(preview.prepared, localStorage).catch(() => undefined);
          const retry = archiveView.tablePreview ? "可在下方重试。" : "可重新选择此备份重试。";
          archiveView.notice = { text: text + " 部分续局写入失败。" + result.failed.join("、") + "。" + retry, error: true };
        }
      } catch (error) {
        // Keep the selection, but never approve a stale plan after local changes.
        archiveView.tablePreview = await previewTables(preview.prepared, localStorage).catch(() => undefined);
        throw error;
      }
    }
  } catch (error) {
    archiveView.notice = { text: "处理四桌备份失败。 " + (error instanceof Error ? error.message : String(error)), error: true };
  } finally {
    archiveView.busy = false;
    draw();
  }
}

async function openRecord(id: string) {
  if (kifuImport.busy || history.busy || recordEditing || replay) return;
  const request = ++historyRequest;
  history.busy = true;
  history.error = "";
  draw();
  const stillCurrent = () => request === historyRequest && route === "history";
  try {
    const row = await invoke<string>("read_finished_game", { id, includeFavorite: true });
    if (stillCurrent()) {
      const { favorite, ...record } = JSON.parse(row) as Game & { favorite: boolean };
      showReplay(record, false, favorite);
    }
  } catch (error) {
    if (stillCurrent()) history.error = "无法打开这份棋谱。 " + String(error);
  } finally {
    if (stillCurrent()) {
      history.busy = false;
      draw();
    }
  }
}

async function changeRecord(id: string, favorite?: boolean) {
  const current = replay;
  const entry = history.entries.find(record => record.id === id);
  if (route !== "history" || recordEditing || history.busy || kifuImport.busy ||
      (current ? favorite === undefined || current.favorite === undefined || current.record.id !== id : !entry)) return;
  recordEditing = true;
  recordNotice = undefined;
  draw();
  let refresh = false;
  try {
    if (favorite === undefined) {
      await invoke("delete_finished_game", { id });
      recordNotice = { text: "棋谱已删除。" };
      refresh = true;
    } else {
      await invoke("set_finished_game_favorite", { id, favorite });
      if (current) current.favorite = favorite;
      else if (history.favoritesOnly && !favorite) refresh = true;
      else if (entry) entry.favorite = favorite;
    }
  } catch (error) {
    recordNotice = { text: (favorite === undefined ? "删除棋谱失败，请重试。" : "更新收藏失败，请重试。") + String(error), error: true };
  } finally {
    recordEditing = false;
    if (refresh) await loadHistory(history.mode, history.offset);
    else draw();
    if (route === "history" && current === replay) {
      const rowId = CSS.escape(id);
      const control = current ? '[data-action="review-favorite"]'
        : favorite === undefined ? `summary[data-id="${rowId}"]` : `[data-action="history-favorite"][data-id="${rowId}"]`;
      (root.querySelector<HTMLElement>(control) ??
        root.querySelector<HTMLElement>('[data-action="open-record"], [data-action="history-favorites-only"]'))?.focus({ preventScroll: true });
    }
  }
}

function seekReplay(index: number) {
  if (!replay) return;
  replay.seek(index);
  clearSelection();
  draw();
}

function openReplayContinue() {
  if (!replay?.canContinue || !canContinueReplay()) return;
  if (reviewGame?.pause()) draw();
  showChoice(reviewContinueHTML(replay.current.position.color, Boolean(active.cpu)));
}

function select(board: Position, source: Source) {
  selection = source;
  targets = movesFrom(board, source);
  draw();
}

function playBoardMove(move: Move) {
  if (training.session) {
    clearSelection();
    training.play(move);
  } else if (replay) {
    if (!replay.play(move.usi)) return;
    clearSelection();
    draw();
  } else play(move);
}

function clickSquare(index: number) {
  const square = Square.all[index];
  const board = playablePosition();
  if (!board || !square) return;
  const matching = targets.filter(move => move.to.equals(square));
  if (matching.length === 1) {
    playBoardMove(matching[0]!);
  } else if (matching.length > 1) {
    promotion = matching;
    showChoice(promotionHTML(square.file, square.rank));
  } else if (board.board.at(square)?.color === board.color &&
    !(selection instanceof Square && selection.equals(square))) {
    select(board, square);
  } else {
    clearSelection();
    draw();
  }
}

function confirmFinish(action: string) {
  if (!canPlay() || !game || !position) return;
  if (action === "resign") {
    showChoice(confirmHTML("确认认输", "本局将判" + sideName(reverseColor(position.color)) + "胜。", "finish-resign"));
  } else if (action === "declare" && game.moves.length < 500) {
    showChoice(confirmHTML("确认入玉宣言",
      "己方玉须进入敌阵且未被王手，敌阵内另有至少十枚己方棋子。敌阵棋子与持驹合计达到 31 点判胜，24–30 点重下。条件不足判负。", "finish-declare"));
  } else if (action === "impasse" && canAgreeImpasse(position)) {
    const result = settleImpasse(position);
    if (game.mode === "cpu" && result.winner === game.human) {
      gameNotice = "CPU 拒绝合意持将棋。";
      draw();
      return;
    }
    const outcome = result.winner ? sideName(result.winner) + "获胜" : "无胜负";
    showChoice(confirmHTML("确认合意持将棋", "按 24 点法结算，结果为" + outcome + "。请双方同意后确认。", "finish-impasse"));
  }
}

function begin(options: GameOptions, swapFrom?: Game, source?: Pick<Game, "initial" | "moves">) {
  if (loading || loadError || pending || active[options.mode]) return;
  const next = source
    ? createContinuationGame(options, source.initial, source.moves)
    : swapFrom?.continuationStart
      ? createContinuationGame(options, swapFrom.initial, swapFrom.moves.slice(0, swapFrom.continuationStart))
      : createGame(options, swapFrom?.initial);
  if (!next) {
    dismissChoice();
    if (source) recordNotice = { text: "这条着法在所选局面之前已按将棋规则结束。请选择更早的局面。", error: true };
    else gameNotice = "无法从原续弈起点重开。";
    draw();
    return;
  }
  gameNotice = "";
  if (swapFrom?.mode === "local") next.bottom = reverseColor(swapFrom.bottom);
  void persist(next, !document.hidden, -1);
}

root.addEventListener("submit", event => {
  event.preventDefault();
  if (!(event.target instanceof HTMLFormElement)) return;
  if (event.target.id === "kifu-paste-form") {
    void openImportedRecord(kifuImport.draft);
    return;
  }
  if (event.target.id === "review-practice-form") {
    const ply = Number(event.target.dataset.ply);
    const data = new FormData(event.target);
    const start = data.get("start");
    const opponent = data.get("opponent");
    const index = start === "before" ? ply - 1 : ply;
    if (!replay || !canContinueReplay() || reviewGame?.rows[ply - 1]?.ply !== ply ||
        (start !== "before" && start !== "after") || !replay.canContinueFromOriginal(index)) return;
    if (opponent === "manual") {
      if (!replay.startVariationFromOriginal(index)) return;
      dismissChoice();
      clearSelection();
      draw();
      return;
    }
    if (active.cpu || (opponent !== "black" && opponent !== "white")) return;
    const level = data.get("level");
    resetReviewAnalysis();
    begin({ mode: "cpu", human: opponent === "white" ? WHITE : BLACK, timed: false,
      level: level === "easy" || level === "hard" ? level : "normal" },
    undefined, { initial: replay.record.initial, moves: replay.record.moves.slice(0, index) });
    return;
  }
  const fromReplay = event.target.id === "review-continue-form";
  if (fromReplay && (!replay?.canContinue || !canContinueReplay() || active.cpu)) return;
  if (!fromReplay && (event.target.id !== "new-game" || !isMode(route))) return;
  const data = new FormData(event.target);
  const level = data.get("level");
  const mode: Mode = fromReplay || route === "cpu" ? "cpu" : "local";
  if (fromReplay) {
    resetReviewAnalysis();
    reviewGame?.pause();
  }
  const options: GameOptions = {
    mode, human: data.get("human") === WHITE ? WHITE : BLACK,
    level: level === "easy" || level === "hard" ? level : "normal", timed: data.get("timed") === "yes",
  };
  begin(options, undefined, fromReplay && replay
    ? { initial: replay.record.initial, moves: replay.movesThroughCurrent }
    : undefined);
});

root.addEventListener("input", event => {
  if (event.target instanceof HTMLTextAreaElement && event.target.name === "kifu") kifuImport.draft = event.target.value;
});


root.addEventListener("change", event => {
  if (event.target instanceof HTMLSelectElement && event.target.name === "opponent" &&
      event.target.form?.id === "review-practice-form") {
    const difficulty = event.target.form.querySelector<HTMLElement>("[data-practice-difficulty]");
    if (difficulty) difficulty.hidden = event.target.value === "manual";
    return;
  }
  if (event.target instanceof HTMLSelectElement && route === "settings" && event.target.hasAttribute("data-preference")) {
    const { name, value } = event.target;
    if (name === "language" && (value === "zh-CN" || value === "ja" || value === "en")) {
      savePreferences({ ...preferences, language: value }, '[name="language"]');
    } else if (name === "defaultDesk" && isDesk(value)) {
      savePreferences({ ...preferences, defaultDesk: value }, '[name="defaultDesk"]');
    }
    return;
  }
  if (event.target instanceof HTMLSelectElement && event.target.id === "record-export-format" &&
      Object.hasOwn(exportFormats, event.target.value)) exportFormat = event.target.value as RecordExportFormat;
});

root.addEventListener("click", event => {
  const clicked = event.target as HTMLElement;
  for (const menu of root.querySelectorAll(".record-menu[open]")) {
    if (!menu.contains(clicked)) menu.removeAttribute("open");
  }
  const button = clicked.closest<HTMLButtonElement>("button[data-action]");
  if (!button || button.disabled) return;
  const { action, index, route: target } = button.dataset;
  switch (action) {

    case "navigate": if (target) void navigate(target as Route); break;
    case "desk-picker": openDeskPicker(); break;
    case "close-desk-picker": root.querySelector<HTMLDialogElement>(".desk-picker")?.close(); break;
    case "switch-desk": {
      const id = button.dataset.desk;
      root.querySelector<HTMLDialogElement>(".desk-picker")?.close();
      if (id && isDesk(id) && (id !== desk || route !== "home")) void navigate("home", id);
      break;
    }
    case "desk-resume":
      if (target) void navigate(target as Route).then(opened => {
        const saved = isMode(route) ? active[route] : undefined;
        if (opened && saved && route === target) { showGame(saved, false); resume(); }
      });
      break;
    case "shell-back": goBack(); break;
    case "restore-preferences": savePreferences({ ...defaultPreferences }, '[data-action="restore-preferences"]'); break;
    case "open-save": {
      const saved = isMode(route) ? active[route] : undefined;
      if (saved && !pending) {
        showGame(saved, false);
        draw();
      }
      break;
    }
    case "match-evaluation":
      if (game && !game.result) {
        if (!showingEvaluation.delete(game.mode)) showingEvaluation.add(game.mode);
        matchAdvice.failed = false;
        draw();
      }
      break;
    case "match-hint":
      if (canPlay()) {
        matchAdvice.wantsHint = matchAdvice.failed || !matchAdvice.wantsHint;
        matchAdvice.failed = false;
        draw();
      }
      break;
    case "square": clickSquare(Number(index)); break;
    case "toggle-moves": movesExpanded = !movesExpanded; draw(); break;
    case "hand": {
      const type = handTypes.find(type => type === button.dataset.type);
      const board = playablePosition();
      if (board && type && button.dataset.side === board.color) {
        if (type === selection) { clearSelection(); draw(); }
        else select(board, type);
      }
      break;
    }
    case "promote":
    case "keep": {
      const move = promotion.find(move => move.promote === (action === "promote"));
      if (move && playablePosition()) playBoardMove(move);
      break;
    }
    case "cancel-choice": dismissChoice(); break;
    case "flip":
      if (game && !pending) {
        const playAfter = running;
        const left = leftNow();
        const timeout = position ? timedOut(game, position, left) : undefined;
        cancelCpu();
        if (game.result) {
          cancelMoveMotion();
          game = { ...game, bottom: reverseColor(game.bottom) };
          draw();
        } else {
          void persist(timeout ?? { ...game, bottom: reverseColor(game.bottom),
            turnLeft: game.timed ? left : game.turnLeft }, playAfter && !timeout);
        }
      }
      break;
    case "pause": void pause(); break;
    case "resume": resume(); break;
    case "match-undo": undoMove(); break;
    case "retry": void savePending(); break;
    case "retry-load": void loadActive(); break;
    case "resign":
    case "declare":
    case "impasse": confirmFinish(action); break;
    case "finish-resign":
      if (canPlay() && position) finish({ reason: "resign", winner: reverseColor(position.color) });
      break;
    case "finish-declare":
      if (canPlay() && position && game && game.moves.length < 500) finish(declare(position));
      break;
    case "finish-impasse":
      if (canPlay() && position && canAgreeImpasse(position)) finish(settleImpasse(position));
      break;
    case "new-setup": if (game?.result) void navigate(game.mode); break;
    case "review-finished":
      if (game?.result && !pending) {
        try {
          showReplay(game, true);
        } catch (error) {
          gameNotice = "无法打开这份棋谱。 " + String(error);
        }
        draw();
      }
      break;
    case "open-record":
      if (route === "history" && button.dataset.id) void openRecord(button.dataset.id);
      break;
    case "history-filter":
      recordNotice = undefined;
      void loadHistory(button.dataset.mode === "local" || button.dataset.mode === "cpu" ? button.dataset.mode : undefined, 0);
      break;
    case "history-favorites-only":
      recordNotice = undefined;
      void loadHistory(history.mode, 0, !history.favoritesOnly);
      break;
    case "history-favorite":
      if (button.dataset.id) void changeRecord(button.dataset.id, button.getAttribute("aria-pressed") !== "true");
      break;
    case "history-delete": {
      const record = !recordEditing && history.entries.find(item => item.id === button.dataset.id);
      if (record) {
        const menu = button.closest("details");
        menu?.removeAttribute("open");
        menu?.querySelector("summary")?.focus({ preventScroll: true });
        showChoice(historyDeleteHTML(record));
      }
      break;
    }
    case "history-delete-confirm":
      if (button.dataset.id && button.closest("dialog")?.open) {
        dismissChoice();
        void changeRecord(button.dataset.id);
      }
      break;
    case "history-refresh": void loadHistory(history.mode, history.offset); break;
    case "history-prev": void loadHistory(history.mode, Math.max(0, history.offset - historyPageSize)); break;
    case "history-next": void loadHistory(history.mode, history.offset + historyPageSize); break;
    case "daily-public-draw": requestDailyPublicGame(); break;
    case "daily-public-open": openDailyPublicGame(); break;
    case "kifu-open": void openImportedRecord(); break;
    case "kifu-paste":
      kifuImport.pasteOpen = !kifuImport.pasteOpen;
      kifuImport.error = "";
      draw();
      if (kifuImport.pasteOpen) root.querySelector<HTMLTextAreaElement>("#kifu-paste-form textarea")?.focus();
      else root.querySelector<HTMLButtonElement>('[data-action="kifu-paste"]')?.focus();
      break;
    case "review-back": void navigate("history"); break;
    case "review-continue": openReplayContinue(); break;
    case "review-open-active":
      if (replay && canContinueReplay() && active.cpu) {
        const saved = active.cpu;
        leaveReplayForGame(saved);
        showGame(saved, false);
        draw();
      }
      break;
    case "return-to-replay": void returnToReplay(); break;
    case "review-favorite":
      if (replay?.favorite !== undefined) void changeRecord(replay.record.id, !replay.favorite);
      break;
    case "review-export": void exportReplay("file"); break;
    case "review-copy": void exportReplay("clipboard"); break;
    case "review-game-start": runReviewGame(); break;
    case "review-game-cancel":
      if (reviewGame?.pause()) {
        draw();
        root.querySelector<HTMLButtonElement>('[data-action="review-game-start"]')?.focus({ preventScroll: true });
      }
      break;
    case "review-game-practice": {
      const ply = Number(button.dataset.ply);
      if (!replay || !canContinueReplay() || reviewGame?.rows[ply - 1]?.ply !== ply) break;
      const before = replay.canContinueFromOriginal(ply - 1);
      const after = replay.canContinueFromOriginal(ply);
      if (!before && !after) break;
      if (reviewGame.pause()) draw();
      showChoice(reviewPracticeHTML(ply, before, after, Boolean(active.cpu)));
      break;
    }
    case "review-game-turning":
    case "review-game-jump": {
      const ply = Number(button.dataset.ply);
      if (replay && reviewGame?.rows[ply - 1]?.ply === ply) {
        replay.selectLine();
        seekReplay(ply - 1);
      }
      break;
    }
    case "review-analyze":
    case "review-analyze-retry":
      if (positionReviewAnalysis && replay && reviewGame?.status !== "running") {
        resetReviewAnalysis(action === "review-analyze-retry" || !reviewAnalysis.enabled);
        draw();
      }
      break;
    case "review-candidate": {
      const candidate = reviewAnalysis.result?.candidates[Number(button.dataset.candidate)];
      if (candidate && replay && replay.current.position === reviewAnalysis.position && replay.variationId === reviewAnalysis.variationId &&
          replay.tryLine(candidate.moves)) {
        clearSelection();
        draw();
        root.querySelector<HTMLElement>('[data-action="review-seek"][aria-current="step"]')?.focus({ preventScroll: true });
      }
      break;
    }
    case "archive-export":
    case "archive-select":
    case "archive-import": void transferArchive(action); break;
    case "archive-cancel": archiveView.incoming = undefined; archiveView.notice = undefined; draw(); break;
    case "tables-export":
    case "tables-select":
    case "tables-import": void transferTables(action); break;
    case "tables-cancel": archiveView.tablePreview = undefined; archiveView.notice = undefined; draw(); break;
    case "review-first":
    case "review-prev":
    case "review-next":
    case "review-last":
    case "review-seek": seekReplay(Number(button.dataset.ply)); break;
    case "review-line":
      replay?.selectLine(button.dataset.variation ? Number(button.dataset.variation) : undefined);
      clearSelection();
      draw();
      break;
    case "review-try":
      replay?.startVariation();
      clearSelection();
      draw();
      break;
    case "review-show-original":
      replay?.selectLine();
      clearSelection();
      draw();
      break;
    case "review-undo":
      if (replay?.undoVariationMove()) seekReplay(replay.index);
      break;
    case "review-flip":
      replay?.flip();
      draw();
      break;
    case "training-resume":
      if (route === "lessons") {
        clearSelection();
        training.resumeLesson();
      }
      break;
    case "training-open":
    case "training-retry": {
      if (route === "tsume" && action === "training-retry" && training.reviewingMistakes) {
        clearSelection();
        training.restartMistake();
        break;
      }
      if (route === "daily" && action === "training-retry") {
        clearSelection();
        training.restartDaily();
        break;
      }
      const id = action === "training-open" ? button.dataset.id : training.session?.content.id;
      if (id && isTrainingRoute(route)) {
        clearSelection();
        training.open(route, id);
      }
      break;
    }
    case "daily-load": if (route === "daily") void loadDaily(); break;
    case "daily-start": startDaily(button.dataset.date, button.dataset.id); break;
    case "mistake-list":
      if (route === "tsume" && !training.session) training.showMistakes();
      break;
    case "mistake-exit": if (route === "tsume") void navigate("tsume"); break;
    case "mistake-open":
      if (route === "tsume" && training.reviewingMistakes && button.dataset.id) {
        clearSelection();
        training.openMistake(button.dataset.id);
      }
      break;
    case "mistake-save": training.mistakes.save(); draw(); break;
    case "training-back":
      if (training.reviewingMistakes) {
        clearSelection();
        training.showMistakes();
      } else void navigate(route);
      break;
    case "training-hint": clearSelection(); training.hint(); break;
    case "training-endgame-hint": clearSelection(); training.hintEndgame(); break;
    case "training-endgame-hint-cancel": training.cancelEndgameHint(); break;
    case "training-retry-move": clearSelection(); training.retryPuzzleMove(); break;
    case "training-answer": clearSelection(); training.showAnswer(); break;
    case "training-answer-close": training.closeAnswer(); break;
    case "training-seek": training.seekAnswer(Number(button.dataset.ply)); break;
    case "training-guide": training.toggleGuide(); break;
    case "training-flip": training.flip(); break;
    case "training-step": clearSelection(); training.nextLesson(); break;
    case "training-continue": void training.playCpu(); break;
    case "training-load": void training.loadProgress(); break;
    case "training-save": void training.saveProgress(); break;
    case "training-declare":
      showChoice(confirmHTML("确认入玉宣言",
        "己方玉须进入敌阵且未被王手，敌阵内另有至少十枚己方棋子。敌阵棋子与持驹合计达到 31 点判胜，24–30 点重下。条件不足判负。",
        "training-confirm-declare"));
      break;
    case "training-confirm-declare":
      dismissChoice();
      training.declareEndgame();
      break;
    case "rematch":
      if (game?.result && !game.result.winner) {
        begin({ mode: game.mode, human: reverseColor(game.human), level: game.level, timed: game.timed }, game);
      }
      break;
  }
});

root.addEventListener("keydown", event => {
  if (event.key === "Escape" && !root.querySelector("dialog[open]") && goBack()) {
    event.preventDefault();
    return;
  }
  if (!replay || event.altKey || event.ctrlKey || event.metaKey || root.querySelector("dialog[open]")) return;
  const targets: Record<string, number> = {
    ArrowLeft: replay.index - 1, ArrowRight: replay.index + 1, Home: replay.first, End: replay.last,
  };
  const index = targets[event.key];
  if (typeof index !== "number") return;
  event.preventDefault();
  seekReplay(index);
});

function refreshClock() {
  if (!running || !game?.timed || !position) return;
  const now = performance.now();
  for (const display of root.querySelectorAll<HTMLElement>("[data-clock]")) {
    const side = display.dataset.clock === BLACK ? BLACK : WHITE;
    const label = clockText(clockLeft(side, now));
    if (display.textContent !== label) display.textContent = label;
  }
  const timeout = timedOut(game, position, leftNow(now));
  if (timeout) {
    cancelCpu();
    void persist(timeout, false);
  }
}

window.setInterval(refreshClock, 100);
window.setInterval(refreshDaily, 1000);
function settleBoardMotion() {
  training.settleMotion();
  if (pending?.presentation) pending.presentation.visual = undefined;
  if (moveMotion) moveLanded(moveMotion.game, moveMotion.presentation);
}
window.addEventListener("resize", settleBoardMotion);
window.addEventListener("scroll", settleBoardMotion);
function suspend() {
  reviewAnalysis.task?.abort();
  reviewAnalysis.task = undefined;
  const analysisPaused = reviewGame?.pause();
  training.suspend();
  void pause();
  if (analysisPaused && !document.hidden) drawAfterChoice();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) suspend();
  else {
    refreshDaily();
    refreshDailyPublicGame();
    if (game || replay) drawAfterChoice();
  }
});
window.addEventListener("focus", () => {
  refreshDaily();
  refreshDailyPublicGame();
  if (reviewAnalysis.enabled || reviewGame) drawAfterChoice();
});
if (mobile) {
  // A rotation can change focus while the WebView stays visible and the match stays active.
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", () => {
    if (reviewAnalysis.enabled || reviewGame) drawAfterChoice();
  });
} else {
  window.addEventListener("blur", suspend);
  void getCurrentWindow().onCloseRequested(async event => {
    resetReviewAnalysis();
    reviewGame?.pause();
    training.suspend();
    const gameSaved = await pause();
    const progressSaved = await training.saveProgress();
    const dailySaved = await training.flushDaily();
    if (!gameSaved || !progressSaved || !dailySaved || table?.canLeave() === false) event.preventDefault();
  }).catch(error => {
    gameNotice = "关闭前请手动暂停对局。 " + String(error);
    draw();
  });
}

void loadActive().then(() => training.loadProgress());
void updateDeskOverview(desk);
void invoke<boolean>("p0_is_ui_check").then(async active => {
  if (active) await (await import("./p0-check")).runP0Check();
}).catch(() => {});
