import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { Chess, DEFAULT_POSITION } from "chess.js";
import { UciProcess } from "./uci.mjs";

const example = fileURLToPath(new URL("./fools-mate.pgn", import.meta.url));
const hashMb = 16;
const threads = 1;

export function readMainline(pgn) {
  const game = new Chess();
  game.loadPgn(pgn.replace(/^\uFEFF/, ""), { strict: true });
  const variant = game.getHeaders().Variant;
  if (variant && variant.toLowerCase() !== "standard") throw new Error(`Unsupported PGN Variant: ${variant}`);
  const moves = game.history({ verbose: true });
  if (!moves.length) throw new Error("PGN must contain at least one legal mainline move");
  return { initialFen: moves[0].before, moves };
}

export function whiteScore(score, turn) {
  if (turn === "w") return score;
  const bound = { exact: "exact", lower: "upper", upper: "lower" }[score.bound];
  return { unit: score.unit, value: -score.value || 0, bound };
}

export function cpLossEstimate(best, actual) {
  if (best.unit !== "cp" || actual.unit !== "cp" || best.bound !== "exact" || actual.bound !== "exact") return null;
  return best.value - actual.value;
}

export function validateCandidates(fen, candidates) {
  const roots = new Set();
  return candidates.map(info => {
    const board = new Chess(fen);
    let san;
    for (const lan of info.pv) {
      // Verify exact UCI form, including the explicit piece on promotions.
      const legal = board.moves({ verbose: true }).find(move => move.lan === lan);
      if (!legal) throw new Error(`Illegal UCI candidate ${lan} in PV ${info.pv.join(" ")}`);
      board.move(legal);
      san ??= legal.san;
    }
    const move = info.pv[0];
    if (roots.has(move)) throw new Error(`Duplicate UCI root candidate ${move}`);
    roots.add(move);
    return { ...info, move, san };
  });
}

function describe(info, turn) {
  const { score, ...line } = info;
  return { ...line, moverScore: score, whiteScore: whiteScore(score, turn) };
}

function setSpin(options, name, value) {
  const option = options.get(name);
  if (option?.type !== "spin" || !(value >= option.min && value <= option.max)) {
    throw new Error(`Engine does not support ${name}=${value}`);
  }
  return `setoption name ${name} value ${value}`;
}

async function fileSha256(file) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

export async function analyze({ enginePath, pgn, budget, candidates, timeoutMs }) {
  const { initialFen, moves } = readMainline(pgn);
  const executable = resolve(enginePath);
  const sha256 = await fileSha256(executable);
  const engine = new UciProcess(executable, { cwd: dirname(executable), timeoutMs });
  const results = [];
  const start = performance.now();
  try {
    const { id, options } = await engine.initialize();
    const baseOptions = [setSpin(options, "Threads", threads), setSpin(options, "Hash", hashMb)];
    setSpin(options, "MultiPV", candidates);
    await engine.ready(baseOptions);
    const prefix = initialFen === DEFAULT_POSITION ? "position startpos" : `position fen ${initialFen}`;
    const history = [];
    async function search(position, fen, count, rootMove) {
      await engine.ready([setSpin(options, "MultiPV", count), "ucinewgame"]);
      const lines = await engine.search(position, { budget, count, rootMove });
      const verified = validateCandidates(fen, lines);
      if (rootMove && (verified.length !== 1 || verified[0].move !== rootMove)) {
        throw new Error(`Engine did not honor searchmoves ${rootMove}`);
      }
      return verified;
    }
    for (const [index, played] of moves.entries()) {
      const position = prefix + (history.length ? " moves " + history.join(" ") : "");
      const count = Math.min(candidates, new Chess(played.before).moves().length);
      const independent = await search(position, played.before, count);
      const bestMove = independent[0].move;
      const [best] = await search(position, played.before, 1, bestMove);
      const [actual] = bestMove === played.lan ? [best] : await search(position, played.before, 1, played.lan);
      results.push({
        ply: index + 1,
        turn: played.color,
        positionBefore: played.before,
        actualInMultiPv: independent.some(candidate => candidate.move === played.lan),
        candidates: independent.map(candidate => describe(candidate, played.color)),
        best: describe(best, played.color),
        actual: describe(actual, played.color),
        cpLossEstimate: cpLossEstimate(best.score, actual.score),
      });
      history.push(played.lan);
    }
    return {
      schemaVersion: 1,
      game: { variant: "standard-chess", initialFen, history },
      engine: { ...id, sha256, evaluationOptions: Object.fromEntries(
        [...options].filter(([name]) => /^EvalFile/.test(name)).map(([name, option]) => [name, option.default])),
      },
      budget: { ...budget, threads, hashMb, candidates, timeoutMs, resetBetweenSearches: true },
      elapsedMilliseconds: Math.round(performance.now() - start),
      moves: results,
    };
  } finally {
    await engine.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    engine: { type: "string" }, pgn: { type: "string", default: example },
    nodes: { type: "string" }, depth: { type: "string" }, candidates: { type: "string", default: "3" },
    "timeout-ms": { type: "string", default: "15000" }, help: { type: "boolean" },
  } });
  if (values.help || !values.engine) {
    console.error("Usage: node scripts/analysis/chess/probe.mjs --engine <Stockfish executable> [--pgn <file>] [--nodes 50000 | --depth 12] [--candidates 3] [--timeout-ms 15000]");
    if (!values.help) process.exitCode = 2;
    return;
  }
  function integer(key, min, max, input = values[key]) {
    const value = Number(input);
    if (!/^\d+$/.test(input) || !Number.isSafeInteger(value) || value < min || value > max) {
      throw new Error(`--${key} must be an integer between ${min} and ${max}`);
    }
    return value;
  }
  if (values.nodes !== undefined && values.depth !== undefined) throw new Error("Choose either --nodes or --depth");
  const budget = values.depth !== undefined
    ? { mode: "depth", limit: integer("depth", 1, 30) }
    : { mode: "nodes", limit: integer("nodes", 1, 10_000_000, values.nodes ?? "50000") };
  const candidates = integer("candidates", 1, 10);
  const timeoutMs = integer("timeout-ms", 100, 120_000);
  const pgn = await readFile(resolve(values.pgn), "utf8");
  const result = await analyze({ enginePath: values.engine, pgn, budget, candidates, timeoutMs });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
