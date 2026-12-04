import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { shellHTML } from '../../../src/table-shell';
import { defaultPreferences } from '../../../src/table-preferences';
import { createDailyPractice, dailyDiscardPuzzle } from '../../../src/variants/mahjong/daily-practice';
import { Round } from '../../../src/variants/mahjong/round';
import { boardPanel, resumeSummary } from '../../../src/variants/mahjong/table-view';
import { fixtureSave, southOneCheckpoint } from './fixture';

const executable = process.argv[2];
assert(executable, 'Pass a Chrome or Edge executable');
const short = process.argv.includes('--short');
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const styles = read('../../../src/style.css') + read('../../../src/variants/mahjong/mahjong.css');
const shell = shellHTML({desk:'mahjong', route:'variant-daily-discard', preferences:defaultPreferences},
  '<div id="feedback" class="mj-table"></div>');
const framePage = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>${styles}</style><body>${shell}</body></html>`;
const shortAnswers = [[11, 'p8'], [12, 'p5'], [20, 'm1']] as const;
const cases = short ? shortAnswers.map(([day, discard]) => {
  const daily = createDailyPractice(new Date(2026, 11, day, 12));
  return {name:`12-${day} ${discard}`, html:daily.render(0, discard)};
}) : Array.from({length:18}, (_, offset) => {
  const date = new Date(2026, 11, 22 + offset, 12);
  const daily = createDailyPractice(date);
  const {dateLabel} = dailyDiscardPuzzle(date);
  return daily.choices().map(discard => ({name:`${dateLabel} ${discard}`, html:daily.render(0, discard)}));
}).flat();
const boardCases: {name: string; html: string}[] = [];
if (short) {
  const live = Round.restore(fixtureSave())!;
  const {round:south} = southOneCheckpoint();
  boardCases.push(
    {name:'East One rivers after a call', html:boardPanel(live.tableView(live.humanSeat), live.board.lunban, true)},
    {name:'South One resume summary', html:`<section class="mj-confirm">${resumeSummary(south)}</section>`},
  );
}
const expected = `PASS ${cases.length} daily answers${short ? ` and ${boardCases.length} table layouts` : ''} at 360 × 780`;

const testPage = `<!doctype html><meta charset="utf-8">
<iframe id="mobile" style="width:360px;height:780px;border:0;display:block"></iframe>
<pre id="result">Pending</pre>
<script>
  const cases = ${JSON.stringify(cases)};
  const boards = ${JSON.stringify(boardCases)};
  const frame = document.getElementById('mobile');
  const result = document.getElementById('result');
  frame.addEventListener('load', () => {
    try {
      const doc = frame.contentDocument;
      const width = frame.contentWindow.innerWidth;
      if (width !== 360) throw new Error('Viewport width ' + width);
      const root = doc.querySelector('#feedback');
      const main = doc.querySelector('main');
      const fits = () => doc.documentElement.scrollWidth <= width &&
        main.scrollWidth <= main.clientWidth &&
        root.scrollWidth <= root.clientWidth;
      const widths = () => 'document ' + doc.documentElement.scrollWidth + ', main ' +
        main.scrollWidth + '/' + main.clientWidth + ', result ' + root.scrollWidth + '/' + root.clientWidth;
      for (const {name, html} of cases) {
        root.innerHTML = html;
        const result = root.querySelector('.mj-practice-answer');
        const details = result.querySelector('details');
        const table = details.querySelector('table');
        const {bottom, height} = result.getBoundingClientRect();
        if (details.open || !fits() || bottom > frame.contentWindow.innerHeight) {
          throw new Error(name + ' collapsed summary is not fully visible (' + widths() + ', bottom ' + bottom + ')');
        }
        details.querySelector('summary').click();
        if (!details.open || result.getBoundingClientRect().height <= height ||
            !fits() || table.scrollWidth > table.clientWidth) {
          throw new Error(name + ' expanded table does not fit (' + widths() + ')');
        }
        details.querySelector('summary').click();
        if (details.open || result.getBoundingClientRect().height !== height) {
          throw new Error(name + ' result table did not close');
        }
      }
      doc.querySelector('.shell').dataset.page = 'variant-play';
      for (const {name, html} of boards) {
        root.innerHTML = html;
        if (!fits() || root.getBoundingClientRect().bottom > frame.contentWindow.innerHeight) {
          throw new Error(name + ' needs scrolling (' + widths() + ')');
        }
      }
      result.textContent = ${JSON.stringify(expected)};
    } catch (error) {
      result.textContent = error.message;
    }
  }, {once:true});
  frame.srcdoc = ${JSON.stringify(framePage)};
  document.currentScript.remove();
</script>`;

const temporary = realpathSync(tmpdir());
const profile = mkdtempSync(join(temporary, 'dkt-daily-feedback-'));
try {
  const html = join(profile, 'daily-feedback.html');
  writeFileSync(html, testPage, 'utf8');
  const output = execFileSync(resolve(executable), [
    '--headless', '--disable-gpu', '--disable-background-networking', '--no-first-run',
    `--user-data-dir=${join(profile, 'chromium')}`, '--dump-dom', pathToFileURL(html).href,
  ], {encoding:'utf8', timeout:30_000, windowsHide:true});
  const result = output.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.equal(result, expected);
  console.log(result);
} finally {
  assert.equal(dirname(realpathSync(profile)), temporary);
  rmSync(profile, {recursive:true, force:true, maxRetries:5});
}
