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
const captures = [];
let engine = false, failSearch = false;
Object.defineProperty(document, "hidden", {value:false});
window.__TAURI_INTERNALS__ = {
  async invoke(command, args) {
    if (command === "go_katago_available") return engine;
    if (command === "cancel_table_analysis") return null;
    if (command !== "go_review_search") throw new Error("Unexpected IPC " + command);
    captures.push(args);
    if (failSearch) throw new Error("Engine exited");
    const metrics = { scoreLead:1.2, winrate:.52, visits:12 };
    return {
      turnNumber:args.moves.length, isDuringSearch:false,
      rootInfo:{ ...metrics, currentPlayer:args.moves.length % 2 ? "W" : "B" },
      moveInfos:[{ ...metrics, move:"D4", order:0 }],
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
  result.dataset.result = "pass";
} catch (error) {
  result.textContent = error.message;
  result.dataset.result = "fail";
} })();
`;

test("Android Go detects native KataGo and preserves offline CPU fallback", { skip: !browser, timeout: 45000 }, async () => {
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
  files.set("/", '<!doctype html><meta charset="utf-8"><main></main><output></output><script type="module" src="/fixture.js"></script>');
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
