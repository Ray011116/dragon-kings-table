import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Chess } from "chess.js";
import { formatIccs } from "../src/variants/xiangqi/record";
import { legalMoves, XiangqiGame } from "../src/variants/xiangqi/rules";
import { connectToApp, openPort, wait } from "./windows-app-test";

const [adbPath, serial, packageName, engine, expectation] = process.argv.slice(2);
assert(adbPath && serial && packageName && (engine === "stockfish" || engine === "pikafish" || engine === "katago") &&
  (expectation === "available" || expectation === "absent"),
  "Pass adb.exe, the Android test serial and package, engine (stockfish, pikafish or katago), and available or absent.");
const capability = {
  stockfish:"chess_stockfish_available",
  pikafish:"xiangqi_pikafish_available",
  katago:"go_katago_available",
};
const adb = (...args: string[]) =>
  execFileSync(adbPath, ["-s", serial, ...args], { encoding: "utf8", windowsHide: true, timeout: 15_000 }).trim();
const port = await openPort();
let web: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  adb("shell", "am", "start", "-n", packageName + "/" + packageName + ".MainActivity");
  const pid = await wait(async () => {
    try { return adb("shell", "pidof", packageName).split(/\s+/)[0]; }
    catch { return undefined; }
  }, "Android WebView process");
  adb("forward", "tcp:" + port, "localabstract:webview_devtools_remote_" + pid);
  const w = web = await connectToApp(port);
  await w.call("Network.enable");
  await w.call("Network.emulateNetworkConditions", { offline:true, latency:0, downloadThroughput:0, uploadThroughput:0 });
  assert.equal(await w.evaluate("navigator.onLine"), false);
  const invoke = <T>(command: string, args = {}) => w.evaluate<T>(`Promise.race([
    window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)}),
    new Promise((_, reject) => setTimeout(() => reject(new Error(${JSON.stringify(command + " timed out")})), 30_000))
  ])`);
  const available = await invoke<boolean>(capability[engine]);
  assert.equal(available, expectation === "available");
  if (available && engine === "stockfish") {
    const initialFen = new Chess().fen();
    const search = (moves: string[], searchMove?: string) =>
      invoke<string[]>("chess_review_search", { initialFen, moves, searchMove });
    const lines = await search([]);
    assert(lines.some(line => line.startsWith("info ") && line.includes(" score ")));
    const move = lines.at(-1)?.split(" ")[1] ?? "";
    assert(new Chess().move({ from:move.slice(0, 2), to:move.slice(2, 4) }));
    assert.match((await search(["e2e4"], "d7d5")).at(-1) ?? "", /^bestmove d7d5\b/);
  } else if (available && engine === "pikafish") {
    const lines = await invoke<string[]>("xiangqi_review_search", { moves:[], requestId:crypto.randomUUID() });
    assert(lines.some(line => line.startsWith("info ") && line.includes(" score ")));
    const move = lines.at(-1)?.split(" ")[1] ?? "";
    assert([...legalMoves(new XiangqiGame().position)].some(legal => formatIccs(legal) === move));
  } else if (available) {
    type Analysis = {
      rootInfo: { currentPlayer:string; scoreLead:number; visits:number };
      moveInfos: { move:string; visits:number }[];
    };
    const search = (size: number, onlyMove?: string) => invoke<Analysis>("go_review_search", {
      size, moves:["D4", "pass"], onlyMove, requestId:crypto.randomUUID(),
    });
    for (const size of [9, 13, 19]) {
      const result = await search(size);
      assert.equal(result.rootInfo.currentPlayer, "B");
      assert(Number.isFinite(result.rootInfo.scoreLead));
      assert(result.rootInfo.visits > 0 && result.rootInfo.visits <= 128);
      assert(result.moveInfos.some(candidate => candidate.visits > 0));
    }
    const restricted = await search(9, "A9");
    assert.deepEqual(restricted.moveInfos.map(candidate => candidate.move), ["A9"]);
  }
  console.log(JSON.stringify({ offlineWebView:true, engine, availability:expectation, legalSearch:available }));
} finally {
  web?.ws.close();
  try { adb("forward", "--remove", "tcp:" + port); } catch {}
}
