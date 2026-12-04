import { invoke } from "@tauri-apps/api/core";
import type { TableId } from "./catalog";
import type { VariantRoute } from "../match-ui";
import { t, type Language } from "../table-preferences";
import { isVariantPractice } from "../table-shell";
import { mountLibrary } from "./record-library";
import { RecordSlot, tableSlotKey, type GameModule } from "./record-slot";
import "./library.css";

const loaders: Record<TableId, () => Promise<GameModule>> = {
  chess: () => import("./chess"),
  go: () => import("./go"),
  xiangqi: () => import("./xiangqi"),
  mahjong: () => import("./mahjong"),
};

export interface UnfinishedGames { local: boolean; cpu: boolean }

export async function readUnfinishedGames(id: TableId): Promise<UnfinishedGames> {
  const saved = { local: false, cpu: false };
  const game = await loaders[id]().catch(() => undefined);
  if (!game) return saved;
  try {
    const raw = localStorage.getItem(tableSlotKey(id));
    saved.local = raw !== null && !game.describeRecord(raw).finished;
  } catch { /* An invalid local snapshot does not affect the CPU slot. */ }
  try { saved.cpu = game.hasUnfinishedCpu?.() ?? false; }
  catch { /* An invalid CPU snapshot does not affect the local slot. */ }
  return saved;
}

interface TableView {
  page: VariantRoute;
  language: Language;
  openPlay: () => void;
  openRecords: () => void;
  leavePractice: () => void;
  onReplay: (open: boolean) => void;
}

export function openTable(id: TableId, container: HTMLElement, view: TableView) {
  let closed = false;
  let cleanup: (() => void) | undefined;
  let backFromReplay: (() => void) | undefined;
  let unsaved = false;

  void loaders[id]().then(async game => {
    if (closed) return;
    const { page, language } = view;
    const msg = (key: Parameters<typeof t>[1]) => t(language, key);
    container.innerHTML = `<div class="table-record-tools"></div>
      <p class="table-record-feedback" role="status"></p><div data-table-body lang="zh-CN"></div>`;
    const toolbar = container.querySelector<HTMLElement>(".table-record-tools")!;
    const feedback = container.querySelector<HTMLElement>(".table-record-feedback")!;
    const body = container.querySelector<HTMLElement>("[data-table-body]")!;
    const slot = new RecordSlot(id, localStorage, game, (snapshot, info) =>
      invoke<number>("store_table_record", { variant: id, snapshot, info }), error => {
        if (!closed) feedback.textContent = "终局棋谱等待归档，请在本桌棋谱中刷新重试。 " + String(error);
      });

    function control(name: string, label: string, action: (button: HTMLButtonElement) => void) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button";
      button.dataset.recordTool = name;
      button.textContent = label;
      button.addEventListener("click", () => action(button));
      toolbar.append(button);
    }

    if (isVariantPractice(page)) {
      const leave = view.leavePractice;
      if (id === "go") {
        const { mountLessons } = await import("./go/lesson-ui");
        if (!closed) cleanup = mountLessons(body, leave);
      } else if (id === "xiangqi") {
        if (page === "variant-rules") {
          const { mountRuleLessons } = await import("./xiangqi/rule-lessons-view");
          if (!closed) cleanup = mountRuleLessons(body, leave);
        } else if (page === "variant-practice-extra") {
          const { mountPractice } = await import("./xiangqi/practice-view");
          if (!closed) cleanup = mountPractice(body, leave);
        } else {
          const { mountDaily } = await import("./xiangqi/daily-view");
          if (!closed) cleanup = mountDaily(body, leave);
        }
      } else if (id === "chess") {
        const { mountRuleLessons, openPractice } = await import("./chess/practice-ui");
        if (!closed) {
          body.className = "chess-table";
          cleanup = page === "variant-rules" ? mountRuleLessons(body, leave) : openPractice(body, leave);
        }
      } else {
        const { mount } = await import("./mahjong");
        const kind = page === "variant-daily-discard" ? "daily" :
          page === "variant-rules" ? "beginner" : page === "variant-practice-extra" ? "naki" : "practice";
        if (!closed) cleanup = mount(body, slot, { kind, leave });
      }
      if (!closed) container.dataset.ready = "true";
      return;
    }

    if (page === "variant-cpu") {
      if (!game.mountCpu) throw new Error(msg("openError"));
      control("library", msg("records"), view.openRecords);
      cleanup = game.mountCpu(body);
      container.dataset.ready = "true";
      return;
    }

    // Capture a previous-version slot before a freshly mounted game can write to it.
    try { slot.migrate(); }
    catch (error) { feedback.textContent = "旧对局尚未归档。 " + String(error); }
    if (page === "variant-play") {
      control("save", msg("saveRecord"), async button => {
        button.disabled = true;
        try {
          const raw = slot.read();
          if (raw === null) throw new Error(msg("noGameYet"));
          await slot.save(raw);
          if (!closed) feedback.textContent = msg("recordSaved");
        } catch (error) { if (!closed) feedback.textContent = msg("recordSaveError") + " " + String(error); }
        finally { button.disabled = false; }
      });
      control("library", msg("records"), view.openRecords);
      cleanup = game.mount(body, {
        read: () => slot.read(),
        write: (raw, finished) => {
          try { slot.write(raw, finished); unsaved = false; }
          catch (error) {
            // Go rolls a rejected move back to its previous snapshot.
            if (id !== "go") unsaved = true;
            throw error;
          }
        },
      });
      void slot.flush().catch(error => {
        if (!closed) feedback.textContent = "有棋谱等待归档，请在本桌棋谱中刷新重试。 " + String(error);
      });
    } else {
      const list = document.createElement("div");
      body.append(list);
      control("live", msg("play"), view.openPlay);
      let disposeReplay: (() => void) | undefined;
      let replayPanel: HTMLElement | undefined;
      const disposeLibrary = mountLibrary(list, id, game, slot, (raw, opener) => {
        game.describeRecord(raw);
        const panel = document.createElement("div");
        body.append(panel);
        try { disposeReplay = game.mountReplay(panel, raw); }
        catch (error) { panel.remove(); throw error; }
        const scroll = window.scrollY;
        replayPanel = panel;
        list.hidden = true;
        toolbar.replaceChildren();
        backFromReplay = () => {
          disposeReplay?.();
          disposeReplay = undefined;
          panel.remove();
          replayPanel = undefined;
          backFromReplay = undefined;
          list.hidden = false;
          view.onReplay(false);
          toolbar.replaceChildren();
          control("live", msg("play"), view.openPlay);
          window.scrollTo(0, scroll);
          opener.focus({ preventScroll: true });
        };
        control("library", msg("back"), backFromReplay);
        control("live", msg("play"), view.openPlay);
        view.onReplay(true);
        window.scrollTo(0, 0);
        container.closest("main")?.focus({ preventScroll: true });
      });
      cleanup = () => { disposeReplay?.(); replayPanel?.remove(); disposeLibrary(); };
    }
    container.dataset.ready = "true";
  }).catch(error => {
    if (closed) return;
    const notice = document.createElement("p");
    notice.className = "notice";
    notice.setAttribute("role", "alert");
    notice.textContent = t(view.language, "openError") + " " + String(error);
    container.replaceChildren(notice);
  });

  return {
    canLeave: () => !unsaved,
    back: () => {
      if (!backFromReplay) return false;
      const goTrial = container.querySelector<HTMLButtonElement>('[data-go-cmd="clear-trial"]:not([hidden]):not(:disabled)');
      if (goTrial) goTrial.click(); else backFromReplay();
      return true;
    },
    close: () => {
      closed = true;
      cleanup?.();
    },
  };
}
