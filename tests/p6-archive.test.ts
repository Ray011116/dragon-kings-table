import assert from "node:assert/strict";
import { test } from "node:test";
import { importKIF, Move, SpecialMoveType } from "tsshogi";
import { validateArchive } from "../src/archive-data";
import { commitMove, createGame, endGame, findLegalMove, positionOf } from "../src/game";
import { exportOriginalKifu } from "../src/record-io";
import { Replay } from "../src/replay";
import { BLACK, WHITE } from "../src/shogi";

function game() {
  const initial = createGame({ mode: "local", human: BLACK, level: "normal", timed: true });
  const position = positionOf(initial);
  return commitMove(initial, position, findLegalMove(position, "7g7f")!, 628_700)!;
}

test(".kifu contains the original moves, duration and result while a variation is open", () => {
  const match = game();
  const replay = new Replay(endGame(match, { reason: "resign", winner: BLACK }, match.turnLeft));
  replay.startVariation();
  assert(replay.play("2g2f"));
  const file = exportOriginalKifu(replay);
  assert(file.startsWith("#KIF version=2.0 encoding=UTF-8"));
  const parsed = importKIF(file);
  assert(!(parsed instanceof Error), String(parsed));
  const moves = parsed.moves.flatMap(node => node.move instanceof Move ? [node.move.usi] : []);
  assert.deepEqual(moves, ["7g7f"]);
  assert.equal(parsed.moves[1]!.elapsedMs, 1000);
  assert.equal(parsed.moves.at(-1)!.move.type, SpecialMoveType.RESIGN);
  assert.equal(replay.current.move?.usi, "2g2f");
});

test("archive validation accepts previous match snapshots and rejects inconsistent moves or clocks", () => {
  const active = game();
  const finished = { ...endGame(active, { reason: "timeout", winner: WHITE }, 0), id: crypto.randomUUID() };
  const contents = { format: "dragon-kings-table.archive", version: 1, games: [active, finished], progress: [] };
  assert.doesNotThrow(() => validateArchive(JSON.stringify(contents)));
  assert.throws(() => validateArchive(JSON.stringify({ ...contents, version: 2 })), /版本/);
  assert.throws(() => validateArchive(JSON.stringify({ ...contents, games: [{ ...active, turnLeft: "630000" }] })), /计时/);
  const changed = { ...active, moves: [{ ...active.moves[0], position: active.initial }] };
  assert.throws(() => validateArchive(JSON.stringify({ ...contents, games: [changed] })), /局面与棋谱不一致/);
});

test("archive favorites reference only unique finished games and may omit daily puzzles", () => {
  const active = game();
  const finished = { ...endGame(active, { reason: "timeout", winner: WHITE }, 0), id: crypto.randomUUID() };
  const contents = { format: "dragon-kings-table.archive", version: 5, games: [active, finished], progress: [] };
  assert.doesNotThrow(() => validateArchive(JSON.stringify({ ...contents, favorites: [finished.id] })));
  for (const favorites of [[active.id], [crypto.randomUUID()], [finished.id, finished.id]]) {
    assert.throws(() => validateArchive(JSON.stringify({ ...contents, favorites })), /棋谱收藏/);
  }
});
