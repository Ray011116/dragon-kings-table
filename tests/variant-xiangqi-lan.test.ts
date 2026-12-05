import assert from "node:assert/strict";
import { test } from "node:test";
import { describeRecord, importRecord, replayRecord } from "../src/variants/xiangqi/record";
import { restore } from "../src/variants/xiangqi/rules";

test("LAN identity distinguishes identical mainlines and survives canonical restore", () => {
  const local = importRecord("b2b9 a9b9");
  const game = restore(local)!;
  const shared = game.serialize({ id: "room-game-1" });
  assert.deepEqual(JSON.parse(shared), { ...JSON.parse(local), lanId: "room-game-1" });
  assert.equal(restore(shared)?.serialize(), shared);
  assert.notEqual(game.serialize({ id: "room-game-2" }), shared);
  assert.equal(game.serialize(), local);
  assert.deepEqual(replayRecord(shared), replayRecord(local));
});

test("resignation archives preserve both seats' winner and the final board", () => {
  const local = importRecord("b2b9");
  const game = restore(local)!;
  for (const [resigned, winner, result] of [
    ["red", "black", "黑方胜 · 红方认输"],
    ["black", "red", "红方胜 · 黑方认输"],
  ] as const) {
    const raw = game.serialize({ id: "session", resigned });
    assert.deepEqual(describeRecord(raw), { title: "中国象棋", moves: 1, result, finished: true });
    assert.deepEqual(replayRecord(raw).result, { reason: "resignation", winner });
    assert.deepEqual(replayRecord(raw).positions, replayRecord(local).positions);
    const restored = restore(raw)!;
    assert.equal(restored.serialize(), raw);
    assert.equal(restored.play(...replayRecord(importRecord("b2b9 a9b9")).history[1]!.move), false);
  }
  assert.equal(game.result, null);
  assert.equal(game.serialize(), local);
  const opening = restore('{"version":1,"moves":[]}')!;
  assert.deepEqual(describeRecord(opening.serialize({ id: "opening", resigned: "black" })), {
    title: "中国象棋", moves: 0, result: "红方胜 · 黑方认输", finished: true,
  });
});

test("invalid resignation metadata cannot replace a natural terminal record", () => {
  const cycle = " b9c7 b0c2 c7b9 c2b0";
  const game = restore(importRecord("a3a4" + cycle.repeat(3)))!;
  const raw = game.serialize({ id: "session", resigned: "red" });
  assert.equal(Object.hasOwn(JSON.parse(raw), "resigned"), false);
  assert.equal(describeRecord(raw).result, "和棋 · 四次重复");
  for (const patch of [{ resigned: "red" }, { lanId: 42 }, { resigned: null }, { resigned: "first" }]) {
    assert.equal(restore(JSON.stringify({ ...JSON.parse(raw), ...patch })), null);
  }
  assert.equal(restore('{"version":1,"moves":[],"resigned":"first"}'), null);
});
