import { sideText } from "./record";
import { nameOf, type Move, type Position } from "./rules";

function gridLines(): string {
  return Array.from({ length: 72 }, (_, i) => {
    const x = i % 8, y = Math.floor(i / 8);
    const diagonal = (x === 3 || x === 4) && (y <= 1 || y >= 7);
    const slope = diagonal ? ((y === 0 || y === 7) === (x === 3) ? " xq-down" : " xq-up") : "";
    return '<i class="xq-tile' + slope + (y === 4 ? " xq-river-tile" : "") + '"></i>';
  }).join("");
}

function fileLabels(labels: string): string {
  return [...labels].map(n => "<span>" + n + "</span>").join("");
}

export function boardMarkup(interactive: boolean): string {
  const label = interactive ? "中国象棋棋盘，红方在下，方向键选择交点" : "中国象棋棋谱局面，红方在下";
  return `<div class="xq-frame">
    <div class="xq-files" aria-hidden="true">${fileLabels("123456789")}</div>
    <div class="xq-board" role="group" aria-label="${label}">
      <div class="xq-lines" aria-hidden="true">${gridLines()}</div>
      <div class="xq-river" aria-hidden="true"><span>楚 河</span><span>汉 界</span></div>
      <div class="xq-points"></div>
    </div>
    <div class="xq-files" aria-hidden="true">${fileLabels("九八七六五四三二一")}</div>
  </div>`;
}

export function createPoints(container: HTMLElement): HTMLButtonElement[] {
  return Array.from({ length: 90 }, (_, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.xqPoint = String(i);
    button.append(document.createElement("span"));
    container.append(button);
    return button;
  });
}

const directions: Record<string, readonly [number, number]> = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
};

export function focusPoint(event: KeyboardEvent, cells: readonly HTMLButtonElement[], cursor: number): number {
  const step = directions[event.key];
  if (!step || !(event.target instanceof HTMLButtonElement) || event.target.disabled) return cursor;
  event.preventDefault();
  const from = Number(event.target.dataset.xqPoint);
  const x = Math.min(8, Math.max(0, from % 9 + step[0]));
  const y = Math.min(9, Math.max(0, Math.floor(from / 9) + step[1]));
  const next = y * 9 + x;
  cells[cursor]!.tabIndex = -1;
  cells[next]!.tabIndex = 0;
  cells[next]!.focus();
  return next;
}

interface BoardMarks {
  checked: boolean;
  last?: Move;
  recommendation?: Move;
  selection?: { point: number | null; targets: ReadonlySet<number> };
  cursor?: number;
}

export function drawPoints(cells: readonly HTMLButtonElement[], { board, turn }: Position, marks: BoardMarks) {
  cells.forEach((button, i) => {
    const occupant = board[i];
    const target = marks.selection?.targets.has(i);
    const selected = marks.selection?.point === i;
    const recommended = marks.recommendation?.[0] === i ? "from" : marks.recommendation?.[1] === i ? "to" : null;
    button.className = ["xq-point", occupant ? "xq-" + occupant.side : "", target ? "xq-target" : "",
      selected ? "xq-selected" : "", marks.last?.includes(i) ? "xq-last" : "",
      recommended ? "xq-recommend-" + recommended : "",
      marks.checked && occupant?.side === turn && occupant.kind === "general" ? "xq-check" : ""].filter(Boolean).join(" ");
    button.firstElementChild!.textContent = occupant ? nameOf[occupant.side][occupant.kind] : "";
    button.tabIndex = marks.cursor === i ? 0 : -1;
    button.disabled = marks.cursor === undefined;
    if (marks.selection) button.setAttribute("aria-pressed", String(selected));
    else button.removeAttribute("aria-pressed");
    button.setAttribute("aria-label", "左起第" + (i % 9 + 1) + "列，上起第" + (Math.floor(i / 9) + 1) + "行，" +
      (occupant ? sideText(occupant.side) + nameOf[occupant.side][occupant.kind] : "空位") + (target ? "，可落子" : "") +
      (recommended === "from" ? "，推荐起点" : recommended === "to" ? "，推荐落点" : ""));
  });
}
