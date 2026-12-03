import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

const exe = resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe");
const mode = process.argv[3];
assert(mode === "go" || mode === "xiangqi");
const profile = await mkdtemp(join(tmpdir(), "dkt-table-analysis-"));
const port = await openPort();
const app = spawnPreview(exe, profile, port);
let client: Awaited<ReturnType<typeof connectToApp>> | undefined;

try {
  client = await connectToApp(port);
  const w = client;
  await w.call("Network.enable");
  await w.call("Network.emulateNetworkConditions", {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  assert.equal(await w.evaluate("navigator.onLine"), false);
  const invoke = <T>(cmd: string, payload: Record<string, unknown>) =>
    w.evaluate<T>(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(payload)})`);
  const command = mode === "go" ? "go_review_search" : "xiangqi_review_search";
  const input = mode === "go" ? {size:9, moves:["D4","F6"]} : {moves:["b2b9","a9b9"]};
  if (mode === "go") {
    const reply = await invoke<{rootInfo:{currentPlayer:string, scoreLead:number, winrate:number, visits:number},moveInfos:unknown[]}>(command, {...input,requestId:"native-go"});
    assert.equal(reply.rootInfo.currentPlayer, "B");
    assert(Number.isFinite(reply.rootInfo.scoreLead) && reply.rootInfo.winrate >= 0 && reply.rootInfo.winrate <= 1);
    assert(reply.rootInfo.visits > 0 && reply.moveInfos.length > 0);
  } else {
    const reply = await invoke<string[]>(command, {...input,requestId:"native-xiangqi"});
    assert(reply.some(line => line.includes(" score ") && line.includes(" pv ")));
    assert.match(reply.at(-1) ?? "", /^bestmove [a-i]\d[a-i]\d/);
  }
  await invoke("cancel_table_analysis",{requestId:"smoke-already-cancelled"});
  const cancelled = await w.evaluate<string>(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)},
    ${JSON.stringify({...input,requestId:"smoke-already-cancelled"})}).then(() => "", String)`);
  assert.match(cancelled, /取消/);
  if (mode === "go") {
    const interrupted = await w.evaluate<string>(`(async () => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const id = "smoke-in-flight";
      const reply = invoke("go_review_search", { size:19, moves:[], requestId:id }).then(() => "", String);
      await new Promise(resolve => setTimeout(resolve, 60));
      await invoke("cancel_table_analysis", { requestId:id });
      return await reply;
    })()`);
    assert.match(interrupted, /取消/);
  }

  await w.click(`main [data-route="${mode}"]`);
  await wait(() => w.count("[data-table-root][data-ready]"), "table");
  const key = "dragon-kings-table.variant." + mode;
  const slot = () => w.evaluate<string | null>(`localStorage.getItem(${JSON.stringify(key)})`);
  const before = await slot();
  await w.click('[data-record-tool="library"]');
  const raw = mode === "go" ? "(;GM[1]FF[4]SZ[9]KM[7.5];B[dd];W[ee])" : "b2b9 a9b9";
  await w.evaluate(`document.querySelector(".table-import textarea").value=${JSON.stringify(raw)}`);
  await w.click('.table-import [type="submit"]');
  const check = mode === "go"
    ? {seek:'[data-go-cmd="next"]', analysis:'[data-go-cmd="analyze"]', trial:"[data-go-candidate]", back:'[data-go-cmd="clear-trial"]',
       state:".go-status", trialLabel:/临时试走/, result:"[data-go-analysis-result]", score:/黑方视角/}
    : {seek:'[data-xq-seek="next"]', analysis:"[data-xq-analyze]", trial:"[data-xq-candidate]", back:"[data-xq-return]",
       state:".xq-status", trialLabel:/试走/, result:"[data-xq-candidate]", score:/试走/};
  await w.click(check.seek);
  const at = await w.text(check.state);
  await w.click(check.analysis);
  await wait(() => w.count(check.trial), "visible engine evaluation", 28_000);
  assert.match(await w.text(check.result) ?? "", check.score);
  await w.click(check.trial);
  await wait(() => w.count(check.back + ":not([hidden])"), "trial can return");
  if (mode === "go") assert.match(await w.text(check.state) ?? "", check.trialLabel);
  if (mode === "xiangqi" && await w.count("[data-xq-branch-next]:not([hidden])")) {
    await w.click("[data-xq-branch-next]");
  }
  await w.click(check.back + ":not([hidden])");
  assert.equal(await w.text(check.state), at);
  assert.equal(await slot(), before);
  await w.click('[data-record-tool="library"]');
  assert.equal(await wait(() => w.count("[data-table-open]"), "original imported record"), 1);
  await w.click("[data-table-open]");
  await w.click(check.seek);
  assert.equal(await slot(), before);
  // Prove we used a real, isolated archive.
  await readFile(join(profile, "table-records.sqlite"));
  await closeWindow(app);
  console.log(mode + ": offline native analysis, cancellation, archive and unchanged live slot passed.");
} finally {
  client?.ws.close();
  if (app.exitCode === null) app.kill();
}
