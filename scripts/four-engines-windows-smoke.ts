import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable } from "./windows-app-test";

assert.ok(process.argv[2], "Usage: pnpm exec tsx scripts/four-engines-windows-smoke.ts <installed app.exe>");
const data = await mkdtemp(join(tmpdir(), "dkt-four-engines-windows-"));
const port = await openPort();
const app = spawnPreview(resolve(process.argv[2]), data, port);
let browser: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  browser = await connectToApp(port);
  const web = browser;
  await web.call("Network.enable");
  await web.call("Network.emulateNetworkConditions", {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  assert.equal(await web.evaluate("navigator.onLine"), false);
  const invoke = <T>(name: string, args = {}) => web.evaluate<T>(
    `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(name)}, ${JSON.stringify(args)})`,
  );

  // This profile has no user-supplied engines. All four lookups must use the installation.
  await switchTable(web, "shogi");
  assert.equal(await invoke("cpu_native_enabled"), true);
  const shogi = await invoke<string[]>("cpu_search", {
    request: 1, game: "bundle-smoke", moves: [], level: "review", budgetMs: 850,
    initial: "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
  });
  assert.match(shogi.at(-1) ?? "", /^bestmove [1-9][a-i][1-9][a-i]\b/);
  assert.ok(shogi.some(line => line.includes(" score ")));
  assert.ok(app.pid);
  const priority = execFileSync("powershell.exe", ["-NoProfile", "-Command",
    `$child = Get-CimInstance Win32_Process -Filter "ParentProcessId=${app.pid} AND Name='shogi-engine.exe'"
if (!$child) { throw 'The native Shogi engine process is missing.' }
(Get-Process -Id $child.ProcessId).PriorityClass`], { encoding: "utf8", windowsHide: true }).trim();
  assert.equal(priority, "BelowNormal");

  await switchTable(web, "chess");
  assert.equal(await invoke("chess_stockfish_available"), true);
  const chess = await invoke<string[]>("chess_review_search", {
    initialFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    moves: ["f2f3", "e7e5", "g2g4"],
  });
  assert.match(chess.at(-1) ?? "", /^bestmove d8h4\b/);

  await switchTable(web, "xiangqi");
  assert.equal(await invoke("xiangqi_pikafish_available"), true);
  const xiangqi = await invoke<string[]>("xiangqi_review_search", {
    requestId: "bundle-pikafish", moves: ["b2b9", "a9b9", "h2e2", "h9g7"],
  });
  assert.match(xiangqi.at(-1) ?? "", /^bestmove [a-i][0-9][a-i][0-9]\b/);
  assert.ok(xiangqi.some(line => line.includes(" score ")));

  await switchTable(web, "go");
  assert.equal(await invoke("go_katago_available"), true);
  const go = await invoke<{ rootInfo: { visits: number }; moveInfos: { move: string }[] }>("go_review_search", {
    size: 9, moves: ["D4", "pass"], requestId: "bundle-katago", onlyMove: "A9",
  });
  assert.ok(go.rootInfo.visits > 0);
  assert.deepEqual(go.moveInfos.map(candidate => candidate.move), ["A9"]);

  await switchTable(web, "mahjong");
  await closeWindow(app);
  console.log("Windows smoke passed: five desks, four bundled engines offline, and below-normal Shogi engine priority.");
} finally {
  browser?.ws.close();
  if (app.exitCode === null) app.kill();
}
