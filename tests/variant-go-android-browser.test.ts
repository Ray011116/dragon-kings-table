import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { build } from "vite";

const browser = process.env.GO_ANDROID_BROWSER;
const fixture = String.raw`
import { mount, mountCpu, mountReplay, restoreCpuMatch, goCpuStorageKey } from "/src/variants/go/index.ts";
import { createGame, saveGame } from "/src/variants/go/rules.ts";
const root = document.querySelector("main"), result = document.querySelector("output");
const get = selector => root.querySelector(selector);
const cmd = name => get('[data-go-cmd="' + name + '"]');
const assert = (condition, text) => { if (!condition) throw new Error(text); };
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
async function until(predicate, text) {
  for (let tries = 0; tries < 80; tries++) {
    if (predicate()) return;
    await tick();
  }
  throw new Error(text);
}
const record = saveGame(createGame(9));
const cpuMoves = () => restoreCpuMatch(localStorage.getItem(goCpuStorageKey) ?? "")?.game.moves;
const captures = [], cancellations = [];
let engine = false, failSearch = false;
let holdReply = false, releaseReply;
Object.defineProperty(document, "hidden", {value:false});
window.__TAURI_INTERNALS__ = {
  async invoke(command, args) {
    if (command === "go_katago_available") return engine;
    if (command === "cancel_table_analysis") { cancellations.push(args.requestId); return null; }
    if (command !== "go_review_search") throw new Error("Unexpected IPC " + command);
    captures.push(args);
    if (failSearch) throw new Error("Engine exited");
    if (holdReply) await new Promise(resolve => { releaseReply = resolve; });
    const metrics = { scoreLead:1.2, winrate:.52, visits:12 };
    const move = args.moves.includes("D4") ? "E5" : "D4";
    return {
      turnNumber:args.moves.length, isDuringSearch:false,
      rootInfo:{ ...metrics, currentPlayer:args.moves.length % 2 ? "W" : "B" },
      moveInfos:[{ ...metrics, move, order:0, pv:[move,"pass","C3"] }],
    };
  }
};

void (async () => { try {
  let unmount = mount(root, {read:() => record, write:() => {}});
  await until(() => get("[data-go-live-analysis-status]").textContent.includes("尚无本机 KataGo"), "missing engine on live board");
  assert(cmd("live-analyze").disabled, "live analysis must be disabled without the engine");
  unmount();
  unmount = mountReplay(root, record);
  await until(() => get("[data-go-analysis-notice]").textContent.includes("尚无本机 KataGo"), "missing engine in replay");
  assert(cmd("analyze").disabled, "read-only replay remains available without the engine");
  unmount();

  engine = true;
  unmount = mount(root, {read:() => record, write:() => {}});
  await until(() => !cmd("live-analyze").disabled, "native analysis button");
  cmd("live-analyze").click();
  await until(() => get("[data-go-live-analysis-result]"), "local engine analysis score");
  unmount();
  unmount = mountReplay(root, record);
  await until(() => !cmd("analyze").disabled, "native replay analysis button");
  cmd("analyze").click();
  await until(() => get("[data-go-analysis-result]"), "replay engine analysis score");
  get("[data-go-trial-seat]").value = "2";
  cmd("trial").click();
  await until(() => get(".go-stone"), "native reply in replay branch");
  assert(get("[data-go-point='48'] .go-stone"), "native player uses reported D4 candidate");
  unmount();
  unmount = mountCpu(root);
  get("[data-go-cpu-seat]").value = "2";
  cmd("start-cpu").click();
  await until(() => cpuMoves() === 1, "native reply in CPU game");
  assert(get("[data-go-point='48'] .go-stone"), "CPU game uses reported D4 candidate");
  unmount();
  localStorage.removeItem(goCpuStorageKey);
  failSearch = true;
  unmount = mountCpu(root);
  get("[data-go-cpu-seat]").value = "2";
  cmd("start-cpu").click();
  await until(() => cpuMoves() === 1, "failed native bridge falls back to a basic move");
  assert(root.textContent.includes("已切换到基础电脑"), "CPU fallback is identified in the UI");
  assert(captures.length === 5, "only engine-enabled views request native search");
  unmount();

  failSearch = false;
  const liveCpu = localStorage.getItem(goCpuStorageKey);
  const board = () => get("[data-go-board]").innerHTML;
  const heading = () => get("[data-go-trial] h2")?.textContent;
  const variation = () => get("[data-go-variation-progress]").textContent;
  const seat = value => {
    const select = get("[data-go-trial-seat]");
    select.value = value;
    select.dispatchEvent(new Event("change"));
  };
  const openPv = async () => {
    cmd("analyze").click();
    await until(() => get("[data-go-variation-open]"), "recommended line");
    get("[data-go-variation-open]").click();
  };
  unmount = mountReplay(root, record);
  await until(() => !cmd("analyze").disabled, "analysis before PV trial");
  await openPv();
  const previewBoard = board(), previewStep = variation(), previewCalls = captures.length;
  cmd("variation-trial").click();
  assert(get("[data-go-variation-setup] [data-go-trial-seat]"), "shared setup under the preview");
  seat("1");
  get("[data-go-trial-engine]").value = "basic";
  cmd("variation-cancel-setup").click();
  assert(board() === previewBoard && variation() === previewStep, "cancelling keeps the variation position");
  assert(captures.length === previewCalls && !heading(), "setup and cancel cannot start a trial");
  cmd("variation-trial").click();
  assert(get("[data-go-trial-seat]").value === "manual" && get("[data-go-trial-engine]").value === "katago",
    "cancel restores the former selections");
  cmd("trial").click();
  assert(heading() === "临时试走 · 1 手" && captures.length === previewCalls, "manual starts from PV with no call");
  cmd("trial-undo").click();
  assert(heading() === "临时试走 · 0 手" && cmd("trial-undo").disabled, "undo stops at the original fork");
  cmd("clear-trial").click();

  await openPv();
  cmd("variation-trial").click();
  seat("1");
  const beforeNative = captures.length;
  holdReply = true;
  cmd("trial").click();
  window.dispatchEvent(new Event("pageshow"));
  await until(() => releaseReply, "KataGo scheduled from PV");
  assert(captures.length === beforeNative + 1, "computer first must schedule exactly one request");
  assert(JSON.stringify(captures.at(-1).moves) === '["D4"]', "first reply sends the full PV prefix");
  holdReply = false;
  releaseReply();
  await until(() => heading() === "临时试走 · 2 手", "KataGo replied");
  cmd("trial-undo").click();
  assert(heading() === "临时试走 · 1 手" && !cmd("trial-continue").hidden, "undo the reply waits for Continue");
  await tick();
  assert(captures.length === beforeNative + 1, "undo cannot reissue a reply");
  releaseReply = undefined;
  holdReply = true;
  cmd("trial-continue").click();
  await until(() => releaseReply, "explicit Continue sends a new reply request");
  assert(captures.length === beforeNative + 2 && captures.at(-1).requestId !== captures.at(-2).requestId, "new reply identity");
  cmd("clear-trial").click();
  holdReply = false;
  releaseReply();
  await tick();
  assert(cancellations.includes(captures.at(-1).requestId) && !heading() && !get(".go-stone"),
    "late CPU response cannot modify the original board");

  await openPv();
  cmd("variation-next").click();
  assert(variation().includes("停着"), "variation contains a pass");
  cmd("variation-trial").click();
  seat("2");
  get("[data-go-trial-engine]").value = "basic";
  const beforeBasic = captures.length;
  cmd("trial").click();
  await until(() => heading() === "临时试走 · 3 手", "basic computer replied from PV");
  assert(get("[data-go-trial]").textContent.includes("你执白 · 基础电脑"), "basic computer is labelled");
  assert(captures.length === beforeBasic, "basic player does not call KataGo");
  assert(localStorage.getItem(goCpuStorageKey) === liveCpu, "trial does not write the live CPU slot");
  unmount();
  result.dataset.result = "pass";
} catch (error) {
  result.textContent = error.message;
  result.dataset.result = "fail";
} })();
`;

test("Android Go detects native KataGo and preserves offline CPU and PV trial modes", { skip: !browser, timeout: 45000 }, async () => {
  const entry = "virtual:go-android";
  const built = await build({
    configFile: false, logLevel: "silent",
    define: { "import.meta.env.TAURI_ENV_PLATFORM": '"android"' },
    plugins: [{ name: "go-android", resolveId: id => id === entry ? "\0" + entry : undefined,
      load: id => id === "\0" + entry ? fixture : undefined }],
    build: { write:false, rollupOptions: { input:entry, output:{ entryFileNames:"fixture.js" } } },
  });
  assert("output" in built);
  const files = new Map(built.output.map(file => ["/" + file.fileName, file.type === "chunk" ? file.code : file.source]));
  files.set("/", '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><main></main><output></output><script type="module" src="/fixture.js"></script>');
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    const body = files.get(path);
    res.writeHead(body === undefined ? 404 : 200, {
      "Content-Type": path.endsWith(".js") ? "application/javascript" : "text/html; charset=utf-8",
    }).end(body);
  });
  const scratch = resolve(tmpdir());
  const profile = await mkdtemp(join(scratch, "go-android-smoke-"));
  try {
    await new Promise<void>((ok, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", ok); });
    const address = server.address();
    assert(address && typeof address === "object");
    const { stdout } = await promisify(execFile)(browser!, [
      "--headless", "--disable-gpu", "--no-first-run", "--dump-dom", "--virtual-time-budget=5000",
      "--window-size=360,780",
      "--user-data-dir=" + profile, "http://127.0.0.1:" + address.port,
    ], { timeout:30000, windowsHide:true });
    assert.match(stdout, /<output data-result="pass"><\/output>/, stdout.match(/<output[^>]*>.*?<\/output>/)?.[0] ?? stdout);
  } finally {
    server.closeAllConnections();
    server.close();
    assert.equal(dirname(profile), scratch);
    assert(basename(profile).startsWith("go-android-smoke-"));
    await rm(profile, { recursive:true, force:true, maxRetries:4 });
  }
});
