import type { LanBoard, LanSide } from "../../lan/board";
import { boardMarkup, createPoints, drawPoints, focusPoint } from "./board";
import { formatIccs, iccsPoint, parseIccs, resultText, sideText } from "./record";
import { XiangqiGame, inCheck, isLegal, legalMoves, type Side } from "./rules";
import "./style.css";

const color: Record<LanSide, Side> = { first: "red", second: "black" };
const centerCannon = { red: iccsPoint("b2"), black: iccsPoint("h7") };

export function createLanBoard(): LanBoard {
  let game = new XiangqiGame();
  let selected: number | null = null;
  let cursor = centerCannon.red;
  let submit: ((action: string) => void) | null = null;
  let mounted: ReturnType<typeof mountView> | undefined;

  function status() {
    const { position, result } = game;
    return {
      text: result ? resultText(result) : sideText(position.turn) + (inCheck(position.board, position.turn) ? "应将" : "行棋"),
      ended: result !== null,
    };
  }

  function canPlay(view: NonNullable<typeof mounted>) {
    return submit !== null && view === mounted && view.root === view.section.parentElement &&
      game.result === null && game.position.turn === view.seat;
  }

  function paint(view: NonNullable<typeof mounted>) {
    const { position, history, result } = game;
    const active = canPlay(view);
    const last = history.at(-1);
    const targets = new Set(selected === null || !active ? [] : Array.from(legalMoves(position, selected), move => move[1]));
    view.title.textContent = status().text;
    view.detail.textContent = "你执" + sideText(view.seat) + (result ? " · 共 " + history.length + " 手" :
      " · 第 " + (history.length + 1) + " 手") + (last ? " · 上一手 " + last.text : "");
    drawPoints(view.cells, position, {
      checked: inCheck(position.board, position.turn), last: last?.move, orientation: view.seat,
      cursor: active ? cursor : undefined, selection: active ? { point: selected, targets } : undefined,
    });
  }

  function mountView(root: HTMLElement, seat: Side) {
    const section = root.ownerDocument.createElement("section");
    section.className = "xq-table xq-lan-board";
    section.lang = "zh-CN";
    section.innerHTML = `<div class="xq-status" role="status"><div><small class="xq-round"></small><h2></h2></div></div>
      ${boardMarkup(true, seat)}`;
    const points = section.querySelector<HTMLElement>(".xq-points")!;
    const view = {
      root, seat, section, cells: createPoints(points, seat),
      title: section.querySelector("h2")!, detail: section.querySelector(".xq-round")!,
    };
    points.addEventListener("click", event => {
      if (!canPlay(view) || !section.isConnected || !(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLButtonElement>("[data-xq-point]");
      if (!button || button.disabled) return;
      const point = Number(button.dataset.xqPoint);
      const position = game.position;
      cursor = point;
      if (selected === point) selected = null;
      else if (position.board[point]?.side === view.seat) selected = point;
      else if (selected !== null && isLegal(position, selected, point)) {
        const action = formatIccs([selected, point]);
        selected = null;
        paint(view);
        submit?.(action);
        return;
      }
      paint(view);
    });
    points.addEventListener("keydown", event => {
      if (canPlay(view) && section.isConnected) cursor = focusPoint(event, view.cells, cursor, seat);
    });
    root.replaceChildren(section);
    return view;
  }

  return {
    reset() {
      game = new XiangqiGame();
      selected = null;
      cursor = centerCannon[mounted?.seat ?? "red"];
      submit = null;
    },
    apply(side, action) {
      if (game.position.turn !== color[side]) return false;
      const move = parseIccs(action);
      if (!move || formatIccs(move) !== action || !game.play(...move)) return false;
      selected = null;
      submit = null;
      return true;
    },
    status,
    render(root, side, interactive, play) {
      const seat = color[side];
      if (!mounted || mounted.root !== root || mounted.seat !== seat || mounted.section.parentElement !== root) {
        mounted?.section.remove();
        mounted = mountView(root, seat);
        selected = null;
        cursor = centerCannon[seat];
      }
      submit = interactive ? play : null;
      if (!canPlay(mounted)) selected = null;
      paint(mounted);
    },
    snapshot(id, resigned) {
      return game.serialize({ id, resigned: resigned === undefined ? undefined : color[resigned] });
    },
  };
}
