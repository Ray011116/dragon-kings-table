import { black, white, type Game, type Size, type score } from "./rules";
import { isFinished, names } from "./record";
import { coordinateOf as coord, gtpColumns } from "./review-analysis";

export const button = (cmd: string, label: string, primary = false) =>
  `<button type="button" class="go-btn${primary ? " go-primary" : ""}" data-go-cmd="${cmd}">${label}</button>`;

export function boardHtml(game: Game, interactive: boolean, cursor: number | null, result?: ReturnType<typeof score>,
  recommendations?: ReadonlyMap<number, number>, allowRecommendationPlay = true) {
  const { size } = game;
  const center = (size - 1) / 2;
  const low = size === 9 ? 2 : 3;
  const high = size - 1 - low;
  const cells = game.board.map((cell, point) => {
    const x = point % size, y = Math.floor(point / size);
    const star = ((x === low || x === high) && (y === low || y === high)) ||
      (x === center && y === center) || (size === 19 && ((x === center && (y === low || y === high)) ||
      (y === center && (x === low || x === high))));
    const dead = game.dead.has(point);
    const owner = result?.owner[point];
    const recommendation = recommendations?.get(point);
    const recommendedAction = allowRecommendationPlay && !!recommendation;
    const classes = ["go-point", x === 0 && "go-west", x === size - 1 && "go-east",
      y === 0 && "go-north", y === size - 1 && "go-south", star && "go-star"].filter(Boolean).join(" ");
    const name = cell ? (cell === black ? "黑子" : "白子") : "空点";
    const stone = cell ? `<i class="go-stone go-c${cell}${dead ? " go-dead" : ""}${game.last === point ? " go-last" : ""}"></i>` : "";
    const area = !cell && owner ? `<i class="go-area go-c${owner}"></i>` : "";
    const rank = recommendation ? `<i class="go-recommend" aria-hidden="true">${recommendation}</i>` : "";
    return `<button type="button" class="${classes}" data-go-point="${point}" tabindex="${cursor === point || (!interactive && recommendedAction) ? 0 : -1}"
      aria-label="${coord(point, size)}，${name}${dead ? "，标记死子" : ""}${!cell && owner ? "，" + names[owner] + "地域" : ""}${recommendation ? `，推荐 ${recommendation}` : ""}"
      ${recommendation ? 'data-go-recommendation' : ''} ${(!interactive && !recommendedAction) || isFinished(game) ? "disabled" : ""}><span>${stone}${area}${rank}</span></button>`;
  }).join("");
  const labels = [...gtpColumns.slice(0, size)].map(c => `<span>${c}</span>`).join("");
  const rows = Array.from({ length: size }, (_, y) => `<span>${size - y}</span>`).join("");
  return `<div class="go-wood go-size-${size}"><div class="go-cols" aria-hidden="true">${labels}</div>
    <div class="go-rows" aria-hidden="true">${rows}</div><div class="go-grid" role="group" aria-label="${size} 路围棋棋盘">${cells}</div></div>`;
}

export function toggleZoom(view: HTMLElement, target: HTMLButtonElement) {
  const zoom = view.classList.toggle("go-zoom");
  target.textContent = zoom ? "适应宽度" : "放大棋盘";
  target.setAttribute("aria-pressed", String(zoom));
}

export function moveBoardFocus(board: HTMLElement, event: KeyboardEvent, size: Size): number | null {
  if (!(event.target instanceof HTMLButtonElement) || event.target.dataset.goPoint === undefined) return null;
  const point = Number(event.target.dataset.goPoint);
  const x = point % size;
  const y = Math.floor(point / size);
  let cursor: number;
  switch (event.key) {
    case "ArrowLeft": cursor = x > 0 ? point - 1 : point; break;
    case "ArrowRight": cursor = x + 1 < size ? point + 1 : point; break;
    case "ArrowUp": cursor = y > 0 ? point - size : point; break;
    case "ArrowDown": cursor = y + 1 < size ? point + size : point; break;
    default: return null;
  }
  event.preventDefault();
  const next = board.querySelector<HTMLButtonElement>(`[data-go-point="${cursor}"]`)!;
  board.querySelector<HTMLButtonElement>('[data-go-point][tabindex="0"]')!.tabIndex = -1;
  next.tabIndex = 0;
  next.focus();
  return cursor;
}

export function counts(game: Game, result: ReturnType<typeof score>) {
  const rows = ([black, white] as const).map(color =>
    `<tr><th scope="row">${names[color]}</th><td>${result.stones[color]}</td><td>${result.territory[color]}</td>
    <td>${color === black ? result.blackTotal : result.whiteTotal}</td></tr>`).join("");
  return `<table class="go-count"><caption>${game.phase === "review" ? "数子预览" : "数子结果"}</caption>
    <thead><tr><th scope="col">执子</th><th scope="col">活子</th><th scope="col">围空</th><th scope="col">贴后</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="go-note">公点 ${result.neutral}，双方均分。黑贴 3¾ 子，归本数 ${game.board.length / 2}。</p>`;
}

export const stats = (game: Game) =>
  `<div class="go-stats"><span>已下 <b>${game.moves}</b> 手</span><span>黑提 <b>${game.captured[black]}</b></span><span>白提 <b>${game.captured[white]}</b></span></div>`;
