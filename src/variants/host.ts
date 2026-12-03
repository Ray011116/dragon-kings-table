import type { TableId } from "./catalog";

interface GameSlot {
  read(): string | null;
  write(value: string): void;
}

interface GameModule {
  mount(root: HTMLElement, slot: GameSlot): () => void;
}

const loaders: Record<TableId, () => Promise<GameModule>> = {
  chess: () => import("./chess"),
  go: () => import("./go"),
  xiangqi: () => import("./xiangqi"),
  mahjong: () => import("./mahjong"),
};

export function openTable(id: TableId, container: HTMLElement): () => void {
  let closed = false;
  let unmount: (() => void) | undefined;
  const key = "dragon-kings-table.variant." + id;
  void loaders[id]().then(module => {
    if (closed) return;
    unmount = module.mount(container, {
      read: () => localStorage.getItem(key),
      write: value => localStorage.setItem(key, value),
    });
    container.dataset.ready = "true";
  }).catch(error => {
    if (closed) return;
    const notice = document.createElement("p");
    notice.className = "notice";
    notice.setAttribute("role", "alert");
    notice.textContent = "无法打开棋桌，请返回棋桌首页后重试。 " + String(error);
    container.replaceChildren(notice);
  });
  return () => {
    closed = true;
    unmount?.();
  };
}
