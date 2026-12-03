import type { ArchivePreview } from "./archive-data";
import { escapeHTML } from "./board-ui";
import { modeNames } from "./game";
import { button, heading } from "./match-ui";
import { tableIds, tables } from "./variants/catalog";
import type { TablePreview } from "./variants/table-backup";

export interface FileNotice { text: string; error?: boolean }

export interface ArchiveView {
  busy: boolean;
  incoming?: { data: string; preview: ArchivePreview };
  tablePreview?: TablePreview;
  notice?: FileNotice;
}

export function fileNoticeHTML(notice?: FileNotice): string {
  return notice ? `<p class="notice" role="${notice.error ? "alert" : "status"}">${escapeHTML(notice.text)}</p>` : "";
}

function tableBackupHTML(view: ArchiveView): string {
  const panel = `<section class="panel"><h2>四桌跨设备备份</h2>
    <p>将国际象棋、围棋、中国象棋、日本麻将的棋谱和各桌最近一局一起保存到 JSON 文件。</p>
    <div class="actions">${button("tables-export", "导出四桌备份", { disabled: view.busy })}
    ${button("tables-select", "选择四桌备份", { disabled: view.busy })}</div></section>`;
  const preview = view.tablePreview;
  if (!preview) return panel;
  const labels = { empty: "可恢复到本桌", same: "与本机相同", conflict: "保留本机，来档可在棋谱库回看" };
  const sums: Partial<Record<(typeof tableIds)[number], number>> = {};
  for (const row of preview.prepared.records) sums[row.variant] = (sums[row.variant] ?? 0) + 1;
  const rows = tableIds.map(id => {
    const slot = preview.slots.find(s => s.variant === id);
    return `<li><strong>${tables[id].title}</strong> · 来档含 ${sums[id] ?? 0} 份棋谱 · 最近一局${slot ? " · " + labels[slot.state] : "为空"}</li>`;
  }).join("");
  const canApply = preview.counts.added > 0 || preview.slots.some(s => s.state === "empty");
  return panel + `<section class="panel table-backup-preview"><h2>四桌导入预览</h2>
    <p>将新增 ${preview.counts.added} 份棋谱，跳过 ${preview.counts.existing} 份已有棋谱。每个来档续局也会在棋谱库留一份副本。</p>
    <ul>${rows}</ul><div class="actions">${button("tables-import", "确认合并四桌备份", {primary:true,disabled:view.busy || !canApply})}
    ${button("tables-cancel", "关闭预览", {disabled:view.busy})}</div></section>`;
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
    ${tableBackupHTML(view)}</div>`;
}
