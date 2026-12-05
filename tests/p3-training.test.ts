import assert from "node:assert/strict";
import { test } from "node:test";
import { countNotExistingPieces } from "tsshogi";
import { commitMove, createGame, findLegalMove, positionOf } from "../src/game";
import { BLACK, WHITE, InitialPositionSFEN, Square, afterMove, handTypes, legalMoves, movesFrom, readPosition, type Position } from "../src/shogi";
import { endgames, lessons, puzzles, rules } from "../src/training-content";
import { analyzeMate, analyzePuzzleReply } from "../src/tsume";

// Comparing the extremes bounds every interpretation between all legal blocks
// and no blocks from hand. Sound solution trees in this bank need no pruning.
function auditMate(position: Position, remaining: number): number {
  const full = analyzeMate(position, BLACK, remaining);
  const withoutBlocks = analyzeMate(position, BLACK, remaining, { omitDefenderDrops: true });
  assert.notEqual(full.status, "limit");
  assert.equal(full.status, withoutBlocks.status, position.sfen);
  if (full.status !== "mate" || withoutBlocks.status !== "mate") return 0;
  assert.equal(full.line.length, withoutBlocks.line.length);
  const moves = [...legalMoves(position)];
  if (position.color === WHITE) assert(moves.every(move => typeof move.from !== "string"), position.sfen);
  if (full.line.length === 0) return 1;
  return moves.reduce((valid, move) => {
    const next = afterMove(position, move);
    return valid + (position.color === BLACK && !next.checked ? 0 : auditMate(next, remaining - 1));
  }, 0);
}

test("the thirty puzzles have the exact advertised mate lengths under every legal defense", () => {
  assert.deepEqual([1, 3, 5].map(n => puzzles.filter(puzzle => puzzle.plies === n).length), [10, 10, 10]);
  let alternative = false;
  for (const puzzle of puzzles) {
    const root = readPosition(puzzle.initial);
    assert.equal(root.color, BLACK);
    assert(!root.board.isChecked(WHITE));
    const missing = countNotExistingPieces(root);
    assert(handTypes.every(type => missing[type] === 0), puzzle.id);
    const result = analyzeMate(root, BLACK, puzzle.plies);
    assert(result.status === "mate", puzzle.id);
    assert.equal(result.line.length, puzzle.plies, puzzle.id);
    assert.equal(analyzeMate(root, BLACK, puzzle.plies - 1).status, "no-mate");
    assert(auditMate(root, puzzle.plies) > 0, puzzle.id);
    let wins = 0;
    for (const move of legalMoves(root)) {
      const next = afterMove(root, move);
      if (next.checked && analyzeMate(next, BLACK, puzzle.plies - 1).status === "mate") wins++;
    }
    alternative ||= wins > 1;
    let position = root.clone();
    for (const notation of result.line) {
      const move = findLegalMove(position, notation);
      assert(move);
      position = afterMove(position, move);
      if (move.color === BLACK) assert(position.checked);
    }
    assert(![...legalMoves(position)].length);
    assert(handTypes.every(type => !position.blackHand.count(type)));
    assert.equal(root.sfen, puzzle.initial);
  }
  assert(alternative, "the bank must also accept more than one legal solution where available");
});

test("Mino castle lesson starts from a legal opening and assembles the king, silver and golds", () => {
  const lesson = lessons.find(item => item.id === "opening-mino")!;
  let position = readPosition(InitialPositionSFEN.STANDARD);
  const play = (usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    position = afterMove(position, move);
  };
  ["7g7f", "3c3d", "6g6f", "8c8d", "2h6h", "8d8e", "5i4h", "6a5b", "4h3h", "5a4b"].forEach(play);
  assert.deepEqual(lesson.steps.map(step => step.accepted), [["3h2h"], ["3i3h"], ["6i5h"]]);
  for (const step of lesson.steps) {
    assert.equal(position.color, BLACK);
    assert.equal(position.sfen, step.initial);
    play(step.accepted[0]!);
    if (step.reply) play(step.reply);
  }
  for (const [file, rank, type] of [[2, 8, "king"], [3, 8, "silver"], [4, 9, "gold"], [5, 8, "gold"], [6, 8, "rook"]] as const) {
    const piece = position.board.at(new Square(file, rank));
    assert.equal(piece?.color, BLACK);
    assert.equal(piece?.type, type);
  }
});

test("high Mino develops an existing Mino and blocks the bishop when a knight drop threatens", () => {
  const lesson = lessons.find(item => item.id === "opening-high-mino")!;
  assert.equal(lesson.steps.length, 5);
  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const prefix = ["7g7f", "3c3d", "6g6f", "8c8d", "2h6h", "8d8e", "5i4h", "6a5b", "4h3h", "5a4b",
    "3h2h", "4b3b", "3i3h", "7c7d", "6i5h", "5c5d"];
  const mino = prefix.reduce(play, readPosition(InitialPositionSFEN.STANDARD));
  let position = mino;
  const quiet = lesson.steps.slice(0, 4);
  assert.deepEqual(quiet.map(step => step.accepted), [["4g4f"], ["5h4g"], ["3g3f"], ["2i3g"]]);
  for (const step of quiet) {
    assert.equal(position.sfen, step.initial);
    position = play(position, step.accepted[0]!);
    if (step.reply) position = play(position, step.reply);
  }
  for (const [file, rank, type] of [[2, 8, "king"], [3, 8, "silver"], [4, 9, "gold"], [6, 8, "rook"]] as const) {
    const square = new Square(file, rank);
    assert.equal(position.board.at(square)?.color, BLACK);
    assert.equal(position.board.at(square)?.type, type);
    assert.equal(mino.board.at(square)?.type, type);
  }
  assert.equal(mino.board.at(new Square(5, 8))?.type, "gold");
  assert.equal(position.board.at(new Square(5, 8)), null);
  assert.equal(position.board.at(new Square(4, 7))?.type, "gold");
  assert.equal(position.board.at(new Square(3, 7))?.type, "knight");

  const defense = lesson.steps[4]!;
  const urgent = readPosition(defense.initial);
  assert(defense.mistake);
  const deferred = play(play(urgent, defense.mistake.usi), "N*3f");
  assert(deferred.checked);
  assert.equal(findLegalMove(deferred, "3g3f"), undefined);
  const block = play(urgent, defense.accepted[0]!);
  const pawnCapture = play(play(block, "N*3f"), "3g3f");
  assert.equal(pawnCapture.hand(BLACK).count("knight"), 1);
  const raisedGold = play(play(block, "5e4f"), "5h4g");
  const goldCapture = play(play(raisedGold, "N*3f"), "4g3f");
  assert.equal(goldCapture.hand(BLACK).count("knight"), 1);
});

test("silver crown advances a real Mino and uses the gold-silver connection in both directions", () => {
  const lesson = lessons.find(item => item.id === "opening-silver-crown")!;
  assert.equal(lesson.topic, "castle");
  assert.equal(lesson.steps.length, 8);
  const [defend, breakGold, breakSilver] = lesson.steps.slice(5);
  assert(defend?.mistake && breakGold?.reply && breakSilver);
  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const prefix = ["7g7f", "3c3d", "6g6f", "8c8d", "2h6h", "8d8e", "5i4h", "6a5b", "4h3h", "5a4b",
    "3h2h", "4b3b", "3i3h", "7c7d", "6i5h", "5c5d"];
  let position = prefix.reduce(play, readPosition(InitialPositionSFEN.STANDARD));
  for (const step of lesson.steps.slice(0, 5)) {
    assert.equal(position.sfen, step.initial);
    position = play(position, step.accepted[0]!);
    if (step.reply) position = play(position, step.reply);
  }
  for (const [file, rank, type] of [[2, 8, "king"], [2, 7, "silver"], [3, 8, "gold"], [4, 7, "gold"]] as const) {
    const piece = position.board.at(new Square(file, rank));
    assert.equal(piece?.type, type);
    assert.equal(piece.color, BLACK);
  }
  const exposed = readPosition(defend.initial);
  const delayed = [defend.mistake.usi, "5i2i+"].reduce(play, exposed);
  assert(delayed.checked);
  assert.equal(delayed.hand(WHITE).count("knight"), 1);
  assert(!findLegalMove(delayed, "2h2i"));
  const threatRemoved = play(exposed, defend.accepted[0]!);
  assert.equal(threatRemoved.hand(BLACK).count("rook"), 1);
  assert.equal(analyzeMate(threatRemoved, WHITE, 1).status, "no-mate");

  const check = play(readPosition(breakGold.initial), breakGold.accepted[0]!);
  assert(check.checked);
  assert.equal(check.hand(WHITE).count("gold"), 1);
  assert.deepEqual([...legalMoves(check)].map(move => move.usi).sort(), ["2g3h", "2h1h"]);
  const escaped = ["2h1h", "3h2h"].reduce(play, check);
  assert(escaped.checked);
  assert(legalMoves(escaped).next().done);
  const silverRecapture = play(check, breakGold.reply);
  assert.equal(silverRecapture.sfen, breakSilver.initial);
  assert.deepEqual(breakSilver.accepted, ["6h3h", "6h3h+"]);
  for (const usi of breakSilver.accepted) {
    const result = play(silverRecapture, usi);
    assert(result.checked);
    assert.equal(result.hand(WHITE).count("silver"), 1);
    assert(!findLegalMove(result, "2h3h"));
    assert.deepEqual([...legalMoves(result)].map(move => move.usi), usi.endsWith("+") ? [] : ["2h2g"]);
  }
});

test("Yagura reaches the same gold castle in either quiet order and prepares for an eighth-file attack", () => {
  const lesson = lessons.find(item => item.id === "opening-yagura")!;
  const [gold, shift, enter, prepare, exchange, capture] = lesson.steps;
  assert.equal(lesson.steps.length, 6);
  assert(gold?.reply && gold.mistake && shift?.reply && enter && prepare?.reply && prepare.mistake && exchange?.reply && capture);
  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const prefix = ["7g7f", "8c8d", "6g6f", "3c3d", "7i6h", "7a6b", "5g5f", "5c5d", "6h7g", "4c4d",
    "6i7h", "4a3b", "4i5h", "5a4a", "5i6i", "6a5b", "8h7i", "3a4b", "7i6h", "7c7d"];
  const start = prefix.reduce(play, readPosition(InitialPositionSFEN.STANDARD));
  let position = start;
  for (const step of [gold, shift, enter]) {
    assert.equal(position.sfen, step.initial);
    position = play(position, step.accepted[0]!);
    if (step.reply) position = play(position, step.reply);
  }
  for (const [file, rank, type] of [[8, 8, "king"], [7, 7, "silver"], [7, 8, "gold"], [6, 7, "gold"],
    [6, 8, "bishop"], [2, 8, "rook"], [7, 6, "pawn"], [6, 6, "pawn"]] as const) {
    const piece = position.board.at(new Square(file, rank));
    assert.equal(piece?.color, BLACK);
    assert.equal(piece?.type, type);
  }
  const alternate = [gold.mistake.usi, gold.reply, gold.accepted[0]!, shift.reply, enter.accepted[0]!].reduce(play, start);
  assert.equal(alternate.sfen, position.sfen);

  const urgent = readPosition(prepare.initial);
  const rookOnEightSix = [prepare.mistake.usi, prepare.reply, exchange.accepted[0]!, exchange.reply].reduce(play, urgent);
  const target = new Square(8, 6);
  assert.equal(rookOnEightSix.board.at(target)?.type, "rook");
  assert.equal(rookOnEightSix.board.at(target)?.color, WHITE);
  assert(!rookOnEightSix.board.hasPower(target, BLACK));
  position = urgent;
  for (const step of [prepare, exchange, capture]) {
    assert.equal(position.sfen, step.initial);
    position = play(position, step.accepted[0]!);
    if (step.reply) position = play(position, step.reply);
  }
  assert.equal(position.board.at(target)?.type, "silver");
  assert.equal(position.hand(BLACK).count("rook"), 1);
});

test("static-rook Anaguma opens the corner, connects its defenders, and answers the edge attack", () => {
  const lesson = lessons.find(item => item.id === "opening-anaguma")!;
  assert.equal(lesson.topic, "castle");
  assert.equal(lesson.steps.length, 8);
  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const opening = ["7g7f", "3c3d", "2g2f", "4c4d", "3i4h", "8b4b", "5i6h", "5a6b", "6h7h", "6b7b"];
  let position = opening.reduce(play, readPosition(InitialPositionSFEN.STANDARD));
  const formation = lesson.steps.slice(0, 6);
  assert.deepEqual(formation.map(step => step.accepted), [["8h7g"], ["7h8h"], ["9i9h"], ["8h9i"], ["7i8h"], ["6i7i"]]);
  for (const step of formation) {
    assert.equal(position.sfen, step.initial);
    position = play(position, step.accepted[0]!);
    if (step.reply) position = play(position, step.reply);
  }
  for (const [file, rank, type] of [[7, 7, "bishop"], [9, 8, "lance"], [9, 9, "king"], [8, 8, "silver"],
    [7, 9, "gold"], [2, 8, "rook"]] as const) {
    const piece = position.board.at(new Square(file, rank));
    assert.equal(piece?.color, BLACK);
    assert.equal(piece?.type, type);
  }
  assert.equal(position.board.at(new Square(4, 2))?.type, "rook");
  assert.equal(position.board.at(new Square(4, 2))?.color, WHITE);

  const [defense, capture] = lesson.steps.slice(6);
  assert(defense?.mistake && defense.reply && capture);
  const threat = readPosition(defense.initial);
  const tooEarly = play(threat, defense.mistake.usi);
  const pawnCheck = play(tooEarly, "9f9g+");
  assert(pawnCheck.checked);
  const dragonCheck = play(play(pawnCheck, "9h9g"), "9b9g+");
  assert(dragonCheck.checked);
  assert.equal(dragonCheck.board.at(new Square(9, 7))?.type, "dragon");
  assert.equal(findLegalMove(dragonCheck, "8h9g"), undefined);
  const withoutBishop = dragonCheck.clone();
  withoutBishop.board.remove(new Square(7, 5));
  assert(findLegalMove(withoutBishop, "8h9g"), "the bishop supports the invading dragon");

  const pawnTakes = play(threat, defense.accepted[0]!);
  const rookRetakes = play(pawnTakes, defense.reply);
  assert.equal(rookRetakes.sfen, capture.initial);
  const safe = play(rookRetakes, capture.accepted[0]!);
  assert.equal(safe.hand(BLACK).count("rook"), 1);
  assert.equal(safe.board.at(new Square(8, 8))?.type, "king");
});

test("fourth-file rook lesson derives its four frames from a legal opening and both plans are playable", () => {
  const lesson = lessons.find(item => item.id === "opening-against-fourth-file")!;
  function follow(initial: Position, moves: readonly string[]) {
    return moves.reduce((position, usi) => {
      const move = findLegalMove(position, usi);
      assert(move, usi);
      return afterMove(position, move);
    }, initial);
  }
  let position = follow(readPosition(InitialPositionSFEN.STANDARD), ["7g7f", "3c3d", "2g2f", "4c4d", "3i4h", "8b4b"]);
  assert.equal(position.board.at(new Square(4, 2))?.color, WHITE);
  assert.equal(position.board.at(new Square(4, 2))?.type, "rook");
  assert.equal(position.board.at(new Square(2, 8))?.color, BLACK);
  assert.equal(position.board.at(new Square(2, 8))?.type, "rook");
  for (const step of lesson.steps.slice(0, -1)) {
    assert.equal(position.sfen, step.initial);
    assert(step.reply);
    position = follow(position, [step.accepted[0]!, step.reply]);
  }
  assert.equal(lesson.steps.length, 4);
  assert.equal(position.sfen, lesson.steps.at(-1)?.initial);
  assert.deepEqual(lesson.steps.at(-1)?.accepted, ["8h7g"]);
  const castle = follow(position, ["8h7g", "7b8b", "7h8h"]);
  const quick = follow(position, ["4g4f", "7b8b", "4f4e"]);
  const opensDiagonal = follow(position, ["8h7g", "4d4e"]);
  assert.equal(castle.board.at(new Square(8, 8))?.type, "king");
  assert.equal(quick.board.at(new Square(4, 5))?.color, BLACK);
  assert(findLegalMove(opensDiagonal, "7g3c+"), "white's push permits a bishop exchange");
});

test("fourth-file ranging rook develops Mino or guards the eighth file according to the opponent's choice", () => {
  const lesson = lessons.find(item => item.id === "opening-fourth-file-rook")!;
  assert.equal(lesson.topic, "opening");
  assert.equal(lesson.steps.length, 7);
  const [swing, kingFirst, , , , defend, exchange] = lesson.steps;
  assert(swing?.reply && kingFirst && defend?.mistake && defend.reply && exchange);
  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const opening = ["7g7f", "8c8d", "6g6f", "3c3d"].reduce(play, readPosition(InitialPositionSFEN.STANDARD));
  assert.equal(opening.sfen, swing.initial);
  const rookRanged = play(opening, swing.accepted[0]!);
  const steady = play(rookRanged, swing.reply);
  assert.equal(steady.sfen, kingFirst.initial);
  const quietSteps = lesson.steps.slice(1, 5);
  let position = steady;
  for (const step of quietSteps) {
    assert.equal(position.sfen, step.initial);
    position = play(position, step.accepted[0]!);
    if (step.reply) position = play(position, step.reply);
  }
  for (const [file, rank, type] of [[6, 8, "rook"], [2, 8, "king"], [3, 8, "silver"], [4, 9, "gold"]] as const) {
    const piece = position.board.at(new Square(file, rank));
    assert.equal(piece?.color, BLACK);
    assert.equal(piece?.type, type);
  }
  assert.equal(position.board.at(new Square(8, 2))?.color, WHITE);
  assert.equal(position.board.at(new Square(8, 2))?.type, "rook");
  assert.equal(position.board.at(new Square(8, 4))?.type, "pawn");

  const urgent = play(rookRanged, "8d8e");
  assert.equal(urgent.sfen, defend.initial);
  const leftUnguarded = [defend.mistake.usi, defend.reply, "8g8f", "8b8f"].reduce(play, urgent);
  const contested = new Square(8, 6);
  assert.equal(leftUnguarded.board.at(contested)?.type, "rook");
  assert(!leftUnguarded.board.hasPower(contested, BLACK));
  const pawnPush = [defend.accepted[0]!, defend.reply].reduce(play, urgent);
  assert.equal(pawnPush.sfen, exchange.initial);
  assert.deepEqual(exchange.accepted, ["8g8f", "7g8f"]);
  for (const [take, retake] of [["8g8f", "7g8f"], ["7g8f", "8g8f"]] as const) {
    const capturedPawn = play(pawnPush, take);
    assert.equal(play(capturedPawn, "5a4b").board.at(new Square(8, 2))?.type, "rook");
    const capturedRook = ["8b8f", retake].reduce(play, capturedPawn);
    assert.equal(capturedRook.hand(BLACK).count("rook"), 1);
  }
});

test("third-file rook develops with a closed diagonal or replaces the bishop with a silver after the exchange", () => {
  const lesson = lessons.find(item => item.id === "opening-third-file-rook")!;
  const [open, close, turn, cover, , , recapture, urgent] = lesson.steps;
  assert.equal(lesson.topic, "opening");
  assert.equal(lesson.steps.length, 8);
  assert(open?.reply && close?.reply && turn && cover && recapture?.reply && recapture.mistake && urgent);

  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const initial = readPosition(InitialPositionSFEN.STANDARD);
  let position = initial;
  for (const step of lesson.steps.slice(0, 6)) {
    assert.equal(position.sfen, step.initial);
    position = play(position, step.accepted[0]!);
    if (step === close) assert(!findLegalMove(position, "2b8h+"));
    if (step === turn) assert.equal(position.board.at(new Square(7, 8))?.type, "rook");
    if (step === cover) {
      const caughtRook = ["8e8f", "8g8f", "8b8f", "7g8f"].reduce(play, position);
      assert.equal(caughtRook.hand(BLACK).count("rook"), 1);
    }
    if (step.reply) position = play(position, step.reply);
  }
  assert.equal(position.board.at(new Square(3, 8))?.type, "king");
  assert.equal(position.board.at(new Square(8, 2))?.type, "rook");

  const horse = [open.accepted[0]!, open.reply, "2h7h", "8c8d", "7i6h", "8d8e", "8h7g", "2b7g+"].reduce(play, initial);
  assert.equal(horse.sfen, recapture.initial);
  assert.equal(horse.board.at(new Square(7, 7))?.type, "horse");
  assert.equal(horse.hand(WHITE).count("bishop"), 1);
  assert.equal(play(horse, "7h7g").hand(BLACK).count("bishop"), 1);

  const lostCoverage = [recapture.mistake.usi, recapture.reply, "8g8f", "8b8f"].reduce(play, horse);
  assert.equal(lostCoverage.hand(BLACK).count("bishop"), 1);
  assert.equal(lostCoverage.board.at(new Square(8, 6))?.type, "rook");
  assert(![...legalMoves(lostCoverage)].some(move => move.to.sfen === "8f"));

  const silver = play(horse, recapture.accepted[0]!);
  assert.equal(silver.hand(BLACK).count("bishop"), 1);
  assert.equal(silver.board.at(new Square(7, 8))?.type, "rook");
  const pushed = play(silver, recapture.reply);
  assert.equal(pushed.sfen, urgent.initial);
  assert.deepEqual(urgent.accepted, ["8g8f", "7g8f"]);
  for (const [take, counter] of [["8g8f", "7g8f"], ["7g8f", "8g8f"]] as const) {
    const pawnTaken = play(pushed, take);
    assert.equal(pawnTaken.hand(BLACK).count("pawn"), 1);
    assert.equal(["8b8f", counter].reduce(play, pawnTaken).hand(BLACK).count("rook"), 1);
  }
});

test("central rook opens the fifth file safely or guards the bishop head when the threat changes", () => {
  const lesson = lessons.find(item => item.id === "opening-central-rook")!;
  const [advance, turn, , developBishop, , trade, recapture, guard, answer] = lesson.steps;
  assert.equal(lesson.topic, "opening");
  assert.equal(lesson.steps.length, 9);
  assert(advance && turn && developBishop && trade && recapture && guard?.reply && guard.mistake && answer);

  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };

  let position = readPosition(InitialPositionSFEN.STANDARD);
  let branch: Position | undefined;
  for (const step of lesson.steps.slice(0, 7)) {
    assert.equal(position.sfen, step.initial);
    assert.equal(step.accepted.length, 1);
    if (step === trade) assert(findLegalMove(position, "4h3h"));
    position = play(position, step.accepted[0]!);
    if (step === turn) {
      assert.equal(position.board.at(new Square(5, 8))?.type, "rook");
      assert.equal(position.board.at(new Square(8, 2))?.type, "rook");
      assert(findLegalMove(readPosition(turn.initial), "2h6h"));
    }
    if (step === developBishop) {
      branch = position;
      assert(position.board.hasPower(new Square(8, 6), BLACK));
    }
    if (step.reply) position = play(position, step.reply);
  }
  assert.equal(position.hand(BLACK).count("pawn"), 1);
  assert(![...legalMoves(position)].some(move => move.to.sfen === "5e"));
  const openedAfterTrade = play(position, "3c3d");
  assert(findLegalMove(openedAfterTrade, "5e5h"));
  const delayedRetreat = play(openedAfterTrade, "4h3h");
  assert.equal(play(delayedRetreat, "2b5e").hand(WHITE).count("rook"), 1);

  assert(branch);
  const pressure = ["7c7d", "6g6f", "7d7e", "7i6h", "3c3d"].reduce(play, branch);
  assert.equal(pressure.sfen, guard.initial);
  const premature = play(pressure, guard.mistake.usi);
  const bishopHead = new Square(7, 6);
  const missedHead = play(premature, guard.reply);
  assert(missedHead.board.hasPower(new Square(7, 7), WHITE));
  assert(![...legalMoves(missedHead)].some(move => move.to.sfen === bishopHead.sfen));
  const lostRook = ["5d5e", recapture.accepted[0]!, "2b5e"].reduce(play, premature);
  assert.equal(lostRook.hand(WHITE).count("rook"), 1);
  assert(![...legalMoves(lostRook)].some(move => move.to.sfen === "5e"));

  const reinforced = play(pressure, guard.accepted[0]!);
  assert(reinforced.board.hasPower(bishopHead, BLACK));
  const pawnTook = play(reinforced, guard.reply);
  assert.equal(pawnTook.sfen, answer.initial);
  const recovered = play(pawnTook, answer.accepted[0]!);
  assert.equal(recovered.hand(BLACK).count("pawn"), 1);
  assert.equal(recovered.board.at(bishopHead)?.type, "silver");
  assert.equal(recovered.board.at(new Square(7, 7))?.type, "bishop");
});

test("double-wing opening trades both rook pawns and distinguishes the two rook retreats", () => {
  const lesson = lessons.find(item => item.id === "opening-double-wing")!;
  const [push, take, retreat, exchange, reinforce, develop] = lesson.steps;
  assert.equal(lesson.topic, "opening");
  assert.equal(lesson.steps.length, 6);
  assert(push?.reply && take?.reply && retreat && exchange?.reply && reinforce?.reply && reinforce.mistake && develop);

  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const prefix = ["2g2f", "8c8d", "2f2e", "8d8e", "6i7h", "4a3b"];
  const start = prefix.reduce(play, readPosition(InitialPositionSFEN.STANDARD));
  assert.equal(start.sfen, push.initial);
  assert(start.board.hasPower(new Square(8, 7), BLACK));
  assert(start.board.hasPower(new Square(2, 3), WHITE));
  const whiteTook = [push.accepted[0]!, push.reply].reduce(play, start);
  assert.equal(whiteTook.sfen, take.initial);
  assert.equal(whiteTook.hand(WHITE).count("pawn"), 1);
  const blackTook = play(whiteTook, take.accepted[0]!);
  for (const color of [BLACK, WHITE]) assert.equal(blackTook.hand(color).count("pawn"), 1);
  const choice = play(blackTook, take.reply);
  assert.equal(choice.sfen, retreat.initial);
  assert.deepEqual(retreat.accepted, ["2d2f", "2d2h"]);

  const floating = play(choice, retreat.accepted[0]!);
  const withdrawn = play(choice, retreat.accepted[1]!);
  const whiteTrade = ["8e8f", exchange.accepted[0]!, exchange.reply];
  const defendedByRook = [...whiteTrade, "2f8f"].reduce(play, floating);
  assert.equal(defendedByRook.hand(BLACK).count("rook"), 1);
  const blockedRook = ["9c9d", "7g7f", ...whiteTrade].reduce(play, floating);
  assert(!findLegalMove(blockedRook, "2f8f"));
  const developSilver = ["9c9d", "3i3h", "1c1d", "3h2g", "7a6b"];
  assert(!findLegalMove(developSilver.reduce(play, floating), "2g2f"));
  assert(findLegalMove(developSilver.reduce(play, withdrawn), "2g2f"));

  const eighthFile = play(withdrawn, whiteTrade[0]!);
  assert.equal(eighthFile.sfen, exchange.initial);
  const bothTraded = whiteTrade.reduce(play, withdrawn);
  assert.equal(bothTraded.sfen, reinforce.initial);
  assert.equal(bothTraded.hand(BLACK).count("pawn"), 2);
  assert.equal(bothTraded.hand(WHITE).count("pawn"), 1);
  const exposed = [reinforce.mistake.usi, "8f8g+"].reduce(play, bothTraded);
  assert.equal(exposed.board.at(new Square(8, 7))?.type, "dragon");
  assert(![...legalMoves(exposed)].some(move => move.to.sfen === "8g"));

  const reinforced = play(bothTraded, reinforce.accepted[0]!);
  const capturedRook = ["8f8g+", "7h8g"].reduce(play, reinforced);
  assert.equal(capturedRook.hand(BLACK).count("rook"), 1);
  const ready = play(reinforced, reinforce.reply);
  assert.equal(ready.sfen, develop.initial);
  const silverUp = play(ready, develop.accepted[0]!);
  assert.equal(silverUp.board.at(new Square(3, 8))?.type, "silver");
  assert.equal(silverUp.board.at(new Square(7, 8))?.type, "gold");
});

test("bishop-exchange opening replays the exchange, rook retreat, and early eighth-file push", () => {
  const lesson = lessons.find(item => item.id === "opening-bishop-exchange")!;
  const [guard, prepare, recapture, retreat, earlyPush] = lesson.steps;
  assert.equal(lesson.topic, "opening");
  assert.equal(lesson.steps.length, 5);
  assert(guard?.reply && guard.mistake && prepare?.reply && recapture && retreat?.mistake && earlyPush);

  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const prefix = ["7g7f", "8c8d", "2g2f", "4a3b", "6i7h", "8d8e"];
  const start = prefix.reduce(play, readPosition(InitialPositionSFEN.STANDARD));
  assert.equal(start.sfen, guard.initial);
  const bishopUp = play(start, guard.accepted[0]!);
  const beforeTrade = play(bishopUp, guard.reply);
  assert.equal(beforeTrade.sfen, prepare.initial);
  assert.equal(beforeTrade.hand(BLACK).count("bishop"), 0);
  assert.equal(beforeTrade.hand(WHITE).count("bishop"), 0);
  const horse = [prepare.accepted[0]!, prepare.reply].reduce(play, beforeTrade);
  assert.equal(horse.sfen, recapture.initial);
  assert.equal(horse.board.at(new Square(7, 7))?.type, "horse");
  assert.equal(horse.hand(BLACK).count("bishop"), 0);
  assert.equal(horse.hand(WHITE).count("bishop"), 1);
  const exchanged = play(horse, recapture.accepted[0]!);
  for (const color of [BLACK, WHITE]) assert.equal(exchanged.hand(color).count("bishop"), 1);
  assert.equal(exchanged.board.at(new Square(7, 7))?.type, "silver");
  assert.equal(exchanged.board.at(new Square(2, 8))?.type, "rook");
  assert.equal(exchanged.board.at(new Square(8, 2))?.type, "rook");

  const secondFile = ["3a4b", "2f2e", "9c9d", "2e2d", "2c2d", "2h2d", "P*2c"].reduce(play, exchanged);
  assert.equal(secondFile.sfen, retreat.initial);
  const exposed = [retreat.mistake.usi, "B*4e"].reduce(play, secondFile);
  assert(exposed.board.hasPower(new Square(2, 7), WHITE));
  const bishopDropAttacks = (position: Position, target: Square) =>
    [...legalMoves(position)]
      .filter(move => move.usi.startsWith("B*"))
      .some(move => afterMove(position, move).board.hasPower(target, WHITE));
  for (const [usi, rank] of [["2d2e", 5], ["2d2f", 6], ["2d2g", 7]] as const) {
    assert(bishopDropAttacks(play(secondFile, usi), new Square(2, rank)), usi);
  }
  assert.deepEqual(retreat.accepted, ["2d2h"]);
  const safe = play(secondFile, retreat.accepted[0]!);
  assert(!bishopDropAttacks(safe, new Square(2, 8)));

  const withoutGuard = [guard.mistake.usi, "8e8f", "8g8f", "8b8f"].reduce(play, start);
  assert.equal(withoutGuard.board.at(new Square(8, 6))?.type, "rook");
  assert(![...legalMoves(withoutGuard)].some(move => move.to.sfen === "8f"));
  const pushed = play(bishopUp, "8e8f");
  assert.equal(pushed.sfen, earlyPush.initial);
  assert.deepEqual(earlyPush.accepted, ["8g8f", "7g8f"]);
  for (const [capture, response] of [["8g8f", "7g8f"], ["7g8f", "8g8f"]] as const) {
    const taken = play(pushed, capture);
    assert.equal(taken.hand(BLACK).count("pawn"), 1);
    const tookRook = ["8b8f", response].reduce(play, taken);
    assert.equal(tookRook.hand(BLACK).count("rook"), 1);
  }
});

test("middlegame threat lesson requires defense against a mate in one or permits a safe rook capture", () => {
  const lesson = lessons.find(item => item.id === "middlegame-immediate-threat")!;
  const [defend, attack] = lesson.steps;
  assert.equal(lesson.topic, "middlegame");
  assert.equal(lesson.steps.length, 2);
  assert(defend?.mistake && attack);

  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const asWhite = (sfen: string) => readPosition(sfen.replace(" b ", " w "));
  const threatened = readPosition(defend.initial);
  assert(!threatened.checked);
  const immediateMate = play(asWhite(defend.initial), "G*2i");
  assert(immediateMate.checked);
  assert(legalMoves(immediateMate).next().done);

  const tookSilver = play(threatened, defend.mistake.usi);
  assert.equal(tookSilver.hand(BLACK).count("silver"), 1);
  const missedMate = play(tookSilver, "G*1h");
  assert(missedMate.checked);
  assert(legalMoves(missedMate).next().done);

  assert.deepEqual(defend.accepted, ["G*2g", "G*3f"]);
  for (const usi of defend.accepted) {
    const blocked = play(threatened, usi);
    assert.equal(analyzeMate(blocked, WHITE, 1).status, "no-mate", usi);
    for (const drop of ["G*2i", "G*1h"]) {
      const checked = play(blocked, drop);
      assert(checked.checked);
      assert(findLegalMove(checked, "1i1h"), usi + " after " + drop);
    }
  }

  const opportunity = readPosition(attack.initial);
  assert.deepEqual(attack.accepted, ["4e7b", "4e7b+"]);
  assert.equal(analyzeMate(asWhite(attack.initial), WHITE, 1).status, "no-mate");
  for (const usi of attack.accepted) {
    const taken = play(opportunity, usi);
    assert.equal(taken.hand(BLACK).count("rook"), 1);
    assert.equal(analyzeMate(taken, WHITE, 1).status, "no-mate");
    assert(![...legalMoves(taken)].some(move => move.to.sfen === "7b"));
    assert(!play(taken, "4f4g").checked, "3g still blocks the diagonal after the white pawn advances");
  }
});


test("attack-defense speed lesson compares a defended threat, hisshi, and immediate mate", () => {
  const lesson = lessons.find(item => item.id === "middlegame-attack-defense-speed")!;
  const [defend, attack] = lesson.steps;
  assert.equal(lesson.topic, "middlegame");
  assert.equal(lesson.steps.length, 2);
  assert(defend && attack?.mistake);

  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const isMate = (position: Position) => position.checked && legalMoves(position).next().done === true;
  const asWhite = (sfen: string) => readPosition(sfen.replace(" b ", " w "));

  const threatened = readPosition(defend.initial);
  assert(!threatened.checked);
  assert(![...legalMoves(threatened)].some(move => afterMove(threatened, move).checked));
  assert(isMate(play(asWhite(defend.initial), "3h1h")));
  assert(isMate(play(asWhite(defend.initial), "4e1h+")));
  assert.deepEqual(defend.accepted, ["3g3h", "4i3h"]);
  for (const usi of defend.accepted) {
    const captured = play(threatened, usi);
    assert.equal(captured.hand(BLACK).count("rook"), 1);
    assert.equal(analyzeMate(captured, WHITE, 1).status, "no-mate", usi);
  }

  const race = readPosition(attack.initial);
  assert(!race.checked);
  const matingMoves = [...legalMoves(race)]
    .filter(move => isMate(afterMove(race, move)))
    .map(move => move.usi);
  assert.deepEqual([...attack.accepted].sort(), matingMoves.sort());
  assert.equal(matingMoves.length, 3);
  const ordinaryCheck = play(race, "8c8b");
  assert(ordinaryCheck.checked);
  assert.deepEqual([...legalMoves(ordinaryCheck)].map(move => move.usi), ["9a9b"]);

  const slower = play(race, attack.mistake.usi);
  assert(!slower.checked);
  assert(isMate(play(slower, "3h1h")));
  const replies = [...legalMoves(slower)];
  assert(replies.some(move => move.usi === "9a8a"), "white can try to move the king");
  for (const reply of replies) {
    const next = afterMove(slower, reply);
    if (!isMate(next)) {
      assert.equal(analyzeMate(next, BLACK, 1).status, "mate", reply.usi);
    }
  }
});

test("endgame approach seals escape before giving check and fails when the opponent can mate first", () => {
  const lesson = lessons.find(item => item.id === "endgame-approach-hisshi")!;
  const [restrict, finish, defend] = lesson.steps;
  assert.equal(lesson.topic, "endgame");
  assert.equal(lesson.steps.length, 3);
  assert(restrict?.reply && restrict.mistake && finish && defend?.mistake);

  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const isMate = (position: Position) => position.checked && legalMoves(position).next().done === true;

  const root = readPosition(restrict.initial);
  assert.equal(analyzeMate(root, BLACK, 1).status, "no-mate");
  const chasing = play(root, restrict.mistake.usi);
  assert(chasing.checked);
  const secondCheck = ["2a2b", "R*3b"].reduce(play, chasing);
  assert(secondCheck.checked);
  assert.equal(analyzeMate(play(secondCheck, "2b1c"), BLACK, 1).status, "no-mate");

  const sealed = play(root, restrict.accepted[0]!);
  assert(!sealed.checked);
  const replies = [...legalMoves(sealed)];
  assert.equal(replies.length, 7);
  assert(replies.some(move => move.usi === "2a1a"));
  assert(replies.some(move => move.usi === "3d3e"));
  const mate = finish.accepted[0]!;
  for (const reply of replies) {
    const position = afterMove(sealed, reply);
    assert(!position.checked, reply.usi);
    assert(isMate(play(position, mate)), reply.usi);
  }
  const example = play(sealed, restrict.reply);
  assert.equal(example.sfen, finish.initial);
  assert.equal(example.hand(WHITE).count("gold"), 1);

  const race = readPosition(defend.initial);
  assert.equal(analyzeMate(race, BLACK, 1).status, "no-mate");
  const missedThreat = play(race, defend.mistake.usi);
  assert(!missedThreat.checked);
  assert(isMate(play(missedThreat, "7h9h+")));
  const safe = play(race, defend.accepted[0]!);
  assert.equal(safe.hand(BLACK).count("rook"), 2);
  assert.equal(analyzeMate(safe, WHITE, 1).status, "no-mate");
  const bishopCheck = play(safe, "6e9h+");
  assert(bishopCheck.checked);
  assert.equal(play(bishopCheck, "9i9h").hand(BLACK).count("bishop"), 1);
});

test("bishop drops win material against every reply while the apparent fork loses the bishop", () => {
  const lesson = lessons.find(item => item.id === "middlegame-bishop-double-attack")!;
  const [royalFork, captureRook, secondFork, captureGold] = lesson.steps;
  assert.equal(lesson.topic, "middlegame");
  assert.equal(lesson.steps.length, 4);
  assert(royalFork?.reply && captureRook && secondFork?.reply && secondFork.mistake && captureGold);

  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const winsTarget = (position: Position, from: Square, targets: readonly string[]) =>
    movesFrom(position, from).some(move => {
      const target = position.board.at(move.to);
      if (target?.color !== WHITE || !targets.includes(target.type)) return false;
      const taken = afterMove(position, move);
      return taken.hand(BLACK).count(target.type) === position.hand(BLACK).count(target.type) + 1
        && ![...legalMoves(taken)].some(reply => reply.to.sfen === move.to.sfen);
    });

  const checked = play(readPosition(royalFork.initial), royalFork.accepted[0]!);
  assert(checked.checked);
  const checkReplies = [...legalMoves(checked)];
  assert.equal(checkReplies.length, 6);
  assert(checkReplies.some(move => move.usi === "P*5c"));
  assert(checkReplies.some(move => move.usi === "4b3b"));
  for (const reply of checkReplies) {
    assert(winsTarget(afterMove(checked, reply), new Square(6, 4), ["rook"]), reply.usi);
  }
  const blocked = play(checked, royalFork.reply);
  assert.equal(blocked.sfen, captureRook.initial);
  assert.deepEqual(captureRook.accepted, ["6d8b", "6d8b+"]);
  for (const usi of captureRook.accepted) assert.equal(play(blocked, usi).hand(BLACK).count("rook"), 1);

  const second = readPosition(secondFork.initial);
  const falseFork = play(second, secondFork.mistake.usi);
  for (const square of [new Square(2, 5), new Square(5, 4)]) assert(falseFork.board.hasPower(square, BLACK));
  assert.equal(play(falseFork, "3e3f").hand(WHITE).count("bishop"), 1);

  const fork = play(second, secondFork.accepted[0]!);
  assert(!fork.checked);
  const forkReplies = [...legalMoves(fork)];
  assert.equal(forkReplies.length, 19);
  assert(forkReplies.some(move => move.usi === "2e2f"));
  assert(forkReplies.some(move => move.usi === "5d5e"));
  for (const reply of forkReplies) {
    assert(winsTarget(afterMove(fork, reply), new Square(4, 3), ["rook", "gold"]), reply.usi);
  }
  assert.equal(["5d5e", "4c2e+"].reduce(play, fork).hand(BLACK).count("rook"), 1);
  const rookMoved = play(fork, secondFork.reply);
  assert.equal(rookMoved.sfen, captureGold.initial);
  assert.deepEqual(captureGold.accepted, ["4c5d", "4c5d+"]);
  for (const usi of captureGold.accepted) assert.equal(play(rookMoved, usi).hand(BLACK).count("gold"), 1);
});

test("boat castle lesson forms from a legal opening and demonstrates the attack on 8g", () => {
  const lesson = lessons.find(item => item.id === "opening-boat")!;
  const [first, second, formation, attack] = lesson.steps;
  assert(first && second && formation && attack);
  assert.equal(lesson.steps.length, 4);
  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const opening = ["7g7f", "3c3d", "2g2f", "4c4d", "5g5f", "8b3b", "3i4h", "6a5b"];
  let position = opening.reduce(play, readPosition(InitialPositionSFEN.STANDARD));
  assert.equal(position.board.at(new Square(3, 2))?.type, "rook");
  assert.equal(position.board.at(new Square(3, 2))?.color, WHITE);
  for (const step of [first, second]) {
    assert.equal(position.sfen, step.initial);
    position = play(play(position, step.accepted[0]!), step.reply!);
  }
  assert.equal(position.sfen, formation.initial);
  assert.equal(formation.mistake?.usi, "6i5h");
  assert(!formation.accepted.includes(formation.mistake.usi));
  const alternate = play(position, formation.mistake.usi);
  const castle = play(position, formation.accepted[0]!);
  for (const [file, rank, type] of [[7, 8, "king"], [5, 8, "gold"], [6, 9, "gold"], [7, 9, "silver"], [2, 8, "rook"]] as const) {
    assert.equal(castle.board.at(new Square(file, rank))?.color, BLACK);
    assert.equal(castle.board.at(new Square(file, rank))?.type, type);
  }
  const silver = new Square(7, 9);
  const king = new Square(7, 8);
  assert(castle.board.hasPower(king, BLACK, { ignore: silver }));
  assert(!alternate.board.hasPower(king, BLACK, { ignore: silver }));

  const example = readPosition(attack.initial);
  assert.equal(example.color, WHITE);
  assert(!play(example, "8f8g").checked);
  const checked = play(example, attack.accepted[0]!);
  assert(checked.checked);
  assert.equal(checked.board.at(new Square(8, 7))?.type, "dragon");
  assert.equal(findLegalMove(checked, "7h8g"), undefined);
  assert(findLegalMove(checked, "7h6h"), "the example is a check with legal defenses");
  const withoutBishop = checked.clone();
  withoutBishop.board.remove(new Square(6, 5));
  assert(findLegalMove(withoutBishop, "7h8g"), "the bishop is what prevents a capture by the king");
});

test("tataki pawn draws the gold away from the knight and a distant drop loses the pawn to that knight", () => {
  const lesson = lessons.find(item => item.id === "tactic-tataki-pawn")!;
  assert.equal(lesson.steps.length, 2);
  const [drop, capture] = lesson.steps;
  assert(drop?.reply && drop.mistake && capture);
  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const original = readPosition(drop.initial);
  assert.equal(original.hand(BLACK).count("pawn"), 1);
  const earlyCapture = play(original, "1f4c+");
  assert(findLegalMove(earlyCapture, "5c4c"), "gold takes back before the pawn diversion");
  const distantDrop = play(original, drop.mistake.usi);
  assert.equal(findLegalMove(distantDrop, "4c5e")?.capturedPieceType, "pawn");

  const challenge = play(original, drop.accepted[0]!);
  assert(!challenge.checked);
  const exampleReply = play(challenge, drop.reply);
  assert.equal(exampleReply.sfen, capture.initial);
  assert.equal(exampleReply.board.at(new Square(5, 4))?.type, "gold");
  assert.deepEqual(capture.accepted, ["1f4c+", "1f4c"]);
  for (const usi of capture.accepted) {
    const gainedKnight = play(exampleReply, usi);
    assert.equal(gainedKnight.hand(BLACK).count("knight"), 1);
    assert.equal(findLegalMove(gainedKnight, "5d4c"), undefined);
  }
  const retreatingKnight = play(challenge, "4c3e");
  const gainedGold = play(retreatingKnight, "5d5c+");
  assert.equal(gainedGold.hand(BLACK).count("gold"), 1);
});

test("consecutive pawn drops divert the rook and preserve a turn to save the silver", () => {
  const lesson = lessons.find(item => item.id === "tactic-pawn-renda")!;
  const [first, second, escape] = lesson.steps;
  assert.equal(lesson.steps.length, 3);
  assert(first?.reply && first.mistake && second?.reply && escape);
  const play = (position: Position, usi: string) => {
    const move = findLegalMove(position, usi);
    assert(move, usi);
    return afterMove(position, move);
  };
  const original = readPosition(first.initial);
  const gold = new Square(2, 8);
  const silver = new Square(4, 7);
  assert.equal(original.hand(BLACK).count("pawn"), 2);
  assert(original.board.hasPower(gold, WHITE));
  assert(original.board.hasPower(silver, WHITE));
  const tooEarly = play(original, first.mistake.usi);
  assert.equal(findLegalMove(tooEarly, "5f4g")?.capturedPieceType, "silver");

  const strike = play(original, first.accepted[0]!);
  const ignoresPawn = play(strike, "5f4g");
  assert.equal(findLegalMove(ignoresPawn, "2b2a+")?.capturedPieceType, "rook");
  assert.equal(findLegalMove(ignoresPawn, "2b2a"), undefined);
  const sidestep = play(strike, "2a3a");
  assert.equal(sidestep.hand(BLACK).count("pawn"), 1);
  assert.equal(findLegalMove(sidestep, second.accepted[0]!), undefined, "the first pawn still on the file makes a second drop illegal");
  const firstReply = play(strike, first.reply);
  assert.equal(firstReply.sfen, second.initial);
  assert.equal(firstReply.hand(BLACK).count("pawn"), 1);
  assert(firstReply.board.hasPower(gold, WHITE));

  const block = play(firstReply, second.accepted[0]!);
  assert.equal(block.hand(BLACK).count("pawn"), 0);
  assert(!block.board.hasPower(gold, WHITE));
  const rookTakesAgain = play(block, "2b2c");
  for (const usi of ["4e2c", "4e2c+"]) {
    assert.equal(play(rookTakesAgain, usi).hand(BLACK).count("rook"), 1);
  }
  const rookLeaves = play(block, second.reply);
  assert.equal(rookLeaves.sfen, escape.initial);
  assert(rookLeaves.board.hasPower(silver, WHITE));
  const safe = movesFrom(rookLeaves, silver)
    .filter(move => !afterMove(rookLeaves, move).board.hasPower(move.to, WHITE))
    .map(move => move.usi).sort();
  assert.deepEqual(safe, [...escape.accepted].sort());
});

test("mate search limit is distinguishable from a wrong move", () => {
  const position = readPosition(puzzles[0]!.initial);
  assert.deepEqual(analyzeMate(position, BLACK, 1, { nodeLimit: 0 }), { status: "limit" });
  assert.deepEqual(analyzeMate(position, BLACK, 0), { status: "no-mate" });
});

test("a wrong check gets a refuting defense even when another reply would allow mate", () => {
  const initial = readPosition(puzzles.find(puzzle => puzzle.id === "tsume-3-01")!.initial);
  const checked = afterMove(initial, findLegalMove(initial, "1d1c")!);
  const cooperative = findLegalMove(checked, "2b2a")!;
  assert.equal(analyzeMate(afterMove(checked, cooperative), BLACK, 1).status, "mate");
  const answer = analyzePuzzleReply(checked, BLACK, 2);
  assert(answer.status === "no-mate" && answer.refutation);
  const defense = findLegalMove(checked, answer.refutation);
  assert(defense);
  assert.equal(analyzeMate(afterMove(checked, defense), BLACK, 1).status, "no-mate");
});

test("the defender makes a legal reply after a non-check and at the move limit", () => {
  const initial = readPosition(puzzles.find(puzzle => puzzle.id === "tsume-3-01")!.initial);
  const nonCheck = [...legalMoves(initial)].find(move => !afterMove(initial, move).checked)!;
  const nonCheckingPosition = afterMove(initial, nonCheck);
  const checked = afterMove(initial, findLegalMove(initial, "1d1c")!);
  for (const [position, remaining] of [[nonCheckingPosition, 2], [checked, 0]] as const) {
    const answer = analyzePuzzleReply(position, BLACK, remaining);
    assert(answer.status === "no-mate" && answer.refutation);
    assert(findLegalMove(position, answer.refutation));
  }
});

test("every lesson action and scripted reply is legal in its own position", () => {
  const ids = [...puzzles, ...endgames, ...rules, ...lessons].map(content => content.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ["tactic-fork", "tactic-skewer", "tactic-pawn", "tactic-interpose"]) assert(ids.includes(id), id);
  assert.equal(rules[0]!.steps.length, 8);
  for (const lesson of [...rules, ...lessons]) {
    lesson.steps.forEach((step, index) => {
      const position = readPosition(step.initial);
      for (const notation of step.accepted) {
        const move = findLegalMove(position, notation);
        assert(move, lesson.id + " " + notation);
        let next = afterMove(position, move);
        if (step.reply) {
          const reply = findLegalMove(next, step.reply);
          assert(reply, lesson.id + " " + step.reply);
          next = afterMove(next, reply);
          assert.equal(next.sfen, lesson.steps[index + 1]?.initial);
        }
      }
    });
  }
});

test("interposition lesson accepts every gold block against the rook and no drop against the knight", () => {
  const lesson = lessons.find(item => item.id === "tactic-interpose")!;
  const [rook, knight] = lesson.steps;
  const between = ["G*5d", "G*5e", "G*5f", "G*5g", "G*5h"];
  for (const step of [rook!, knight!]) {
    const position = readPosition(step.initial);
    assert(position.checked);
    for (const notation of step.accepted) {
      const move = findLegalMove(position, notation)!;
      assert(move);
      assert(!afterMove(position, move).board.isChecked(BLACK));
    }
  }
  assert.deepEqual(rook!.accepted, between);
  const drops = (position: Position) => [...legalMoves(position)].filter(move => typeof move.from === "string").map(move => move.usi);
  assert.deepEqual(drops(readPosition(rook!.initial)).sort(), between);
  const knightPosition = readPosition(knight!.initial);
  assert.deepEqual(drops(knightPosition), []);
  assert.deepEqual(knight!.accepted, ["4h4g"]);
  const capture = findLegalMove(knightPosition, "4h4g")!;
  assert.equal(knightPosition.board.at(capture.to)?.type, "knight");
});

test("all five endgame positions have a complete legal continuation to a player win", () => {
  const lines = [
    ["R*8d"],
    ["R*6b", "7b8c", "B*7b", "8c9b", "7b9d+"],
    ["2e3e", "7h8i", "B*7g", "8h9h", "P*8h", "8i7h", "6f6h+"],
    ["1b2b+", "6b7b", "4b5b", "6a5a", "5b5a", "7b8c", "G*8d", "8c8d", "G*8e", "7f8e", "8f8e", "8d9d", "B*8c", "9d8c", "R*8d"],
    ["R*8a", "B*7a", "8a7a", "6a7a", "B*7b", "R*3g", "3h3g", "P*3h", "2h3h", "N*2i", "3g2h", "6c7b", "8b7b", "7a6a", "R*7a"],
  ];
  assert.equal(endgames.length, 5);
  endgames.forEach((scenario, index) => {
    let game = createGame({ mode: "cpu", human: scenario.human, timed: false, level: scenario.level }, scenario.initial);
    const initial = positionOf(game);
    assert.equal(initial.color, scenario.human);
    assert(initial.board.findKing(BLACK) && initial.board.findKing(WHITE));
    for (const notation of lines[index]!) {
      const position = positionOf(game);
      const move = findLegalMove(position, notation);
      assert(move, scenario.id + " " + notation);
      const next = commitMove(game, position, move, 0);
      assert(next);
      game = next;
    }
    assert.deepEqual(game.result, { reason: "mate", winner: scenario.human }, scenario.id);
  });
});
