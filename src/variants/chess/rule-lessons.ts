import type { Exercise } from "./practice";

export const ruleLessons: readonly Exercise[] = [
  {
    title: "王车易位",
    fen: "r3kr2/8/8/8/8/8/8/R3K2R w KQq - 0 1",
    goal: "castle",
    rule: "王和参与易位的车都要保有易位权，两者之间要空着。王所在、经过和到达的格都必须安全。",
    instruction: "白方走棋。先点白王，再往仍可易位的一侧横走两格。",
    hint: "黑车控制 f1。观察白王向另一侧经过的格子。",
    explanation: "长易位后，白王从 e1 到 c1，a1 的车移到 d1。短易位会让王经过黑车控制的 f1。",
    blocked: { from: "e1", to: "g1", feedback: "短易位不可走。黑车控制白王要经过的 f1。" },
  },
  {
    title: "吃过路兵",
    fen: "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 12",
    goal: "en-passant",
    rule: "对方的兵刚从起始格前进两格时，旁边的兵可斜进一格吃掉它。这个机会只在紧接的一手有效。",
    instruction: "黑兵刚从 d7 到 d5。用 e5 的白兵吃过路兵。",
    hint: "白兵斜进到黑兵刚经过的 d6。",
    explanation: "白兵走到 d6，停在 d5 的黑兵被移除。若白方先走其它着法，这次吃过路兵的机会就结束。",
    blocked: { from: "e5", to: "d5", feedback: "白兵斜走到 d6 才能吃过路兵，d5 是被吃的黑兵所在格。" },
  },
  {
    title: "升变与解将",
    fen: "r6k/1P6/8/8/8/8/8/K7 w - - 0 1",
    goal: "promotion",
    rule: "兵到达底线时必须同手升为后、车、象或马。王被将军时，这一步也必须解除将军。",
    instruction: "白王正在被将军。用 b7 的兵解将，同时完成升变。",
    hint: "先找正在将军的黑车，再看白兵能否斜吃它。",
    explanation: "白兵斜吃 a8 的黑车就解除将军。后、车、象和马四种升变在这里都合法。",
    blocked: { from: "b7", to: "b8", feedback: "直走 b8 后白王仍被黑车将军，所以这手非法。" },
  },
];
