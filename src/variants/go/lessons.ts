import { applyAction, black, createGame, libertiesAt, sameChain, score, white, type Color, type Game, type Size } from "./rules";
import { coordinateOf } from "./review-analysis";

function position(blackPoints: number[], whitePoints: number[], player: Color = black, size: Size = 9) {
  const game = createGame(size);
  for (let index = 0; index < Math.max(blackPoints.length, whitePoints.length); index++) {
    for (const point of [blackPoints[index], whitePoints[index]]) {
      const error = applyAction(game, point === undefined ? { type: "pass" } : { type: "play", point });
      if (error) throw new Error(error);
    }
  }
  if (player === white) {
    const error = applyAction(game, { type: "pass" });
    if (error) throw new Error(error);
  }
  return game;
}

const pointLessons = [
  {
    title: "找最后一口气",
    explanation: "紧贴棋子的上下左右空点叫做气。斜角的空点不算。",
    prompt: "点出中央白子的最后一口气。",
    success: "找到了。这口气被黑棋占住后，白子就会被提走。",
    retry: "从白子的上下左右找一个紧邻的空点。",
    setup: () => position([31, 39, 41], [40]),
    objective: "liberty",
  },
  {
    title: "提掉整串棋",
    explanation: "相邻的同色棋子连成一串，共用气。整串无气时会一起被提走。",
    prompt: "你执黑。下一手，提掉中间的两颗白子。",
    success: "两颗白子共用最后一口气，黑棋一落下就把整串提走了。",
    retry: "两颗白子还在。找这串白棋上下左右共用的最后一个空点。",
    setup: () => position([31, 32, 39, 42, 49], [40, 41]),
    objective: "capture",
  },
  {
    title: "做出两个真眼",
    explanation: "同一串棋有两个彼此分隔的真眼时，对手不能只填一个眼就提掉它。",
    prompt: "你执黑。在黑棋围住的三个空点中下一手，留下两个分开的真眼。",
    success: "同一串黑棋有了两个真眼。白方落进任一眼都无法提黑棋，且会自杀。",
    retry: "试着把三个相连的空点隔开，让左右各留下一个眼。",
    setup: () => position([20, 21, 22, 23, 24, 29, 33, 38, 39, 40, 41, 42], []),
    objective: "eyes",
  },
  {
    title: "识破角上的假眼",
    explanation: "看起来被同色棋包住的空点也可能是假眼。围着它的棋如果可以被提，眼就保不住。",
    prompt: "你执白。试着落在左上角看似黑眼的空点。",
    success: "白棋提掉了上边的黑子，获得一口气，证明左上角是假眼。",
    retry: "看看左上角旁边哪颗黑子只剩一口气，再到角上试试。",
    setup: () => position([1, 9], [2, 10], white),
    objective: "false-eye",
  },
] as const;

export type LessonMove = { type: "play" | "mark"; point: number } | { type: "pass" } | { type: "confirm"; color: Color };

interface GuidedStep {
  move: LessonMove;
  alternatives?: readonly number[];
  prompt: string;
  feedback: string;
  expect?: "ko" | "capture" | "review";
  demonstrate?: boolean;
  retry?: string;
  verify?: (game: Game) => boolean;
}

interface GuidedLesson {
  title: string;
  explanation: string;
  setup(): Game;
  steps: readonly GuidedStep[];
  scoring?: true;
}

function koPosition() {
  const game = position([19, 11, 21, 62, 0], [20, 28, 30, 38, 53]);
  const error = applyAction(game, { type: "play", point: 29 });
  if (error) throw new Error(error);
  return game;
}

const koLesson = {
  title: "打劫与回提",
  explanation: "本桌采用情境超级劫。落子后，盘面和下一手方若与本局任何历史局面相同，这一手就不能下。",
  setup: koPosition,
  steps: [
    {
      move: { type: "play", point: 20 },
      prompt: "黑棋刚打劫。你执白，先试着在 C7 立即回提。",
      feedback: "立即回提被禁止。盘面会回到黑棋提劫前，且仍轮到黑方。",
      expect: "ko",
    },
    {
      move: { type: "play", point: 61 },
      prompt: "白方在 H3 找劫材，让右下角 J3 的黑子只剩一口气。",
      feedback: "白棋在别处制造了威胁，轮到黑方。",
    },
    {
      move: { type: "play", point: 71 },
      prompt: "换你代黑方应劫。在 J2 接住右边的黑棋。",
      feedback: "黑棋应劫，右下角的盘面已改变。",
    },
    {
      move: { type: "play", point: 20 },
      prompt: "轮到白方。现在再试 C7 回提。",
      feedback: "回提成功。这条变化的盘面和下一手方组合未在历史中出现，白棋提掉了 C6 的黑子。",
      expect: "capture",
    },
  ],
} as const satisfies GuidedLesson;

const passLesson = {
  title: "停着与死子确认",
  explanation: "连续两手停着会暂停落子，进入死子确认。若中间有人落子，就重新计算连续停着次数。",
  setup: () => position([40], [30]),
  steps: [
    {
      move: { type: "pass" },
      prompt: "轮到黑方。点击棋盘下的「停着」。",
      feedback: "黑方停着，棋子保持原样。现在轮到白方。",
    },
    {
      move: { type: "pass" },
      prompt: "轮到白方。再点击一次「停着」。",
      feedback: "双方连续停着，已进入死子确认。实战中可标记死子，双方确认后数子，有争议可以恢复对弈。",
      expect: "review",
    },
  ],
} as const satisfies GuidedLesson;

const tacticalLessons = [
  {
    title: "连接斜邻的棋子",
    explanation: "斜着相邻的同色棋子仍是两串。接上能同时碰到它们的空点，就能合为一串。",
    prompt: "你执黑。下一手，把 D6 和 E5 两颗黑子接成一串。",
    success: "接上了。两颗黑子现在共用气。斜邻的另一侧也能接上。",
    retry: "这手没把两颗黑子接起来。找一个上下左右同时紧邻两颗黑子的空点。",
    setup: () => position([30, 40], [20, 50]),
    objective: "connect",
  },
  {
    title: "切断斜邻的棋子",
    explanation: "对手的两颗斜邻棋子若还能一手接上，就可以共用气。占住最后一个连接点，它们就得分开照顾。",
    prompt: "你执黑。D5 已被黑棋占住，再下一手，让 D6 和 E5 的白子无法一手接上。",
    success: "切断了。两个连接点都在黑棋手里，两颗白子现在仍是两串。",
    retry: "白棋还可以一手接上。找出两颗白子共用的那个空点。",
    setup: () => position([39], [30, 40]),
    objective: "cut",
  },
  {
    title: "边上做活",
    explanation: "两个分开的眼可以是一大一小。对手若进两点眼，可以填另一点把它提掉。",
    prompt: "你执黑。上边一串黑棋只剩 B9 到 E9 四口气。下一手把眼位隔成两块，让黑棋做活。",
    success: "黑棋做活了。白棋进单点眼会自杀，进两点眼则会被黑棋在另一个空点提掉。",
    retry: "黑棋还没有两个分开的眼。试着把四个相连的空点从中间隔开。",
    setup: () => position([9, 10, 11, 12, 13, 14, 0, 5], [18, 19, 20, 21, 22, 23, 24, 15, 6]),
    objective: "corner-life",
  },
  {
    title: "提掉角上的一眼棋",
    explanation: "三颗黑子虽然连成一串并围住角上一眼，但这一眼也是它们唯一的气。",
    prompt: "你执白。下一手，提掉左上角连在一起的三颗黑子。",
    success: "整串被提掉了。白棋进眼时先提去无气黑子，提子后白棋自己有气。",
    retry: "这串黑棋仍在。找出三颗棋子共用的最后一口气，再试一次。",
    setup: () => position([1, 9, 10], [2, 11, 18, 19], white),
    objective: "corner-capture",
  },
] as const;

const ladderTarget = 39; // D5
const ladderBreaker = 70; // H2
const ladderChase = [48, 40, 41, 49, 58, 50, 51, 59, 68, 60, 61, 69, 78, 70, 71, 79, 80] as const;

function ladderSteps(withBreaker: boolean): GuidedStep[] {
  const chase = withBreaker ? ladderChase.slice(0, 12) : ladderChase;
  return chase.map((point, index) => {
    const move = { type: "play", point } as const;
    if (index === chase.length - 1) {
      return withBreaker ? {
        move,
        prompt: "你执白，往哪一格长能接上 H2 的引征子？",
        feedback: "接上了。白棋整串有三口气，黑棋再填一口也打吃不了。遇到引征子，先读完路线再决定是否开征。",
        retry: "这串白棋只剩一口气。找能同时接到白棋和 H2 的那个空点。",
        verify: game => sameChain(game, ladderTarget, ladderBreaker) && libertiesAt(game, ladderTarget).size === 3,
      } : {
        move,
        prompt: "白棋被赶到了右下角。你执黑，填掉最后一口气。",
        feedback: "整串白棋被提掉。黑棋一路交替封住两侧，白棋每次只能沿斜线跑，角上终于没有退路。",
        retry: "沿白棋看向右下角，找贴着这串白棋的最后一个空点。",
        expect: "capture",
        verify: game => game.board[ladderTarget] === 0,
      };
    }
    const attacking = index % 2 === 0;
    const liberties = attacking || index === chase.length - 2 ? 1 : 2;
    const feedback = attacking ? "黑棋打吃，白棋只剩一口气。" :
      liberties === 1 ? "白棋挤到角上，仍只有一口气。" : "白棋长了一手，又有两口气。";
    const verify = (game: Game) => libertiesAt(game, ladderTarget).size === liberties;
    if (index === 0) {
      return {
        move, feedback, verify,
        prompt: withBreaker ? "先照上一题，让 D5 的白棋往右逃。你执黑，下一手打吃。" :
          "你执黑。打吃 D5 的白棋，逼它往右逃。",
        retry: "D5 白子只有右边和下边两口气。想往右赶，就先堵住下边。",
      };
    }
    if (index === 2 && !withBreaker) {
      return {
        move, feedback, verify,
        prompt: "白棋逃到 E5。轮到你执黑，再打吃，逼它往下逃。",
        retry: "白棋现在有右边和下边两口气。想往下赶，就先堵住右边。",
      };
    }
    return {
      move, feedback, verify, demonstrate: true,
      prompt: `点「看下一手」，观看${attacking ? "黑棋打吃" : "白棋逃征"}（${coordinateOf(point, 9)}）。`,
    };
  });
}

const ladderLessons = [
  {
    title: "征子 · 沿斜线追到角上",
    explanation: "征子靠连续打吃。白棋每次长出两口气，黑棋就封住一边，使白棋只能沿折线跑向棋盘边。",
    setup: () => position([38, 30, 31], [ladderTarget]),
    steps: ladderSteps(false),
  },
  {
    title: "引征 · 接到远处的白子",
    explanation: "开征前要顺着折线往远处看。和上一题相比，右下 H2 多了一颗白子。看看相同的追法走到那里会怎样。",
    setup: () => position([38, 30, 31], [ladderTarget, ladderBreaker]),
    steps: ladderSteps(true),
  },
] as const satisfies readonly GuidedLesson[];

const scoringLesson = {
  title: "终局数子 · 标死子与算贴目",
  explanation: "本桌用中国数子。先移去标记的死子，再数盘上活子和各自围住的空点，公点均分，提过的棋子不另加分。黑方贴给白方 3¾ 子。",
  scoring: true,
  setup() {
    const game = position([12, 11, 10, 9, 3], [70, 71, 79, 1, 2]);
    for (let i = 0; i < 2; i++) {
      const error = applyAction(game, { type: "pass" });
      if (error) throw new Error(error);
    }
    return game;
  },
  steps: [
    {
      move: { type: "mark", point: 1 },
      prompt: "黑白已连续停着。左上两颗白子只剩 A9 一口气，黑棋下一手就能提掉。点其中一颗来标记整串死子。",
      feedback: "整串都已标记。数子时这两颗白子视为空点，左上角的三个空点归黑。",
      retry: "请点左上 B9 或 C9 的白子。保留包围它们的黑子和右下角白子。",
      verify: game => game.dead.size === 2 && game.dead.has(1) && game.dead.has(2),
    },
    {
      move: { type: "confirm", color: black },
      prompt: "检查数子预览，然后代一方确认死子。",
      feedback: "一方已确认。还要另一方同意才会结算。实战中若改动标记，原有确认会清空。",
      verify: game => game.phase === "review" && game.confirmed.size === 1,
    },
    {
      move: { type: "confirm", color: white },
      prompt: "代另一方确认死子，查看正式结果。",
      feedback: "数子完成。对照表格，看看贴目怎样改变胜负。",
      verify: game => game.phase === "scored",
    },
  ],
} as const satisfies GuidedLesson;

const endgameLessons = [
  {
    title: "先手官子 · 看清应手",
    explanation: "收官时，一手棋如果既收住边界，又留下对方在局部需要应对的后续，就有机会保留先手。先看对方不应会怎样。",
    setup: () => position([63, 64, 65, 66, 67], [68, 59, 60, 76]),
    steps: [
      {
        move: { type: "play", point: 75 }, // D1
        prompt: "点「看下一手」。黑方在 D1 收住左下边界，并打吃 E1 的白子。",
        feedback: "黑方围住了 A1 到 C1。E1 白子只剩一口气。例如白方改下右上的 J9，黑方下一手就能提掉它。",
        demonstrate: true,
        verify: game => libertiesAt(game, 76).size === 1 && libertiesAt(game, 76).has(77) &&
          score(game).owner.slice(72, 75).every(owner => owner === black),
      },
      {
        move: { type: "play", point: 77 }, // F1
        prompt: "你执白。题目目标是保住 E1 的白子。下一手应在哪里？",
        feedback: "F1 把 E1 接到 F2 的白棋上，化解了打吃。轮回黑方，黑方可以先去收别处。实战中是否应手，要看这处损失与别处机会的大小。",
        retry: "E1 白子仍有被提的危险。找它最后一口气，看能否接到旁边的白棋。",
        verify: game => sameChain(game, 76, 68) && libertiesAt(game, 76).size > 1 && game.turn === black,
      },
    ],
  },
  {
    title: "后手官子 · 收住边界",
    explanation: "收住自己的边界后，如果对方可以放心去别处先收，这一着在这段交换里就是后手。后手也能拿到实地。",
    setup: () => position([9, 10, 11, 12, 67, 76], [13, 4, 68, 69, 70, 71]),
    steps: [
      {
        move: { type: "play", point: 3 }, // D9
        prompt: "你执黑。用一手把左上 A9 到 C9 三个空点收进黑方边界。",
        feedback: "D9 封住了边界。E9 白子已经接到 E8，仍有多口气，白方可以先去右下。",
        retry: "找上边黑方空地和对面白棋之间的缺口。收束后，A9 到 C9 都应留空归黑。",
        verify: game => game.board.slice(0, 3).every(cell => cell === 0) &&
          score(game).owner.slice(0, 3).every(owner => owner === black) && sameChain(game, 4, 13) &&
          libertiesAt(game, 4).size > 1,
      },
      {
        move: { type: "play", point: 77 }, // F1
        prompt: "换你执白。左上白棋没有被打吃。去右下收住己方边界，把 G1 到 J1 的三个空点留给白方。",
        feedback: "白方直接在 F1 收住右下，左上白棋也依然安好。在这个局部，黑方先收到了实地，白方则先收了下一处。",
        retry: "沿右下白棋围出的空地往左找，封住上方白棋与下边之间的缺口。",
        verify: game => game.board.slice(78).every(cell => cell === 0) &&
          score(game).owner.slice(78).every(owner => owner === white) && libertiesAt(game, 4).size > 1,
      },
    ],
  },
] as const satisfies readonly GuidedLesson[];

const openingCornerPoints = [false, true].flatMap(mirrorX => [false, true].flatMap(mirrorY =>
  ([[3, 3], [2, 3], [3, 2]] as const).map(([x, y]) =>
    (mirrorY ? 18 - y : y) * 19 + (mirrorX ? 18 - x : x))));

const openingLessons = [
  {
    title: "十九路布局 · 先占空角",
    explanation: "角有两条棋盘边，边有一条，中腹没有。空盘上，角较容易围出实地。星位（四四）兼顾向两边展开，小目（三四）偏向一边，便于沿该边守角。",
    setup: () => createGame(19),
    steps: [
      {
        move: { type: "play", point: 60 }, // D16
        alternatives: openingCornerPoints,
        prompt: "你执黑。目标是先占一个空角。在任一角选星位或小目。边线算第一线。",
        feedback: "占到空角了。四个角都可先占。星位和小目都符合这题目标，后续展开方向各有侧重。",
        retry: "这题先占角。找离相邻两条边分别四线、四线，或三线、四线的交叉点。",
      },
    ],
  },
  {
    title: "十九路布局 · 挂角与守角",
    explanation: "挂角是靠近对手的角，限制对方从容发展。守角是补强己方已占的角。先看全盘，再决定哪边更值得走。",
    setup: () => position([319], [60], black, 19), // 黑 Q3，白 D16
    steps: [
      {
        move: { type: "play", point: 43 }, // F17
        alternatives: [97], // C14
        prompt: "你执黑。目标是主动挂左上白方 D16 的星位。沿上边或左边，找一处三线小飞挂角。",
        feedback: "黑方在白角外低挂。这个局面里，沿上边和沿左边的小飞低挂都符合目标。",
        retry: "挂的是白角。以 D16 为起点，朝一条边走一格、沿那条边走两格，落在三线上。",
      },
      {
        move: { type: "play", point: 72 }, // Q16
        prompt: "点「看下一手」。白方暂不应挂角，先占右上空角。",
        feedback: "白方占了右上星位。现在仍可按自己的布局计划补强右下。",
        demonstrate: true,
      },
      {
        move: { type: "play", point: 282 }, // R5
        prompt: "你执黑。现在要补强自己的右下 Q3 小目。沿右边找小飞守角的位置。",
        feedback: "R5 与 Q3 形成小飞守角。刚才挂的是对手左上，这一手补的是自己的右下。",
        retry: "从右下 Q3 向右走一格、向上走两格，这就是小飞。",
      },
    ],
  },
] as const satisfies readonly GuidedLesson[];

export const lessons = [...pointLessons, koLesson, passLesson, ...tacticalLessons, ...ladderLessons,
  scoringLesson, ...endgameLessons, ...openingLessons] as const;
export type Lesson = typeof lessons[number];
type PointLesson = typeof pointLessons[number] | typeof tacticalLessons[number];

function canConnectInOne(game: Game, first: number, second: number): boolean {
  const otherLiberties = libertiesAt(game, second);
  return [...libertiesAt(game, first)].some(point => {
    if (!otherLiberties.has(point)) return false;
    const next = structuredClone(game);
    return !applyAction(next, { type: "play", point }) && sameChain(next, first, second);
  });
}

function protectedEye(game: Game, eye: readonly number[]): boolean {
  return eye.length > 0 && eye.every(point => {
    const attack = structuredClone(game);
    const error = applyAction(attack, { type: "play", point });
    if (error) return error.includes("禁止自杀");
    return eye.some(reply => {
      if (reply === point) return false;
      const defense = structuredClone(attack);
      return !applyAction(defense, { type: "play", point: reply }) && defense.board[point] === 0 &&
        sameChain(defense, 0, 5);
    });
  });
}

export function answerLesson(lesson: PointLesson, game: Game, point: number) {
  function answer(correct: boolean, board = game, feedback: string = correct ? lesson.success : lesson.retry) {
    return { correct, board: correct ? board : game, feedback };
  }
  if (lesson.objective === "liberty") return answer(libertiesAt(game, 40).has(point));
  const next = structuredClone(game);
  const error = applyAction(next, { type: "play", point });
  if (error) return answer(false, game, error);
  switch (lesson.objective) {
    case "capture":
      return answer(next.board[40] === 0 && next.board[41] === 0 &&
        next.captured[black] >= game.captured[black] + 2, next);
    case "eyes": {
      const liberties = libertiesAt(next, point);
      return answer([30, 32].every(eye => liberties.has(eye) &&
        applyAction(structuredClone(next), { type: "play", point: eye })?.includes("禁止自杀")), next);
    }
    case "false-eye":
      return answer(point === 0 && next.board[1] === 0 && next.captured[white] > game.captured[white], next);
    case "connect":
      return answer(sameChain(next, 30, 40), next);
    case "cut":
      return answer(next.board[30] === white && next.board[40] === white && libertiesAt(next, point).size >= 2 &&
        !sameChain(next, 30, 40) && !canConnectInOne(next, 30, 40), next);
    case "corner-life": {
      const spaces = [1, 2, 3, 4];
      return answer(spaces.includes(point) && sameChain(next, 0, 5) &&
        protectedEye(next, spaces.filter(eye => eye < point)) &&
        protectedEye(next, spaces.filter(eye => eye > point)), next);
    }
    case "corner-capture":
      return answer([1, 9, 10].every(stone => next.board[stone] === 0) &&
        next.captured[white] === game.captured[white] + 3, next);
  }
}

export function answerGuidedLesson(lesson: GuidedLesson, game: Game, index: number, move: LessonMove) {
  const step = lesson.steps[index]!;
  if (step.move.type !== move.type ||
      (step.move.type === "play" && move.type === "play" && step.move.point !== move.point &&
        !step.alternatives?.includes(move.point))) {
    return { correct: false, board: game, feedback: step.retry ?? step.prompt };
  }
  const next = structuredClone(game);
  const error = applyAction(next, move);
  const expected = step.expect === "ko" ? !!error?.includes("违反劫规则") :
    !error && (step.expect !== "capture" || next.captured[game.turn] > game.captured[game.turn]) &&
    (step.expect !== "review" || next.phase === "review") && (step.verify?.(next) ?? true);
  return {
    correct: expected,
    board: expected && !error ? next : game,
    feedback: expected ? step.feedback : error ?? step.retry ?? step.prompt,
  };
}
