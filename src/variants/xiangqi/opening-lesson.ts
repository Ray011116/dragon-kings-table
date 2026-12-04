import { formatIccs } from "./record";
import { isLegal, type Move, type XiangqiGame } from "./rules";

interface OpeningStep {
  iccs: string;
  task: string;
  why: string;
  alternatives?: Readonly<Record<string, string>>;
}

export const openingLesson: readonly OpeningStep[] = [
  {
    iccs: "h2e2",
    task: "红方先用右炮占据中路。",
    why: "中炮借己方中兵作炮架，向黑方中卒施压。",
    alternatives: {
      b2e2: "左炮平中也能形成中炮，会为左翼出车腾出炮位。本课由右炮平中，随后演示右车走二路。",
      h2g2: "这步是平炮到三路，先调整侧翼。要走出当头炮，请把右炮平到中路。",
    },
  },
  {
    iccs: "h9g7",
    task: "黑方让八路马向内跳，保护中卒。",
    why: "这匹正马已经能护住中卒，也给同侧的车留出底线横出的格子。",
    alternatives: {
      b9c7: "另一侧正马也能护中卒。本课先跳八路马，让九路车随后平到八路。",
      h9i7: "边马可以落子，但够不到中卒。本课先让八路马向内跳。",
    },
  },
  {
    iccs: "h0g2",
    task: "红方让右马向内跳，为右车让出二路底线。",
    why: "正马腾出了车位，也能从内侧护住己方中兵。",
    alternatives: {
      h0i2: "边马同样让出了车位，正马还可以护中兵。本课练内侧的马位。",
    },
  },
  {
    iccs: "i9h9",
    task: "黑方把九路角车平到八路，准备从炮后出动。",
    why: "黑车先离开角落。八路仍有己方炮挡在前面，等炮调整后车就能沿线前进。",
    alternatives: {
      b9c7: "此时跳另一匹正马也能构成屏风马。本课先让黑车入八路，下一轮再补第二匹马。",
    },
  },
  {
    iccs: "i0h0",
    task: "红方让右车接管炮马让出的二路线。",
    why: "车从角落进到开阔的二路，沿线瞄住黑炮，黑车在炮后保护它。",
    alternatives: {
      g3g4: "挺三兵是合法的，可以为右马争取活动空间。此时右车还在角落，本课先利用炮马让出的二路线。",
    },
  },
  {
    iccs: "b9c7",
    task: "黑方把另一匹马也跳向内侧，摆成屏风马。",
    why: "两匹正马从两侧护着中卒。第二匹马也为一路角车横出留出了空间。",
  },
];

export function playOpeningStep(game: XiangqiGame, move: Move): { legal: boolean; text: string } {
  const step = openingLesson[game.history.length];
  if (!step) return { legal: false, text: "本课已完成，可重新练习。" };
  if (!isLegal(game.position, ...move)) return { legal: false, text: "此步不合法，请用当前一方的棋子选择标记的落点。" };
  const iccs = formatIccs(move);
  if (iccs !== step.iccs) return { legal: true, text: step.alternatives?.[iccs] ?? "这步合法。" + step.task };
  if (!game.play(...move)) return { legal: false, text: "当前局面无法继续行棋。" };
  return { legal: true, text: game.history.at(-1)!.text + "。" + step.why };
}
