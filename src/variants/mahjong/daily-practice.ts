import { discardPracticeHtml, practiceDiscards, type DiscardPuzzle } from './practice';

// Original closed hands, clockwise rivers from East, and one visible indicator.
// Preserve this order for dates before the expanded rotation.
const originalPuzzles: readonly DiscardPuzzle[] = [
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

// New positions start the expanded cycle, followed by the six original positions.
// Only the player's hand and public tiles are represented.
const expandedPuzzles: readonly DiscardPuzzle[] = [
  { // A two-sided block and an edge block whose completing tile is fully visible.
    ownHand:'m12367p45689s111z1',
    indicator:'p7',
    rivers:[['z6','p7'],['s3','m9'],['p7','z2'],['m2','p7']],
  },
  { // A five-tile connected block and two edge blocks, with four equal first choices.
    ownHand:'m234p1289s45678z44',
    indicator:'s6',
    rivers:[['m9','s9'],['p7','z1'],['p3','z3'],['m1','s3']],
  },
  { // A concealed triplet and two-sided tenpai.
    ownHand:'m234p11156s345z336',
    indicator:'p4',
    rivers:[['z6','s8'],['p7','m9'],['z1','p2'],['s2','m6']],
  },
  { // A five-tile block whose two completing kinds have unequal visible counts.
    ownHand:'m12345p55s334455z2',
    indicator:'m6',
    rivers:[['z5','m6'],['m3','p1'],['s1','z7'],['p2','m6']],
  },
  { // Five pairs; public tiles distinguish which singleton is best to discard.
    ownHand:'m1155p2277s449z356',
    indicator:'z5',
    rivers:[['s9','m2'],['p8','z1'],['m6','z5'],['s6','p9']],
  },
  { // Single-wait thirteen orphans with one copy of the missing honor visible.
    ownHand:'m19p119s19z123456s4',
    indicator:'z7',
    rivers:[['s7','m5'],['p2','s3'],['z1','m6'],['p4','s9']],
  },
  ...originalPuzzles,
];

// December 22 starts a new cycle. Keep both earlier dated rotations intact.
const december22Puzzles: readonly DiscardPuzzle[] = [
  { // Keep the 246 block and choose the 45 block over 57.
    ownHand:'m246p123456s457z11',
    indicator:'s6',
    rivers:[['m1','p8'],['s6','z3'],['m9','s2'],['z6','s8']],
  },
  { // A possible mixed triple sequence ties the double-pair waits on visible copies.
    ownHand:'m123p123s223456z11',
    indicator:'s7',
    rivers:[['m8','z4'],['s4','s7'],['s4','s1'],['s4','s7']],
  },
  { // The concealed triplet doubles as part of a sequence in one completion.
    ownHand:'m22234p123s456z55m3',
    indicator:'m1',
    rivers:[['p7','z4'],['m1','m1'],['p4','z6'],['m5','m4']],
  },
  { // Five pairs still allow ordinary tenpai. One of those waits is fully visible.
    ownHand:'m112233p4456s7889',
    indicator:'s8',
    rivers:[['s8','p9'],['z3','m6'],['p1','p7'],['s1','m7']],
  },
  { // Discarding the fourth 5p keeps a triplet and a two-sided block.
    ownHand:'m123p555578s234z11',
    indicator:'p9',
    rivers:[['m7','s9'],['p6','p9'],['s6','z7'],['p9','m6']],
  },
  { // Two single-tile waits in a four-tile run lose to the honor singleton.
    ownHand:'m3456p123789s456z1',
    indicator:'m3',
    rivers:[['p9','z3'],['m3','s1'],['m6','p2'],['m6','s8']],
  },
  ...expandedPuzzles,
];

const firstDay = Date.UTC(2026, 11, 4);
const rotations = [
  {start:Date.UTC(2026, 11, 22), puzzles:december22Puzzles},
  {start:Date.UTC(2026, 11, 10), puzzles:expandedPuzzles},
];
const dayMs = 86_400_000;
export const dailyAnswerKey = 'dragon-kings-table.variant.mahjong.daily-answer';
type AnswerStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
let unsavedAnswer: {date: string; discard: string | undefined} | undefined;

export function dailyDiscardPuzzle(date = new Date()) {
  const year = date.getFullYear(), month = date.getMonth(), day = date.getDate();
  // Compare local calendar dates as UTC midnights to avoid DST-length days.
  const calendarDay = new Date(0);
  calendarDay.setUTCFullYear(year, month, day);
  const timestamp = calendarDay.getTime();
  if (!Number.isFinite(timestamp)) throw new RangeError('无效的每日题日期');
  const {start, puzzles} = rotations.find(rotation => timestamp >= rotation.start) ??
    {start:firstDay, puzzles:originalPuzzles};
  const elapsed = (timestamp - start) / dayMs;
  const index = ((elapsed % puzzles.length) + puzzles.length) % puzzles.length;
  const dateLabel = [String(year).padStart(4, '0'), String(month + 1).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
  return {puzzle:puzzles[index]!, dateLabel};
}

// Create once on entry so retrying or answering around midnight keeps the same puzzle.
// Compatible with the table's existing count/prefix/choices/render training route.
export function createDailyPractice(date = new Date(), storage?: AnswerStorage) {
  const {puzzle, dateLabel} = dailyDiscardPuzzle(date);
  const legal: readonly string[] = practiceDiscards(puzzle);
  const valid = (value: unknown): value is string => typeof value === 'string' && legal.includes(value);
  const store = () => storage ?? localStorage;
  const stored = () => JSON.parse(store().getItem(dailyAnswerKey) ?? 'null');
  return {
    count:1,
    prefix:'tile:',
    choices:() => legal,
    render:(_index: number, discard?: string) => discardPracticeHtml(puzzle, discard, {dateLabel}),
    loadAnswer(): string | undefined {
      if (unsavedAnswer?.date === dateLabel) return unsavedAnswer.discard;
      try {
        const saved = stored();
        if (saved?.version === 1 && saved.date === dateLabel && valid(saved.discard)) return saved.discard;
      } catch { /* An unavailable or damaged answer leaves the puzzle playable. */ }
    },
    saveAnswer(discard: string | undefined) {
      if (discard !== undefined && !valid(discard)) return;
      try {
        if (discard !== undefined) store().setItem(dailyAnswerKey, JSON.stringify({version:1, date:dateLabel, discard}));
        else if (stored()?.date === dateLabel) store().removeItem(dailyAnswerKey);
        if (unsavedAnswer?.date === dateLabel) unsavedAnswer = undefined;
      } catch {
        // Keep a failed retry or answer visible across entries in this WebView.
        unsavedAnswer = {date:dateLabel, discard};
      }
    },
  };
}
