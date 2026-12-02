import type { Move } from "./shogi";

const instantMoves = import.meta.env.VITE_DKT_INSTANT_MOVES === "1";
export const cpuReplyGap = instantMoves ? 0 : 250;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

interface PieceSnapshot {
  rect: DOMRect;
  piece: HTMLElement;
}

export interface MoveVisual {
  mover: PieceSnapshot;
  captured?: PieceSnapshot;
  width: number;
  height: number;
}

function squarePiece(board: HTMLElement, index: number): HTMLElement | null {
  return board.querySelector<HTMLElement>(`[data-action="square"][data-index="${index}"] > .piece`);
}

function snapshot(source: HTMLElement): PieceSnapshot {
  const rect = source.getBoundingClientRect();
  const piece = source.cloneNode(true) as HTMLElement;
  const style = getComputedStyle(source);
  piece.style.fontSize = style.fontSize;
  piece.style.paddingTop = style.paddingTop;
  return { rect, piece };
}

export function captureMoveVisual(board: HTMLElement, move: Move): MoveVisual | undefined {
  if (instantMoves || reducedMotion.matches || document.hidden) return;
  const source = typeof move.from === "string"
    ? board.querySelector<HTMLElement>(`[data-action="hand"][data-side="${move.color}"][data-type="${move.from}"] > .piece`)
    : squarePiece(board, move.from.index);
  if (!source) return;
  const target = squarePiece(board, move.to.index);
  return { mover: snapshot(source), captured: target ? snapshot(target) : undefined, width: innerWidth, height: innerHeight };
}

function sprite({ rect, piece }: PieceSnapshot, left = rect.left, top = rect.top): HTMLElement {
  const container = document.createElement("span");
  container.className = "move-sprite";
  container.setAttribute("aria-hidden", "true");
  Object.assign(container.style, { left: left + "px", top: top + "px", width: rect.width + "px", height: rect.height + "px" });
  container.append(piece);
  document.body.append(container);
  return container;
}

export function animateMove(board: HTMLElement, move: Move, visual: MoveVisual, cpu: boolean, landed: () => void): (() => void) | undefined {
  const target = squarePiece(board, move.to.index);
  if (!target || document.hidden || reducedMotion.matches || visual.width !== innerWidth || visual.height !== innerHeight) return;
  const { rect: start, piece } = visual.mover;
  const end = target.getBoundingClientRect();
  if (!start.width || !start.height || !end.width || !end.height) return;
  piece.classList.toggle("inverted", target.classList.contains("inverted"));
  const centerX = end.left + end.width / 2;
  const centerY = end.top + end.height / 2;
  const captured = visual.captured;
  const stationary = captured && sprite(captured, centerX - captured.rect.width / 2, centerY - captured.rect.height / 2);
  const flight = sprite(visual.mover);
  const dx = centerX - start.left - start.width / 2;
  const dy = centerY - start.top - start.height / 2;
  const animation = flight.animate([
    { transform: "translate(0, 0) scale(1)" },
    { transform: `translate(${dx}px, ${dy}px) scale(${end.width / start.width}, ${end.height / start.height})` },
  ], { duration: cpu ? 240 : 200, easing: "cubic-bezier(.2,.72,.3,1)", fill: "forwards" });
  animation.onfinish = landed;
  return () => {
    animation.onfinish = null;
    animation.cancel();
    flight.remove();
    stationary?.remove();
  };
}

export async function waitForCpuReply(earliest: number, signal: AbortSignal): Promise<void> {
  const remaining = earliest - performance.now();
  if (remaining <= 0 || signal.aborted) return;
  await new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, remaining);
    signal.addEventListener("abort", finish, { once: true });
  });
}
