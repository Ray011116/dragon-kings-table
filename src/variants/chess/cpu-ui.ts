import { invoke } from "@tauri-apps/api/core";
import type { Color, Move, Square } from "chess.js";
import { boardCells, moveBoardFocus, names, side } from "./board";
import { chooseBasicMove, chooseStockfishMove, cpuSlotKey, decodeCpu, encodeCpu, type CpuDifficulty, type CpuEngine, type CpuSession } from "./cpu";
import { ChessMatch, type Outcome } from "./game";
import { PositionAnalysis, renderPositionAnalysis } from "./position-analysis";
import { canonicalRecord, cpuRecord, describeRecord } from "./record";
import { reviewSearchInput } from "./review-analysis";
import { checkStockfishAvailability, initialStockfishAvailability, searchStockfish, withStockfish } from "./stockfish";

const engineName = { stockfish: "Stockfish", basic: "基础电脑" } as const;
const difficultyName = { beginner: "入门", standard: "标准" } as const;
const difficultyHelp = {
  stockfish: { beginner: "有合适的备选时采用备选。", standard: "采用 Stockfish 的首选着法。" },
  basic: { beginner: "按落子后的子力和中心位置选着。", standard: "选着时考虑对手的下一手。" },
};
const outcomeText: Record<Outcome, string> = {
  "white-mate": "白方将死黑王，白方胜", "black-mate": "黑方将死白王，黑方胜",
  stalemate: "逼和", material: "子力不足，和棋", fivefold: "五次重复，和棋",
  "seventy-five": "七十五回合，和棋", threefold: "三次重复，和棋",
  fifty: "五十回合，和棋", agreement: "协议和棋",
};
const button = (id: string, label: string, disabled = false, pressed?: boolean) =>
  `<button type="button" data-chess-cpu-action="${id}" ${disabled ? "disabled" : ""}
    ${pressed === undefined ? "" : `aria-pressed="${pressed}"`}>${label}</button>`;

export function hasUnfinishedCpu(): boolean {
  try {
    const raw = localStorage.getItem(cpuSlotKey);
    return raw !== null && decodeCpu(raw).game.outcome === null;
  } catch {
    return false;
  }
}

export function mountCpu(root: HTMLElement): () => void {
  return mountCpuView(root);
}

export function openCpu(host: HTMLElement, opener: HTMLButtonElement): () => void {
  const dialog = document.createElement("dialog");
  dialog.className = "ch-cpu-dialog";
  dialog.setAttribute("aria-label", "国际象棋人机对弈");
  host.append(dialog);
  const dispose = mountCpuView(dialog, () => dialog.close());
  const close = () => { dispose(); dialog.remove(); };
  dialog.addEventListener("close", () => {
    close();
    if (opener.isConnected) opener.focus();
  }, { once: true });
  dialog.showModal();
  return close;
}

function mountCpuView(root: HTMLElement, exit?: () => void): () => void {
  const host = document.createElement("section");
  host.className = "chess-table ch-cpu";
  root.replaceChildren(host);
  const events = new AbortController();
  const options = { signal: events.signal };
  let session: CpuSession | null = null;
  let corrupt = false;
  let settingUp = false;
  let stockfishAvailable = initialStockfishAvailability;
  const liveAnalysis = new PositionAnalysis();
  let setupDifficulty: CpuDifficulty = "standard";
  let setupEngine: CpuEngine = stockfishAvailable ? "stockfish" : "basic";
  let setupSourcePicked = false;
  let disposed = false;
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  let savingArchive = false;
  let storageError = "";
  let engineError = "";
  let archiveStatus = "";
  let selected: Square | null = null;
  let focusSquare: Square = "e2";
  let promotions: Move[] = [];
  try {
    const raw = localStorage.getItem(cpuSlotKey);
    if (raw !== null) session = decodeCpu(raw);
  } catch {
    corrupt = true;
  }

  function write(next: CpuSession): boolean {
    try {
      localStorage.setItem(cpuSlotKey, encodeCpu(next));
      storageError = "";
      session = next;
      return true;
    } catch {
      storageError = "无法写入人机续局，本次操作未提交。";
      return false;
    }
  }

  function mutate(action: (state: CpuSession) => boolean): boolean {
    if (!session) return false;
    const previous = encodeCpu(session);
    if (!action(session)) return false;
    if (write(session)) return true;
    session = decodeCpu(previous);
    return false;
  }

  function stop() {
    revision++;
    clearTimeout(timer);
    pending = false;
    liveAnalysis.reset();
  }

  function canPlay(state: CpuSession) {
    return !state.game.outcome && state.game.live && !state.paused && !document.hidden && !settingUp;
  }

  function effectiveEngine(state: CpuSession): CpuEngine {
    return stockfishAvailable ? state.engine : "basic";
  }

  function paintAnalysis() {
    const game = session?.game;
    renderPositionAnalysis(host, liveAnalysis, stockfishAvailable,
      button("live-analyze", liveAnalysis.pending ? "正在分析…" : "分析局势与推荐",
        liveAnalysis.pending || pending || !game || (game.live && !!game.outcome)));
  }

  function render(focus?: string) {
    const header = `<header class="ch-heading"><div><h1>国际象棋 · 人机</h1></div>
      <div class="ch-heading-actions">${exit ? button("exit", "返回同屏") : ""}
      ${session && !settingUp ? button("new", "重新开局", !!session.game.outcome && !session.archived) : ""}</div></header>`;
    const messages = '<p class="ch-cpu-error" role="alert"></p><p class="ch-cpu-archive" role="status"></p>';
    if (!session || settingUp) {
      host.innerHTML = header + `<section class="ch-panel"><h2>人机开局</h2>
        <p>${corrupt ? "开局会覆盖无法读取的人机续局。" : session ? "开局会覆盖当前人机续局。" : "白方先行。"}</p>
        ${stockfishAvailable ? `<div class="ch-choices" role="group" aria-label="电脑来源">
          ${button("engine-stockfish", engineName.stockfish, false, setupEngine === "stockfish")}
          ${button("engine-basic", engineName.basic, false, setupEngine === "basic")}</div>`
          : `<p>${engineName.basic} · 本机离线${stockfishAvailable === null ? " · 正在检查本机 Stockfish" : ""}</p>`}
        <div class="ch-choices" role="group" aria-label="难度">
          ${button("difficulty-beginner", difficultyName.beginner, false, setupDifficulty === "beginner")}
          ${button("difficulty-standard", difficultyName.standard, false, setupDifficulty === "standard")}</div>
        <p role="status">${difficultyHelp[setupEngine][setupDifficulty]}</p>
        <div class="ch-choices" role="group" aria-label="执棋方">${button("start-w", "执白开局")}${button("start-b", "执黑开局")}
        ${session ? button("cancel", "取消") : ""}</div>${messages}</section>`;
    } else {
      const { game, human, difficulty, paused, archived } = session;
      const engine = effectiveEngine(session);
      const checkingStockfish = stockfishAvailable === null && session.engine === "stockfish";
      const position = game.view();
      const playable = canPlay(session) && !pending && !promotions.length && position.turn() === human;
      const status = game.live && game.outcome ? outcomeText[game.outcome]
        : !game.live ? `复盘 · 第 ${game.cursor} 手` : paused ? "人机已暂停" :
          pending ? `${engineName[engine]}正在思考…` : checkingStockfish && position.turn() !== human ? "正在检查本机 Stockfish…" :
            `${side(position.turn())}走棋${position.isCheck() ? " · 被将军" : ""}`;
      host.innerHTML = header + `<div class="ch-layout"><section class="ch-play">
        <p class="ch-status" data-chess-cpu-status role="status">${status}</p>
        <div class="ch-board" role="group" aria-label="人机棋盘，${side(human)}在下，方向键移动焦点">
          ${boardCells(position, selected, focusSquare, playable, game.moves[game.cursor - 1], human)}</div>
        ${promotions.length ? `<div class="ch-choices" role="group" aria-label="选择升变棋子">
          ${promotions.map(move => button("promote-" + move.lan, names[move.promotion!])).join("")}
          ${button("cancel-promotion", "取消升变")}</div>` : ""}
      </section><aside class="ch-panel">
        <h2>本局棋谱</h2><p class="ch-subtitle">你执${side(human).slice(0, 1)} · ${checkingStockfish ? "正在检查本机 Stockfish" : engineName[engine] + (engine === "basic" ? " · 本机离线" : "")} · ${difficultyName[difficulty]}</p>
        ${stockfishAvailable === false && session.engine === "stockfish" ? '<p class="ch-subtitle">本机未提供 Stockfish，本局暂用基础电脑。</p>' : ""}
        <div class="ch-nav">${button("prev", "上手", game.cursor === 0)}${button("next", "下手", game.live)}${button("live", "回到最新", game.live)}</div>
        <div class="ch-scroll ch-cpu-moves">${game.moves.map((move, index) =>
          `<button type="button" data-chess-cpu-action="seek-${index + 1}" aria-current="${game.cursor === index + 1 ? "step" : "false"}">${index + 1}. ${move.san}</button>`).join("")}</div>
        <div class="ch-choices">
          ${button("undo", "悔棋一步", !game.canUndo())}
          ${game.outcome ? "" : button("pause", paused ? "继续对局" : "暂停电脑")}
          ${playable && game.currentClaim() ? button("claim", "申请和棋") : ""}
          ${button("archive", archived ? "终局已归档" : savingArchive ? "正在归档…" : "保存到本桌棋谱",
            archived || savingArchive || game.moves.length === 0)}
          ${engineError || storageError ? button("retry", "重试") : ""}
          ${engineError && engine === "stockfish" ? button("basic", "改用基础电脑") : ""}
        </div>${messages}<section data-chess-live-analysis></section></aside></div>`;
    }
    host.querySelector(".ch-cpu-error")!.textContent = storageError || engineError;
    host.querySelector(".ch-cpu-archive")!.textContent = archiveStatus;
    paintAnalysis();
    if (focus) host.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
  }

  async function archive() {
    const current = session;
    if (!current || current.game.moves.length === 0 || current.archived || savingArchive) return;
    const terminal = current.game.outcome !== null;
    const snapshot = canonicalRecord(cpuRecord(current.game, current.human));
    savingArchive = true;
    archiveStatus = "";
    render();
    try {
      await invoke<number>("store_table_record", { variant: "chess", snapshot, info: describeRecord(snapshot) });
      if (disposed || session !== current) return;
      if (terminal && !write({ ...current, archived: true })) {
        archiveStatus = "棋谱已入库，重试可更新本机归档状态。";
      } else archiveStatus = "棋谱已保存到本桌棋谱。";
    } catch (error) {
      if (!disposed && session === current) archiveStatus = "归档失败。 " + String(error);
    } finally {
      savingArchive = false;
      if (!disposed) {
        render();
        // The current game may have ended while a manual or superseded snapshot was saving.
        if (session?.game.outcome && !session.archived && (!terminal || session.game !== current.game)) void archive();
      }
    }
  }

  function landed() {
    liveAnalysis.reset();
    selected = null;
    promotions = [];
    render();
    if (session?.game.outcome) void archive();
    else schedule();
  }

  function schedule() {
    const current = session;
    if (!current || pending || engineError || storageError || !canPlay(current) || current.game.position.turn() === current.human) return;
    if (stockfishAvailable === null && current.engine === "stockfish") return;
    const engine = effectiveEngine(current);
    const request = ++revision;
    const active = () => !disposed && request === revision && session === current && canPlay(current);
    const input = reviewSearchInput(current.game);
    liveAnalysis.reset();
    pending = true;
    render();
    const run = async () => {
      if (!active()) return;
      try {
        const { position } = current.game;
        const lan = engine === "stockfish"
          ? await chooseStockfishMove(position, current.difficulty, only => searchStockfish(input, only), active)
          : chooseBasicMove(position, current.difficulty);
        if (!active()) return;
        if (!lan) throw new Error("电脑没有返回合法着法");
        if (!mutate(state => state.game.play(lan)) && !storageError) throw new Error("电脑着法已失效");
      } catch (error) {
        if (active()) engineError = engineName[engine] + "。 " + String(error);
      } finally {
        if (request === revision && !disposed) {
          pending = false;
          if (engineError || storageError) render();
          else landed();
        }
      }
    };
    timer = setTimeout(() => {
      if (engine === "stockfish") void withStockfish(run);
      else void run();
    }, 120);
  }

  function seek(ply: number) {
    stop();
    promotions = [];
    selected = null;
    mutate(state => state.game.seek(ply));
    render();
    schedule();
  }

  function pick(square: Square) {
    if (!session || !canPlay(session) || pending || promotions.length || session.game.position.turn() !== session.human) return;
    const { game } = session;
    focusSquare = square;
    const choices = selected ? game.position.moves({ square: selected, verbose: true }).filter(move => move.to === square) : [];
    if (choices.length > 1) {
      promotions = choices;
      return render('[data-chess-cpu-action^="promote-"]');
    }
    if (choices[0]) {
      if (mutate(state => state.game.play(choices[0]!.lan))) landed();
      else render();
      return;
    }
    selected = selected !== square && game.position.get(square)?.color === session.human ? square : null;
    render(`[data-chess-square="${square}"]`);
  }

  host.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target.closest("button") : null;
    if (!target || target.disabled) return;
    const { chessSquare, chessCpuAction: action } = target.dataset;
    if (chessSquare) return pick(chessSquare as Square);
    if (action === "exit") return exit?.();
    if (action === "difficulty-beginner" || action === "difficulty-standard") {
      setupDifficulty = action === "difficulty-beginner" ? "beginner" : "standard";
      return render(`[data-chess-cpu-action="${action}"]`);
    }
    if (action === "engine-stockfish" || action === "engine-basic") {
      if (action === "engine-stockfish" && !stockfishAvailable) return;
      setupSourcePicked = true;
      setupEngine = action === "engine-stockfish" ? "stockfish" : "basic";
      return render(`[data-chess-cpu-action="${action}"]`);
    }
    if (action === "start-w" || action === "start-b") {
      const human: Color = action === "start-w" ? "w" : "b";
      if (!write({ game: new ChessMatch(), human, engine: setupEngine, difficulty: setupDifficulty, paused: false, archived: false })) return render();
      corrupt = settingUp = false;
      engineError = archiveStatus = "";
      focusSquare = human === "w" ? "e2" : "e7";
      return landed();
    }
    if (!session) return;
    const { game } = session;
    if (action === "live-analyze" && stockfishAvailable && !pending && !settingUp) {
      void liveAnalysis.request(game, () => !document.hidden).then(updated => { if (updated) paintAnalysis(); });
      paintAnalysis();
      return;
    }
    if (action === "new" || action === "cancel") {
      stop();
      promotions = [];
      settingUp = action === "new";
      if (settingUp) {
        setupDifficulty = session.difficulty;
        setupEngine = effectiveEngine(session);
        setupSourcePicked = false;
      }
      render();
      return schedule();
    }
    if (action === "undo" && game.canUndo()) {
      // Give the undone line its own identity so a previous archive cannot update it.
      const next = { ...session, game: ChessMatch.load(game.save()), paused: true, archived: false };
      next.game.undo();
      stop();
      if (!write(next)) return render();
      selected = null;
      promotions = [];
      engineError = archiveStatus = "";
      return render('[data-chess-cpu-action="pause"]');
    }
    if (action === "pause" || action === "basic") {
      stop();
      promotions = [];
      if (action === "basic") mutate(state => { state.engine = "basic"; state.paused = false; return true; });
      else mutate(state => { state.paused = !state.paused; return true; });
      engineError = "";
      render();
      return schedule();
    }
    if (action === "retry") {
      storageError = engineError = "";
      render();
      return schedule();
    }
    if (action === "prev") return seek(game.cursor - 1);
    if (action === "next") return seek(game.cursor + 1);
    if (action === "live") return seek(game.moves.length);
    if (action?.startsWith("seek-")) return seek(Number(action.slice(5)));
    if (action === "archive") return void archive();
    if (action === "claim" && mutate(state => state.game.claim(null))) return landed();
    if (action === "cancel-promotion") {
      promotions = [];
      return render(`[data-chess-square="${focusSquare}"]`);
    }
    if (action?.startsWith("promote-") && promotions.some(move => move.lan === action.slice(8))) {
      if (mutate(state => state.game.play(action.slice(8)))) landed();
      else render();
    }
  }, options);

  host.addEventListener("keydown", event => {
    focusSquare = moveBoardFocus(host, event, session?.human) ?? focusSquare;
  }, options);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else schedule();
    render();
  }, options);

  if (stockfishAvailable === null) void checkStockfishAvailability().then(available => {
    if (disposed) return;
    stockfishAvailable = available;
    if (available && !setupSourcePicked && (!session || session.engine === "stockfish")) setupEngine = "stockfish";
    render();
    schedule();
  });

  focusSquare = session?.human === "b" ? "e7" : "e2";
  render();
  if (session?.game.outcome && !session.archived) void archive();
  else schedule();
  return () => {
    disposed = true;
    stop();
    events.abort();
    host.remove();
  };
}
