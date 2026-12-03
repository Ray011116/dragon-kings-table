import { applyAction, black, createGame, komi, other, saveGame, sizes, white, type Action, type Size } from "./rules";
import { names } from "./record";

type Node = Map<string, string[]>;
const setup = ["AB", "AW", "AE", "PL"];
const gameInfo = ["FF", "GM", "SZ", "RU", "KM", "HA", "RE"];
export const importLabel = "SGF 主线";

/** Parse one game tree, retaining the leftmost variation. Side branches still have to be valid SGF syntax. */
function mainLine(text: string): Node[] {
  const input = text.trim();
  let at = 0;
  const stack: { main: boolean; node: boolean; branch: boolean }[] = [];
  const nodes: Node[] = [];
  const peek = () => input.charAt(at);
  const spaces = () => { while (/\s/.test(peek())) at++; };
  const fail = (message: string): never => { throw new Error(`SGF 字符 ${at + 1}：${message}`); };

  function value(): string {
    let result = "";
    at++;
    while (at < input.length) {
      const next = input.charAt(at++);
      if (next === "]") return result;
      if (next !== "\\") { result += next; continue; }
      const escaped = input.charAt(at++);
      if (escaped === "\r" || escaped === "\n") {
        const pair = escaped === "\r" ? "\n" : "\r";
        if (peek() === pair) at++;
      } else {
        result += escaped;
      }
    }
    return fail("属性值缺少右方括号。");
  }

  function node(): Node {
    const props: Node = new Map();
    at++;
    spaces();
    while (/[A-Z]/.test(peek())) {
      const start = at;
      while (/[A-Z]/.test(peek())) at++;
      const key = input.slice(start, at);
      if (props.has(key)) fail(`属性 ${key} 在同一节点重复。`);
      spaces();
      if (peek() !== "[") fail(`属性 ${key} 缺少方括号值。`);
      const values: string[] = [];
      while (peek() === "[") {
        values.push(value());
        spaces();
      }
      props.set(key, values);
    }
    return props;
  }

  if (peek() !== "(") fail("棋谱需以左括号开始。");
  stack.push({ main: true, node: false, branch: false });
  at++;
  while (stack.length) {
    spaces();
    const tree = stack.at(-1)!;
    switch (peek()) {
      case ";": {
        if (tree.branch) fail("变化分支之后不能直接接节点。");
        const props = node();
        if (tree.main) nodes.push(props);
        tree.node = true;
        break;
      }
      case "(":
        if (!tree.node) fail("分支前缺少节点。");
        stack.push({ main: tree.main && !tree.branch, node: false, branch: false });
        tree.branch = true;
        at++;
        break;
      case ")":
        if (!tree.node) fail("空棋树缺少节点。");
        stack.pop();
        at++;
        break;
      default: fail("需要节点或棋树括号。");
    }
  }
  spaces();
  if (at < input.length) fail("一次只支持一局 SGF，请将集合拆成单局。");
  return nodes;
}

function one(node: Node, key: string): string | undefined {
  const values = node.get(key);
  if (!values) return undefined;
  if (values.length !== 1) throw new Error(`SGF 属性 ${key} 只能有一个值。`);
  return values[0]!.trim();
}

function actionFor(move: string, size: Size): Action {
  if (move === "" || move === "tt") return { type: "pass" };
  const x = move.charCodeAt(0) - 97;
  const y = move.charCodeAt(1) - 97;
  if (!/^[a-z]{2}$/.test(move) || x >= size || y >= size) throw new Error(`落点 ${move} 超出 ${size} 路棋盘或格式无效。`);
  return { type: "play", point: y * size + x };
}

export function importRecord(text: string): string {
  const nodes = mainLine(text);
  const root = nodes[0]!;
  const format = one(root, "FF") ?? "4";
  const gameType = one(root, "GM") ?? "1";
  const sizeValue = one(root, "SZ") ?? "19";
  const size = Number(sizeValue) as Size;
  const rule = one(root, "RU");
  const compensation = one(root, "KM");
  const handicap = one(root, "HA");
  const result = one(root, "RE");
  if (format !== "4" || gameType !== "1") throw new Error("仅支持 SGF FF[4] 的围棋主线（GM[1]）。");
  if (!/^\d+$/.test(sizeValue) || !sizes.includes(size)) throw new Error("本桌仅支持 9、13、19 路方形棋盘。");
  if (rule !== undefined && rule.toLowerCase() !== "chinese") throw new Error("SGF 的 RU 规则与本桌不兼容，仅接受 Chinese 或省略 RU。");
  if (compensation !== undefined && (!/^[+-]?\d+(?:\.\d+)?$/.test(compensation) || Number(compensation) !== 2 * komi)) {
    throw new Error("SGF 贴目与本桌不兼容，本桌采用 KM[7.5]。");
  }
  if (handicap !== undefined && handicap !== "0") throw new Error("本桌从空枰黑先开局，暂不支持 SGF 让子。");
  if (result && result !== "?" && !/^[BW]\+(?:R|Resign)$/i.test(result)) {
    throw new Error("此 SGF 结果无法按桌规还原。首版只支持未注明结果或认输结果，数子须有双方死子确认。");
  }

  const game = createGame(size);
  for (const [index, node] of nodes.entries()) {
    try {
      const unsupported = [...setup, "KO", "TB", "TW"].find(key => node.has(key));
      if (unsupported) throw new Error(`本桌暂不支持属性 ${unsupported}（摆子、改行棋方、强制劫或领地标记）。`);
      if (index > 0 && gameInfo.some(key => node.has(key))) throw new Error("规则、尺寸、贴目及结果等棋局信息须放在根节点。");
      const b = one(node, "B");
      const w = one(node, "W");
      if (b !== undefined && w !== undefined) throw new Error("同一节点只能有一着。");
      const move = b ?? w;
      if (move === undefined) continue;
      if (game.turn !== (b !== undefined ? black : white)) throw new Error(`本手轮到${names[game.turn]}，棋谱须黑先交替行棋。`);
      const error = applyAction(game, actionFor(move, size));
      if (error) throw new Error(error);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`SGF 主线第 ${index + 1} 节点（已读 ${game.moves} 手）：${message}`);
    }
  }
  if (!game.moves) throw new Error("SGF 主线没有着手。");
  if (result && result !== "?") {
    const winner = result[0]!.toUpperCase() === "B" ? black : white;
    if (game.phase !== "play" || other(game.turn) !== winner) {
      throw new Error("SGF 认输结果与桌规不兼容，须由当前行棋方在对弈阶段认输。");
    }
    const error = applyAction(game, { type: "resign" });
    if (error) throw new Error(error);
  }
  return saveGame(game);
}
