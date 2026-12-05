import { desks, isDesk, type DeskId } from "./variants/catalog";

export type Language = "zh-CN" | "ja" | "en";
export interface Preferences { language: Language; defaultDesk: DeskId }
export const preferencesKey = "dragon-kings-table.preferences.v1";
export const defaultPreferences: Preferences = { language: "zh-CN", defaultDesk: "shogi" };

export function readPreferences(storage: Pick<Storage, "getItem">): Preferences {
  try {
    const saved = JSON.parse(storage.getItem(preferencesKey) ?? "null");
    return {
      language: saved?.language === "en" || saved?.language === "ja" ? saved.language : "zh-CN",
      defaultDesk: typeof saved?.defaultDesk === "string" && isDesk(saved.defaultDesk)
        ? saved.defaultDesk : defaultPreferences.defaultDesk,
    };
  } catch { return { ...defaultPreferences }; }
}

const messages = {
  play: ["对弈", "対局", "Play"], practice: ["练习", "練習", "Practice"], records: ["棋谱", "棋譜", "Records"],
  settings: ["设置", "設定", "Settings"], back: ["返回", "戻る", "Back"], more: ["更多", "その他", "More"],
  pickDesk: ["切换棋桌", "卓を切り替える", "Switch tables"], sections: ["棋桌导航", "卓のナビゲーション", "Table navigation"],
  close: ["关闭", "閉じる", "Close"], unfinished: ["有未完局", "中断した対局あり", "Unfinished game"],
  local: ["同屏对弈", "同じ端末で対局", "Local two-player"], cpu: ["人机对弈", "コンピューター対局", "Play the computer"],
  lan: ["好友联机", "友だちと対局", "Play a friend"],
  lanDetail: ["同一局域网内用房间码加入", "同じネットワークでルームコードを入力", "Use a room code on the same network"],
  resume: ["继续对局", "対局を再開", "Continue game"], resumeLocal: ["继续同屏对局", "二人対局を再開", "Continue local game"],
  resumeCpu: ["继续人机对局", "コンピューター対局を再開", "Continue computer game"],
  localDetail: ["两人在同一设备上对弈", "同じ端末で二人対局", "Play together on one device"],
  cpuDetail: ["选择先后手与电脑难度", "先後と難易度を選択", "Choose your side and difficulty"],
  variantCpuDetail: ["选择执棋方，与电脑对弈", "手番を選んでコンピューターと対局", "Choose a side and play the computer"],
  mahjongDetail: ["与三家电脑打东一局、东风局或半庄", "CPU 3 人と東一局・東風戦・半荘戦", "Play one hand, an East match, or a half game against three CPU players"],
  tsume: ["诘将棋", "詰将棋", "Checkmate puzzles"], daily: ["每日诘将棋", "毎日の詰将棋", "Daily mate puzzles"],
  endgame: ["残局练习", "終盤練習", "Endgame practice"], rules: ["规则入门", "ルール入門", "Learn the rules"],
  lessons: ["战术教程", "手筋講座", "Tactics lessons"], goLesson: ["围棋入门与局部练习", "囲碁入門と部分練習", "Go basics and local practice"],
  chessPractice: ["离线练习", "オフライン練習", "Offline exercises"], xqDaily: ["每日杀局", "毎日の詰め問題", "Daily mate puzzle"],
  beginnerRules: ["新手规则", "ルール入門", "Beginner rules"],
  xqPractice: ["解将与残局练习", "王手への対応と終盤練習", "Check defense and endgames"],
  mjDiscard: ["离线何切", "何切る練習", "Discard exercises"], mjCall: ["离线何鸣", "何鳴く練習", "Calling exercises"],
  language: ["界面语言", "表示言語", "Interface language"], defaultDesk: ["默认棋桌", "起動時の卓", "Default table"],
  defaultHelp: ["从下次启动起生效。", "次回起動時に適用されます。", "Applies the next time you launch the app."],
  restore: ["恢复默认", "初期設定に戻す", "Restore defaults"], data: ["本机档案", "ローカルデータとバックアップ", "Local data and backups"],
  fallback: ["部分玩法界面暂用简体中文。", "一部のゲーム画面は簡体字中国語で表示されます。", "Some game screens are currently available in Simplified Chinese."],
  fallbackPage: ["玩法界面 · 简体中文", "ゲーム画面 · 簡体字中国語", "Game screen · Simplified Chinese"],
  settingsError: ["保存设置失败，请重试。", "設定を保存できませんでした。もう一度お試しください。", "Could not save settings. Try again."],
  loading: ["正在打开棋桌…", "卓を開いています…", "Opening table…"],
  loadingSaves: ["正在读取本地存档…", "保存データを読み込んでいます…", "Loading saved games…"],
  retry: ["重试", "再試行", "Retry"], saveRecord: ["保存本局棋谱", "棋譜を保存", "Save game record"],
  recordSaved: ["本局棋谱已保存。", "棋譜を保存しました。", "Game record saved."],
  recordSaveError: ["保存失败。", "棋譜を保存できませんでした。", "Could not save the game record."],
  noGameYet: ["开始对局后即可保存。", "棋譜を保存するには対局を始めてください。", "Start a game before saving its record."],
  openError: ["无法打开棋桌。", "卓を開けませんでした。", "Could not open the table."],
  detailMatch: ["对局", "対局中", "Match"], detailReplay: ["复盘", "棋譜再生", "Review"],
} as const;

export type MessageKey = keyof typeof messages;
const languageIndex = { "zh-CN": 0, ja: 1, en: 2 } as const;
export const t = (language: Language, key: MessageKey) => messages[key][languageIndex[language]];
export const deskName = (language: Language, id: DeskId) => desks[id].names[languageIndex[language]];
export const deskPlaque = (language: Language, id: DeskId) => desks[id].plaques[languageIndex[language]];
