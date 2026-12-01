import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BLACK, WHITE, InitialPositionSFEN, afterMove, declare, legalMoves, makePly, matchResult, readPosition,
  type Ply,
} from "../src/shogi";
import { solveMate } from "../src/tsume";

const moves = (sfen: string) => [...legalMoves(readPosition(sfen))].map(move => move.usi);
const empty = "9/9/9/9/9/9/9";

test("standard opening exposes 30 legal moves", () => {
  assert.equal(moves(InitialPositionSFEN.STANDARD).length, 30);
});

test("dropping a second unpromoted pawn or a dead-rank pawn is illegal", () => {
  const legal = moves("4k4/9/9/9/9/9/4P4/9/4K4 b P 1");
  assert.ok(legal.includes("P*4d"));
  assert.ok(!legal.includes("P*5d"));
  assert.ok(!legal.includes("P*4a"));
});

test("entering the last rank with a pawn requires promotion", () => {
  const legal = moves("8k/4P4/9/9/9/9/9/9/4K4 b - 1");
  assert.ok(legal.includes("5b5a+"));
  assert.ok(!legal.includes("5b5a"));
});

test("moving a pinned gold sideways exposes its king", () => {
  const legal = moves("k3r4/9/9/9/9/9/9/4G4/4K4 b - 1");
  assert.ok(legal.includes("5h5g"));
  assert.ok(!legal.includes("5h4h"));
});

test("a pawn drop mate is illegal while a corresponding rook drop mates", () => {
  const sfen = "3lkl3/9/3G1G3/9/9/9/9/9/4K4 b RP 1";
  const pos = readPosition(sfen);
  assert.ok(![...legalMoves(pos)].some(move => move.usi === "P*5b"));
  const rook = [...legalMoves(pos)].find(move => move.usi === "R*5b");
  assert.ok(rook);
  assert.deepEqual(matchResult(sfen, [], afterMove(pos, rook)), { winner: BLACK, reason: "mate" });
  assert.equal(solveMate(pos.clone(), BLACK, 0), null);
  assert.equal(solveMate(pos.clone(), BLACK, 1)?.length, 1);
});

function repeat(initial: string, cycle: string[]) {
  let position = readPosition(initial);
  const line: Ply[] = [];
  for (let i = 0; i < 3; i++) {
    for (const notation of cycle) {
      const move = [...legalMoves(position)].find(candidate => candidate.usi === notation);
      assert.ok(move, notation);
      assert.equal(matchResult(initial, line, position), undefined);
      position = afterMove(position, move);
      line.push(makePly(move, position));
    }
  }
  return matchResult(initial, line, position);
}

test("four complete repetitions draw, including the initial position", () => {
  assert.deepEqual(repeat("4k4/" + empty + "/4K4 b - 1", ["5i4i", "5a4a", "4i5i", "4a5a"]), {
    winner: null, reason: "repetition",
  });
});

test("the side giving continuous check loses the repeated position", () => {
  assert.deepEqual(repeat("4k4/9/5R3/9/9/9/9/9/4K4 b - 1", ["4c5c", "5a4a", "5c4c", "4a5a"]), {
    winner: WHITE, reason: "perpetual",
  });
});


test("entering king requires 24 points to restart and 31 to win", () => {
  const board = "4K4/GGSSNNLL1/PP7/9/9/9/9/9/4k4 b ";
  const position = (hands: string) => readPosition(board + hands + " 1");
  assert.deepEqual(declare(position("2R2BP2g2s2n2l15p")), { winner: BLACK, reason: "declaration" });
  assert.deepEqual(declare(position("2R2B2g2s2n2l16p")), { winner: null, reason: "declaration" });
  assert.deepEqual(declare(position("RB4Prb2g2s2n2l12p")), { winner: null, reason: "declaration" });
  assert.deepEqual(declare(position("RB3Prb2g2s2n2l13p")), { winner: WHITE, reason: "invalidDeclaration" });
});

test("500-move adjudication waits until check is lifted", () => {
  const check = readPosition("4k4/9/4R4/9/9/9/9/9/4K4 w - 1");
  const line: Ply[] = Array.from({ length: 500 }, () => ({
    usi: "5d5c", label: "", position: InitialPositionSFEN.STANDARD, check: true, side: BLACK,
  }));
  assert.equal(check.checked, true);
  assert.equal(matchResult(InitialPositionSFEN.STANDARD, line, check), undefined);
  const reply = [...legalMoves(check)].find(move => move.usi === "5a4a");
  assert.ok(reply);
  const escaped = afterMove(check, reply);
  assert.deepEqual(matchResult(InitialPositionSFEN.STANDARD, [...line, makePly(reply, escaped)], escaped), {
    winner: null, reason: "impasse",
  });
});
