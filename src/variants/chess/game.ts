import { Chess, DEFAULT_POSITION, type Move, type Square } from "chess.js";

export type Claim = "threefold" | "fifty";
export type Outcome = Claim | "white-mate" | "black-mate" | "stalemate" | "material" | "fivefold" | "seventy-five" | "agreement";
type Decision = { kind: "agreement" } | { kind: "claim"; intended: string | null };

// The library's default FEN includes en passant only when the capture is legal.
export function positionKey(fen: string): string {
  return fen.split(" ").slice(0, 4).join(" ");
}

function halfMoves(fen: string): number {
  return Number(fen.split(" ")[4]);
}

export function forcedOutcome(position: Chess, occurrences: number): Outcome | null {
  if (position.isCheckmate()) return position.turn() === "w" ? "black-mate" : "white-mate";
  if (position.isStalemate()) return "stalemate";
  if (position.isInsufficientMaterial()) return "material";
  if (occurrences >= 5) return "fivefold";
  if (halfMoves(position.fen()) >= 150) return "seventy-five";
  return null;
}

export function drawClaim(fen: string, occurrences: number): Claim | null {
  if (occurrences >= 3) return "threefold";
  if (halfMoves(fen) >= 100) return "fifty";
  return null;
}

export class ChessMatch {
  readonly position: Chess;
  readonly moves: Move[] = [];
  private readonly counts: Map<string, number>;
  private decision: Decision | null = null;
  outcome: Outcome | null;
  cursor = 0;

  constructor(readonly initialFen = DEFAULT_POSITION) {
    this.position = new Chess(initialFen);
    this.counts = new Map([[positionKey(this.position.fen()), 1]]);
    this.outcome = forcedOutcome(this.position, 1);
  }

  get live() {
    return this.cursor === this.moves.length;
  }

  view(): Chess {
    if (this.live) return this.position;
    return new Chess(this.moves[this.cursor - 1]?.after ?? this.initialFen);
  }

  canTryMoves(): boolean {
    return !this.live || !this.outcome || this.decision !== null;
  }

  fork(): ChessMatch {
    return replayLine(this.initialFen, this.moves.slice(0, this.cursor).map(move => move.lan));
  }

  seek(ply: number): boolean {
    if (!Number.isInteger(ply) || ply < 0 || ply > this.moves.length) return false;
    this.cursor = ply;
    return true;
  }

  canUndo(): boolean {
    return this.live && (this.decision !== null || this.moves.length > 0);
  }

  undo(): boolean {
    if (!this.canUndo()) return false;
    if (this.decision) {
      this.decision = null;
    } else {
      const removedKey = positionKey(this.moves.at(-1)!.after);
      this.position.undo();
      this.moves.pop();
      this.cursor = this.moves.length;
      const count = this.counts.get(removedKey)!;
      if (count === 1) this.counts.delete(removedKey);
      else this.counts.set(removedKey, count - 1);
    }
    const key = positionKey(this.position.fen());
    this.outcome = forcedOutcome(this.position, this.counts.get(key)!);
    return true;
  }

  play(lan: string): boolean {
    if (this.outcome || !this.live || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(lan)) return false;
    const from = lan.slice(0, 2) as Square;
    const to = lan.slice(2, 4) as Square;
    // Some engine inputs tolerate a redundant promotion suffix. Match canonical coordinates exactly.
    if (!this.position.moves({ square: from, verbose: true }).some(move => move.lan === lan)) return false;
    const move = this.position.move({ from, to, promotion: lan[4] });
    this.moves.push(move);
    this.cursor = this.moves.length;
    const key = positionKey(move.after);
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    this.outcome = forcedOutcome(this.position, count);
    return true;
  }

  currentClaim(): Claim | null {
    if (!this.live || this.outcome) return null;
    const fen = this.position.fen();
    return drawClaim(fen, this.counts.get(positionKey(fen)) ?? 0);
  }

  intendedClaims(): Move[] {
    if (!this.live || this.outcome) return [];
    if (halfMoves(this.position.fen()) < 99 && ![...this.counts.values()].some(n => n >= 2)) return [];
    return this.position.moves({ verbose: true }).filter(move =>
      drawClaim(move.after, (this.counts.get(positionKey(move.after)) ?? 0) + 1));
  }

  claim(intended: string | null): boolean {
    let result = this.currentClaim();
    if (intended !== null) {
      const move = this.intendedClaims().find(candidate => candidate.lan === intended);
      if (!move) return false;
      result = drawClaim(move.after, (this.counts.get(positionKey(move.after)) ?? 0) + 1);
    }
    if (!result) return false;
    this.decision = { kind: "claim", intended };
    this.outcome = result;
    return true;
  }

  agree(): boolean {
    if (this.outcome || !this.live || this.moves.length < 2) return false;
    this.decision = { kind: "agreement" };
    this.outcome = "agreement";
    return true;
  }

  save(): string {
    return JSON.stringify({ version: 1, moves: this.moves.map(move => move.lan), decision: this.decision, cursor: this.cursor });
  }

  static load(raw: string): ChessMatch {
    const data = JSON.parse(raw);
    if (data?.version !== 1 || !Array.isArray(data.moves)) throw new Error("无效的国际象棋存档");
    const game = replayLine(DEFAULT_POSITION, data.moves);
    if (data.decision !== null) {
      const d = data.decision;
      const valid = d?.kind === "agreement" ? game.agree()
        : d?.kind === "claim" && (d.intended === null || typeof d.intended === "string") && game.claim(d.intended);
      if (!valid) throw new Error("无效的和棋记录");
    }
    if (!game.seek(data.cursor)) throw new Error("无效的复盘位置");
    return game;
  }
}

export function replayLine(fen: string, moves: unknown[]): ChessMatch {
  const game = new ChessMatch(fen);
  for (const [index, lan] of moves.entries()) {
    if (typeof lan !== "string" || !game.play(lan)) throw new Error(`棋谱第 ${index + 1} 手无效`);
  }
  return game;
}
