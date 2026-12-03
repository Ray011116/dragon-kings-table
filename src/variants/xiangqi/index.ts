import { XiangqiGame, inCheck, legalMoves, nameOf, opposing, restore, type Side } from "./rules";
import "./style.css";

interface Slot { read(): string | null; write(value: string): void }
const sideText = (side: Side) => side === "red" ? "红方" : "黑方";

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

export function mount(root: HTMLElement, slot: Slot): () => void {
  const view = document.createElement("section");
  view.className = "xq-table";
  view.innerHTML = `
    <header class="xq-header"><div><p>同屏双人</p><h1>中国象棋</h1></div>
      <button type="button" class="xq-command" data-xq-cmd="restart">重新开局</button></header>
    <div class="xq-notice" role="alert" hidden><span></span>
      <button type="button" class="xq-command" data-xq-cmd="retry">重试</button></div>
    <div class="xq-layout">
      <div class="xq-status" role="status"><span class="xq-seal" aria-hidden="true"></span>
        <div><small class="xq-round"></small><h2></h2></div></div>
      <div class="xq-frame">
        <div class="xq-files" aria-hidden="true">${fileLabels("123456789")}</div>
        <div class="xq-board" role="group" aria-label="中国象棋棋盘，红方在下，方向键选择交点">
          <div class="xq-lines" aria-hidden="true">${gridLines()}</div>
          <div class="xq-river" aria-hidden="true"><span>楚 河</span><span>汉 界</span></div>
          <div class="xq-points"></div>
        </div>
        <div class="xq-files" aria-hidden="true">${fileLabels("九八七六五四三二一")}</div>
      </div>
      <aside class="xq-info">
        <p class="xq-hint" aria-live="polite"></p>
        <section class="xq-record"><h3>最近着法</h3><ol></ol><p>尚未走子</p></section>
        <details><summary>行棋与裁定</summary>
          <p>红先黑后。点选己方棋子，再点标记处落子。车走直线，炮隔一子吃子。马走日，直行第一步受阻便蹩腿。相、象走田，田心有子便塞眼，且须留在本方河岸。</p>
          <p>将帅在九宫内横走或直走一步，仕士在九宫内斜行一步。兵卒向前一步，过河后也可横走。将帅同列时，中间须有棋子阻隔。被将军须应将，无合法着法的一方负。</p>
          <h4>同屏简化裁定</h4><p>同一棋子布局且轮到同一方，累计第四次出现即结束。自首次至第四次出现，若仅一方每步都将军，该方判负；其余重复局面判和。长捉、长杀及自然限着未单独裁定。</p>
        </details>
      </aside>
    </div>
    <dialog class="xq-dialog" aria-label="重新开局"><h2>重新开局？</h2><p>确认后将覆盖当前中国象棋存档，由红方先行。</p>
      <div><button type="button" class="xq-command" data-xq-cmd="cancel" autofocus>取消</button>
        <button type="button" class="xq-command xq-primary" data-xq-cmd="confirm">覆盖并开局</button></div></dialog>`;
  root.replaceChildren(view);
  const find = <T extends HTMLElement>(selector: string) => view.querySelector<T>(selector)!;
  const points = find(".xq-points");
  const cells = Array.from({ length: 90 }, (_, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "xq-point";
    button.dataset.xqPoint = String(i);
    button.append(document.createElement("span"));
    points.append(button);
    return button;
  });
  const dialog = find<HTMLDialogElement>(".xq-dialog");
  const notice = find(".xq-notice");
  const record = find<HTMLOListElement>(".xq-record ol");
  let game = new XiangqiGame();
  let selected: number | null = null;
  let cursor = 64;
  let problem: "read" | "invalid" | "write" | null = null;
  let feedback = "";

  function save(next: XiangqiGame): boolean {
    try {
      slot.write(next.serialize());
      problem = null;
      return true;
    } catch {
      return false;
    }
  }

  function load() {
    try {
      const raw = slot.read();
      if (raw === null) {
        game = new XiangqiGame();
        problem = save(game) ? null : "write";
      } else {
        const recovered = restore(raw);
        if (recovered) {
          game = recovered;
          problem = null;
        } else {
          problem = "invalid";
        }
      }
    } catch {
      problem = "read";
    }
  }

  function render() {
    const { position, result, history } = game;
    const { board, turn } = position;
    const blocked = problem === "read" || problem === "invalid";
    const checked = inCheck(board, turn);
    const targets = new Set(selected === null ? [] : Array.from(legalMoves(position, selected), move => move[1]));
    const last = history.at(-1)?.move;
    notice.hidden = !problem;
    find(".xq-notice span").textContent = problem === "invalid" ? "存档格式或着法无效，请重新开局以覆盖旧档。" :
      problem === "read" ? "暂时无法读取本局，可重试读取。" : problem === "write" ? "本局尚未保存。离开前请重试。" : "";
    find('[data-xq-cmd="retry"]').hidden = problem === "invalid";
    const sealSide = result?.winner ?? turn;
    const seal = find(".xq-seal");
    seal.dataset.side = sealSide;
    seal.textContent = result?.reason === "repetition" ? "和" : nameOf[sealSide].general;
    find(".xq-round").textContent = result ? "对局结束 · 共 " + history.length + " 手" :
      "第 " + (Math.floor(history.length / 2) + 1) + " 回合";
    const reason = result?.reason;
    let status = sideText(turn) + (checked ? "应将" : "行棋");
    if (result?.winner) {
      status = sideText(result.winner) + "胜 · " + (reason === "perpetual" ? "单方长将" : reason === "mate" ? "将死" : "困毙");
    } else if (result) status = "和棋 · 四次重复";
    find(".xq-status h2").textContent = problem === "invalid" ? "存档无法恢复" : blocked ? "等待读取存档" : status;
    const piece = selected === null ? null : board[selected];
    find(".xq-hint").textContent = blocked ? "可在上方处理本局存档。" :
      feedback || (result ? (result.winner ? sideText(opposing(result.winner)) + "负。" : "相同局面已出现四次。") :
        piece ? (targets.size ? "已选" + sideText(turn) + nameOf[turn][piece.kind] + "，点标记处落子。" : "此子无合法着法，请另选棋子。") :
        checked ? "将军！请选择能够解围的着法。" : "点选" + sideText(turn) + "棋子查看可走位置。");
    cells.forEach((button, i) => {
      const occupant = board[i];
      const target = targets.has(i);
      button.className = ["xq-point", occupant ? "xq-" + occupant.side : "", target ? "xq-target" : "",
        selected === i ? "xq-selected" : "", last?.includes(i) ? "xq-last" : "",
        checked && occupant?.side === turn && occupant.kind === "general" ? "xq-check" : ""].filter(Boolean).join(" ");
      button.firstElementChild!.textContent = occupant ? nameOf[occupant.side][occupant.kind] : "";
      button.tabIndex = cursor === i ? 0 : -1;
      button.disabled = blocked || Boolean(result);
      button.setAttribute("aria-pressed", String(selected === i));
      button.setAttribute("aria-label", "左起第" + (i % 9 + 1) + "列，上起第" + (Math.floor(i / 9) + 1) + "行，" +
        (occupant ? sideText(occupant.side) + nameOf[occupant.side][occupant.kind] : "空位") + (target ? "，可落子" : ""));
    });
    const recent = history.slice(-6);
    record.replaceChildren(...recent.map((ply, i) => {
      const li = document.createElement("li");
      const n = history.length - recent.length + i;
      li.innerHTML = "<small></small><span></span>";
      li.firstElementChild!.textContent = Math.floor(n / 2) + 1 + " · " + sideText(ply.side);
      li.lastElementChild!.textContent = ply.text + (ply.check ? " 将" : "");
      return li;
    }));
    find(".xq-record p").hidden = recent.length > 0;
  }

  function select(point: number) {
    if (game.result || problem === "invalid" || problem === "read") return;
    cursor = point;
    feedback = "";
    if (selected === point) selected = null;
    else if (game.position.board[point]?.side === game.position.turn) selected = point;
    else if (selected !== null && game.play(selected, point)) {
      selected = null;
      if (!save(game)) problem = "write";
    } else if (selected !== null) feedback = "此步不合法，请点标记处落子或改选棋子。";
    render();
  }

  const listeners = new AbortController();
  view.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button) return;
    const command = button.dataset.xqCmd;
    if (command === "restart") dialog.showModal();
    else if (command === "cancel") dialog.close();
    else if (command === "confirm") {
      const fresh = new XiangqiGame();
      if (save(fresh)) {
        game = fresh;
        selected = null;
        cursor = 64;
        feedback = "";
        dialog.close();
        render();
      } else {
        dialog.querySelector("p")!.textContent = "新局保存失败，原局仍保留。请重试或取消。";
      }
    } else if (command === "retry") {
      if (problem === "read") load();
      else if (problem === "write") save(game);
      render();
    } else if (button.dataset.xqPoint !== undefined) select(Number(button.dataset.xqPoint));
  }, { signal: listeners.signal });
  dialog.addEventListener("close", () => {
    dialog.querySelector("p")!.textContent = "确认后将覆盖当前中国象棋存档，由红方先行。";
  }, { signal: listeners.signal });
  points.addEventListener("keydown", event => {
    const directions: Record<string, readonly [number, number]> = {
      ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
    };
    const step = directions[event.key];
    if (!step || !(event.target instanceof HTMLButtonElement)) return;
    event.preventDefault();
    const from = Number(event.target.dataset.xqPoint);
    const x = Math.min(8, Math.max(0, from % 9 + step[0]));
    const y = Math.min(9, Math.max(0, Math.floor(from / 9) + step[1]));
    cells[cursor]!.tabIndex = -1;
    cursor = y * 9 + x;
    cells[cursor]!.tabIndex = 0;
    cells[cursor]!.focus();
  }, { signal: listeners.signal });
  load();
  render();
  return () => {
    listeners.abort();
    if (dialog.open) dialog.close();
    view.remove();
  };
}
