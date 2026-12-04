import type { Color } from "chess.js";
import type { CpuEngine } from "./cpu";
import type { ChessMatch } from "./game";
import { reviewSearchInput, type ReviewSearchInput } from "./review-analysis";

export class ReviewBranch {
  readonly game: ChessMatch;
  readonly startPly: number;
  human: Color | null = null;
  paused = false;
  pending = false;
  error = "";
  private revision = 0;

  constructor(mainline: ChessMatch, public engine: CpuEngine) {
    this.startPly = mainline.cursor;
    this.game = mainline.fork();
  }

  get cpuTurn(): boolean {
    return !this.game.outcome && this.human !== null && this.game.position.turn() !== this.human;
  }

  get canPlay(): boolean {
    return !this.game.outcome && !this.cpuTurn;
  }

  get canUndo(): boolean {
    return this.game.moves.length > this.startPly;
  }

  undo(): boolean {
    if (!this.canUndo || !this.game.undo()) return false;
    this.cancel();
    this.paused = this.cpuTurn;
    this.error = "";
    return true;
  }

  setHuman(human: Color | null): void {
    this.cancel();
    this.human = human;
    if (!this.cpuTurn) this.paused = false;
    this.error = "";
  }

  setEngine(engine: CpuEngine): void {
    this.cancel();
    this.engine = engine;
    this.error = "";
  }

  resume(): void {
    this.paused = false;
    this.error = "";
  }

  cancel(): void {
    this.revision++;
    this.pending = false;
  }

  async reply(choose: (input: ReviewSearchInput, current: () => boolean) => Promise<string | null>, visible = () => true): Promise<boolean> {
    if (!visible() || !this.cpuTurn || this.paused || this.pending || this.error) return false;
    const revision = ++this.revision;
    const current = () => revision === this.revision && visible();
    this.pending = true;
    try {
      const lan = await choose(reviewSearchInput(this.game), current);
      if (!current()) return false;
      if (lan === null || !this.game.play(lan)) throw new Error("电脑没有返回这个局面的合法着法");
    } catch (error) {
      if (!current()) return false;
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (revision === this.revision) this.pending = false;
    }
    return true;
  }
}
