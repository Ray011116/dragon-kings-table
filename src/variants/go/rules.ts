export const sizes = [9, 13, 19] as const;
export const newLiveGameSize = 19;
export type Size = typeof sizes[number];
export type Color = 1 | 2;
export type Cell = 0 | Color;
export const black = 1;
export const white = 2;
export const komi = 3.75;
export const other = (color: Color): Color => color === black ? white : black;
export type Action =
  | { type: "play" | "mark"; point: number }
  | { type: "confirm"; color: Color }
  | { type: "resign"; color?: Color }
  | { type: "pass" | "resume" };

export interface Game {
  size: Size;
  board: Cell[];
  turn: Color;
  phase: "play" | "review" | "scored" | "resigned";
  captured: Record<Color, number>;
  history: Set<string>;
  passes: number;
  moves: number;
  last: number | null;
  dead: Set<number>;
  confirmed: Set<Color>;
  actions: Action[];
}

function position(board: Cell[], turn: Color) {
  return turn + board.join("");
}

export function createGame(size: Size): Game {
  const board = Array<Cell>(size * size).fill(0);
  return {
    size, board, turn: black, phase: "play", captured: { 1: 0, 2: 0 },
    history: new Set([position(board, black)]), passes: 0, moves: 0, last: null,
    dead: new Set(), confirmed: new Set(), actions: [],
  };
}

function neighbors(point: number, size: number): number[] {
  const adjacent: number[] = [];
  if (point >= size) adjacent.push(point - size);
  if (point < size * (size - 1)) adjacent.push(point + size);
  if (point % size > 0) adjacent.push(point - 1);
  if (point % size < size - 1) adjacent.push(point + 1);
  return adjacent;
}

// The same orthogonal flood fill finds chains, their liberties and empty regions.
function region(board: Cell[], size: number, point: number) {
  const cells = new Set([point]);
  const border = new Set<Cell>();
  for (const cell of cells) {
    for (const adj of neighbors(cell, size)) {
      const value = board[adj]!;
      if (value === board[point]) cells.add(adj);
      else border.add(value);
    }
  }
  return { cells, border };
}

function validPoint(game: Game, point: number) {
  return Number.isInteger(point) && point >= 0 && point < game.board.length;
}

export function libertiesAt(game: Game, point: number): Set<number> {
  const liberties = new Set<number>();
  if (!validPoint(game, point) || !game.board[point]) return liberties;
  for (const stone of region(game.board, game.size, point).cells) {
    for (const adjacent of neighbors(stone, game.size)) {
      if (game.board[adjacent] === 0) liberties.add(adjacent);
    }
  }
  return liberties;
}

export function sameChain(game: Game, first: number, second: number): boolean {
  return validPoint(game, first) && validPoint(game, second) && !!game.board[first] &&
    game.board[first] === game.board[second] && region(game.board, game.size, first).cells.has(second);
}

function play(game: Game, point: number): string | null {
  if (!validPoint(game, point)) return "落点超出棋盘。";
  if (game.board[point]) return "此处已有棋子。";
  const board = game.board.slice();
  const opponent = other(game.turn);
  board[point] = game.turn;
  let captures = 0;
  for (const adj of neighbors(point, game.size)) {
    if (board[adj] !== opponent) continue;
    const chain = region(board, game.size, adj);
    if (chain.border.has(0)) continue;
    for (const stone of chain.cells) board[stone] = 0;
    captures += chain.cells.size;
  }
  if (!region(board, game.size, point).border.has(0)) return "这手棋会使己方棋串无气，禁止自杀。";
  const key = position(board, opponent);
  if (game.history.has(key)) return "此手违反劫规则，会让对方再次面对相同盘面。";
  game.board = board;
  game.captured[game.turn] += captures;
  game.turn = opponent;
  game.history.add(key);
  game.passes = 0;
  game.moves++;
  game.last = point;
  return null;
}

/** Rejected actions leave every field, including ko history, unchanged. */
export function applyAction(game: Game, action: Action): string | null {
  switch (action.type) {
    case "play": {
      if (game.phase !== "play") return "当前不能落子。";
      const error = play(game, action.point);
      if (error) return error;
      break;
    }
    case "pass":
      if (game.phase !== "play") return "当前不能停着。";
      game.turn = other(game.turn);
      game.history.add(position(game.board, game.turn));
      game.moves++;
      game.last = null;
      if (++game.passes === 2) game.phase = "review";
      break;
    case "mark": {
      if (game.phase !== "review") return "当前不能标记死子。";
      if (!validPoint(game, action.point) || !game.board[action.point]) return "请选择一串棋子。";
      const unmark = game.dead.has(action.point);
      for (const stone of region(game.board, game.size, action.point).cells) {
        if (unmark) game.dead.delete(stone);
        else game.dead.add(stone);
      }
      game.confirmed.clear();
      break;
    }
    case "confirm":
      if (game.phase !== "review" || game.confirmed.has(action.color)) return "当前无法确认。";
      game.confirmed.add(action.color);
      if (game.confirmed.size === 2) game.phase = "scored";
      break;
    case "resume":
      if (game.phase !== "review") return "当前不能恢复对弈。";
      game.phase = "play";
      game.passes = 0;
      game.dead.clear();
      game.confirmed.clear();
      break;
    case "resign":
      if (game.phase !== "play" && !(game.phase === "review" && action.color !== undefined)) return "当前不能认输。";
      if (action.color !== undefined && action.color !== black && action.color !== white) return "认输方无效。";
      game.phase = "resigned";
      break;
  }
  game.actions.push(action);
  return null;
}

export function score(game: Game) {
  const board = game.board.slice();
  for (const point of game.dead) board[point] = 0;
  const owner = board.slice();
  const stones = { 1: 0, 2: 0 };
  const territory = { 1: 0, 2: 0 };
  let neutral = 0;
  const counted = new Set<number>();
  for (const [point, cell] of board.entries()) {
    if (cell) {
      stones[cell]++;
    } else if (!counted.has(point)) {
      const empty = region(board, game.size, point);
      const color = empty.border.size === 1 ? [...empty.border][0]! : 0;
      for (const p of empty.cells) {
        counted.add(p);
        owner[p] = color;
      }
      if (color) territory[color] += empty.cells.size;
      else neutral += empty.cells.size;
    }
  }
  const blackTotal = stones[black] + territory[black] + neutral / 2 - komi;
  const whiteTotal = stones[white] + territory[white] + neutral / 2 + komi;
  const margin = Math.abs(blackTotal - board.length / 2);
  const winner: Color = blackTotal > whiteTotal ? black : white;
  return { owner, stones, territory, neutral, blackTotal, whiteTotal, margin, winner };
}

export function saveGame(game: Game): string {
  return JSON.stringify({ version: 1, size: game.size, actions: game.actions });
}

function decodeAction(value: unknown): Action | null {
  if (!value || typeof value !== "object" || !("type" in value)) return null;
  switch (value.type) {
    case "play": case "mark":
      return "point" in value && typeof value.point === "number" ? { type: value.type, point: value.point } : null;
    case "confirm":
      return "color" in value && (value.color === black || value.color === white) ? { type: value.type, color: value.color } : null;
    case "resign":
      if (!("color" in value)) return { type: "resign" };
      return value.color === black || value.color === white ? { type: "resign", color: value.color } : null;
    case "pass": case "resume":
      return { type: value.type };
    default:
      return null;
  }
}

export function restoreGame(raw: string): Game | null {
  let data;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!data || data.version !== 1 || !sizes.includes(data.size) || !Array.isArray(data.actions)) return null;
  return rebuildGame(data.size, data.actions);
}

function rebuildGame(size: Size, actions: readonly unknown[]): Game | null {
  const game = createGame(size);
  for (const value of actions) {
    const action = decodeAction(value);
    if (!action || applyAction(game, action)) return null;
  }
  return game;
}

export const canUndoTurn = (game: Game) => game.moves > 0 || game.phase === "resigned";

/** Rewind a placement, pass, or resignation together with any review operations after it. */
export function undoLastTurn(game: Game): Game | null {
  for (let i = game.actions.length - 1; i >= 0; i--) {
    const type = game.actions[i]?.type;
    if (type === "play" || type === "pass" || type === "resign") {
      return rebuildGame(game.size, game.actions.slice(0, i));
    }
  }
  return null;
}
