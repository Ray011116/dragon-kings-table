import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { cpLossEstimate, analyze, readMainline, validateCandidates, whiteScore } from "../scripts/analysis/chess/probe.mjs";
import { parseInfo, UciProcess } from "../scripts/analysis/chess/uci.mjs";

const fixture = new URL("../scripts/analysis/chess/fools-mate.pgn", import.meta.url);

test("loads legal PGN mainlines with strict SAN and a setup FEN", async () => {
  const mainline = readMainline(await readFile(fixture, "utf8"));
  assert.deepEqual(mainline.moves.map(move => move.lan), ["f2f3", "e7e5", "g2g4", "d8h4"]);
  assert.throws(() => readMainline("1. e5 *"));
  assert.throws(() => readMainline("1. e2e4 *"));
  assert.throws(() => readMainline("1. e4 e5 *\n\n1. d4 d5 *"));
  assert.throws(() => readMainline('[Variant "Chess960"]\n\n1. e4 *'), /Unsupported PGN Variant/);
  assert.throws(() => readMainline("*"));
  const setup = readMainline('[SetUp "1"]\n[FEN "7k/4P3/8/8/8/8/8/4K3 w - - 0 1"]\n\n1. e8=N *');
  assert.equal(setup.initialFen, "7k/4P3/8/8/8/8/8/4K3 w - - 0 1");
  assert.equal(setup.moves[0]?.lan, "e7e8n");
});

test("retains score units and bounds, flips Black, and subtracts only exact centipawn pairs", () => {
  const row = parseInfo("info depth 12 multipv 2 score cp -31 upperbound nodes 42 time 0 pv e2e4 e7e5");
  assert.deepEqual(row, { depth: 12, rank: 2, score: { unit: "cp", value: -31, bound: "upper" },
    pv: ["e2e4", "e7e5"], nodes: 42, milliseconds: 0 });
  assert.deepEqual(whiteScore(row.score, "b"), { unit: "cp", value: 31, bound: "lower" });
  const mate = parseInfo("info depth 18 score mate 1 nodes 28 pv d8h4");
  assert.deepEqual(whiteScore(mate.score, "b"), { unit: "mate", value: -1, bound: "exact" });
  const exact = { unit: "cp", value: 27, bound: "exact" };
  assert.equal(cpLossEstimate(exact, { ...exact, value: -61 }), 88);
  assert.equal(cpLossEstimate(exact, { ...exact, value: 30 }), -3);
  assert.equal(cpLossEstimate(exact, mate.score), null);
  assert.equal(cpLossEstimate(exact, row.score), null);
  assert.equal(parseInfo("info string NNUE ready"), null);
  assert.equal(parseInfo("info depth 1 score mate 0"), null);
});

test("checks every PV ply, rejects duplicate roots, and enforces explicit underpromotion", async () => {
  const { initialFen } = readMainline(await readFile(fixture, "utf8"));
  const info = parseInfo("info depth 4 score cp 1 pv e2e4 c7c5");
  assert.equal(validateCandidates(initialFen, [info])[0].san, "e4");
  assert.throws(() => validateCandidates(initialFen, [info, info]), /Duplicate/);
  assert.throws(() => validateCandidates(initialFen, [{ ...info, pv: ["e2e4", "c7c4"] }]), /Illegal UCI candidate c7c4/);
  const promotion = "7k/4P3/8/8/8/8/8/4K3 w - - 0 1";
  assert.equal(validateCandidates(promotion, [{ ...info, pv: ["e7e8n"] }])[0].san, "e8=N");
  assert.throws(() => validateCandidates(promotion, [{ ...info, pv: ["e7e8"] }]), /Illegal UCI candidate/);
});

test("UCI protocol double returns a coherent frame and runs sequential restricted searches", async () => {
  const fake = `
    const io = require("node:readline").createInterface({ input: process.stdin });
    io.on("line", command => {
      if (command === "uci") console.log("id name Test Engine\\noption name MultiPV type spin default 1 min 1 max 4\\nuciok");
      if (command === "isready") console.log("readyok");
      if (command === "go nodes 100") console.log([
        "info depth 9 multipv 1 score cp 38 pv e2e4",
        "info depth 9 multipv 2 score cp 25 pv d2d4",
        "info depth 9 multipv 1 score cp 40 lowerbound pv e2e4",
        "info depth 10 multipv 1 score cp 44 lowerbound pv e2e4",
        "bestmove e2e4",
      ].join("\\n"));
      if (command === "go depth 9 searchmoves d2d4") console.log("info depth 9 score cp 26 pv d2d4\\nbestmove d2d4");
      if (command === "quit") io.close();
    });`;
  const engine = new UciProcess(process.execPath, { args: ["-e", fake], timeoutMs: 2000 });
  try {
    const { id, options } = await engine.initialize();
    assert.equal(id.name, "Test Engine");
    assert.equal(options.get("MultiPV").max, 4);
    await engine.ready(["ucinewgame"]);
    const ranked = await engine.search("position startpos", { budget: { mode: "nodes", limit: 100 }, count: 2 });
    assert.deepEqual(ranked.map(line => [line.depth, line.rank, line.pv[0]]), [[9, 1, "e2e4"], [9, 2, "d2d4"]]);
    assert.equal(ranked[0].score.value, 38);
    await engine.ready(["ucinewgame"]);
    const [restricted] = await engine.search("position startpos", {
      budget: { mode: "depth", limit: 9 }, count: 1, rootMove: "d2d4",
    });
    assert.equal(restricted.pv[0], "d2d4");
  } finally {
    await engine.close();
  }
});

test("a silent protocol double times out and closes", async () => {
  const engine = new UciProcess(process.execPath, { args: ["-e", "process.stdin.resume()"], timeoutMs: 150 });
  try {
    await assert.rejects(engine.initialize(), /UCI timeout/);
    await assert.rejects(engine.ready(), /UCI timeout/);
  } finally {
    await engine.close();
  }
});

test("external Stockfish scores a legal game and a missed line", { skip: !process.env.CHESS_PROBE_STOCKFISH }, async () => {
  const report = await analyze({
    enginePath: process.env.CHESS_PROBE_STOCKFISH,
    pgn: await readFile(fixture, "utf8"),
    budget: { mode: "depth", limit: 12 },
    candidates: 3,
    timeoutMs: 15_000,
  });
  assert.match(report.engine.name, /^Stockfish /);
  assert.equal(report.moves.length, 4);
  assert.equal(report.moves[0]?.actualInMultiPv, false);
  assert.equal(report.moves[0]?.actual.san, "f3");
  assert.ok(report.moves[0]?.cpLossEstimate > 0);
  assert.equal(report.moves[2]?.actualInMultiPv, false);
  assert.deepEqual(report.moves[2]?.actual.moverScore, { unit: "mate", value: -1, bound: "exact" });
  assert.deepEqual(report.moves[3]?.actual.whiteScore, { unit: "mate", value: -1, bound: "exact" });
});
