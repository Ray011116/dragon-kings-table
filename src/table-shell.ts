import type { Mode } from "./game";
import type { Route, VariantPlayRoute, VariantPracticeRoute, VariantRoute } from "./match-ui";
import { deskName, deskPlaque, t, type MessageKey, type Preferences } from "./table-preferences";
import { desks, deskIds, type DeskId } from "./variants/catalog";

type Entry = [route: Route, label: MessageKey, detail?: MessageKey];

const practiceEntries: Record<DeskId, Entry[]> = {
  shogi: [["tsume", "tsume"], ["daily", "daily"], ["endgame", "endgame"], ["rules", "rules"], ["lessons", "lessons"]],
  go: [["variant-practice", "goLesson"]],
  chess: [["variant-rules", "beginnerRules"], ["variant-practice", "chessPractice"]],
  xiangqi: [["variant-rules", "beginnerRules"], ["variant-practice", "xqDaily"], ["variant-practice-extra", "xqPractice"]],
  mahjong: [["variant-daily-discard", "mjDailyDiscard"], ["variant-rules", "beginnerRules"], ["variant-practice", "mjDiscard"], ["variant-practice-extra", "mjCall"]],
};

const playEntries = (desk: DeskId): Entry[] => desk === "shogi"
  ? [["local", "local", "localDetail"], ["cpu", "cpu", "cpuDetail"]]
  : desk === "mahjong" ? [["variant-play", "cpu", "mahjongDetail"]]
    : [["variant-play", "local", "localDetail"], ["variant-cpu", "cpu", "variantCpuDetail"]];

const sectionEntries = (desk: DeskId): Entry[] => [
  ["home", "play"], ["practice", "practice"], [desk === "shogi" ? "history" : "variant-records", "records"],
];

export const isVariantPlay = (route: Route): route is VariantPlayRoute => route === "variant-play" || route === "variant-cpu";
export const isVariantPractice = (route: Route): route is VariantPracticeRoute =>
  route === "variant-practice" || route === "variant-practice-extra" || route === "variant-rules" || route === "variant-daily-discard";
export const isVariantPage = (route: Route): route is VariantRoute =>
  isVariantPlay(route) || isVariantPractice(route) || route === "variant-records";

export interface ShellView {
  desk: DeskId;
  route: Route;
  preferences: Preferences;
  detail?: "detailMatch" | "detailReplay";
}

function section(view: ShellView): MessageKey {
  const { desk, route } = view;
  if (route === "settings") return "settings";
  if (route === "archive") return "data";
  if (route === "history" || route === "variant-records") return "records";
  if (route === "practice" || practiceEntries[desk].some(([page]) => route === page)) return "practice";
  return "play";
}

export function shellHTML(view: ShellView, content: string, notice = ""): string {
  const { desk, route, preferences: { language }, detail } = view;
  const msg = (key: MessageKey) => t(language, key);
  const plaque = deskPlaque(language, desk);
  const name = deskName(language, desk);
  const current = section(view);
  const active = (isCurrent: boolean) => isCurrent ? ' class="nav-item current" aria-current="page"' : ' class="nav-item"';
  const items = sectionEntries(desk);
  const nav = ([page, label]: Entry, group = false) =>
    `<button type="button"${active(group ? current === label : route === page)}
      data-action="navigate" data-route="${page}">${msg(label)}</button>`;
  const switcher = (style: string) => `<button type="button" class="desk-switch ${style}" data-action="desk-picker"
    aria-label="${msg("pickDesk")} · ${name}" aria-haspopup="dialog"><span class="desk-mark" aria-hidden="true">${desks[desk].mark}</span>
    <span><strong>${plaque}</strong><small>${name}</small></span><span class="desk-chevron" aria-hidden="true">▾</span></button>`;
  const settings = `<button class="button" type="button" data-action="navigate" data-route="settings">${msg("settings")}</button>`;
  return `<div class="shell" data-desk="${desk}" data-page="${route}"${detail ? ` data-detail="${detail}"` : ""}>
    <aside class="sidebar">${switcher("desktop-desk")}
      <nav class="nav" aria-label="${msg("sections")}">
        <div class="nav-section">${nav(items[0]!, true)}<div class="desk-subnav">${playEntries(desk).map(item => nav(item)).join("")}</div></div>
        <div class="nav-section">${nav(items[1]!, true)}<div class="desk-subnav">${practiceEntries[desk].map(item => nav(item)).join("")}</div></div>
        <div class="nav-section">${nav(items[2]!, true)}</div>
        <div class="nav-section desk-settings">${nav(["settings", "settings"], true)}</div>
      </nav>
    </aside>
    <div class="workspace">
      <header class="topbar"><span>${plaque}</span><span class="slash" aria-hidden="true">/</span>
        <strong>${msg(detail ?? current)}</strong></header>
      <header class="mobile-deskbar">
        <button class="button desk-back" type="button" data-action="shell-back">${msg("back")}</button>
        ${switcher("mobile-desk")}
        <div class="desk-overview-settings">${settings}</div>
        <details class="desk-more"><summary class="button">${msg("more")}</summary><div>${settings}</div></details>
      </header>
      <main class="main" tabindex="-1">${notice}${content}</main>
    </div>
    <nav class="desk-bottom" aria-label="${msg("sections")}">${items.map(item => nav(item, true)).join("")}</nav>
    <dialog class="desk-picker" aria-labelledby="desk-picker-title"></dialog>
    </div>`;
}

export function deskPickerHTML(view: ShellView, unfinished: ReadonlySet<DeskId>): string {
  const { desk, preferences: { language } } = view;
  return `<div class="desk-picker-heading"><h2 id="desk-picker-title">${t(language, "pickDesk")}</h2>
    <button class="button" type="button" autofocus data-action="close-desk-picker">${t(language, "close")}</button></div>
    <div class="desk-picker-list">${deskIds.map(id => `<button class="desk-option" type="button" data-action="switch-desk"
      data-desk="${id}"${desk === id ? ' aria-current="true"' : ""}><span class="desk-mark" aria-hidden="true">${desks[id].mark}</span>
      <span><strong>${deskName(language, id)}</strong><small>${deskPlaque(language, id)}</small></span>
      ${unfinished.has(id) ? `<small class="desk-unfinished">${t(language, "unfinished")}</small>` : ""}
      ${desk === id ? '<span aria-hidden="true">✓</span>' : ""}</button>`).join("")}</div>`;
}

const pageHeading = (title: string) => `<header class="page-heading"><h1>${title}</h1></header>`;

export function overviewHTML(view: ShellView, shogiSaves: Partial<Record<Mode, unknown>>,
                             unfinished: { local: boolean; cpu: boolean } | undefined): string {
  const { desk, route, preferences: { language } } = view;
  const msg = (key: MessageKey) => t(language, key);
  const card = ([page, label, detail]: Entry, action = "navigate") => `<button type="button" class="card"
    data-action="${action}" data-route="${page}"><strong>${msg(label)}</strong>${detail ? `<span>${msg(detail)}</span>` : ""}</button>`;
  if (route === "practice") {
    return pageHeading(msg("practice")) + `<div class="cards">${practiceEntries[desk].map(item => card(item)).join("")}</div>`;
  }
  const resumes: Entry[] = [];
  if (desk === "shogi") {
    if (shogiSaves.local) resumes.push(["local", "resumeLocal"]);
    if (shogiSaves.cpu) resumes.push(["cpu", "resumeCpu"]);
  } else {
    if (unfinished?.local) resumes.push(["variant-play", desk === "mahjong" ? "resumeCpu" : "resumeLocal"]);
    if (unfinished?.cpu) resumes.push(["variant-cpu", "resumeCpu"]);
  }
  return pageHeading(msg("play")) +
    `<div class="cards desk-cards">${resumes.map(item => card(item, "desk-resume")).join("")}
    ${playEntries(desk).map(item => card(item)).join("")}</div>`;
}

export function settingsHTML(preferences: Preferences, failed: boolean): string {
  const { language, defaultDesk } = preferences;
  const msg = (key: MessageKey) => t(language, key);
  const languages = { "zh-CN": "简体中文", ja: "日本語", en: "English" };
  return pageHeading(msg("settings")) + `<section class="panel settings-panel">
    <p class="settings-brand">Dragon King’s Table</p>
    <label class="field">${msg("language")}<select name="language" data-preference>
      ${Object.entries(languages).map(([id, title]) => `<option value="${id}" lang="${id}"${language === id ? " selected" : ""}>${title}</option>`).join("")}
    </select></label>
    <p>${msg("fallback")}</p>
    <label class="field">${msg("defaultDesk")}<select name="defaultDesk" data-preference>
      ${deskIds.map(id => `<option value="${id}"${defaultDesk === id ? " selected" : ""}>${deskName(language, id)}</option>`).join("")}
    </select></label>
    <p>${msg("defaultHelp")}</p>
    <div class="actions">
      <button class="button" type="button" data-action="restore-preferences">${msg("restore")}</button>
      <button class="button" type="button" data-action="navigate" data-route="archive">${msg("data")}</button>
      <button class="button" type="button" data-action="shell-back">${msg("back")}</button>
    </div>${failed ? `<p role="alert">${msg("settingsError")}</p>` : ""}</section>`;
}
