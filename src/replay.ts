import { findLegalMove, type Game } from "./game";
import type { ImportedRecord } from "./record-io";
import { afterMove, makePly, matchResult, readPosition, reverseColor, type Move, type Ply, type Position, type Result } from "./shogi";

export type FinishedGame = Game & { result: Result };

interface Frame {
  position: Position;
  move?: Move;
  ply?: Ply;
}

interface Variation {
  id: number;
  first: number;
  frames: Frame[];
  cursor: number;
}

export class Replay {
  readonly record: FinishedGame | ImportedRecord;
  readonly original: readonly Frame[];
  private readonly alternatives: Variation[] = [];
  private active?: Variation;
  private originalCursor = 0;
  private nextId = 1;
  bottom: Game["bottom"];
  favorite?: boolean;

  constructor(game: Game | ImportedRecord, atEnd = false, favorite = false) {
    if ("rulesVersion" in game) {
      if (game.rulesVersion !== 1 || !game.result) throw new Error("不支持这份棋谱");
      this.record = { ...game, result: game.result };
      this.favorite = favorite;
    } else {
      this.record = game;
    }
    this.bottom = game.bottom;
    let position = readPosition(game.initial);
    const frames: Frame[] = [{ position }];
    game.moves.forEach((ply, index) => {
      const move = findLegalMove(position, ply.usi);
      if (!move) throw new Error(`第 ${index + 1} 手无法重放`);
      position = afterMove(position, move);
      frames.push({ position, move, ply });
    });
    this.original = frames;
    if (atEnd) this.originalCursor = frames.length - 1;
  }

  get variations(): readonly Variation[] {
    return this.alternatives;
  }

  get frames(): readonly Frame[] {
    return this.active?.frames ?? this.original;
  }

  get variationId(): number | undefined {
    return this.active?.id;
  }

  get first(): number {
    return this.active?.first ?? 0;
  }

  get index(): number {
    return this.active?.cursor ?? this.originalCursor;
  }

  get last(): number {
    return this.first + this.frames.length - 1;
  }

  get current(): Frame {
    return this.frames[this.index - this.first]!;
  }

  get canUndoVariationMove(): boolean {
    return Boolean(this.active && this.index === this.last && this.index > this.first);
  }

  undoVariationMove(): boolean {
    if (!this.active || !this.canUndoVariationMove) return false;
    this.active.frames.pop();
    this.active.cursor--;
    return true;
  }

  get movesThroughCurrent(): Ply[] {
    return [...this.record.moves.slice(0, this.first),
      ...this.frames.slice(1, this.index - this.first + 1).map(frame => frame.ply!)];
  }

  get canContinue(): boolean {
    return !matchResult(this.record.initial, this.movesThroughCurrent, this.current.position);
  }

  canContinueFromOriginal(index: number): boolean {
    const frame = this.original[index];
    return Boolean(frame && !matchResult(this.record.initial, this.record.moves.slice(0, index), frame.position));
  }

  startVariationFromOriginal(index: number): boolean {
    if (!this.canContinueFromOriginal(index)) return false;
    this.selectLine();
    this.fork(index, [this.original[index]!], index);
    return true;
  }

  seek(index: number) {
    if (!Number.isInteger(index)) return;
    const next = Math.max(this.first, Math.min(this.last, index));
    if (this.active) this.active.cursor = next;
    else this.originalCursor = next;
  }

  selectLine(id?: number) {
    const variation = this.alternatives.find(candidate => candidate.id === id);
    if (id !== undefined && !variation) return;
    if (this.active && this.active !== variation && this.active.frames.length === 1) {
      this.alternatives.splice(this.alternatives.indexOf(this.active), 1);
    }
    this.active = variation;
  }

  startVariation() {
    if (!this.active) this.fork(this.index, [this.current], this.index);
  }

  tryLine(line: readonly Move[]): boolean {
    if (!line.length) return false;
    const { current, index } = this;
    const first = this.active?.first ?? index;
    const frames = this.active ? this.active.frames.slice(0, index - first + 1) : [current];
    let position = current.position;
    for (const step of line) {
      const move = findLegalMove(position, step.usi);
      if (!move) return false;
      position = afterMove(position, move);
      frames.push({ position, move, ply: makePly(move, position) });
    }
    if (this.active?.frames.length === 1) {
      this.active.frames = frames;
      this.active.cursor = index + 1;
    } else this.fork(first, frames, index + 1);
    return true;
  }

  play(usi: string): boolean {
    if (!this.active) return false;
    const move = findLegalMove(this.current.position, usi);
    if (!move) return false;
    const cursor = this.index - this.first;
    const following = this.active.frames[cursor + 1];
    if (following?.move?.usi === usi) {
      this.seek(this.index + 1);
      return true;
    }
    const position = afterMove(this.current.position, move);
    const next = { position, move, ply: makePly(move, position) };
    if (following) {
      this.fork(this.first, [...this.active.frames.slice(0, cursor + 1), next], this.index + 1);
    } else {
      this.active.frames.push(next);
      this.active.cursor++;
    }
    return true;
  }

  flip() {
    this.bottom = reverseColor(this.bottom);
  }

  private fork(first: number, frames: Frame[], cursor: number) {
    const variation = { id: this.nextId++, first, frames, cursor };
    this.alternatives.push(variation);
    this.active = variation;
  }
}
