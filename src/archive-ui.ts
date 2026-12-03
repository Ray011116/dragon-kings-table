import type { ArchivePreview } from "./archive-data";
import { escapeHTML } from "./board-ui";
import { modeNames } from "./game";
import { button, heading } from "./match-ui";

export interface FileNotice { text: string; error?: boolean }

export interface ArchiveView {
  busy: boolean;
  incoming?: { data: string; preview: ArchivePreview };
  notice?: FileNotice;
}

export function fileNoticeHTML(notice?: FileNotice): string {
  return notice ? `<p class="notice" role="${notice.error ? "alert" : "status"}">${escapeHTML(notice.text)}</p>` : "";
}

export function archiveHTML(view: ArchiveView): string {
  const preview = view.incoming?.preview;
  const conflicts = preview?.conflicts ?? [];
  const list = conflicts.slice(0, 10).map(item => `<li>${modeNames[item.mode]} · ${escapeHTML(item.id.slice(0, 8))} · ${
    item.reason === "slot" ? "本机已有同模式未完对局" : "本机有同编号的不同记录"}</li>`).join("");
  return heading("本机档案") + fileNoticeHTML(view.notice) + `<div class="archive-panel">
    <section class="panel"><h2>将棋跨设备备份</h2><p>把将棋的历史棋谱和收藏、未完对局、练习进度及每日题存成一个 JSON 文件。其他玩法的本机记录可在各棋桌的「本桌棋谱」查看。</p>
    <div class="actions">${button("archive-export", "导出档案", { disabled: view.busy })}
    ${button("archive-select", "选择档案导入", { disabled: view.busy })}</div></section>
    ${preview ? `<section class="panel"><h2>导入预览</h2>
    <p>可导入 ${preview.finished} 局历史棋谱、${preview.active} 局未完对局、${preview.progress} 条练习进度和 ${preview.daily} 道每日题。</p>
    ${preview.favorites ? `<p>将恢复 ${preview.favorites} 个棋谱收藏。</p>` : ""}
    ${preview.duplicates ? `<p>${preview.duplicates} 条已有记录将跳过。</p>` : ""}
    ${conflicts.length ? `<p>${conflicts.length} 局存在冲突，将保留本机记录。</p><ul>${list}</ul>
      ${conflicts.length > 10 ? `<p>还有 ${conflicts.length - 10} 局冲突。</p>` : ""}` : ""}
    ${preview.dailyConflicts.length ? `<p>有 ${preview.dailyConflicts.length} 天的每日题存在冲突，将保留本机记录。</p>` : ""}
    <div class="actions">${button("archive-import", "导入可合并项", {
      primary: true, disabled: view.busy || preview.finished + preview.active + preview.progress + preview.daily + preview.favorites === 0,
    })}${button("archive-cancel", "关闭预览", { disabled: view.busy })}</div></section>` : ""}
    </div>`;
}
