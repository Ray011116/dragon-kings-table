import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "vite";
import type { LanBoard, LanSide } from "../src/lan/board";
import { describeRecord, replayRecord } from "../src/variants/go/record";
import { black, restoreGame, score, white } from "../src/variants/go/rules";

// Use the production entry, including CSS. Vite extracts the CSS before Node loads its JS.
const built = await build({
  configFile: false,
  logLevel: "silent",
  build: { write: false, lib: { entry: "src/variants/go/lan-board.ts", formats: ["es"] } },
});
const output = Array.isArray(built) ? built[0] : built;
assert(output && "output" in output);
const script = output.output.find(file => file.type === "chunk");
assert(script?.type === "chunk");
const { createLanBoard }: typeof import("../src/variants/go/lan-board") =
  await import(`data:text/javascript;base64,${Buffer.from(script.code).toString("base64")}`);

const id = "test-go-room";
type Step = readonly [LanSide, string];
const play = (board: LanBoard, history: readonly Step[]) => {
  for (const [side, action] of history) assert.equal(board.apply(side, action), true, `${side} ${action}`);
};

test("Go LAN validates seat, syntax, occupancy, phases and transactional rejections", () => {
  const board = createLanBoard();
  const initial = board.snapshot(id);
  assert.equal(restoreGame(initial)?.size, 19);
  assert.deepEqual(board.status(), { text: "黑方落子", ended: false });
  const invalid: Step[] = [
    ["second", "play:0"], ["second", "pass"], ["first", "play:361"], ["first", "play:00"],
    ["first", "play:1\n"], ["first", "play:-1"], ["first", "play:999999999999999999999999999999"],
    ["first", "mark:0"], ["first", "resume"], ["first", "confirm:2"], ["first", "resign"],
    ["spectator" as LanSide, "play:0"],
  ];
  for (const [side, action] of invalid) {
    assert.equal(board.apply(side, action), false, JSON.stringify([side, action]));
    assert.equal(board.snapshot(id), initial);
  }
  play(board, [["first", "play:0"]]);
  const next = board.snapshot(id);
  assert.equal(board.apply("second", "play:0"), false);
  assert.equal(board.apply("first", "play:360"), false);
  assert.equal(board.snapshot(id), next);
  play(board, [["second", "play:360"]]);
  assert.equal(restoreGame(board.snapshot(id))?.board[360], white);
});

test("Go LAN captures legally and rebuilds superko through reset, dispute and resume", () => {
  const board = createLanBoard();
  const history = [39, 40, 21, 58, 41, 60, 360, 78, 59].map((point, i): Step =>
    [i % 2 ? "second" : "first", `play:${point}`]);
  history.push(["second", "pass"], ["first", "pass"], ["first", "mark:59"], ["second", "confirm"], ["first", "resume"]);
  play(board, history);
  const captured = board.snapshot(id);
  const game = restoreGame(captured)!;
  assert.equal(game.captured[black], 1);
  assert.equal(game.board[40], 0);
  assert.equal(game.turn, white);
  assert.equal(game.passes, 0);
  assert.equal(game.dead.size, 0);
  assert.equal(game.confirmed.size, 0);
  assert.equal(board.apply("second", "play:40"), false);
  assert.equal(board.snapshot(id), captured);
  board.reset();
  assert.equal(restoreGame(board.snapshot(id))?.actions.length, 0);
  play(board, history);
  assert.equal(board.apply("second", "play:40"), false);
  assert.equal(board.snapshot(id), captured);

  board.reset();
  play(board, [["first", "play:1"], ["second", "pass"], ["first", "play:19"]]);
  const corner = board.snapshot(id);
  assert.equal(board.apply("second", "play:0"), false);
  assert.equal(board.snapshot(id), corner);
});

test("Go LAN review lets both seats mark, clears approvals on edit, and archives exact scoring", () => {
  const board = createLanBoard();
  const history: Step[] = [
    ["first", "play:0"], ["second", "play:1"], ["first", "play:19"], ["second", "play:2"],
    ["first", "pass"], ["second", "pass"], ["second", "mark:2"], ["first", "confirm"],
  ];
  play(board, history);
  const review = board.snapshot(id);
  assert.deepEqual([...restoreGame(review)!.dead].sort(), [1, 2]);
  assert.match(board.status().text, /1\/2/);
  for (const [side, action] of [["first", "confirm"], ["second", "mark:360"], ["second", "play:360"], ["first", "pass"]] as const) {
    assert.equal(board.apply(side, action), false);
    assert.equal(board.snapshot(id), review);
  }
  const edits: Step[] = [["first", "mark:1"], ["second", "mark:2"]];
  play(board, edits);
  assert.match(board.status().text, /0\/2/);
  const approvals: Step[] = [["second", "confirm"], ["first", "confirm"]];
  play(board, approvals);
  const final = board.snapshot(id);
  assert.equal(board.status().ended, true);
  assert.equal(board.status().text, describeRecord(final).result);
  assert.equal(score(restoreGame(final)!).winner, black);
  assert.equal(board.apply("second", "resume"), false);
  assert.equal(board.snapshot(id, "first"), final);
  board.reset();
  play(board, [...history, ...edits, ...approvals]);
  assert.equal(board.snapshot(id), final);
});

test("Go LAN resignation archives the named seat without extra passes or changes to the adapter", () => {
  const board = createLanBoard();
  play(board, [["first", "play:360"]]);
  const before = board.snapshot(id);
  const outOfTurn = board.snapshot(id, "first");
  assert.deepEqual(describeRecord(outOfTurn), {
    title: "围棋 · 19 路", moves: 1, result: "白方胜（黑方认输）", finished: true,
  });
  const replay = replayRecord(outOfTurn);
  assert.deepEqual(replay.nextAction(1), { type: "resign", color: black });
  assert.equal(replay.seek(2).turn, white);
  assert.equal(replay.seek(1).phase, "play");
  assert.deepEqual(restoreGame(board.snapshot(id, "second"))!.actions.at(-1), { type: "resign" });
  assert.equal(board.snapshot(id), before);
  play(board, [["second", "pass"], ["first", "pass"]]);
  const review = board.snapshot(id);
  assert.equal(describeRecord(board.snapshot(id, "first")).result, "白方胜（黑方认输）");
  assert.equal(board.snapshot(id), review);
  const malformed = JSON.parse(outOfTurn);
  malformed.actions.at(-1).color = 3;
  assert.equal(restoreGame(JSON.stringify(malformed)), null);
});
