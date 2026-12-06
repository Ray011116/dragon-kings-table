import { BLACK, WHITE, InitialPositionSFEN, type Color } from "./shogi";
import type { Difficulty } from "./game";

const contentVersion = 1;
export type TrainingRoute = "tsume" | "endgame" | "rules" | "lessons";
export const trainingTitles: Record<TrainingRoute, string> = {
  tsume: "诘将棋", endgame: "残局练习", rules: "新手规则", lessons: "将棋教程",
};

export function isTrainingRoute(route: string): route is TrainingRoute {
  return Object.hasOwn(trainingTitles, route);
}

export interface Content {
  id: string;
  version: number;
  title: string;
}

export interface Tsume extends Content {
  initial: string;
  plies: number;
  theme: string;
}

export interface Endgame extends Content {
  initial: string;
  human: Color;
  level: Difficulty;
  objective: string;
}

export interface LessonStep {
  initial: string;
  goal: string;
  accepted: readonly string[];
  explanation: string;
  reply?: string;
  mistake?: { usi: string; explanation: string };
}

export const lessonTopics = {
  tactics: "手筋",
  castle: "围玉",
  opening: "序盘",
  middlegame: "中盘",
  endgame: "终盘",
} as const;

export interface Lesson extends Content {
  intro: string;
  steps: readonly LessonStep[];
  topic?: keyof typeof lessonTopics;
}

const puzzle = (id: string, plies: Tsume["plies"], title: string, theme: string, initial: string): Tsume =>
  ({ id: "tsume-" + id, version: contentVersion, title, theme, plies, initial });

// Original compositions. The trailing hand in each SFEN gives the defender all unused pieces.
export const puzzles: readonly Tsume[] = [
  puzzle("1-01", 1, "角落里的金", "先看敌玉正前方有没有能落下金将的格子。",
    "6pk1/5G3/8G/9/9/9/9/9/9 b G2r2bg4s4n4l17p 1"),
  puzzle("1-02", 1, "桂马的跳跃", "桂马可以越过棋子，从敌玉不易触及的地方王手。",
    "9/7p1/4+Bnk2/5N2+R/9/9/9/9/9 b Nrb4g4sn4l17p 1"),
  puzzle("1-03", 1, "银的斜线", "银能照顾斜线，留意敌玉旁边哪一格被马保护。",
    "3Glk1+P1/9/5+B3/9/9/9/9/9/9 b S2rb3g3s4n3l17p 1"),
  puzzle("1-04", 1, "双飞封路", "盘上的飞车负责封锁下一段，持驹里的飞车负责最后一击。",
    "2k6/1R7/N3L4/9/9/9/9/9/9 b R2b4g4s3n3l18p 1"),
  puzzle("1-05", 1, "马护金打", "看看哪一处王手点有棋子保护，敌玉无法吃掉落下的金。",
    "2kS5/1n7/9/1+B+B6/9/9/9/9/9 b G2r3g3s3n4l18p 1"),
  puzzle("1-06", 1, "桂护边金", "让桂马保护贴近边线的落点。",
    "5Gnk1/9/9/7N1/9/9/9/9/9 b G2r2b2g4s2n4l18p 1"),
  puzzle("1-07", 1, "香车护银", "沿着香车所在的一列找银将的落点。",
    "6k2/5L3/4+P1+P2/9/9/9/9/9/9 b S2r2b4g3s4n3l16p 1"),
  puzzle("1-08", 1, "马守落点", "利用马的斜线保护贴着敌玉的银。",
    "5k3/3G1p3/9/4+B4/9/9/9/9/9 b S2rb3g3s4n4l17p 1"),
  puzzle("1-09", 1, "跳桂封玉", "找一处能越过遮挡直接王手的落点。",
    "9/3l5/3nkS3/6+P2/3L5/3L5/9/9/9 b N2r2b4g3s2nl17p 1"),
  puzzle("1-10", 1, "双飞护银", "飞车控制横线，银可以贴身王手。",
    "3k5/2p2+R3/5R3/9/9/9/9/9/9 b S2b4g3s4n4l17p 1"),
  puzzle("3-01", 3, "把玉逼到边上", "第一枚金决定逃跑方向，第二枚金等在终点。",
    "5G3/7k1/9/8G/9/9/9/9/9 b 2G2r2b4s4n4l18p 1"),
  puzzle("3-02", 3, "角的升变", "角升变后多出的直线一步，会封住敌玉的逃路。",
    "9/1Bk6/1gB6/+P8/1N7/9/9/9/9 b G2r2g4s3n4l17p 1"),
  puzzle("3-03", 3, "银先马后", "先用持驹限制王的去处，再让马接上。",
    "6pk1/5+P2R/9/7+B1/9/9/9/9/9 b Srb4g3s4n4l16p 1"),
  puzzle("3-04", 3, "金银接力", "金将把敌玉赶离原位，再找银将能够保护的斜线。",
    "5kp2/9/9/6+BL1/9/9/9/9/9 b GS2rb3g3s4n3l17p 1"),
  puzzle("3-05", 3, "香封底线", "让香车升变，配合龙封住玉的退路。",
    "4k4/2+RL5/3L5/9/9/9/9/9/9 b Gr2b3g4s4n2l18p 1"),
  puzzle("3-06", 3, "边线金银", "先用银将逼玉往最后一排走。",
    "9/7k1/6p2/7+B1/9/9/9/9/9 b GS2rb3g3s4n4l17p 1"),
  puzzle("3-07", 3, "飞车引玉", "飞车可以深入敌阵，让玉走到金将的落点附近。",
    "2k6/1sl6/2+PR5/9/9/9/9/9/9 b Gr2b3g3s4n3l17p 1"),
  puzzle("3-08", 3, "飞打银收", "先用飞车王手，盘上的银留给最后一着。",
    "9/1s7/G1k6/1g1N5/3S+B4/9/9/9/9 b Rrb2g2s3n4l18p 1"),
  puzzle("3-09", 3, "银先封底", "先用银封住底线的出口，手里的银随后接上。",
    "+Pgl6/2k6/9/2SS5/4B4/9/9/9/9 b S2rb3gs4n3l17p 1"),
  puzzle("3-10", 3, "角起金收", "先找角能升变王手的位置，把持金留到最后。",
    "9/6S2/3sk4/9/2LB5/2R6/9/9/9 b Grb3g2s4n3l18p 1"),
  puzzle("5-01", 5, "两翼封合", "先用金限制敌玉，再让成步追一步。把银留到最后。",
    "7+P1/5gk2/4G1p2/9/5G3/9/9/9/9 b GS2r2b3s4n4l16p 1"),
  puzzle("5-02", 5, "银将追玉", "让盘上的银跟着玉走，把金留给最后一手。",
    "5S1k1/5S3/9/6S2/9/9/9/9/9 b G2r2b3gs4n4l18p 1"),
  puzzle("5-03", 5, "双角收网", "第一步先升变，另一枚角留作封住敌玉新的退路。",
    "2RsS1B2/3sk4/6B2/9/9/9/9/9/9 b Sr4g4n4l18p 1"),
  puzzle("5-04", 5, "成香双金", "先用成香封路，两枚金各截住一处退路。",
    "5n3/5k3/4L1g2/6B2/9/9/9/9/9 b 2G2rbg4s3n3l18p 1"),
  puzzle("5-05", 5, "金龙追玉", "先打金逼玉换列，龙留给最后一着。",
    "3k1+P3/2L6/9/1+RG6/9/9/9/9/9 b Gr2b2g4s4n3l17p 1"),
  puzzle("5-06", 5, "打步追玉", "用银把玉引到能打步王手的位置。",
    "3k5/1+P7/9/4R4/9/9/9/9/9 b SPr2b4g3s4n4l16p 1"),
  puzzle("5-07", 5, "金银马合围", "先用银引玉，再用金缩小玉的退路。",
    "9/2+B6/4k4/4Nn3/9/3G5/9/9/9 b GS2rb2g3s2n4l18p 1"),
  puzzle("5-08", 5, "三段堵截", "先挪动盘上的马，金银各留一次王手。",
    "6kpG/4+B4/9/5L3/9/9/9/9/9 b GS2rb2g3s4n3l17p 1"),
  puzzle("5-09", 5, "飞角赶玉", "先用角升变，边线的飞车等玉转过来。",
    "6B2/6k2/5s3/4N3R/9/9/9/9/9 b Grb3g3s3n4l18p 1"),
  puzzle("5-10", 5, "桂香压角", "先移金赶玉，再轮到持驹里的桂马和香车。",
    "6l2/4+Plk2/9/6G2/6N2/9/9/9/9 b NL2r2b3g4s2nl17p 1"),
];

const scenario = (id: string, title: string, human: Color, level: Difficulty, initial: string, objective: string): Endgame =>
  ({ id: "endgame-" + id, version: contentVersion, title, human, level, initial, objective });

// Positions from local, engine-driven practice games generated during P1 and P2.
export const endgames: readonly Endgame[] = [
  scenario("edge", "封住八筋", BLACK, "easy",
    "lns1+P3+N/7+R1/pkppp3p/2l2pp2/1P1L5/9/P1NPPPP1P/1+bS1K2S1/2sGG2NL b R2Pb2gp 1",
    "敌玉被挤在棋盘边上。利用手中的飞车封住退路，完成将死。"),
  scenario("rook-bishop", "飞角夹击", BLACK, "normal",
    "ln1G2s1l/2k3g2/p1pp1pn1p/1p2p4/4+R1p2/1PP6/P1KsP+bP1P/1S7/LN1G2GNL b RBS2P2p 1",
    "用持驹里的飞车和角交替封锁逃路，并留意九筋的边角。"),
  scenario("counter", "解王手再反击", WHITE, "normal",
    "l1B5l/3lS4/p2p4p/3s1sS2/2gP1N1k1/P1nr5/1P2p3P/1GK3G+r1/L5P2 w 4Pbg2n5p 1",
    "你执后手，开局正被王手。先让己玉脱险，再利用角和飞车攻击对方的玉。"),
  scenario("promoted-rook", "升变突破", BLACK, "normal",
    "lnsg4+N/3k1+P1pR/p1ppp3p/2l2pp2/3L5/1P+b6/P1NPPPP1P/1+bS1K2S1/2sGG2NL b RGPp 1",
    "利用飞车升变给对方施压，把中央的玉逐步赶向棋盘边缘。"),
  scenario("entering-kings", "相入玉攻防", WHITE, "hard",
    "l2K4+N/1g1P+N2B1/1ss+R+N4/p1l2pp2/4ps3/2P4P1/P1G1P4/5+sk+p1/1G1+p5 w BN3Prg2l4p 1",
    "双方的玉都进入了对方阵地。防住对手的反击，同时用持驹压缩敌玉的空间。"),
];

function diagram(pieces: Record<string, string>, hand = "-"): string {
  const rows = [..."abcdefghi"].map(rank => Array.from({ length: 9 }, (_, index) =>
    pieces[(9 - index) + rank] ?? ".").join("").replace(/\.+/g, empty => String(empty.length)));
  return rows.join("/") + " b " + hand + " 1";
}

const setup = (pieces: Record<string, string>, hand?: string) => diagram({ "9i": "K", "1a": "k", ...pieces }, hand);
const step = (initial: string, goal: string, accepted: string | readonly string[], explanation: string, reply?: string): LessonStep =>
  ({ initial, goal, accepted: typeof accepted === "string" ? [accepted] : accepted, explanation, reply });
const lesson = (id: string, title: string, intro: string, steps: LessonStep[]): Lesson =>
  ({ id, version: contentVersion, title, intro, steps });
const course = (topic: NonNullable<Lesson["topic"]>, ...details: Parameters<typeof lesson>): Lesson =>
  ({ ...lesson(...details), topic });

export const rules: readonly Lesson[] = [
  lesson("rule-move", "八种棋子的走法", "棋子的尖端指向前方。轮到你时，点选一枚棋子即可查看可走的格子。", [
    step(setup({ "5e": "P" }), "把 5五的步向正前方走一格，到 5四。", "5e5d", "步只能直向前一格，也用同样的方式吃子。"),
    step(setup({ "5f": "L" }), "把 5六的香向前走两格，到 5四。", "5f5d", "香可以直向前滑行，中间有棋子就不能越过。"),
    step(setup({ "5f": "N" }), "把 5六的桂跳到 4四。", "5f4d", "桂跳向前两段再横移一筋，可以越过中间的棋子。"),
    step(setup({ "5e": "S" }), "把 5五的银斜向后走，到 4六。", "5e4f", "银能走正前以及四个斜向相邻格。"),
    step(setup({ "5e": "G" }), "把 5五的金横向走一格，到 4五。", "5e4e", "金走正前、两斜前、左右或正后各一格。"),
    step(setup({ "5e": "B" }), "把 5五的角沿斜线滑到 3七。", "5e3g", "角沿四条斜线移动，中途不能越过棋子。"),
    step(setup({ "5e": "R" }), "把 5五的飞直向下移到 5八。", "5e5h", "飞沿横线和竖线移动，中途不能越过棋子。"),
    step(diagram({ "5e": "K", "1a": "k" }), "把 5五的玉向右下方走到 4六。", "5e4f", "玉可向八个方向走一格，落点必须安全。"),
  ]),
  lesson("rule-promote", "升变与强制升变", "敌阵是对面的三段。可升变的棋子进入、离开或在敌阵内移动时，通常可以选升变。", [
    step(setup({ "5d": "P" }), "把 5四的步推进到 5三，并选择升变。", "5d5c+", "步升成「と」后按金将走法移动。飞升为龙，角升为马。"),
    step(setup({ "5d": "N" }), "让 5四的桂跳到 4二。", "5d4b+", "未升变的桂到了最后两段便无处可走，因此这一步自动升变。步和香到最后一段也必须升变。"),
  ]),
  lesson("rule-drop", "吃子与打入", "吃下来的棋子会成为你的持驹，已经升变的棋子恢复原来的形态。", [
    step(setup({ "5e": "P", "5d": "s" }), "用 5五的步吃掉 5四的银。", "5e5d", "银现在归你，可以在以后的回合打回棋盘。"),
    step(setup({ "5e": "P" }, "P"), "点选下方持驹里的步，把它打在 4四。", "P*4d",
      "同一筋上已有己方未升变的步时，不能再在这一筋打步。直接打步使对方立即将死，也属于禁手。"),
  ]),
  lesson("rule-check", "王手与将死", "玉受到攻击叫王手，必须立即解围。玉被王手且没有合法应手，就判将死。", [
    step(diagram({ "5i": "K", "5a": "r", "1a": "k" }), "对方的飞车沿五筋王手。把玉移出五筋。", ["5i4i", "5i6i", "5i4h", "5i6h"],
      "玉离开飞车的攻击线便解除了王手。实战有时还可以吃掉攻击棋子，或在直线攻击中间挡一枚棋子。"),
    step(diagram({ "5i": "K", "5a": "k", "4c": "G", "6c": "G" }, "R"), "把飞车打在敌玉的正前方 5二。", "R*5b",
      "两枚金保护飞车并封住退路。对方玉受王手且没有合法应手，这盘棋结束。"),
  ]),
];

export const lessons: readonly Lesson[] = [
  course("tactics", "tactic-fork", "両取り · 双攻", "同一手棋同时攻击两枚棋子。先找两条攻击线的交点。", [
    step(setup({ "2d": "r", "6d": "s" }, "B"),
      "在两枚敌驹下方打角，让角同时瞄着 2四的飞和 6四的银。", "B*4f",
      "四筋上的角沿两条对角线瞄准了飞与银。如果对方只移走其中一枚，另一枚就可能被吃。"),
  ]),
  course("tactics", "tactic-skewer", "田楽刺し · 串刺", "当敌玉和一枚大棋子排在同一筋上，可以用香从正面将军。", [
    step(diagram({ "9i": "K", "5b": "k", "5a": "r" }, "L"),
      "把香打在五筋上，并与敌玉至少隔一格。", ["L*5d", "L*5e", "L*5f", "L*5g", "L*5h", "L*5i"],
      "敌玉离开五筋后，后面的飞车会暴露在香的攻击线上。"),
  ]),
  course("tactics", "tactic-pawn", "垂れ歩 · 垂步", "在敌阵前打步，使它下一手推进、升变，并从近距离攻击守备。", [
    step(setup({ "4b": "g" }, "P"), "在四筋打步，让它下一手可以进入敌阵。", "P*4d",
      "4四的步先埋下威胁。例图里，对方这手移开了玉。", "1a2a"),
    step(diagram({ "9i": "K", "2a": "k", "4b": "g", "4d": "P" }),
      "把刚打入的步推进到 4三并升变。", "4d4c+",
      "「と」按金将走法行动，向前威胁 4二的金。实际对局中也要先确认对方能否提前吃掉步。"),
  ]),
  course("tactics", "tactic-tataki-pawn", "叩步入门", "把持驹里的步打在守备子正前方。先看对方得应付什么，再想它应手之后，你能得到什么。", [
    {
      ...step(diagram({ "9i": "K", "1a": "k", "5c": "g", "4c": "n", "1f": "B" }, "P"),
        "1六的角能吃 4三桂，但 5三金守着桂。用持驹里的步，直接威胁这枚金。", "P*5d",
        "5四步威胁下一手吃 5三金。本课示范后手用金吃步，金离开 5三，4三桂便失去保护。若后手改走 3五桂，先手可以用步吃金。", "5c5d"),
      mistake: { usi: "P*5e", explanation: "5五步离金还有一格，后手的 4三桂反而可以跳到 5五吃步。这次要直接把步打在金的正前方。" },
    },
    step(diagram({ "9i": "K", "1a": "k", "5d": "g", "4c": "n", "1f": "B" }, "p"),
      "金已移到 5四。现在用 1六的角吃掉 4三的桂，进敌阵时也可以选择升变。", ["1f4c+", "1f4c"],
      "桂已到手。5四金不能斜向后走到 4三吃角。这一手叩步用掉了一枚步，换来了吃桂的机会。"),
  ]),
  course("tactics", "tactic-pawn-renda", "连打步入门",
    "手里有两枚步，二筋也没有自己的未升变步。先用一枚步逼飞车应手，再用第二枚截住飞车，争取时间救另一边受攻的银。", [
    {
      ...step(setup({ "2a": "r", "7d": "b", "4e": "B", "5f": "+p", "4g": "S", "2h": "G" }, "2P"),
        "2一飞盯着 2八金，5六的成步也盯着 4七银。用第一枚步直接威胁飞车。", "P*2b",
        "2二步威胁下一手吃飞车。本课示范后手用飞车吃步，二筋又空出来了。若飞车改走 3一，2二步还在，就要重新看局面，同筋不能再打步。", "2a2b"),
      mistake: { usi: "P*2c", explanation: "现在打 2三能挡住飞车，却没有直接威胁它。后手可以先用 5六成步吃掉 4七银。" },
    },
    step(setup({ "2b": "r", "7d": "b", "4e": "B", "5f": "+p", "4g": "S", "2h": "G" }, "Pp"),
      "飞车已经到了 2二。把第二枚步打在它前面、有 4五角保护的格子。", "P*2c",
      "2三步切断了飞车通向 2八金的路线，4五角还护着这枚步。若飞车再吃步，角就能吃回飞车，也可以升变。本课示范飞车改走 1二。", "2b1b"),
    step(setup({ "1b": "r", "2c": "P", "7d": "b", "4e": "B", "5f": "+p", "4g": "S", "2h": "G" }, "p"),
      "二筋的金脱离了飞车的攻击。用争取到的一手，把 4七银移到后手棋子打不到的格子。", ["4g3h", "4g3f", "4g5h"],
      "银也脱险了。实战先数清持驹的步，并确认第一枚被取掉后，第二枚能合法打入且有子力保护。对手一旦换了应法，要按新局面重新判断。"),
  ]),
  course("tactics", "tactic-interpose", "合驹解王手", "先看王手是沿直线打来，还是由桂马跳过来的。两种王手的解法不同。", [
    step(diagram({ "5i": "K", "5c": "r", "1a": "k" }, "G"),
      "对方飞车沿五筋王手。从持驹打入一枚金，挡在飞车和玉之间。",
      ["G*5d", "G*5e", "G*5f", "G*5g", "G*5h"],
      "金挡住了飞车的直线，玉留在原地就解除了王手。用持驹补在攻击线中间，就是合驹的一种。"),
    step(diagram({ "5i": "K", "4g": "n", "4h": "G", "1a": "k" }, "G"),
      "对方桂马跳着王手。试选持驹里的金看看，再用 4八的金吃掉 4七的桂马。",
      "4h4g",
      "桂马能越过中间的格子，打入持驹挡不住它。吃掉正在攻击的桂马，就能在玉留在原位的情况下解围。"),
  ]),
  course("castle", "opening-mino", "美浓围入门", "先手飞车已移到六筋。接着把玉安置在右侧，用金银围出基本美浓。", [
    step("lns2gsnl/1r2gk1b1/p1pppp1pp/6p2/1p7/2PP5/PP2PPPPP/1B1R2K2/LNSG1GSNL b - 1",
      "把 3八的玉向右移到 2八。", "3h2h",
      "玉从中央移到右侧，飞车留在左侧。3八也腾给了守备的银。", "4b3b"),
    step("lns2gsnl/1r2g1kb1/p1pppp1pp/6p2/1p7/2PP5/PP2PPPPP/1B1R3K1/LNSG1GSNL b - 1",
      "把 3九的银向前移到 3八。", "3i3h",
      "银在玉身旁防守，4九的金守着 3八的银。", "7c7d"),
    step("lns2gsnl/1r2g1kb1/p2ppp1pp/2p3p2/1p7/2PP5/PP2PPPPP/1B1R2SK1/LNSG1G1NL b - 1",
      "让 6九的金斜向前走到 5八，保留 4九的金。", "6i5h",
      "5八的金补住靠中央的一侧。记住基本形：2八玉、3八银、4九金、5八金。实战遭遇急攻时，应先处理眼前的威胁。"),
  ]),
  course("castle", "opening-high-mino", "高美浓围入门",
    "从已经成形的美浓围开始。先练局面平稳时怎样把守备向上加厚，再换到一个需要先挡攻势的例图。", [
    step("lns2gsnl/1r2g1kb1/p2p1p1pp/2p1p1p2/1p7/2PP5/PP2PPPPP/1B1RG1SK1/LNS2G1NL b - 1",
      "2八玉、3八银、4九金和 5八金已组成美浓围。把 4七的步向前走，给金腾出一格。", "4g4f",
      "4七空出来了，可以让 5八金往前补强。例图中，后手走 9四步。", "9c9d"),
    step("lns2gsnl/1r2g1kb1/3p1p1pp/p1p1p1p2/1p7/2PP1P3/PP2P1PPP/1B1RG1SK1/LNS2G1NL b - 1",
      "把 5八金斜着上到刚腾出的 4七。", "5h4g",
      "玉、银和 4九金留在原位，另一枚金上到 4七，能多照应 3六和 4六。这是高美浓的核心变化。例图中，后手走 1四步。", "1c1d"),
    step("lns2gsnl/1r2g1kb1/3p1p1p1/p1p1p1p1p/1p7/2PP1P3/PP2PGPPP/1B1R2SK1/LNS2G1NL b - 1",
      "局面仍平稳，把 3七的步向前走，为 2九桂让出位置。", "3g3f",
      "3六步腾出了 3七，4七金也照应 3六。例图中，后手走 6四步。", "6c6d"),
    step("lns2gsnl/1r2g1kb1/5p1p1/p1ppp1p1p/1p7/2PP1PP2/PP2PG1PP/1B1R2SK1/LNS2G1NL b - 1",
      "把 2九桂跳到 3七，走成这一种带桂的高美浓。", "2i3g",
      "3八银和 4七金都照应 3七桂。这是平稳时进一步加固的一种选择。实战能否花这一手，要先看对面有没有马上打来的手段。"),
    {
      ...step(diagram({ "8a": "k", "5e": "b", "5g": "P", "4g": "P", "3g": "P", "2g": "P",
        "6h": "R", "5h": "G", "3h": "S", "2h": "K", "4i": "G", "2i": "N" }, "n"),
        "换到局部例图。后手的 5五角隔着 3七步指向 2八玉，手里还有桂。先走一手挡住角线，让 3七步可以应付 3六桂。", "4g4f",
        "4六步挡住了角线。若后手打 3六桂王手，3七步就能吃桂。后手若先用角吃 4六步，也可接 4七金，准备在 3六吃桂。"),
      mistake: { usi: "5g5f", explanation: "5六步可以走，但没有挡住 5五角。后手打 3六桂就是王手，3七步若去吃桂，角线会直通自己的玉。" },
    },
  ]),
  course("castle", "opening-silver-crown", "美浓到银冠及拆围",
    "从美浓围开始，加厚玉的上方。再练一次该停手先防的局面，最后换执后手，拆开银冠互相保护的金和银。", [
    step("lns2gsnl/1r2g1kb1/p2p1p1pp/2p1p1p2/1p7/2PP5/PP2PPPPP/1B1RG1SK1/LNS2G1NL b - 1",
      "基本美浓已经成形。先推 4七步，让靠中央的金可以向上补强。", "4g4f",
      "4六步腾出了 4七。本课示范后手走 9四步。", "9c9d"),
    step("lns2gsnl/1r2g1kb1/3p1p1pp/p1p1p1p2/1p7/2PP1P3/PP2P1PPP/1B1RG1SK1/LNS2G1NL b - 1",
      "把 5八金移到 4七，搭出高美浓的骨架。", "5h4g",
      "4七金照应 3六和 4六，守备向前伸了一层。示范后手走 1四步。", "1c1d"),
    step("lns2gsnl/1r2g1kb1/3p1p1p1/p1p1p1p1p/1p7/2PP1P3/PP2PGPPP/1B1R2SK1/LNS2G1NL b - 1",
      "把 2七步推到 2六，给玉前面的守备银腾位置。", "2g2f",
      "2七空出来了，这里可以成为银冠的银位。本课示范后手推 6四步。", "6c6d"),
    step("lns2gsnl/1r2g1kb1/5p1p1/p1ppp1p1p/1p7/2PP1P1P1/PP2PGP1P/1B1R2SK1/LNS2G1NL b - 1",
      "把 3八银移到 2七，让它守在玉前面。", "3h2g",
      "银到 2七，3八就空出来了。示范后手推 4四步。", "4c4d"),
    step("lns2gsnl/1r2g1kb1/7p1/p1ppppp1p/1p7/2PP1P1P1/PP2PGPSP/1B1R3K1/LNS2G1NL b - 1",
      "把 4九金移到 3八，补住玉的侧面。", "4i3h",
      "2七银与 3八金互相保护，4七金继续照应上方，组成这课的银冠。实战每挪一枚守备子前，先检查它原来挡住的路线。"),
    {
      ...step(diagram({ "8a": "k", "2f": "P", "4g": "G", "2g": "S", "2h": "K", "5i": "r", "4i": "G",
        "2i": "N", "1i": "g" }),
        "换到补金前的局部图。后手飞车已到了 5九。先用金解除它沿底线进攻的威胁。", "4i5i",
        "4九金吃掉了飞车，先手玉可以留在原位。这时先解除威胁，再考虑是否还有机会恢复围形。"),
      mistake: { usi: "4i3h", explanation: "照原手顺补 3八金会让开底线。后手飞车能吃 2九桂并升变王手，1九金保护这条龙，玉无法马上吃回。" },
    },
    step("1k7/9/9/9/9/5P1P1/5GpSP/3r2GK1/5b1NL w - 1",
      "换执后手。对方已经围成银冠。用 3七步吃掉 3八金并升变，以王手拉开保护玉的金和银。", "3g3h+",
      "3八的成步王手，4九角守着它。若先手玉退到 1八，成步可以走到 2八，6八飞会接应。本课示范先手用 2七银吃回。", "2g3h"),
    step("1k7/9/9/9/9/5P1P1/5G2P/3r2SK1/5b1NL w Pg 1",
      "银离开了 2七。用 6八飞沿横线吃掉 3八银，继续王手。", ["6h3h", "6h3h+"],
      "后手已拿掉互相保护的金银，4九角守着 3八。飞车不升变时，先手玉还能退到 2七。升变成龙就连 2七也守住，这个例图是将死。"),
  ]),
  course("castle", "opening-yagura", "矢仓入门",
    "先在平稳局面完成居飞车的金矢仓，再到八筋即将交战的例图，看看入城前该先补哪枚守备子。", [
    {
      ...step("ln3k1nl/1r1sgsgb1/p2p3pp/1pp1ppp2/9/2PPP4/PPS2PPPP/2GBG2R1/LN1K2SNL b - 1",
        "7七银和 7八金已经就位。把 5八的右金移到 6七，补齐守备。", "5h6g",
        "6七金在侧面接应 7七银，7八金又从斜后方保护 6七金。本课先补金，后手示范 9四步。若后手同样在两端推步，也可以先走 7九玉，再补 6七金。", "9c9d"),
      mistake: { usi: "6i7i", explanation: "这盘平稳的例图也可以先走 7九玉，再补 6七金。本步先按补金、再移玉的顺序走一次。" },
    },
    step("ln3k1nl/1r1sgsgb1/3p3pp/ppp1ppp2/9/2PPP4/PPSG1PPPP/2GB3R1/LN1K2SNL b - 1",
      "6八的角已经从 8八绕开了。先把 6九玉移到 7九。", "6i7i",
      "玉到了守备子后方，下一手可以进 8八。例图中后手走 1四步。", "1c1d"),
    step("ln3k1nl/1r1sgsgb1/3p3p1/ppp1ppp1p/9/2PPP4/PPSG1PPPP/2GB3R1/LNK3SNL b - 1",
      "把 7九玉移进 8八，完成金矢仓。", "7i8h",
      "8八玉身边有 7八金，7七银守着玉斜前方，6七金再补上一层。遇到对手提早开攻，要先检查正在受攻的那一筋。"),
    {
      ...step(diagram({ "2a": "k", "8b": "r", "8e": "p", "6e": "b", "8g": "P", "6g": "G",
        "7h": "G", "6h": "S", "6i": "K" }),
        "换到局部例图。后手飞车和步都在八筋，下一手可能推进交换。先把银调到能吃回 8六的地方。", "6h7g",
        "7七银斜着照应 8六。本课示范后手推 8六步，现在看看银怎样参与八筋的交换。", "8e8f"),
      mistake: { usi: "6i7i", explanation: "7九玉这一步合法，但后手可马上走 8六步。如果用步吃，对手飞车就能吃到 8六，6八银够不到那里。" },
    },
    step(diagram({ "2a": "k", "8b": "r", "8f": "p", "6e": "b", "8g": "P", "7g": "S",
      "6g": "G", "7h": "G", "6i": "K" }),
      "用 8七的步吃掉冲来的 8六步，看看后手飞车吃回来时会怎样。", "8g8f",
      "本课示范后手飞车回吃到 8六。提前补上的 7七银现在派上用场。", "8b8f"),
    step(diagram({ "2a": "k", "8f": "r", "6e": "b", "7g": "S", "6g": "G", "7h": "G", "6i": "K" }, "Pp"),
      "用 7七银吃掉深入到 8六的飞车。", "7g8f",
      "银从 7七斜进 8六，接住了飞车。后手如果看到银守着 8六，也可以暂缓交换。实战先看双方的攻击线，再决定什么时候把玉移进去。"),
  ]),
  course("castle", "opening-anaguma", "穴熊入门",
    "先手执居飞车对后手四间飞车。局面平稳时，先给玉开路，再用银和金封住入口。最后练一次入城前遇到的九筋急攻。", [
    step("lnsg1gsnl/2k2r1b1/ppppp2pp/5pp2/9/2P4P1/PP1PPPP1P/1BK2S1R1/LNSG1G1NL b - 1",
      "后手飞车已移到 4二。把 8八的角移到 7七，空出玉要经过的格子。", "8h7g",
      "8八空出来了，先手飞车仍留在 2八。例图中后手走 3三角。", "2b3c"),
    step("lnsg1gsnl/2k2r3/ppppp1bpp/5pp2/9/2P4P1/PPBPPPP1P/2K2S1R1/LNSG1G1NL b - 1",
      "把 7八玉移到 8八，站到要入城的位置。", "7h8h",
      "玉到了角刚腾出的格子，9九还被香占着。例图中后手走 8二玉。", "7b8b"),
    step("lnsg1gsnl/1k3r3/ppppp1bpp/5pp2/9/2P4P1/PPBPPPP1P/1K3S1R1/LNSG1G1NL b - 1",
      "把 9九香沿边线提到 9八，给玉腾出角落。", "9i9h",
      "香在 9八，最角落的 9九可以入城了。例图中后手走 3二银。", "3a3b"),
    step("lnsg1g1nl/1k3rs2/ppppp1bpp/5pp2/9/2P4P1/PPBPPPP1P/LK3S1R1/1NSG1G1NL b - 1",
      "把 8八玉移到 9九。", "8h9i",
      "玉入了角落，刚走过的 8八还空着。例图中后手走 5二金。", "4a5b"),
    step("lnsg3nl/1k2grs2/ppppp1bpp/5pp2/9/2P4P1/PPBPPPP1P/L4S1R1/KNSG1G1NL b - 1",
      "把 7九银斜着提到 8八，封住玉刚经过的格子。", "7i8h",
      "8八银从斜前方保护 9九玉，7九也腾给了金。例图中后手走 7二银。", "7a7b"),
    step("ln1g3nl/1ks1grs2/ppppp1bpp/5pp2/9/2P4P1/PPBPPPP1P/LS3S1R1/KN1G1G1NL b - 1",
      "把 6九金移到 7九，接应 8八银。", "6i7i",
      "7九金从斜后方保护 8八银，和 9九玉、9八香连成基本穴熊。实战是否还有时间补强，要先看对手的攻势。"),
    {
      ...step(diagram({ "2a": "k", "9b": "r", "7e": "b", "9f": "p", "9g": "P", "7g": "B", "8h": "K",
        "9i": "L", "7i": "S", "6i": "G" }),
        "换到局部例图。飞车已转到九筋，9六步正威胁吃 9七步并升变王手。先处理伸进来的步。", "9g9f",
        "先用步吃，拿掉了马上就能升变的威胁。本课示范后手用飞车回吃到 9六。", "9b9f"),
      mistake: { usi: "9i9h", explanation: "现在提香，后手就能 9七步成王手。若用香吃回，后手飞车还能在 9七吃香升变，7五角也护着那条龙。" },
    },
    step(diagram({ "2a": "k", "9f": "r", "7e": "b", "7g": "B", "8h": "K", "9i": "L", "7i": "S", "6i": "G" }, "Pp"),
      "飞车吃到了 9六。用留在 9九的香沿空着的九筋吃回。", "9i9f",
      "香能在 9六吃飞车。这局先处理急攻保住了玉，也赢得了飞车。下一局准备入城时，先检查对手在角落附近是否已有一步就能发动的攻势。"),
  ]),
  course("opening", "opening-against-fourth-file", "对四间飞车的序盘入门",
    "你执先手，飞车留在 2八。后手已把飞车从 8二移到 4二，这是后手四间飞车。跟着一条教学路线布阵，再比较急战和持久战的选择。", [
    step("lnsgkgsnl/5r1b1/ppppp2pp/5pp2/9/2P4P1/PP1PPPP1P/1B3S1R1/LNSGKG1NL b - 1",
      "把 5九的玉向左前方移到 6八。", "5i6h",
      "先手把玉移向飞车的另一侧。例图中，后手也走 6二玉，让玉离开中央。", "5a6b"),
    step("lnsg1gsnl/3k1r1b1/ppppp2pp/5pp2/9/2P4P1/PP1PPPP1P/1B1K1S1R1/LNSG1G1NL b - 1",
      "继续把 6八的玉移到 7八。", "6h7h",
      "玉再向左靠一格。例图中，后手走 3三角，用角防守 2四，4四的步暂时挡住了角的长线。", "2b3c"),
    step("lnsg1gsnl/3k1r3/ppppp1bpp/5pp2/9/2P4P1/PP1PPPP1P/1BK2S1R1/LNSG1G1NL b - 1",
      "把 4九的金斜向前移到 5八，照应靠中央的一侧。", "4i5h",
      "5八的金保护 6八，玉在 7八，先形成基本守备。例图中，后手走 7二玉，继续向美浓围的位置靠近。", "6b7b"),
    step("lnsg1gsnl/2k2r3/ppppp1bpp/5pp2/9/2P4P1/PP1PPPP1P/1BK1GS1R1/LNSG3NL b - 1",
      "这一例先加固守备。把 8八的角移到 7七，给玉让出 8八。", "8h7g",
      "7七角是继续围玉的一种走法。若先走 4六步，也可准备 4五步急战。后手可走 8二玉继续布阵，也可先推 4五步打开 3三角的斜线。遇到后一种应手，先确认角交换的后果。"),
  ]),
  course("opening", "opening-fourth-file-rook", "四间飞车 · 振飞车方的序盘",
    "你执先手振飞车。先转飞车，再比较对手先围玉和提早发动八筋急战时，该怎样应对。", [
    step("lnsgkgsnl/1r5b1/p1pppp1pp/1p4p2/9/2PP5/PP2PPPPP/1B5R1/LNSGKGSNL b - 1",
      "6六步已经关住角道。把 2八的飞车沿横线移到 6八。", "2h6h",
      "数自己左侧的筋，九、八、七、六，6八飞就是先手四间飞车。这里先看后手选择布阵的手顺，示范应手为 5二金。", "6a5b"),
    step("lns1kgsnl/1r2g2b1/p1pppp1pp/1p4p2/9/2PP5/PP2PPPPP/1B1R5/LNSGKGSNL b - 1",
      "后手的八筋步还在 8四。先把玉从 5九向右移到 4八。", "5i4h",
      "玉往飞车的另一侧走。例图中后手也把玉移到 4二，双方继续布阵。", "5a4b"),
    step("lns2gsnl/1r2gk1b1/p1pppp1pp/1p4p2/9/2PP5/PP2PPPPP/1B1R1K3/LNSG1GSNL b - 1",
      "对方继续围玉，把 4八玉移到 3八。", "4h3h",
      "玉继续远离飞车一侧。例图中后手走 3二玉。", "4b3b"),
    step("lns2gsnl/1r2g1kb1/p1pppp1pp/1p4p2/9/2PP5/PP2PPPPP/1B1R2K2/LNSG1GSNL b - 1",
      "把 3八玉移到 2八，把 3八留给守备银。", "3h2h",
      "玉到了 2八。例图中后手继续走 6二银，八筋还没有开战。", "7a6b"),
    step("ln3gsnl/1r1sg1kb1/p1pppp1pp/1p4p2/9/2PP5/PP2PPPPP/1B1R3K1/LNSG1GSNL b - 1",
      "把 3九银提到 3八，补住玉身边。", "3i3h",
      "2八玉、3八银和 4九金形成片美浓，飞车仍留在 6八。对手继续围玉时可以这样稳步布阵。"),
    {
      ...step("lnsgkgsnl/1r5b1/p1pppp1pp/6p2/1p7/2PP5/PP2PPPPP/1B1R5/LNSGKGSNL b - 1",
        "回到刚转完飞车的分岔。后手改推 8五步，飞车在后面支持。先把角调到能守 8六的位置。", "8h7g",
        "7七角护着 8六，6六步仍挡住后手的角道。本课示范后手继续推 8六步，接下来练怎样吃步。", "8e8f"),
      mistake: { usi: "5i4h", explanation: "这里先走 4八玉，后手可以马上推 8六步。若用步吃，飞车可吃到 8六，留在 8八的角够不到那里。" },
    },
    step("lnsgkgsnl/1r5b1/p1pppp1pp/6p2/9/1pPP5/PPB1PPPPP/3R5/LNSGKGSNL b - 1",
      "用步或角吃掉 8六步。落子前想一想，后手飞车若吃回来，你还能用哪枚棋子吃回飞车？", ["8g8f", "7g8f"],
      "如果先用步吃，飞车吃回来后角能接住；如果先用角吃，飞车吃回来后步还能接住。后手也可以保留飞车。看到八筋先开战，就先处理飞车的攻击线。"),
  ]),
  course("opening", "opening-third-file-rook", "三间飞车 · 转飞车与护住角头",
    "你执先手，飞车转到 7八，作用集中在七筋。先走一条关角道的布阵，再试后手早换角时怎样留住八筋的保护。", [
    step(InitialPositionSFEN.STANDARD,
      "把 7七步推到 7六，给 8八角打开斜线，也为之后的七筋布阵腾出空间。", "7g7f",
      "示范后手推 3四步，双方角道都打开了。", "3c3d"),
    step("lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL b - 1",
      "这条手顺先关角道。用步挡在 2二角通向 8八角的斜线上。", "6g6f",
      "6六步隔开了双方的角。也可以保留敞开的角道，后面会练早换角的一例。本课示范后手推 8四步。", "8c8d"),
    step("lnsgkgsnl/1r5b1/p1pppp1pp/1p4p2/9/2PP5/PP2PPPPP/1B5R1/LNSGKGSNL b - 1",
      "把 2八飞沿横线移到 7八，放到七筋步后面。", "2h7h",
      "从先手左侧数，九、八、七是第三条筋。7八飞是三间飞车，6八是四间飞车，5八是中飞车。后手保持 8二居飞车，示范推 8五步。", "8d8e"),
    step("lnsgkgsnl/1r5b1/p1pppp1pp/6p2/1p7/2PP5/PP2PPPPP/1BR6/LNSGKGSNL b - 1",
      "后手准备推 8六步。先移动 8八角，让它能在 8六接住进入的飞车。", "8h7g",
      "7七角保护 8六，7八飞留在七筋。示范后手移玉到 4二，暂缓八筋交换。", "5a4b"),
    step("lnsg1gsnl/1r3k1b1/p1pppp1pp/6p2/1p7/2PP5/PPB1PPPPP/2R6/LNSGKGSNL b - 1",
      "八筋有角照应了。把 5九玉往飞车的另一侧移到 4八。", "5i4h",
      "玉先离开中央。示范后手走 9四步，先手还有时间继续转移玉。", "9c9d"),
    step("lnsg1gsnl/1r3k1b1/2pppp1pp/p5p2/1p7/2PP5/PPB1PPPPP/2R2K3/LNSG1GSNL b - 1",
      "继续把 4八玉移到 3八，飞车留在七筋。", "4h3h",
      "先手的飞车、角、玉已各就位。局面平稳时可以继续围玉。后手若启动八筋或改攻 7七角前的 7六，要重新检查这些格子的保护。"),
    {
      ...step("lnsgkgsnl/1r7/p1pppp1pp/6p2/1p7/2P6/PP+bPPPPPP/2RS5/LN1GKGSNL b b 1",
        "回到开局分岔。这次先转飞车，再出 6八银，角道一直开着。后手已经换角，马落在 7七。选一枚吃回后仍能保护 8六的棋子，让飞车留在 7八。", "6h7g",
        "双方现在各有一枚持角。7七银接替原来的角守 8六，也照应 7七角原先正前方的 7六。示范后手马上推 8六步。", "8e8f"),
      mistake: { usi: "8i7g", explanation: "桂也能吃回这枚马，但它够不到 8六。后手可以推 8六步；若双方用步和飞车依次交换，先手就不能马上吃回到 8六的飞车。" },
    },
    step("lnsgkgsnl/1r7/p1pppp1pp/6p2/9/1pP6/PPSPPPPPP/2R6/LN1GKGSNL b Bb 1",
      "用步或银吃掉 8六步，留另一枚棋子接住可能回吃的飞车。", ["8g8f", "7g8f"],
      "步先吃时，银可以接住飞车；银先吃时，步可以接住。后手也可以保留飞车。角交换后，先弄清原先受角保护的格子由谁接手，再继续围玉。"),
  ]),
  course("opening", "opening-central-rook", "中飞车 · 从五筋步到完成基础部署",
    "你执先手。先伸五筋步、把飞车转到中央，再看何时能交换五筋步。后手若改压角头，就先补守备。", [
    step(InitialPositionSFEN.STANDARD,
      "把 5七步向前推一格，为五筋布阵腾出空间。", "5g5f",
      "5六步先占住中央。示范后手推 8四步，打算从原来飞车所在的八筋进攻。", "8c8d"),
    step("lnsgkgsnl/1r5b1/p1ppppppp/1p7/9/4P4/PPPP1PPPP/1B5R1/LNSGKGSNL b - 1",
      "把 2八飞沿横线移到五筋，放到五筋步后面。", "2h5h",
      "飞车转到 5八是中飞车。四间飞车的先手飞车会转到 6八。后手飞车还在原位 8二，仍是居飞车。示范后手推 5四步。", "5c5d"),
    step("lnsgkgsnl/1r5b1/p1pp1pppp/1p2p4/9/4P4/PPPP1PPPP/1B2R4/LNSGKGSNL b - 1",
      "移动 7七步，给 8八角打开斜线。", "7g7f",
      "7六步让 7七空了出来。示范后手把飞车前的步推到 8五。", "8d8e"),
    step("lnsgkgsnl/1r5b1/p1pp1pppp/4p4/1p7/2P1P4/PP1P1PPPP/1B2R4/LNSGKGSNL b - 1",
      "后手要进 8六。把角移到能照应 8六的格子。", "8h7g",
      "7七角守住 8六。角前的 7六步也要留意，后手若转攻七筋，角自己吃不到正前方的棋子。本课先示范后手把玉移到 4二。", "5a4b"),
    step("lnsg1gsnl/1r3k1b1/p1pp1pppp/4p4/1p7/2P1P4/PPBP1PPPP/4R4/LNSGKGSNL b - 1",
      "把 5九玉移向飞车的右侧，先走到 4八。", "5i4h",
      "玉先离开五筋，后手示范走 1四步。先手可以继续走 3八玉布阵。接下来先看后手角道还关着时，怎样交换五筋步。", "1c1d"),
    step("lnsg1gsnl/1r3k1b1/p1pp1ppp1/4p3p/1p7/2P1P4/PPBP1PPPP/4RK3/LNSG1GSNL b - 1",
      "确认 2二角还被 3三步挡住。把 5六步推到 5五，开始交换。", "5f5e",
      "示范后手用 5四步吃到 5五，五筋步后面的竖线打开了。", "5d5e"),
    step("lnsg1gsnl/1r3k1b1/p1pp1ppp1/8p/1p2p4/2P6/PPBP1PPPP/4RK3/LNSG1GSNL b p 1",
      "用 5八飞沿五筋吃回 5五步。", "5h5e",
      "先手得到一枚持步。此时后手无法马上吃飞。若后手接着推 3四步打开角道，就得重新检查 2二角通往 5五的斜线，必要时把飞车退回。"),
    {
      ...step("lnsgkgsnl/1r5b1/p2p1p1pp/4p1p2/1pp6/2PPP4/PPB2PPPP/3SR4/LN1GKGSNL b - 1",
        "回到刚走完 7七角的分岔。后手改推 7五步并打开角道，先手已走了 6六步和 6八银。现在用银补住角前的 7六。", "6h6g",
        "6七银可以斜走到 7六吃回。示范后手用 7五步吃 7六步。其他局面也可考虑退角，或等对方先改变阵形。", "7e7f"),
      mistake: { usi: "5f5e", explanation: "先推 5五步，后手可吃到 7六威胁 7七角，你还不能马上吃回。即使后手改用 5四步吃到 5五，贸然用飞车回吃，也会被已经打开角道的 2二角吃掉。" },
    },
    step("lnsgkgsnl/1r5b1/p2p1p1pp/4p1p2/1p7/2pPP4/PPBS1PPPP/4R4/LN1GKGSNL b p 1",
      "后手的步到了角前。用准备好的 6七银吃掉 7六步。", "6g7f",
      "银吃回了 7六步，角和飞车都留在原位。7六的直接威胁解除了。若要转攻五筋，仍要先处理后手角对 5五的攻击。"),
  ]),
  course("opening", "opening-double-wing", "相挂 · 互换飞车头步后怎么部署",
    "双方都用居飞车，先伸飞车前的步，再用金保护己方角头。本课走一条较早换步的相挂手顺。实战也可以先观察对方的布阵，再决定何时换步。", [
    step("lnsgk1snl/1r4gb1/p1ppppppp/9/1p5P1/9/PPPPPPP1P/1BG4R1/LNS1KGSNL b - 1",
      "先手 7八金守着 8七，后手 3二金守着 2三。把 2五步推到 2四，开始交换二筋的步。", "2e2d",
      "本课示范后手用 2三步吃到 2四，先得到一枚持步。", "2c2d"),
    step("lnsgk1snl/1r4gb1/p1ppppp1p/7p1/1p7/9/PPPPPPP1P/1BG4R1/LNS1KGSNL b p 1",
      "用 2八飞沿二筋吃回 2四步。", "2h2d",
      "先手也得到一枚持步。示范后手把自己的持步打回 2三，3二金守着新打的 2三步，后手重新护住了角头。", "P*2c"),
    step("lnsgk1snl/1r4gb1/p1ppppppp/7R1/1p7/9/PPPPPPP1P/1BG6/LNS1KGSNL b P 1",
      "把飞车退到 2六或 2八。想一想，哪一格可以用飞车的横线影响 8六？",
      ["2d2f", "2d2h"],
      "退到 2六是浮飞车。第六横行畅通时，能照应 8六；若自己的步走到这条线上挡住飞车，就要重算。退到 2八则空出 2六，方便右银之后沿二筋上行。两种退法都可以，下面看退到 2八的分岔。"),
    step("lnsgk1snl/1r4gb1/p1ppppppp/9/9/1p7/PPPPPPP1P/1BG4R1/LNS1KGSNL b P 1",
      "你这次把飞车退到了 2八。后手选择推 8六步，练习用 8七步吃回。", "8g8f",
      "本课示范后手用飞车回吃到 8六。现在双方都换过飞车前的步，先手角前的 8七暂时空出来了。", "8b8f"),
    {
      ...step("lnsgk1snl/6gb1/p1ppppppp/9/9/1r7/P1PPPPP1P/1BG4R1/LNS1KGSNL b 2Pp 1",
        "在 8七补一枚持步，保留 7八金保护角头。", "P*8g",
        "若后手飞车吃进 8七并升变，7八金可以吃回。示范后手选择把飞车退到 8四。", "8f8d"),
      mistake: { usi: "7h6h", explanation: "此时把金挪去 6八，会空出 8七的守备。后手飞车可以进 8七升变，8八角和其他先手棋子都不能马上吃回。" },
    },
    step("lnsgk1snl/6gb1/p1ppppppp/1r7/9/9/PPPPPPP1P/1BG4R1/LNS1KGSNL b Pp 1",
      "两边都暂时收住飞车后，先把 3九的右银提到 3八，准备从二筋出动。", "3i3h",
      "3八银以后可以经 2七走到 2六，左金仍守着 8七。这里练的是 2八飞配合右银的一种部署。实战出银前，先看对方飞车停在哪一格、角头是否守稳。"),
  ]),
  course("opening", "opening-bishop-exchange", "角换 · 相居飞车入门",
    "双方飞车都留在原来的筋上。先走出角交换，再看看角成为持驹后要防哪些打入点。最后回到开局，处理后手提早推进的八筋步。", [
    {
      ...step("lnsgk1snl/1r4gb1/p1ppppppp/9/1p7/2P4P1/PP1PPPP1P/1BG4R1/LNS1KGSNL b - 1",
        "后手已经走到 8五步。先移动 8八角，让角能照应 8六。", "8h7g",
        "7七角现在守住 8六。本课示范后手走 3四步，打开后手角通往 7七的斜线。", "3c3d"),
      mistake: { usi: "2f2e", explanation: "先走 2五步，后手可推 8六步。若先手用步吃，后手飞车能吃到 8六，留在 8八的角够不到那里。" },
    },
    step("lnsgk1snl/1r4gb1/p1pppp1pp/6p2/1p7/2P4P1/PPBPPPP1P/2G4R1/LNS1KGSNL b - 1",
      "后手打开了角道。把 7九银移到 8八，准备在角被吃后用银吃回。", "7i8h",
      "8八银保护 7七角。示范后手用 2二角吃到 7七并升变，先手的角现在成了后手的持驹。", "2b7g+"),
    step("lnsgk1snl/1r4g2/p1pppp1pp/6p2/1p7/2P4P1/PP+bPPPP1P/1SG4R1/LN2KGSNL b b 1",
      "用 8八银吃回 7七的马，完成角交换。", "8h7g",
      "马被吃后在持驹里还原成角。现在双方各持一枚角，之后都可以从合适的空格打角。先手的 7七银接替原来的角，继续守着 8六。"),
    {
      ...step("lnsgk2nl/1r3sg2/2pppp1pp/p5pR1/1p7/2P6/PPSPPPP1P/2G6/LN2KGSNL b BPb 1",
        "示范局继续交换了二筋的步，后手在 2三打步。沿二筋退飞车，选一个后手打角也无法立即瞄准飞车的格子。", "2d2h",
        "飞车回到 2八。1七、3七的步，1九香和 3九银占住斜线入口。双方都有持角，移动这些棋子前要重新检查空出来的斜线。"),
      mistake: { usi: "2d2g", explanation: "退到 2七会让后手打 4五角，沿 3六瞄准飞车，先手又得处理飞车被攻击的问题。" },
    },
    step("lnsgk1snl/1r4gb1/p1ppppppp/9/9/1pP4P1/PPBPPPP1P/2G4R1/LNS1KGSNL b - 1",
      "回到刚走完 7七角的局面。后手改为直接推 8六步。用步或角吃掉 8六步，同时留下一枚棋子防后手的飞车。", ["8g8f", "7g8f"],
      "用步吃，角可以接住来吃的飞车；用角吃，步也可以接住。后手可以让飞车留在 8二。八筋先交锋时，先看 8六有没有足够的保护。"),
  ]),
  course("middlegame", "middlegame-immediate-threat", "先看眼前的威胁",
    "局面没有王手，下一手仍可能被将死。想象现在轮到对方，先看对方的持驹、玉的退路和长距离棋子的攻击线，再决定是守还是攻。", [
    {
      ...step(diagram({ "9a": "k", "8d": "s", "4e": "b", "2f": "r", "8h": "R", "1i": "K" }, "Gg"),
        "先手玉在 1九。假如换后手走，打在 2九的金有飞车保护，玉还能往哪逃？用持驹金挡住 4五角的斜线，给玉留一条退路。",
        ["G*2g", "G*3f"],
        "2七和 3六都在这条斜线上。挡住角后，后手若打 2九金，玉可以逃到 1八；若改打 1八金，玉可以吃掉这枚金。"),
      mistake: { usi: "8h8d", explanation: "飞车吃到 8四银，但也离开了能吃 1八的那一横行。后手打 1八金就是将死，4五角护着金，玉无法吃回。" },
    },
    step(diagram({ "9a": "k", "7b": "r", "5e": "b", "4e": "B", "4f": "p", "3g": "P", "3h": "G", "2h": "K" }),
      "换一幅局部图。先看 5五角通向先手玉的斜线，再看后手的持驹。若暂无一手将死的威胁，找一手能吃飞车且不会被立即吃回的走法。",
      ["4e7b", "4e7b+"],
      "4六、3七的两枚步隔住了后手的角。即使后手先推开自己的 4六步，3七步还在。先手角沿 5四、6三吃飞车，可升变也可不升变，后手都无法马上吃回。"),
  ]),
  course("middlegame", "middlegame-attack-defense-speed", "攻防速度",
    "先数双方离将死还有几手。下一手就能将死的威胁，在将棋里叫「詰めろ」。其中无法靠防守化解的叫必至。即使下出必至，也要等自己再得到一手。", [
    step(diagram({ "9a": "k", "4e": "b", "3g": "G", "3h": "+r", "4i": "G", "1i": "K" }),
      "后手如果得到手番，就能走 1八龙将死。你没有能先逼后手应答的王手，先选一枚金吃掉 3八龙，化解下一手的威胁。",
      ["3g3h", "4i3h"],
      "3七金和 4九金都能吃龙。龙离开后，即使后手改走 1八角成，玉也有解法。对手下一手就能将死时，慢慢准备进攻会来不及。"),
    {
      ...step(diagram({ "9a": "k", "8c": "S", "8d": "R", "4e": "b", "3g": "s", "3h": "+r", "3i": "g", "1i": "K" }, "2G"),
        "换一幅局部图。后手仍威胁 1八龙将死。先看看 9一的后手玉，找一手能直接将死的走法。",
        ["G*9b", "G*8b", "8c8b+"],
        "9二打金、8二打金和 8二银成都是将死。8二银不成也会逼对方应手，但后手还能走 9二玉。实战先区分能立即结束对局的将死和仍要继续计算的王手。"),
      mistake: { usi: "G*9c", explanation: "9三打金可以布成必至。后手若试图防守，下回合仍会被将死；但这手没有王手，后手已经可以用 1八龙先将死你。" },
    },
  ]),
  course("middlegame", "middlegame-bishop-double-attack", "打入之后有没有后续 · 角的双攻",
    "找到两条斜线的交点，再算对方应手。第一幅图练用王手牵制对方，第二幅图比较两个都能瞄准目标的打角点。", [
    step(diagram({ "4b": "k", "8b": "r", "4c": "p", "1i": "K" }, "Bp"),
      "用持角同时王手 4二玉、瞄准 8二飞。后手手里有步，也可能用它挡住王手。", "B*6d",
      "6四角的一条斜线王手，另一条瞄着飞车。后手可以移玉，也可以像本课示范这样在 5三打步挡住王手，两种应对都救不了飞车。", "P*5c"),
    step(diagram({ "4b": "k", "8b": "r", "5c": "p", "4c": "p", "6d": "B", "1i": "K" }),
      "5三步挡住了王手。沿另一条斜线，用角吃掉 8二飞。", ["6d8b", "6d8b+"],
      "7三空着，角可以到 8二吃飞。升变和不升变都能把飞车拿到手，后手也无法立即吃回这枚角。"),
    {
      ...step(diagram({ "9a": "k", "5d": "g", "2e": "r", "3e": "p", "4d": "p", "2h": "p", "9i": "K" }, "B"),
        "换一幅图。找一个打角点，同时威胁 2五飞和 5四金。落子前先看后手能不能吃掉角。", "B*4c",
        "4三角落下时没有王手。后手若走金，可以用角吃飞。本课示范后手把飞车退到 2六，现在看另一条斜线。", "2e2f"),
      mistake: { usi: "B*3f", explanation: "3六角确实瞄着飞车和金，但后手的 3五步可以立刻走到 3六吃角。要先确认打角点能站住，再算能吃哪一枚。" },
    },
    step(diagram({ "9a": "k", "4c": "B", "5d": "g", "2f": "r", "3e": "p", "4d": "p", "2h": "p", "9i": "K" }),
      "飞车已经撤开。用角吃掉还留在 5四的金。", ["4c5d", "4c5d+"],
      "后手来不及同时救两枚棋子。现在吃金，升变或不升变都能保住角。实战打入前，先算对方能否吃角、挡线或反王手。"),
  ]),
  course("endgame", "endgame-approach-hisshi", "终盘 · 寄せ与必至",
    "寄せ是在终盘缩小对方玉的活动范围，给将死做准备。练一手先封逃路的必至，再看自己的玉有危险时为什么要先停手。", [
    {
      ...step(diagram({ "2a": "k", "4b": "G", "5c": "s", "5d": "P", "3d": "p", "9i": "K" }, "GR"),
        "后手玉还能走到 2二。用持飞封住第二横行，同时保留 4二金保护打飞的落点。这一步先不王手。", "R*3b",
        "3二飞封住 2二，并保护下一手打金的落点。后手无论移动玉、银或步，都挡不住下一手 2二打金，这就是必至。本课示范后手用银吃 4二金。", "5c4b"),
      mistake: { usi: "4b3a", explanation: "3一金虽然王手，后手玉却能走到 2二。接着在 3二打飞再王手，玉还可以逃到 1三。先把 2二的路封住。" },
    },
    step(diagram({ "2a": "k", "4b": "s", "3b": "R", "5d": "P", "3d": "p", "9i": "K" }, "Gg"),
      "后手用银吃了 4二金，但 3二飞仍在。用持金在飞车保护下贴近后手玉，一手将死。", "G*2b",
      "2二金王手，从 3二来的飞车保护打金点。后手吃不了金，也没有去处。先封住逃路，再用王手结束对局。"),
    {
      ...step(diagram({ "2a": "k", "4b": "G", "5c": "s", "5d": "P", "3d": "p", "6e": "b", "7h": "r",
        "9i": "K", "6i": "G" }, "GR"),
        "换一幅图。对方玉的形状相同，但你的 9九玉附近多了后手的飞和角。用金吃掉威胁下一手将死的飞车。", "6i7h",
        "6九金吃掉 7八飞后，后手角若到 9八升变，先手玉可以吃回。自己的玉面临立即将死时，先化解危机，再考虑围攻对方。"),
      mistake: { usi: "R*3b", explanation: "3二打飞没有王手，后手可以用 7八飞到 9八升变将死。6五角护着 9八，龙也守住 8九，先手玉已经没有退路。" },
    },
  ]),
  course("castle", "opening-boat", "舟围入门",
    "先执居飞车对后手三间飞车，三步搭好舟围。最后换执后手，亲自试一手从玉头附近打进来的攻法。", [
    step("lns1kgsnl/4g1rb1/ppppp2pp/5pp2/9/2P1P2P1/PP1P1PP1P/1B3S1R1/LNSGKG1NL b - 1",
      "后手飞车已移到 3二。你把 5九的玉移到 6八，飞车留在 2八。", "5i6h",
      "先把玉向远离双方飞车的一侧转移。例图中，后手也走 6二玉。", "5a6b"),
    step("lns2gsnl/3kg1rb1/ppppp2pp/5pp2/9/2P1P2P1/PP1P1PP1P/1B1K1S1R1/LNSG1G1NL b - 1",
      "把玉从 6八再移到 7八，靠近左侧的守备子。", "6h7h",
      "7八的玉靠着 8八角，6九金也守着玉所在的格子。例图中，后手继续走 7二玉。", "6b7b"),
    {
      ...step("lns2gsnl/2k1g1rb1/ppppp2pp/5pp2/9/2P1P2P1/PP1P1PP1P/1BK2S1R1/LNSG1G1NL b - 1",
        "两枚金都能走到 5八。选一枚补住中央一侧，同时留下直接保护 7八玉的金。", "4i5h",
        "4九金上到 5八，6九金留守，舟围就成形了。5八金照应 6八，布阵用手少，便于及早发动急战。"),
      mistake: { usi: "6i5h", explanation: "6九金也能走到 5八，但 7八就少了一枚直接保护玉的金。试着保留左金，用 4九的右金补中央。" },
    },
    step("9/1k7/9/9/3b5/1r5P1/1P7/1BK1GS1R1/2SG5 w - 1",
      "换执后手。这个局部例图里，8六的飞车已瞄准 8七步。吃掉这枚步，再用升变直接王手。", "8f8g+",
      "飞车在 8七成龙，斜着王手 7八玉；6五角护着龙，玉无法吃回。舟围要留意玉头附近的正面进攻，尤其是对手用两枚棋子集中压向 8七时。"),
  ]),
];
