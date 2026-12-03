export const tables = {
  chess: { title: "国际象棋", names: ["国际象棋", "チェス", "Chess"], plaques: ["王车之桌", "王車の卓", "King and Rook Table"], mark: "♞" },
  go: { title: "围棋", names: ["围棋", "囲碁", "Go"], plaques: ["天元之桌", "天元の卓", "Tengen Table"], mark: "●" },
  xiangqi: { title: "中国象棋", names: ["中国象棋", "シャンチー", "Xiangqi"], plaques: ["楚汉之桌", "楚漢の卓", "Chu–Han Table"], mark: "帥" },
  mahjong: { title: "日本麻将", names: ["日本麻将", "日本麻雀", "Japanese Mahjong"], plaques: ["国士之桌", "国士の卓", "Thirteen Orphans Table"], mark: "麻" },
} as const;

export type TableId = keyof typeof tables;
export const tableIds = Object.keys(tables) as TableId[];

export function isTable(id: string): id is TableId {
  return Object.hasOwn(tables, id);
}

export const desks = {
  shogi: { names: ["将棋", "将棋", "Shogi"], plaques: ["龙王之桌", "竜王の卓", "Dragon King’s Table"], mark: "竜" },
  go: tables.go,
  chess: tables.chess,
  xiangqi: tables.xiangqi,
  mahjong: tables.mahjong,
} as const;

export type DeskId = keyof typeof desks;
export const deskIds = Object.keys(desks) as DeskId[];
export const isDesk = (id: string): id is DeskId => Object.hasOwn(desks, id);
