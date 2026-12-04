import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "../scripts/windows-app-test";

const [exe, engineDir, weights] = process.argv.slice(2);
assert(exe && engineDir && weights, "Pass the Windows app, official KataGo directory and weights.");
const profile = await mkdtemp(join(tmpdir(), "dkt-go-compare-"));
const engine = join(profile, "engines", "katago");
await mkdir(engine, { recursive: true });
await cp(resolve(engineDir), engine, { recursive: true });
await copyFile(resolve(weights), join(engine, "model.txt.gz"));

const port = await openPort();
const app = spawnPreview(resolve(exe), profile, port);
let client: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  const w = client = await connectToApp(port);
  await w.call("Network.enable");
  await w.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await w.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
  assert.equal(await w.evaluate("navigator.onLine"), false);
  const choice = '[data-go-cmd="compare"]';
  const cmd = (name: string) => w.click(`[data-go-cmd="${name}"]`);
  const tool = (name: string) => w.click(`[data-record-tool="${name}"]`);
  const slot = () => w.evaluate<string>('localStorage.getItem("dragon-kings-table.variant.go")');
  async function importSgf(sgf: string) {
    await tool("library");
    await w.evaluate(`document.querySelector(".table-import textarea").value=${JSON.stringify(sgf)}`);
    await w.click('.table-import [type="submit"]');
    await wait(() => w.count(".go-replay"), "SGF ready");
  }
  async function compare(color: string, next: string) {
    await cmd("compare");
    const box = await wait(async () => {
      const error = await w.text("[data-go-analysis-output] .go-feedback");
      if (error) throw new Error(error);
      return w.text("[data-go-comparison]");
    }, "comparison " + next, 56_000);
    assert.ok(box.includes("黑方视角"));
    assert.ok(box.includes("正谱下一手 · " + next));
    assert.match(await w.text("[data-go-comparison-gap]") ?? "", new RegExp(color + "损目.*个百分点"));
    const actual = await w.text("[data-go-recorded-score]") ?? "";
    assert.match(actual, /胜率.*次访问.*(同次搜索候选|同预算补搜)/);
    console.log(color + " " + next + " " + actual);
    return actual;
  }

  await w.click(".mobile-desk");
  await w.click('.desk-picker[open] [data-desk="go"]');
  await w.click('main [data-action="navigate"][data-route="variant-play"]');
  await wait(() => w.count("[data-table-root][data-ready]"), "Go table");
  await cmd("start");
  await w.click('[data-go-point="40"]');
  const before = await slot();
  assert.ok(before);
  await importSgf("(;FF[4]GM[1]SZ[9]KM[7.5];B[dd];W[aa];B[];W[])");
  const results = [await compare("黑方", "D6")];
  await cmd("next");
  results.push(await compare("白方", "A9"));
  await cmd("next");
  results.push(await compare("黑方", "停着"));
  await cmd("next");
  results.push(await compare("白方", "停着"));
  assert(results.some(line => line.includes("同预算补搜")), "at least one actual move was searched separately");
  await cmd("last");
  assert.equal(await w.count(choice + ":disabled"), 1);
  assert.equal(await w.count("[data-go-comparison]"), 0);

  await cmd("first");
  await w.evaluate(`(() => {
    document.querySelector('[data-go-cmd="compare"]').click();
    document.querySelector('[data-go-cmd="cancel-analysis"]').click();
  })()`);
  assert.equal(await w.count("[data-go-comparison]"), 0);
  await w.evaluate(`(() => {
    document.querySelector('[data-go-cmd="compare"]').click();
    document.querySelector('[data-go-cmd="next"]').click();
  })()`);
  assert.equal(await w.count("[data-go-comparison]"), 0);
  await w.evaluate(`(() => {
    document.querySelector('[data-go-cmd="compare"]').click();
    document.querySelector('[data-go-cmd="trial"]').click();
  })()`);
  assert.equal(await w.count(choice + ":disabled"), 1);
  assert.equal(await w.count("[data-go-comparison]"), 0);
  await cmd("clear-trial");

  await importSgf("(;FF[4]GM[1]SZ[9]KM[7.5];B[ee])");
  await cmd("last");
  assert.equal(await w.count(choice + ":disabled"), 1);
  assert.match(await w.text("[data-go-comparison-hint]") ?? "", /没有可比较/);
  assert.equal(await slot(), before);
  await cmd("first");
  await w.evaluate(`(() => {
    document.querySelector('[data-go-cmd="compare"]').click();
    document.querySelector('[data-record-tool="library"]').click();
  })()`);
  await wait(async () => await w.count("[data-table-open]") === 2, "only the two imported records");
  assert.equal(await w.count("[data-go-comparison]"), 0);
  assert.ok(await w.evaluate("document.documentElement.scrollWidth <= 360"));
  await closeWindow(app);
  console.log("Native offline Go comparison, passes, cancellation and unchanged live/archive passed.");
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
