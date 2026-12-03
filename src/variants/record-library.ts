import { invoke } from "@tauri-apps/api/core";
import { escapeHTML } from "../board-ui";
import { tables, type TableId } from "./catalog";
import type { GameModule, RecordInfo, RecordSlot } from "./record-slot";

interface Entry extends RecordInfo { id: number; savedAt: number }
type Cursor = Pick<Entry, "id" | "savedAt">;
const pageSize = 20;

export function mountLibrary(root: HTMLElement, variant: TableId, game: GameModule,
                             slot: RecordSlot, openReplay: (raw: string, opener: HTMLButtonElement) => void): () => void {
  let request = 0;
  let closed = false;
  let before: Cursor | null = null;
  let next: Cursor | null = null;
  const previous: (Cursor | null)[] = [];
  const events = new AbortController();
  root.innerHTML = `<header class="page-heading"><h1>${tables[variant].title}棋谱</h1></header>
    <section class="panel record-library">
      <div class="table-filters"><label>对局状态 <select data-record-filter>
        <option value="">全部</option><option value="yes">已结束</option><option value="no">进行中快照</option>
      </select></label><label>保存日期 <input type="date" data-record-date></label>
      <button class="button" type="button" data-refresh-records>刷新</button></div>
      <div data-record-list aria-live="polite"></div>
    </section>`;
  const eventOptions = { signal: events.signal };
  const filter = root.querySelector<HTMLSelectElement>("[data-record-filter]")!;
  const date = root.querySelector<HTMLInputElement>("[data-record-date]")!;
  const list = root.querySelector<HTMLElement>("[data-record-list]")!;
  const report = (error: unknown) => {
    list.innerHTML = '<p class="notice" role="alert"></p>';
    list.firstElementChild!.textContent = String(error);
  };
  async function refresh() {
    const token = ++request;
    list.textContent = "正在读取棋谱…";
    try {
      // Even when a pending save fails, older committed records can still be read.
      let syncError = "";
      try { await slot.flush(); } catch (error) { syncError = "有棋谱等待归档，可点击刷新重试。 " + String(error); }
      if (closed || request !== token) return;
      const start = date.value ? new Date(date.value + "T00:00:00") : null;
      const end = start ? new Date(start.getTime()) : null;
      if (end) end.setDate(end.getDate() + 1);
      const rows = await invoke<Entry[]>("list_table_records", {
        variant, before: before?.id ?? null, beforeSavedAt: before?.savedAt ?? null,
        finished: filter.value ? filter.value === "yes" : null,
        since: start ? start.getTime()/1000 : null, until: end ? end.getTime()/1000 : null });
      if (closed || request !== token) return;
      const visible = rows.slice(0, pageSize);
      next = rows.length > pageSize ? visible[pageSize - 1]! : null;
      const items = visible.map(row => `<li><div><strong>${escapeHTML(row.title)}</strong>
        <p>${escapeHTML(new Date(row.savedAt * 1000).toLocaleString())} · ${row.moves} 步 · ${escapeHTML(row.result || (row.finished ? "已结束" : "进行中"))}</p></div>
        <button type="button" class="button" data-table-open="${row.id}">复盘</button>
        <button type="button" class="button" data-table-remove="${row.id}">移除</button></li>`);
      list.innerHTML = (syncError ? '<p class="notice" role="alert">' + escapeHTML(syncError) + '</p>' : '') +
        (items.length ? '<ul class="table-records">' + items.join("") + '</ul>' :
          '<p>暂无符合条件的棋谱。可回到棋桌保存本局，终局时也会自动归档。</p>') +
        (previous.length || next ? `<div class="actions">
        <button class="button" type="button" data-record-prev ${previous.length ? "" : "disabled"}>上一页</button>
        <button class="button" type="button" data-record-next ${next ? "" : "disabled"}>下一页</button></div>` : "");
    } catch (error) { if (!closed && request === token) report("读取棋谱失败。 " + String(error)); }
  }
  const resetPage = () => { before = null; previous.length = 0; void refresh(); };
  filter.addEventListener("change", resetPage, eventOptions);
  date.addEventListener("change", resetPage, eventOptions);
  root.querySelector("[data-refresh-records]")!.addEventListener("click", () => void refresh(), eventOptions);
  list.addEventListener("click", async event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button || button.disabled) return;
    const d = button.dataset;
    const token = request;
    try {
      if (d.tableOpen) {
        button.disabled = true;
        const raw = await invoke<string>("read_table_record", { variant, id: Number(d.tableOpen) });
        if (!closed && request === token) openReplay(raw, button);
      } else if (d.tableRemove) {
        const row = button.closest("li")!;
        const dialog = document.createElement("dialog");
        dialog.className = "table-remove-dialog";
        dialog.innerHTML = `<p>从棋谱库移除「${escapeHTML(row.querySelector("strong")!.textContent ?? "")}」？</p>
          <div class="actions"><button type="button" class="button" data-keep-record autofocus>取消</button>
          <button type="button" class="button" data-confirm-remove>移除棋谱</button></div>`;
        root.append(dialog);
        dialog.addEventListener("close", () => dialog.remove(), { once: true });
        dialog.querySelector("[data-keep-record]")!.addEventListener("click", () => dialog.close(), { once:true });
        dialog.querySelector("[data-confirm-remove]")!.addEventListener("click", async () => {
          dialog.close();
          try {
            await invoke("delete_table_record", {variant, id: Number(d.tableRemove)});
            if (!closed) resetPage();
          } catch (error) { if (!closed) report(error); }
        }, { once:true });
        dialog.showModal();
      } else if (d.recordPrev !== undefined) { before = previous.pop() ?? null; await refresh(); }
      else if (d.recordNext !== undefined && next) { previous.push(before); before = next; await refresh(); }
    } catch (error) { if (!closed && request === token) report(error); }
    finally { if (d.tableOpen) button.disabled = false; }
  }, eventOptions);

  if (game.importRecord) {
    const form = document.createElement("form");
    form.className = "panel table-import";
    const extensions = { chess: ".pgn,.txt", go: ".sgf,.txt", xiangqi: ".iccs,.txt", mahjong: ".txt" };
    form.innerHTML = `<label class="field">从本地文件读取（UTF-8）
      <input type="file" accept="${extensions[variant]}" data-record-file></label>
      <label class="field">导入 ${escapeHTML(game.importLabel ?? "棋谱")}
      <textarea rows="4" required maxlength="4194304" placeholder="粘贴棋谱文本"></textarea></label>
      <button class="button" type="submit">导入并复盘</button><p role="status"></p>`;
    root.append(form);
    const input = form.querySelector("textarea")!;
    const submit = form.querySelector("button")!;
    const status = form.querySelector("p")!;
    const fileInput = form.querySelector<HTMLInputElement>("[data-record-file]")!;
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      fileInput.disabled = input.disabled = submit.disabled = true;
      try {
        if (file.size > 4 * 1024 * 1024) throw new Error("文件超过 4 MiB。");
        const bytes = await file.arrayBuffer();
        if (closed) return;
        input.value = new TextDecoder("utf-8", {fatal:true}).decode(bytes);
        status.textContent = file.name + " 已读取，可核对后导入。";
      } catch (error) { if (!closed) status.textContent = "无法读取 UTF-8 棋谱文件。 " + String(error); }
      finally {
        fileInput.value = "";
        fileInput.disabled = input.disabled = submit.disabled = false;
      }
    }, eventOptions);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (submit.disabled) return;
      fileInput.disabled = submit.disabled = true;
      status.textContent = "";
      try {
        const raw = game.importRecord!(input.value);
        await slot.save(raw);
        if (!closed) {
          openReplay(raw, submit);
          void refresh();
        }
      } catch (error) { if (!closed) status.textContent = "导入失败。 " + String(error); }
      finally { fileInput.disabled = submit.disabled = false; }
    }, eventOptions);
  }
  void refresh();
  return () => { closed = true; events.abort(); };
}
