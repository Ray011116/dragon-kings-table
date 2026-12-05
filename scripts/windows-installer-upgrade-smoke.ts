import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { commitMove, createGame, endGame, findLegalMove, positionOf } from "../src/game";
import { BLACK, WHITE } from "../src/shogi";
import { preferencesKey } from "../src/table-preferences";
import { closeWindow, connectToApp, openPort, spawnPreview } from "./windows-app-test";

const [exe, directory, action] = process.argv.slice(2);
assert(exe && directory && (action === "seed" || action === "verify"), "Pass an installed EXE, an isolated profile and seed/verify.");
const data = resolve(directory);
await mkdir(data, { recursive: true });
const port = await openPort();
const app = spawnPreview(resolve(exe), data, port);
const shogiId = "73e3335f-de08-43a9-a291-bf6cff97f867";
const chess = JSON.stringify({ version: 1, moves: ["e2e4", "e7e5"], decision: null, cursor: 2 });
let web: Awaited<ReturnType<typeof connectToApp>> | undefined;
try {
  web = await connectToApp(port);
  const invoke = <T>(command: string, args: object) => web!.evaluate<T>(
    `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`);
  if (action === "seed") {
    const game = { ...createGame({ mode: "local", human: BLACK, level: "normal", timed: false }), id: shogiId };
    const board = positionOf(game);
    const moved = commitMove(game, board, findLegalMove(board, "7g7f")!, 0)!;
    const finished = { ...endGame(moved, { winner: WHITE, reason: "resign" }, 0), startedAt: 0, finishedAt: 1 };
    await invoke("save_game", { snapshot: JSON.stringify(finished), expectedRevision: -1 });
    await invoke("store_table_record", { variant: "chess", snapshot: chess,
      info: { title: "Upgrade chess fixture", moves: 2, result: "未结束", finished: false } });
    await web.evaluate(`localStorage.setItem(${JSON.stringify(preferencesKey)}, '{"language":"zh-CN","defaultDesk":"go"}')`);
  }
  const shogi = JSON.parse(await invoke<string>("read_finished_game", { id: shogiId }));
  assert.deepEqual(shogi.moves.map((move: { usi: string }) => move.usi), ["7g7f"]);
  const rows = await invoke<{ id: number; title: string }[]>("list_table_records", { variant: "chess" });
  const entry = rows.find(row => row.title === "Upgrade chess fixture");
  assert(entry);
  assert.equal(await invoke("read_table_record", { variant: "chess", id: entry.id }), chess);
  assert.equal(await web.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(preferencesKey)})).defaultDesk`), "go");
  console.log(`${action}: installed app reads the isolated Shogi and chess archives and remembered table`);
} finally {
  if (web) { await closeWindow(app); web.ws.close(); }
  else app.kill();
}
