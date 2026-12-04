import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";

export const iccsExportMarkup = `<details class="xq-iccs-export">
  <summary>查看与保存 ICCS</summary>
  <p>只保存原谱主线，试走留在局部分支。</p>
  <p data-xq-iccs-empty hidden>这份棋谱尚未走子。走子后的棋谱才可保存为 ICCS。</p>
  <textarea data-xq-iccs-text aria-label="ICCS 正谱坐标着法" rows="3" readonly spellcheck="false"></textarea>
  <div class="xq-iccs-controls">
    <button type="button" class="xq-command" data-xq-iccs-save="iccs">保存 .iccs</button>
    <button type="button" class="xq-command" data-xq-iccs-save="txt">保存 .txt</button>
  </div>
  <p data-xq-iccs-status role="status"></p>
</details>`;

export function bindIccsExport(panel: HTMLElement, text: string, signal: AbortSignal) {
  const field = panel.querySelector<HTMLTextAreaElement>("[data-xq-iccs-text]")!;
  const status = panel.querySelector("[data-xq-iccs-status]")!;
  const buttons = [...panel.querySelectorAll<HTMLButtonElement>("[data-xq-iccs-save]")];
  panel.querySelector<HTMLElement>("[data-xq-iccs-empty]")!.hidden = !!text;
  field.hidden = !text;
  field.value = text;
  buttons.forEach(button => { button.disabled = !text; });

  panel.addEventListener("click", async event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button || button.disabled || !text) return;
    const extension = button.dataset.xqIccsSave;
    if (extension !== "iccs" && extension !== "txt") return;
    buttons.forEach(control => { control.disabled = true; });
    status.textContent = "";
    try {
      const path = await save({
        title: "保存 ICCS 正谱",
        defaultPath: "xiangqi." + extension,
        filters: [{ name: extension === "iccs" ? "ICCS 棋谱" : "文本棋谱", extensions: [extension] }],
      });
      if (signal.aborted) return;
      if (!path) {
        status.textContent = "已取消保存。";
        return;
      }
      await writeTextFile(path, text);
      if (!signal.aborted) status.textContent = "已保存 ICCS 正谱。";
    } catch {
      if (!signal.aborted) status.textContent = "保存 ICCS 正谱失败，请重试。";
    } finally {
      if (!signal.aborted) buttons.forEach(control => { control.disabled = false; });
    }
  }, { signal });
}
