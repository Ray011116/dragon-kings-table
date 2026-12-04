import { Chess, type Color, type Move } from "chess.js";
import { side } from "./board";
import type { ChessMatch } from "./game";
import { formatPositionScore, parseReviewAnalysis, reviewSearchInput, type ReviewAnalysis } from "./review-analysis";
import { searchStockfish, withStockfish } from "./stockfish";

type PositionResult = {
  score: ReviewAnalysis;
  color: Color;
  move: Pick<Move, "from" | "to" | "san">;
};

export class PositionAnalysis {
  pending = false;
  result: PositionResult | null = null;
  error = "";
  private revision = 0;

  reset(): void {
    this.revision++;
    this.pending = false;
    this.result = null;
    this.error = "";
  }

  async request(game: ChessMatch, visible: () => boolean, search = searchStockfish): Promise<boolean> {
    if (this.pending || !visible() || (game.live && game.outcome)) return false;
    this.reset();
    const revision = this.revision;
    const current = () => revision === this.revision && visible();
    const fen = game.view().fen();
    const input = reviewSearchInput(game);
    this.pending = true;

    try {
      const lines = await withStockfish(async () => current() ? search(input) : null);
      if (!lines || !current()) return false;
      const score = parseReviewAnalysis(lines, fen);
      const board = new Chess(fen);
      const move = board.moves({ verbose: true }).find(candidate => candidate.lan === score.uci[0]);
      if (!move) throw new Error("Stockfish 没有返回可高亮的合法着法");
      this.result = { score, color: board.turn(), move };
    } catch (error) {
      if (!current()) return false;
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (revision === this.revision) this.pending = false;
    }
    return true;
  }
}

export function renderPositionAnalysis(host: HTMLElement, analysis: PositionAnalysis, availability: boolean | null, button: string): void {
  const panel = host.querySelector("[data-chess-live-analysis]");
  if (!panel) return;
  const { result, error } = analysis;
  const unavailable = availability === null ? "正在检查本机 Stockfish…" : "此设备未提供 Stockfish 局势分析。";
  panel.innerHTML = `<h2>局势分析</h2>${availability ? button : `<p class="ch-subtitle">${unavailable}</p>`}
    <div aria-live="polite">${result ? `<p class="ch-analysis-result" data-chess-live-result>Stockfish · ${side(result.color)}视角 · ${formatPositionScore(result.score)} · 推荐 ${result.move.san}</p>` : ""}
    ${error ? '<p class="ch-analysis-error" role="alert"></p>' : ""}</div>`;
  if (error) panel.querySelector(".ch-analysis-error")!.textContent = error;

  const board = host.querySelector(".ch-board");
  if (!board) return;
  for (const square of board.querySelectorAll("[data-chess-recommendation]")) {
    square.removeAttribute("data-chess-recommendation");
    square.removeAttribute("aria-description");
  }
  if (result) {
    const from = board.querySelector(`[data-chess-square="${result.move.from}"]`)!;
    const to = board.querySelector(`[data-chess-square="${result.move.to}"]`)!;
    from.setAttribute("data-chess-recommendation", "from");
    from.setAttribute("aria-description", "推荐着法起点");
    to.setAttribute("data-chess-recommendation", "to");
    to.setAttribute("aria-description", "推荐着法落点");
  }
}
