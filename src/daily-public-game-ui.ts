import { escapeHTML } from "./board-ui";
import type { DailyPublicDraw } from "./daily-public-game";
import { button } from "./match-ui";

export function dailyPublicGameHTML(draw: DailyPublicDraw): string {
  const { previous, pending, notice, drawn } = draw;
  return `<section class="panel"><h2>今日一局</h2>
    <p>主动抽取时连接 shogi.numberplace20.com，本机每天可成功抽取一次。</p>
    <div class="actions">
    ${button("daily-public-draw", pending ? "正在抽取…" : drawn ? "今日已抽取" : "抽取一局", { disabled: Boolean(pending || drawn) })}
    ${previous ? button("daily-public-open", "打开原站棋谱") : ""}
    </div>
    ${previous ? `<p>shogi.numberplace20.com · 棋谱 #${escapeHTML(previous.id)} · <time datetime="${escapeHTML(previous.day)}">${escapeHTML(previous.day)}</time> 抽取</p>
      <p>可在原站用「导出」取得单局 KIF 或 CSA，再用下方入口导入复盘。</p>` : ""}
    ${pending ? '<p role="status">正在查找公开棋谱…</p>' : ""}
    ${notice ? `<p class="notice" role="alert">${escapeHTML(notice)}</p>` : ""}
    </section>`;
}
