import { discardPracticeHtml, practiceDiscards, type DiscardPuzzle } from './practice';

// Original closed hands, clockwise rivers from East, and one visible indicator.
// Pool order defines the local-date rotation. No wall or opponents' hands are stored.
const puzzles: readonly DiscardPuzzle[] = [
  {
    ownHand:'m123456p789s23z11p1',
    indicator:'p7',
    rivers:[['z7'],['m9'],['s1'],['s4']],
  },
  {
    ownHand:'m12378p456s12378z7',
    indicator:'s9',
    rivers:[['p1'],['z2'],['m1'],['p9']],
  },
  {
    ownHand:'m112233p4488s66z12',
    indicator:'p3',
    rivers:[['z3','m2'],['z4','m6'],['s5','p6'],['s1','p7']],
  },
  {
    ownHand:'m23456p2234s4578z2',
    indicator:'p2',
    rivers:[['s3','s6'],['p1','s6'],['z3','s9'],['m9','s6']],
  },
  {
    ownHand:'m1248p234569s345m6',
    indicator:'z4',
    rivers:[['s9'],['m7'],['p9'],['z1']],
  },
  {
    ownHand:'m33456p33456s337s7',
    indicator:'z6',
    rivers:[['s7','z7'],['m9','p1'],['p3','z1'],['s9','z5']],
  },
];

const firstDay = Date.UTC(2026, 11, 4);
const dayMs = 86_400_000;

export function dailyDiscardPuzzle(date = new Date()) {
  const year = date.getFullYear(), month = date.getMonth(), day = date.getDate();
  // Compare local calendar dates as UTC midnights to avoid DST-length days.
  const calendarDay = new Date(0);
  calendarDay.setUTCFullYear(year, month, day);
  const elapsed = (calendarDay.getTime() - firstDay) / dayMs;
  if (!Number.isFinite(elapsed)) throw new RangeError('无效的每日题日期');
  const index = ((elapsed % puzzles.length) + puzzles.length) % puzzles.length;
  const dateLabel = [String(year).padStart(4, '0'), String(month + 1).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
  return {puzzle:puzzles[index]!, dateLabel};
}

// Create once on entry so retrying or answering around midnight keeps the same puzzle.
// Compatible with the table's existing count/prefix/choices/render training route.
export function createDailyPractice(date = new Date()) {
  const {puzzle, dateLabel} = dailyDiscardPuzzle(date);
  return {
    count:1,
    prefix:'tile:',
    choices:() => practiceDiscards(puzzle),
    render:(_index: number, discard?: string) => discardPracticeHtml(puzzle, discard, {dateLabel}),
  };
}
