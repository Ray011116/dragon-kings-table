import { applyAction, black, createGame, libertiesAt, white, type Color, type Game } from "./rules";

function position(blackPoints: number[], whitePoints: number[], player: Color = black) {
  const game = createGame(9);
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

export type LessonMove = { type: "play"; point: number } | { type: "pass" };

interface GuidedStep {
  move: LessonMove;
  prompt: string;
  feedback: string;
  expect?: "ko" | "capture" | "review";
}

interface GuidedLesson {
  title: string;
  explanation: string;
  setup(): Game;
  steps: readonly GuidedStep[];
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

export const lessons = [...pointLessons, koLesson, passLesson] as const;
export type Lesson = typeof lessons[number];

export function answerLesson(lesson: typeof pointLessons[number], game: Game, point: number) {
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
  }
}

export function answerGuidedLesson(lesson: GuidedLesson, game: Game, index: number, move: LessonMove) {
  const step = lesson.steps[index]!;
  if (step.move.type !== move.type ||
      (step.move.type === "play" && move.type === "play" && step.move.point !== move.point)) {
    return { correct: false, board: game, feedback: step.prompt };
  }
  const next = structuredClone(game);
  const error = applyAction(next, move);
  const expected = step.expect === "ko" ? !!error?.includes("违反劫规则") :
    !error && (step.expect !== "capture" || next.captured[game.turn] > game.captured[game.turn]) &&
    (step.expect !== "review" || next.phase === "review");
  return {
    correct: expected,
    board: expected && !error ? next : game,
    feedback: expected ? step.feedback : error ?? step.prompt,
  };
}
