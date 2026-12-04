import assert from "node:assert/strict";
import { test } from "node:test";
import { basicMove, engineMove, restoreCpu, saveCpu } from "../src/variants/xiangqi/cpu";
import { dailyMate } from "../src/variants/xiangqi/daily";
import { parseIccs } from "../src/variants/xiangqi/record";
import { XiangqiGame, isLegal } from "../src/variants/xiangqi/rules";

test("the independent match wire format preserves the human seat and turn", () => {
  const game = new XiangqiGame();
  assert.ok(game.play(...parseIccs("b2e2")!));
  for (const human of ["red", "black"] as const) {
    for (const difficulty of ["beginner", "standard"] as const) {
      const restored = restoreCpu(saveCpu({ human, difficulty, game }))!;
      assert.equal(restored.human, human);
      assert.equal(restored.difficulty, difficulty);
      assert.equal(restored.game.position.turn, "black");
      assert.equal(restored.game.serialize(), game.serialize());
    }
  }
  const old = { version: 1, human: "red", game: game.serialize(), waitAfterUndo: true };
  assert.equal(restoreCpu(JSON.stringify(old))?.difficulty, "standard");
  assert.equal(restoreCpu(JSON.stringify(old))?.waitAfterUndo, true);
  assert.equal(restoreCpu(JSON.stringify({ ...old, difficulty: "expert" })), null);
  assert.equal(restoreCpu(JSON.stringify({ ...old, difficulty: null })), null);
  assert.equal(restoreCpu(game.serialize()), null);
  assert.equal(restoreCpu('{"version":1,"human":"white","game":"{}"}'), null);
});

test("Pikafish bestmove passes the same local legality checks as human moves", () => {
  const game = new XiangqiGame();
  assert.deepEqual(engineMove(["info depth 10 score cp 50 pv b2e2", "bestmove b2e2 ponder h9g7"], game), parseIccs("b2e2"));
  for (const line of ["bestmove 0000", "bestmove h9g7", "bestmove a0a4", "bestmove: b2e2", "info pv b2e2"]) {
    assert.equal(engineMove([line], game), null);
  }
  assert.equal(engineMove(["bestmove b2e2", "bestmove 0000"], game), null);
});

test("Pikafish beginner chooses a legal close alternative on a comparable score", () => {
  const game = new XiangqiGame();
  assert.ok(game.play(...parseIccs("b2e2")!));
  const best = "info depth 10 multipv 1 score cp -27 pv b9c7 b0c2";
  const candidate = "info depth 10 multipv 2 score cp -42 pv b7e7 b0c2";
  const last = "bestmove b9c7 ponder b0c2";
  assert.deepEqual(engineMove([best, candidate, last], game, "standard"), parseIccs("b9c7"));
  assert.deepEqual(engineMove([best, candidate, last], game, "beginner"), parseIccs("b7e7"));
  for (const rejected of [
    candidate.replace("b7e7", "e2e3"), candidate.replace("depth 10", "depth 9"),
    candidate.replace("-42", "-128"), candidate.replace("-42", "-42 upperbound"),
    candidate.replace("cp -42", "mate -2"), candidate.replace("b7e7", "b9c7"),
  ]) {
    assert.deepEqual(engineMove([best, rejected, last], game, "beginner"), parseIccs("b9c7"));
  }
  assert.deepEqual(engineMove([best.replace("cp -27", "mate 2"), candidate, last], game, "beginner"), parseIccs("b9c7"));
  assert.equal(game.history.length, 1);
});

test("CPU undo can pause even before the first move and persists only for a computer turn", () => {
  const game = new XiangqiGame();
  assert.ok(game.play(...parseIccs("b2e2")!));
  const opening = game.withoutLastMove()!;
  const raw = saveCpu({ human: "black", difficulty: "beginner", game: opening, waitAfterUndo: true });
  const restored = restoreCpu(raw)!;
  assert.equal(restored.waitAfterUndo, true);
  assert.equal(restored.difficulty, "beginner");
  assert.equal(restored.game.history.length, 0);
  assert.equal(restored.game.position.turn, "red");
  assert.equal(restoreCpu(saveCpu({ human: "black", difficulty: "standard", game: opening }))?.waitAfterUndo, undefined);
  assert.equal(restoreCpu(raw.replace('"human":"black"', '"human":"red"')), null);
});

test("the basic opponent returns a legal move without mutating the position, and takes an immediate win", () => {
  const opening = new XiangqiGame();
  const reply = basicMove(opening);
  assert.ok(reply && isLegal(opening.position, ...reply));
  assert.equal(opening.history.length, 0);
  const game = new XiangqiGame(dailyMate(new Date(2026, 11, 3)).position);
  const finish = basicMove(game);
  assert.ok(finish);
  assert.ok(game.play(...finish));
  assert.equal(game.result?.winner, "red");
  assert.ok(game.result?.reason === "mate" || game.result?.reason === "stalemate");
  assert.equal(basicMove(game), null);
});

test("the basic opponent uses the selected reply horizon on a position where it affects the move", () => {
  const game = new XiangqiGame();
  for (const token of ["b2b9", "a9b9"]) assert.ok(game.play(...parseIccs(token)!));
  assert.deepEqual(basicMove(game, "beginner"), parseIccs("h2h9"));
  assert.deepEqual(basicMove(game, "standard"), parseIccs("h2e2"));
  assert.equal(game.history.length, 2);
});

test("copy, restore and terminal lockdown retain the table's fourth-repetition evidence", () => {
  const game = new XiangqiGame();
  const travel = ["b0c2", "b9c7", "c2b0", "c7b9"];
  for (const token of [...travel, ...travel, ...travel.slice(0, 3)]) assert.ok(game.play(...parseIccs(token)!));
  const last = parseIccs(travel[3]!)!;
  const trial = game.fork();
  assert.ok(trial.play(...last));
  assert.equal(game.result, null);
  assert.ok(game.play(...last));
  assert.deepEqual(game.result, { reason: "repetition", winner: null });
  const restored = restoreCpu(saveCpu({ human: "red", difficulty: "standard", game }))!.game;
  assert.deepEqual(restored.result, game.result);
  assert.equal(engineMove(["bestmove a3a4"], restored), null);
  assert.equal(basicMove(restored), null);
});
