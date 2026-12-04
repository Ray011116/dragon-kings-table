import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { Round, seats } from '../../../src/variants/mahjong/round';
import type { PortraitFixture } from './browser-portrait-fixture';
import { southOneCheckpoint, wall } from './fixture';

const executable = process.argv[2];
assert(executable, 'Pass a Chrome or Edge executable');

const call = new Round(wall(['m12334445p123z11'], 'z7p9s9m4'));
for (const [seat, tile] of ['z7','p9','s9','m4'].entries()) {
  call.step(seats.map(s => s === seat ? `discard:${tile}_` : 'pass'));
  if (seat < 3) call.step(['pass','pass','pass','pass']);
}
const ron = new Round(wall(['m123p456s23z55566'], 'z7s4'));
ron.step(['discard:z7_','pass','pass','pass']);
ron.step(['pass','pass','pass','pass']);
ron.step(['pass','discard:s4_','pass','pass']);
const tsumo = new Round(wall(['m123456p123s34z55'], 's2'));
assert.ok(call.moves(0).some(move => move.startsWith('call:')));
assert.ok(ron.moves(0).includes('win') && tsumo.moves(0).includes('win'));
const saves = {
  call:call.serialize(), ron:ron.serialize(), tsumo:tsumo.serialize(),
  south:southOneCheckpoint().round.serialize(),
};
const matrix: PortraitFixture[] = [320, 360].flatMap(width => [1, 1.25, 1.5].map(scale =>
  ({width, scale, ...saves})));

// Bundle only the browser fixture in memory. The entry mounts the real table.
const bundled = await build({
  configFile:false, logLevel:'error',
  build:{
    write:false, minify:false,
    lib:{entry:fileURLToPath(new URL('./browser-portrait-fixture.ts', import.meta.url)),
      name:'MahjongPortraitFixture', formats:['iife']},
  },
});
assert.ok(Array.isArray(bundled));
const output = bundled[0]!.output;
const js = output.find(file => file.type === 'chunk');
const css = output.find(file => file.type === 'asset' && file.fileName.endsWith('.css'));
assert.ok(js?.type === 'chunk' && css?.type === 'asset');
const encode = (value: unknown) => JSON.stringify(value).replace(/<\/script/gi, '<\\/script');
const page = `<!doctype html><meta charset="utf-8"><pre id="result">Pending</pre>
<script>
  const css = ${encode(String(css.source))};
  const js = ${encode(js.code)};
  const matrix = ${encode(matrix)};
  const results = [];
  for (const fixture of matrix) {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'height:640px;border:0;width:' + fixture.width + 'px';
    frame.addEventListener('load', () => {
      results.push(fixture.width + 'px ' + fixture.scale * 100 + '%: ' +
        (frame.contentDocument.body.dataset.result ?? 'Fixture failed to finish'));
      frame.remove();
      if (results.length === matrix.length) document.querySelector('#result').textContent = results.join('\\n');
    }, {once:true});
    frame.srcdoc = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>' + css +
      '</style><body><script>window.portrait=' + JSON.stringify(fixture) + ';' + js + '</scr' + 'ipt>';
    document.body.append(frame);
  }
  document.currentScript.remove();
</script>`;

const temporary = realpathSync(tmpdir());
const profile = mkdtempSync(join(temporary, 'dkt-mahjong-portrait-'));
try {
  const html = join(profile, 'portrait.html');
  writeFileSync(html, page, 'utf8');
  const dom = execFileSync(resolve(executable), [
    '--headless', '--disable-gpu', '--disable-background-networking', '--no-first-run',
    `--user-data-dir=${join(profile, 'chromium')}`, '--dump-dom', pathToFileURL(html).href,
  ], {encoding:'utf8', timeout:30_000, windowsHide:true});
  const results = dom.match(/<pre id="result">([^<]+)<\/pre>/)?.[1]?.trim().split(/\r?\n/) ?? [];
  assert.equal(results.length, matrix.length, dom.slice(0, 1000));
  console.log(results.join('\n'));
  assert.ok(results.every(line => line.endsWith(': PASS')), 'Portrait regression failed');
} finally {
  assert.equal(dirname(realpathSync(profile)), temporary);
  rmSync(profile, {recursive:true, force:true, maxRetries:5});
}
