export const tables = {
  chess: { title: "国际象棋", detail: "同屏对弈与逐手复盘" },
  go: { title: "围棋", detail: "选择棋盘路数，同屏对弈与数子" },
  xiangqi: { title: "中国象棋", detail: "红黑双方同屏对弈" },
  mahjong: { title: "日本麻将", detail: "与三家电脑打一局立直麻将" },
} as const;

export type TableId = keyof typeof tables;
export const tableIds = Object.keys(tables) as TableId[];

export function isTable(route: string): route is TableId {
  return Object.hasOwn(tables, route);
}
