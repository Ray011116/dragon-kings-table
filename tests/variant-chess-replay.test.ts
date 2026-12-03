import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_POSITION } from "chess.js";
import { ChessMatch } from "../src/variants/chess/game";
import { canonicalRecord, describeRecord, exportRecord, importRecord, loadRecord } from "../src/variants/chess/record";
import { parseReviewAnalysis, reviewSearchInput } from "../src/variants/chess/review-analysis";

const matePgn = "[Event \"训练\"]\n[White \"白方甲\"]\n[Black \"黑方乙\"]\n[Result \"0-1\"]\n\n1. f3 e5 2. g4 Qh4# 0-1";
const fromFen = (fen: string, moves: string) => `[SetUp "1"]\n[FEN "${fen}"]\n\n${moves}`;

test("archive reads existing standard saves and canonicalizes the review cursor for deduplication", () => {
  const game = new ChessMatch();
  assert.ok(game.play("e2e4"));
  assert.ok(game.play("e7e5"));
  assert.ok(game.agree());
  const lastPly = game.save();
  assert.ok(game.seek(0));
  const firstPly = game.save();
  assert.notEqual(firstPly, lastPly);
  assert.equal(canonicalRecord(firstPly), lastPly);
  assert.deepEqual(describeRecord(firstPly), { title: "国际象棋", moves: 2, result: "和棋", finished: true });
  assert.equal(ChessMatch.load(firstPly).cursor, 0);
  assert.equal(loadRecord(firstPly).game.outcome, "agreement");

  const raw = importRecord(matePgn);
  const reordered = { ...JSON.parse(raw), cursor: 1, tags: { White: "白方甲", Event: "训练", Black: "黑方乙" } };
  assert.equal(canonicalRecord(JSON.stringify(reordered)), canonicalRecord(raw));
  assert.deepEqual(loadRecord(canonicalRecord(raw)).tags, { Event: "训练", White: "白方甲", Black: "黑方乙" });
});

test("imports one legal PGN with mainline notation, tags and declared or forced result", () => {
  const raw = importRecord("\uFEFF" + matePgn);
  const { game } = loadRecord(raw);
  assert.deepEqual(describeRecord(raw), { title: "白方甲 对 黑方乙", moves: 4, result: "黑方胜", finished: true });
  assert.deepEqual(game.moves.map(move => move.san), ["f3", "e5", "g4", "Qh4#"]);
  assert.equal(describeRecord(importRecord("1. e4 {white chooses e4} (1. d4 d5) e5 *")).finished, false);
  assert.equal(describeRecord(importRecord("1. e4 e5 1/2-1/2")).result, "和棋");
  assert.equal(describeRecord(importRecord("1. e4 1-0")).result, "白方胜");
  assert.equal(describeRecord(importRecord("1. f3 e5 2. g4 Qh4# *")).result, "黑方胜");
  assert.throws(() => importRecord("1. e4 e5 2. e5 *"), /第 3 手无效/);
  assert.throws(() => importRecord("1. f3 e5 2. g4 Qh4# 1-0"), /赛果/);
  assert.throws(() => importRecord("1. e4 *\n\n1. d4 *"), /单局棋谱/);
  assert.throws(() => importRecord('[Variant "Chess960"]\n\n1. e4 *'), /只支持标准/);
  assert.throws(() => importRecord("   "), /请粘贴/);
});

test("imports a black-to-move FEN and round-trips castling, fullmove numbers and extra PGN tags", () => {
  const fen = "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 23";
  const raw = importRecord('[ECO "A00"]\n[Opening "练习开局"]\n' + fromFen(fen, "23... O-O-O 24. O-O *"));
  const { game, tags } = loadRecord(raw);
  assert.equal(game.initialFen, fen);
  assert.equal(game.moves[0]?.color, "b");
  assert.equal(game.moves[0]?.before.split(" ")[5], "23");
  assert.equal(game.moves.at(-1)?.san, "O-O");
  assert.equal(tags.ECO, "A00");
  assert.equal(tags.Opening, "练习开局");
  const exported = exportRecord(raw);
  assert.match(exported, /\[SetUp "1"\]/);
  assert.match(exported, /\[FEN "r3k2r\/.* b KQkq - 0 23"\]/);
  assert.match(exported, /23\.\s*\.\.\. O-O-O 24\. O-O \*/);
  assert.equal(canonicalRecord(importRecord(exported)), canonicalRecord(raw));
});

test("preserves en passant and explicit promotion, and accepts a setup-only composed position", () => {
  const ep = importRecord(fromFen("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 12", "12. exd6 *"));
  assert.equal(loadRecord(ep).game.position.get("d5"), undefined);
  assert.equal(loadRecord(ep).game.position.get("d6")?.type, "p");
  assert.equal(canonicalRecord(importRecord(exportRecord(ep))), canonicalRecord(ep));

  const fen = "7k/8/8/8/8/8/4p3/K7 b - - 0 23";
  const setup = importRecord(fromFen(fen, "*"));
  assert.equal(describeRecord(setup).moves, 0);
  const promotion = importRecord(fromFen(fen, "23... e1=N 1/2-1/2"));
  assert.equal(loadRecord(promotion).game.position.get("e1")?.type, "n");
  assert.equal(canonicalRecord(importRecord(exportRecord(promotion))), canonicalRecord(promotion));
});

test("rejects malformed records and structurally impossible start positions", () => {
  assert.throws(() => describeRecord("[]"), /无效/);
  assert.throws(() => describeRecord(JSON.stringify({ ...JSON.parse(importRecord(matePgn)), result: "1-0" })), /赛果/);
  assert.throws(() => importRecord('[FEN "7k/8/8/8/8/8/4p3/K7 b - - 0 23"]\n\n*'), /同时填写/);
  assert.throws(() => importRecord(fromFen("8/8/8/8/8/8/4k3/4K3 w - - 0 1", "*")), /被将军/);
  assert.throws(() => importRecord(fromFen("4k3/8/8/8/8/8/8/4K3 w K - 0 1", "*")), /易位权/);
  assert.throws(() => importRecord(fromFen("4k3/8/8/4P3/8/8/8/4K3 w - d6 0 1", "*")), /吃过路兵/);
  assert.throws(() => importRecord(fromFen("4k3/8/8/3pP3/8/8/8/4K3 w - d6 1 1", "*")), /吃过路兵/);
  assert.throws(() => importRecord(fromFen("4k3/8/8/8/8/8/8/4K3 w - - 4xyz 1", "*")), /计数/);
});

test("a fork keeps starting state and history while archived and active games stay independent", () => {
  const fen = "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 12";
  const raw = importRecord(fromFen(fen, "12. exd6 *"));
  const { game } = loadRecord(raw);
  const active = new ChessMatch();
  assert.ok(active.play("d2d4"));
  const saved = active.save();
  const tail = game.position.fen();
  game.seek(0);
  const trial = game.fork();
  assert.ok(trial.play("e5e6"));
  assert.deepEqual(reviewSearchInput(trial), { initialFen: fen, moves: ["e5e6"] });
  assert.deepEqual(reviewSearchInput(game), { initialFen: fen, moves: [] });
  assert.equal(game.view().fen(), fen);
  assert.equal(game.position.fen(), tail);
  assert.equal(active.save(), saved);
  assert.equal(exportRecord(raw).includes("e6"), false);

  const repetition = new ChessMatch();
  for (const lan of ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1"]) assert.ok(repetition.play(lan));
  const continued = repetition.fork();
  assert.ok(continued.play("f6g8"));
  assert.equal(continued.currentClaim(), "threefold");
  assert.equal(repetition.moves.length, 7);
});

test("parses only the matching Stockfish score and checks the entire candidate before trial", () => {
  const parsed = parseReviewAnalysis([
    "info string score cp -999 pv e2e4",
    "info depth 10 score cp 35 lowerbound nodes 30000 pv e2e4 e7e5 g1f3",
    "info depth 12 score cp 42 pv d2d4 d7d5",
    "bestmove e2e4 ponder e7e5",
  ], DEFAULT_POSITION);
  assert.deepEqual(parsed, { unit: "cp", value: 35, bound: "≥", uci: ["e2e4", "e7e5", "g1f3"], san: ["e4", "e5", "Nf3"] });
  const { game } = loadRecord(importRecord(matePgn));
  game.seek(3);
  assert.deepEqual(reviewSearchInput(game).moves, ["f2f3", "e7e5", "g2g4"]);
  assert.deepEqual(parseReviewAnalysis(["info depth 7 score mate 1 pv d8h4", "bestmove d8h4"], game.view().fen()),
    { unit: "mate", value: 1, bound: "", uci: ["d8h4"], san: ["Qh4#"] });
  assert.throws(() => parseReviewAnalysis(["info depth 10 score cp 30 pv e2e4 e7e3", "bestmove e2e4"], DEFAULT_POSITION), /非法走法/);
  assert.throws(() => parseReviewAnalysis(["info depth 10 score cp 30 pv e2e4", "bestmove d2d4"], DEFAULT_POSITION), /与首选一致/);
  assert.throws(() => parseReviewAnalysis(["bestmove (none)"], DEFAULT_POSITION), /没有返回可走的首选/);
});
