import { invoke } from "@tauri-apps/api/core";
import { searchCpu } from "./cpu";
import { dailyPosition, type DailyChallenge } from "./daily";
import { commitMove, createGame, endGame, findLegalMove, positionOf, type Game } from "./game";
import {
  BLACK, afterMove, declare, enteringKing, moveLabel, readPosition, resultLabel, reverseColor,
  type Color, type Move, type Position,
} from "./shogi";
import { endgames, lessons, puzzles, rules, type Content, type Endgame, type Lesson, type TrainingRoute, type Tsume } from "./training-content";
import type { MateAnswer } from "./tsume";
import { engineWorker } from "./worker-client";

interface Frame {
  position: Position;
  last?: Move;
}

interface Practice extends Frame {
  bottom: Color;
  message: string;
}

interface PuzzleSession extends Practice {
  kind: "tsume";
  content: Tsume;
  used: number;
  complete: boolean;
  daily?: DailyChallenge;
  hint?: Move;
  answer?: { frames: Frame[]; index: number };
}

function remainingDailySolution(current: PuzzleSession): string[] | undefined {
  const daily = current.daily;
  const solution = daily?.solution;
  if (solution && daily.moves.every((move, index) => move === solution[index])) {
    return solution.slice(current.used);
  }
}

interface LessonSession extends Practice {
  kind: "lesson";
  content: Lesson;
  index: number;
  passed: boolean;
}

interface EndgameSession extends Practice {
  kind: "endgame";
  content: Endgame;
  game: Game;
}

export type TrainingSession = PuzzleSession | LessonSession | EndgameSession;
const key = (content: Content) => content.id + "@" + content.version;
const entries = { tsume: puzzles, endgame: endgames, rules, lessons };

export class Training {
  session?: TrainingSession;
  guide = true;
  private task?: AbortController;
  private readonly progress = new Set<string>();
  private readonly pending = new Map<string, Content>();
  private writing?: Promise<boolean>;
  private dailyWrite?: Promise<void>;
  progressError = "";
  saveError = "";

  constructor(private readonly changed: () => void, private readonly nextCpuRequest: () => number) {}

  get busy(): boolean { return this.task !== undefined; }
  get savingDaily(): boolean { return this.dailyWrite !== undefined; }

  async flushDaily(): Promise<boolean> {
    try {
      await this.dailyWrite;
      return true;
    } catch {
      return false;
    }
  }

  get frame(): Frame | undefined {
    const current = this.session;
    if (current?.kind === "tsume" && current.answer) return current.answer.frames[current.answer.index];
    return current;
  }

  get playable(): boolean {
    const current = this.session;
    if (!current || this.busy) return false;
    if (current.kind === "tsume") return !current.complete && !current.answer;
    if (current.kind === "lesson") return !current.passed;
    return !current.game.result && current.position.color === current.game.human;
  }

  completed(content: Content): boolean { return this.progress.has(key(content)); }

  async loadProgress() {
    this.progressError = "";
    try {
      for (const stored of await invoke<string[]>("practice_progress")) this.progress.add(stored);
    } catch (error) {
      this.progressError = "读取练习进度失败。 " + String(error);
    }
    this.changed();
  }

  saveProgress(): Promise<boolean> {
    if (this.writing) return this.writing;
    if (!this.pending.size) return Promise.resolve(true);
    this.saveError = "";
    this.writing = (async () => {
      for (const [id, item] of this.pending) {
        await invoke("save_practice_completion", { id: item.id, version: item.version });
        this.progress.add(id);
        this.pending.delete(id);
      }
      return true;
    })().catch(error => {
      this.saveError = "练习进度未能保存。 " + String(error);
      return false;
    }).finally(() => {
      this.writing = undefined;
      this.changed();
    });
    return this.writing;
  }

  private complete(content: Content) {
    if (this.completed(content)) return;
    this.pending.set(key(content), content);
    void this.saveProgress();
  }

  open(route: TrainingRoute, id: string) {
    this.leave();
    const content = entries[route].find(item => item.id === id);
    if (!content) return;
    if ("plies" in content) {
      this.session = { kind: "tsume", content, position: readPosition(content.initial),
        bottom: BLACK, used: 0, complete: false, message: "" };
    } else if ("steps" in content) {
      this.session = { kind: "lesson", content, index: 0, passed: false,
        position: readPosition(content.steps[0]!.initial), bottom: BLACK, message: "" };
    } else {
      const game = createGame({ mode: "cpu", human: content.human, level: content.level, timed: false }, content.initial);
      this.session = { kind: "endgame", content, game, position: positionOf(game), bottom: content.human, message: "" };
      void this.playCpu();
    }
    this.changed();
  }

  openDaily(daily: DailyChallenge) {
    const frame = dailyPosition(daily);
    this.leave();
    this.session = { kind: "tsume", content: daily.puzzle, daily, ...frame,
      bottom: BLACK, used: daily.moves.length, message: "" };
    this.changed();
  }

  restartDaily() {
    const current = this.session;
    if (current?.kind !== "tsume" || !current.daily) return;
    const next = { ...current.daily, moves: [] };
    void this.run(current, async () => {
      await this.saveDaily(current, next);
      const frame = dailyPosition(next);
      Object.assign(current, frame, { used: 0, hint: undefined, answer: undefined });
    });
  }

  private async saveDaily(current: PuzzleSession, challenge: DailyChallenge) {
    const operation = invoke<void>("save_daily_challenge", { previous: current.daily, challenge });
    this.dailyWrite = operation;
    try {
      await operation;
      current.daily = challenge;
    } catch (error) {
      throw new Error("保存每日题失败。 " + String(error));
    } finally {
      this.dailyWrite = undefined;
    }
  }

  leave() {
    this.task?.abort();
    this.task = undefined;
    this.session = undefined;
  }

  suspend() {
    if (!this.task || !this.session || this.savingDaily) return;
    this.task.abort();
    this.task = undefined;
    this.session.message = this.session.kind === "endgame" ? "CPU 已暂停。" : "演算已暂停，可以重试。";
    this.changed();
  }

  flip() {
    if (!this.session) return;
    this.session.bottom = reverseColor(this.session.bottom);
    this.changed();
  }

  toggleGuide() {
    this.guide = !this.guide;
    this.changed();
  }

  play(move: Move) {
    const current = this.session;
    if (!current || !this.playable) return;
    const legal = findLegalMove(current.position, move.usi);
    if (!legal) return;
    if (current.kind === "tsume") void this.playPuzzle(current, legal);
    else if (current.kind === "lesson") this.playLesson(current, legal);
    else {
      this.commitEndgame(current, legal);
      void this.playCpu();
    }
  }

  private playLesson(current: LessonSession, move: Move) {
    const step = current.content.steps[current.index]!;
    if (!step.accepted.includes(move.usi)) {
      current.message = "这一步可以走。再看看当前练习的目标。";
    } else {
      current.position = afterMove(current.position, move);
      current.last = move;
      current.passed = true;
      current.message = step.explanation;
      if (step.reply) {
        const reply = findLegalMove(current.position, step.reply);
        if (!reply) throw new Error("课程应手无效");
        current.position = afterMove(current.position, reply);
        current.last = reply;
      }
      if (current.index + 1 === current.content.steps.length) this.complete(current.content);
    }
    this.changed();
  }

  nextLesson() {
    const current = this.session;
    if (current?.kind !== "lesson" || !current.passed || current.index + 1 >= current.content.steps.length) return;
    current.index++;
    current.position = readPosition(current.content.steps[current.index]!.initial);
    current.last = undefined;
    current.passed = false;
    current.message = "";
    this.changed();
  }

  private async playPuzzle(current: PuzzleSession, move: Move) {
    const next = afterMove(current.position, move);
    current.hint = undefined;
    if (!next.checked) {
      current.message = "这一步没有形成王手。诘将棋中，进攻方每一步都要王手。";
      this.changed();
      return;
    }
    const remaining = current.content.plies - current.used - 1;
    await this.run(current, async signal => {
      const solution = remainingDailySolution(current);
      const answer: MateAnswer = solution?.[0] === move.usi
        ? { status: "mate", line: solution.slice(1) }
        : await this.analyze(next, remaining, signal);
      signal.throwIfAborted();
      if (answer.status !== "mate") {
        current.message = "对手仍有逃法，无法在规定手数内强制将死。";
        return;
      }
      const reply = answer.line[0] ? findLegalMove(next, answer.line[0]) : undefined;
      if (answer.line.length && !reply) throw new Error("无法重现守方应手");
      if (current.daily) {
        const moves = [...current.daily.moves, move.usi];
        if (reply) moves.push(reply.usi);
        await this.saveDaily(current, { ...current.daily, moves, solved: current.daily.solved || !reply });
      }
      current.position = reply ? afterMove(next, reply) : next;
      current.last = reply ?? move;
      current.used += reply ? 2 : 1;
      current.complete = !reply;
      current.message = reply ? "守方应手 " + moveLabel(reply) + "。请继续王手。" : "解开了。对手已经将死。";
      if (current.complete && !current.daily) this.complete(current.content);
    });
  }

  hint() {
    const current = this.session;
    if (current?.kind !== "tsume" || !this.playable) return;
    void this.run(current, async signal => {
      const solution = remainingDailySolution(current);
      const answer: MateAnswer = solution ? { status: "mate", line: solution }
        : await this.analyze(current.position, current.content.plies - current.used, signal);
      signal.throwIfAborted();
      current.hint = answer.status === "mate" && answer.line[0] ? findLegalMove(current.position, answer.line[0]) : undefined;
      current.message = current.hint ? "可试 " + moveLabel(current.hint) + "。" : "当前局面找不到可提示的着法。";
    });
  }

  showAnswer() {
    const current = this.session;
    if (current?.kind !== "tsume" || this.busy) return;
    void this.run(current, async signal => {
      let position = readPosition(current.content.initial);
      const answer: MateAnswer = current.daily?.solution ? { status: "mate", line: current.daily.solution }
        : await this.analyze(position, current.content.plies, signal);
      signal.throwIfAborted();
      if (answer.status !== "mate") {
        current.message = "未找到这道题的解答。";
        return;
      }
      const frames: Frame[] = [{ position }];
      for (const notation of answer.line) {
        const move = findLegalMove(position, notation);
        if (!move) throw new Error("无法重现解答");
        position = afterMove(position, move);
        frames.push({ position, last: move });
      }
      current.answer = { frames, index: 0 };
      current.hint = undefined;
    });
  }

  seekAnswer(index: number) {
    const current = this.session;
    if (current?.kind !== "tsume" || !current.answer || !Number.isInteger(index)) return;
    current.answer.index = Math.min(current.answer.frames.length - 1, Math.max(0, index));
    this.changed();
  }

  closeAnswer() {
    const current = this.session;
    if (current?.kind !== "tsume") return;
    current.answer = undefined;
    this.changed();
  }

  private async analyze(position: Position, plies: number, signal: AbortSignal): Promise<MateAnswer> {
    const answer = await engineWorker<MateAnswer>(
      { kind: "mate", sfen: position.sfen, attacker: BLACK, plies }, signal, "诘将棋演算超时，请重试。",
    );
    if (answer.status === "limit") throw new Error("诘将棋演算达到上限，请重试。");
    return answer;
  }

  private commitEndgame(current: EndgameSession, move: Move) {
    const next = commitMove(current.game, current.position, move, 0);
    if (!next) return;
    current.game = next;
    current.position = positionOf(next);
    current.last = move;
    this.finishEndgame(current);
    this.changed();
  }

  private finishEndgame(current: EndgameSession) {
    const result = current.game.result;
    if (!result) return;
    current.message = resultLabel(result);
    if (result.winner === current.game.human) this.complete(current.content);
  }

  declareEndgame() {
    const current = this.session;
    if (current?.kind !== "endgame" || !this.playable) return;
    current.game = endGame(current.game, declare(current.position), 0);
    this.finishEndgame(current);
    this.changed();
  }

  async playCpu() {
    const current = this.session;
    if (current?.kind !== "endgame" || current.game.result || this.busy || current.position.color === current.game.human) return;
    if (enteringKing(current.position, current.position.color)) {
      const result = declare(current.position);
      if (result.reason === "declaration") {
        current.game = endGame(current.game, result, 0);
        this.finishEndgame(current);
        this.changed();
        return;
      }
    }
    await this.run(current, async signal => {
      const budget = current.content.level === "hard" ? 1500 : current.content.level === "normal" ? 350 : 110;
      const answer = await searchCpu(current.game, current.position, budget, this.nextCpuRequest(), signal,
        notation => Boolean(findLegalMove(current.position, notation)));
      signal.throwIfAborted();
      if (answer.usi === "resign") {
        current.game = endGame(current.game, { winner: current.game.human, reason: "resign" }, 0);
        this.finishEndgame(current);
        return;
      }
      const move = findLegalMove(current.position, answer.usi);
      if (!move) throw new Error("CPU 未能落子。");
      this.commitEndgame(current, move);
      if (answer.fallback && !current.game.result) current.message = "本手由内置备用引擎完成。";
    });
  }

  private async run(current: TrainingSession, work: (signal: AbortSignal) => Promise<void>) {
    if (this.busy) return;
    const controller = new AbortController();
    this.task = controller;
    current.message = "";
    this.changed();
    try {
      await work(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) current.message = String(error);
    } finally {
      if (this.task === controller) {
        this.task = undefined;
        this.changed();
      }
    }
  }
}
