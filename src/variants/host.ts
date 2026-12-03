import { invoke } from "@tauri-apps/api/core";
import type { TableId } from "./catalog";
import { mountLibrary } from "./record-library";
import { RecordSlot, type GameModule } from "./record-slot";
import "./library.css";

const loaders: Record<TableId, () => Promise<GameModule>> = {
  chess: () => import("./chess"),
  go: () => import("./go"),
  xiangqi: () => import("./xiangqi"),
  mahjong: () => import("./mahjong"),
};

export function openTable(id: TableId, container: HTMLElement): () => void {
  let closed = false;
  let cleanup: (() => void) | undefined;
  void loaders[id]().then(game => {
    if (closed) return;
    container.innerHTML = `<div class="table-record-tools" aria-label="棋谱操作"></div>
      <p class="table-record-feedback" role="status"></p><div data-table-body></div>`;
    const toolbar = container.querySelector<HTMLElement>(".table-record-tools")!;
    const feedback = container.querySelector<HTMLElement>(".table-record-feedback")!;
    const body = container.querySelector<HTMLElement>("[data-table-body]")!;
    const slot = new RecordSlot(id, localStorage, game, (snapshot, info) =>
      invoke<number>("store_table_record", { variant:id, snapshot, info }), error => {
        if (!closed) feedback.textContent = "终局棋谱等待归档，请在本桌棋谱中刷新重试。 " + String(error);
      });

    function clear() {
      cleanup?.();
      cleanup = undefined;
      toolbar.replaceChildren();
      body.replaceChildren();
      feedback.textContent = "";
    }
    function control(name: string, label: string, action: (button: HTMLButtonElement) => void) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button";
      button.dataset.recordTool = name;
      button.textContent = label;
      button.addEventListener("click", () => action(button));
      toolbar.append(button);
    }
    function live() {
      clear();
      control("save", "保存本局棋谱", async button => {
        button.disabled = true;
        try {
          const raw = slot.read();
          if (raw === null) throw new Error("开始对局后即可保存。");
          await slot.save(raw);
          if (button.isConnected) feedback.textContent = "本局棋谱已保存。";
        } catch (error) { if (button.isConnected) feedback.textContent = "保存失败。 " + String(error); }
        finally { button.disabled = false; }
      });
      control("library", "本桌棋谱", library);
      cleanup = game.mount(body, slot);
    }
    function library() {
      clear();
      control("live", "返回对局", live);
      cleanup = mountLibrary(body, id, game, slot, replay);
    }
    function replay(raw: string) {
      // Validate before unmounting the library so a malformed snapshot stays recoverable.
      game.describeRecord(raw);
      clear();
      control("library", "返回本桌棋谱", library);
      control("live", "返回对局", live);
      try { cleanup = game.mountReplay(body, raw); }
      catch (error) { feedback.textContent = "无法复盘这份棋谱。 " + String(error); }
    }
    // Capture a previous-version slot before a freshly mounted game can write to it.
    let migrationError = "";
    try { slot.migrate(); }
    catch (error) { migrationError = "旧对局尚未归档。 " + String(error); }
    live();
    if (migrationError) feedback.textContent = migrationError;
    void slot.flush().catch(error => {
      if (!closed) feedback.textContent = "有棋谱等待归档，请在本桌棋谱中刷新重试。 " + String(error);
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
    cleanup?.();
  };
}
