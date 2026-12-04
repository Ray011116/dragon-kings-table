import { invoke } from "@tauri-apps/api/core";
import { analyzePosition, searchCpu } from "./cpu";
import { dailyPosition, type DailyChallenge } from "./daily";
import { commitMove, createGame, endGame, findLegalMove, positionOf, type Game } from "./game";
import { animateMove, captureMoveVisual, cpuReplyGap, waitForCpuReply } from "./move-animation";
import {
  BLACK, afterMove, declare, enteringKing, legalMoves, moveLabel, readPosition, resultLabel, reverseColor,
  type Color, type Move, type Position,
} from "./shogi";
import { endgames, lessons, puzzles, rules, type Content, type Endgame, type Lesson, type TrainingRoute, type Tsume } from "./training-content";
import type { MateAnswer } from "./tsume";
import { engineWorker } from "./worker-client";
import { mistakeId, TsumeMistakes, type Mistake } from "./tsume-mistakes";

interface Frame {
  position: Position;
  last?: Move;
}

interface Practice extends Frame {
  bottom: Color;
  message: string;
}

interface PuzzleAttempt {
  start: Frame & { used: number };
  reason: string;
  finished: boolean;
}

interface PuzzleSession extends Practice {
  kind: "tsume";
  content: Tsume;
  used: number;
  complete: boolean;
  daily?: DailyChallenge;
  review?: Mistake;
  reviewMoves?: string[];
  assisted?: boolean;
  hint?: Move;
  answer?: { frames: Frame[]; index: number };
  attempt?: PuzzleAttempt;
}

function remainingDailySolution(current: PuzzleSession): string[] | undefined {
  const solution = current.daily?.solution ?? current.review?.solution;
  const moves = current.daily?.moves ?? current.reviewMoves;
  if (solution && moves?.every((move, index) => move === solution[index])) {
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
  hint?: Move;
}

export type TrainingSession = PuzzleSession | LessonSession | EndgameSession;
const key = (content: Content) => content.id + "@" + content.version;
const entries = { tsume: puzzles, endgame: endgames, rules, lessons };
const lessonCheckpointKey = "dkt.shogi.lesson-checkpoint.v1";

interface LessonCheckpoint {
  content: Lesson;
  index: number;
}

function readLessonCheckpoint(): LessonCheckpoint | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(lessonCheckpointKey) ?? "null");
    const content = lessons.find(item => item.id === saved?.id && item.version === saved.version);
    if (content && Number.isInteger(saved.index) && saved.index >= 0 && saved.index < content.steps.length) {
      return { content, index: saved.index };
    }
  } catch {
    // A storage error should not prevent opening a lesson.
  }
}

export class Training {
  session?: TrainingSession;
  readonly mistakes = new TsumeMistakes();
  reviewingMistakes = false;
  guide = true;
  movingTo?: number;
  private task?: AbortController;
  private hintPending = false;
  private puzzlePreview?: Frame;
  private finishMotion?: () => void;
  private checkpoint = readLessonCheckpoint();
  private readonly progress = new Set<string>();
  private readonly pending = new Map<string, Content>();
  private writing?: Promise<boolean>;
  private dailyWrite?: Promise<void>;
  progressError = "";
  saveError = "";

  constructor(private readonly board: HTMLElement, private readonly changed: () => void, private readonly nextCpuRequest: () => number) {}

  get busy(): boolean { return this.task !== undefined; }
  get searchingEndgameHint(): boolean { return this.hintPending; }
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
    return this.puzzlePreview ?? current;
  }

  get playable(): boolean {
    const current = this.session;
    if (!current || this.busy) return false;
    if (current.kind === "tsume") return !current.complete && !current.answer && !current.attempt?.finished;
    if (current.kind === "lesson") return !current.passed;
    return !current.game.result && current.position.color === current.game.human;
  }

  completed(content: Content): boolean { return this.progress.has(key(content)); }
  get resumableLesson(): LessonCheckpoint | undefined { return this.checkpoint; }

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
      this.startLesson(content, 0);
      if (route === "lessons") this.saveLessonCheckpoint({ content, index: 0 });
    } else {
      const game = createGame({ mode: "cpu", human: content.human, level: content.level, timed: false }, content.initial);
      this.session = { kind: "endgame", content, game, position: positionOf(game), bottom: content.human, message: "" };
      void this.playCpu();
    }
    this.changed();
  }

  resumeLesson() {
    const checkpoint = this.checkpoint;
    if (!checkpoint) return;
    this.leave();
    this.startLesson(checkpoint.content, checkpoint.index);
    this.changed();
  }

  private startLesson(content: Lesson, index: number) {
    this.session = { kind: "lesson", content, index, passed: false,
      position: readPosition(content.steps[index]!.initial), bottom: BLACK, message: "" };
  }

  private saveLessonCheckpoint(checkpoint?: LessonCheckpoint) {
    this.checkpoint = checkpoint;
    try {
      if (checkpoint) {
        const { content, index } = checkpoint;
        localStorage.setItem(lessonCheckpointKey, JSON.stringify({ id: content.id, version: content.version, index }));
      } else {
        localStorage.removeItem(lessonCheckpointKey);
      }
    } catch {
      // The in-memory checkpoint remains available until the app closes.
    }
  }

  openDaily(daily: DailyChallenge) {
    const frame = dailyPosition(daily);
    this.leave();
    this.session = { kind: "tsume", content: daily.puzzle, daily, ...frame,
      bottom: BLACK, used: daily.moves.length, message: "" };
    this.changed();
  }

  showMistakes() {
    this.leave();
    this.reviewingMistakes = true;
    this.changed();
  }

  openMistake(id: string) {
    const review = this.mistakes.entries.find(item => mistakeId(item) === id);
    if (!review) return;
    this.leave();
    this.reviewingMistakes = true;
    this.session = { kind: "tsume", content: review.puzzle, review, reviewMoves: [],
      position: readPosition(review.puzzle.initial), bottom: BLACK, used: 0, complete: false, message: "" };
    this.changed();
  }

  restartMistake() {
    if (this.session?.kind === "tsume" && this.session.review) this.openMistake(mistakeId(this.session.review));
  }

  private markMistake(current: PuzzleSession) {
    current.assisted = true;
    this.mistakes.set({ puzzle: current.content, date: current.daily?.date ?? current.review?.date,
      solution: current.daily?.solution ?? current.review?.solution, mastered: false });
  }

  restartDaily() {
    const current = this.session;
    if (current?.kind !== "tsume" || !current.daily) return;
    const next = { ...current.daily, moves: [] };
    void this.run(current, async () => {
      await this.saveDaily(current, next);
      const frame = dailyPosition(next);
      Object.assign(current, frame, { used: 0, hint: undefined, answer: undefined, attempt: undefined, assisted: false });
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
    this.stopTask();
    this.session = undefined;
    this.reviewingMistakes = false;
    this.puzzlePreview = undefined;
    this.settleMotion();
  }

  suspend() {
    if (!this.task || !this.session || this.savingDaily || (this.movingTo !== undefined && !this.puzzlePreview)) {
      this.settleMotion();
      return;
    }
    const hintPending = this.hintPending;
    this.stopTask();
    this.puzzlePreview = undefined;
    this.session.message = hintPending ? "提示已暂停，可以重试。"
      : this.session.kind === "endgame" ? "CPU 已暂停。" : "演算已暂停，可以重试。";
    this.settleMotion();
    this.changed();
  }

  flip() {
    if (!this.session) return;
    this.settleMotion();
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
      current.message = step.mistake?.usi === move.usi ? step.mistake.explanation : "这一步可以走。再看看当前练习的目标。";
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
      const nextIndex = current.index + 1;
      const finished = nextIndex === current.content.steps.length;
      if (lessons.includes(current.content)) {
        this.saveLessonCheckpoint(finished ? undefined : { content: current.content, index: nextIndex });
      }
      if (finished) this.complete(current.content);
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
    const nonCheck = "这一步没有形成王手。诘将棋中，进攻方每一步都要王手。";
    const explore = current.content.plies > 1;
    if (!next.checked) this.markMistake(current);
    if (!next.checked && !explore) {
      current.message = nonCheck;
      this.changed();
      return;
    }
    const remaining = current.content.plies - current.used - 1;
    await this.run(current, async signal => {
      try {
        if (!next.checked) current.message = nonCheck;
        const solution = current.attempt ? undefined : remainingDailySolution(current);
        const result = solution?.[0] === move.usi
          ? Promise.resolve({ status: "mate", line: solution.slice(1) } satisfies MateAnswer)
          : this.analyze(next, remaining, signal, explore ? "tsume-reply" : "mate");
        const landing = this.presentPuzzleMove(move, false, () => { this.puzzlePreview = { position: next, last: move }; });
        const [answer, earliest] = await Promise.all([result, landing.then(() => performance.now() + cpuReplyGap)]);
        signal.throwIfAborted();
        const escaped = "守方有办法避开规定手数内的将死。";
        if (answer.status === "no-mate") this.markMistake(current);
        if (answer.status === "no-mate" && !explore) {
          current.message = escaped;
          return;
        }
        const notation = answer.status === "mate" ? answer.line[0] : answer.refutation;
        const reply = notation ? findLegalMove(next, notation) : undefined;
        if (notation && !reply) throw new Error("无法重现守方应手");
        let attempt = current.attempt;
        if (answer.status === "no-mate") {
          const reason = next.checked ? escaped : nonCheck;
          attempt ??= { start: { position: current.position, last: current.last, used: current.used }, reason, finished: false };
          current.message = (current.attempt?.reason === reason ? "" : reason) + (reply ? "守方即将应手。" : "");
          this.changed();
        }
        if (reply) await waitForCpuReply(earliest, signal);
        signal.throwIfAborted();
        if (current.daily && !attempt) {
          const moves = [...current.daily.moves, move.usi];
          if (reply) moves.push(reply.usi);
          await this.saveDaily(current, { ...current.daily, moves, solved: current.daily.solved || !reply });
        }
        if (reply) {
          await this.presentPuzzleMove(reply, true, () => this.commitPuzzle(current, afterMove(next, reply), move, reply, attempt));
        } else this.commitPuzzle(current, next, move, undefined, attempt);
      } finally {
        if (this.session === current && !signal.aborted) {
          this.puzzlePreview = undefined;
          this.settleMotion();
        }
      }
    });
  }

  private commitPuzzle(current: PuzzleSession, position: Position, move: Move, reply?: Move, attempt?: PuzzleAttempt) {
    this.puzzlePreview = undefined;
    current.position = position;
    current.last = reply ?? move;
    current.used += reply ? 2 : 1;
    current.complete = !attempt && !reply;
    current.attempt = attempt;
    if (current.reviewMoves && !attempt) {
      current.reviewMoves.push(move.usi);
      if (reply) current.reviewMoves.push(reply.usi);
    }
    if (attempt) {
      attempt.finished = !reply || current.used >= current.content.plies || legalMoves(position).next().done === true;
    }
    const outcome = current.complete ? "解开了。对手已经将死。"
      : attempt?.finished ? "试走结束，可回到错着前重试。" : "请继续王手。";
    current.message = (reply ? "守方应手 " + moveLabel(reply) + "。" : "") + outcome;
    if (current.complete && current.review) {
      if (!current.assisted) this.mistakes.set({ ...current.review, mastered: true });
    } else if (current.complete && !current.daily) this.complete(current.content);
  }

  settleMotion() { this.finishMotion?.(); }

  private presentPuzzleMove(move: Move, byCpu: boolean, update: () => void): Promise<void> {
    const visual = captureMoveVisual(this.board, move);
    update();
    this.movingTo = visual ? move.to.index : undefined;
    this.changed();
    if (!visual) return Promise.resolve();
    return new Promise(resolve => {
      const finish = () => {
        stop?.();
        this.finishMotion = undefined;
        this.movingTo = undefined;
        if (this.session) this.changed();
        resolve();
      };
      const stop = animateMove(this.board, move, visual, byCpu, finish);
      this.finishMotion = finish;
      if (!stop) finish();
    });
  }

  retryPuzzleMove() {
    const current = this.session;
    if (current?.kind !== "tsume" || !current.attempt || this.busy) return;
    Object.assign(current, current.attempt.start, { attempt: undefined, hint: undefined, message: "" });
    this.changed();
  }

  hint() {
    const current = this.session;
    if (current?.kind !== "tsume" || current.attempt || !this.playable) return;
    void this.run(current, async signal => {
      const solution = remainingDailySolution(current);
      const answer: MateAnswer = solution ? { status: "mate", line: solution }
        : await this.analyze(current.position, current.content.plies - current.used, signal);
      signal.throwIfAborted();
      current.hint = answer.status === "mate" && answer.line[0] ? findLegalMove(current.position, answer.line[0]) : undefined;
      if (current.hint) current.assisted = true;
      current.message = current.hint ? "可试 " + moveLabel(current.hint) + "。" : "当前局面找不到可提示的着法。";
    });
  }

  showAnswer() {
    const current = this.session;
    if (current?.kind !== "tsume" || this.busy) return;
    void this.run(current, async signal => {
      let position = readPosition(current.content.initial);
      const solution = current.daily?.solution ?? current.review?.solution;
      const answer: MateAnswer = solution ? { status: "mate", line: solution }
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
      this.markMistake(current);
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

  private async analyze(position: Position, plies: number, signal: AbortSignal, kind: "mate" | "tsume-reply" = "mate") {
    const answer = await engineWorker<MateAnswer>(
      { kind, sfen: position.sfen, attacker: BLACK, plies }, signal, "诘将棋演算超时，请重试。",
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
    current.hint = undefined;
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
    current.hint = undefined;
    this.finishEndgame(current);
    this.changed();
  }

  hintEndgame() {
    const current = this.session;
    if (current?.kind !== "endgame" || !this.playable) return;
    current.hint = undefined;
    void this.run(current, async signal => {
      try {
        const advice = await analyzePosition(current.game, current.position, this.nextCpuRequest(), signal);
        signal.throwIfAborted();
        const move = findLegalMove(current.position, advice.usi);
        if (!move) throw new Error("建议着法不合法");
        current.hint = move;
        const source = advice.source === "native" ? "YaneuraOu" : "内置引擎";
        current.message = `建议走法 ${moveLabel(move)}（${source}）。`;
      } catch {
        if (!signal.aborted) current.message = "暂时无法提供下一手提示，可以重试。";
      }
    }, true);
  }

  cancelEndgameHint() {
    if (this.session?.kind !== "endgame" || !this.hintPending) return;
    this.stopTask();
    this.session.message = "已取消提示。";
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

  private stopTask() {
    this.task?.abort();
    this.task = undefined;
    this.hintPending = false;
  }

  private async run(current: TrainingSession, work: (signal: AbortSignal) => Promise<void>, hint = false) {
    if (this.busy) return;
    const controller = new AbortController();
    this.task = controller;
    this.hintPending = hint;
    current.message = "";
    this.changed();
    try {
      await work(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) current.message = String(error);
    } finally {
      if (this.task === controller) {
        this.task = undefined;
        this.hintPending = false;
        this.changed();
      }
    }
  }
}
