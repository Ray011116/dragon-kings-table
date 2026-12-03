import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { XiangqiGame, afterLegalMove, isLegal, opening, type Position, type Side } from "../../../src/variants/xiangqi/rules";
import { compareExact, fenBoard, fromIccs, parseLine, redScore, toIccs, type Line } from "./format";

const threads = 1;
const hashMb = 16;
const timeoutMs = 12_000;
const tableRule = "xiangqi-v1: fourth occurrence, unilateral continuous check loses";

class Pikafish {
  private readonly child;
  private request?: { receive(line: string): void; fail(error: Error): void };
  private failure?: Error;
  private stderr = "";

  constructor(binary: string, offlineLauncher?: string) {
    this.child = spawn(offlineLauncher ?? binary, offlineLauncher ? [binary] : [], {
      cwd: dirname(binary), stdio: "pipe", windowsHide: true,
    });
    this.child.stderr.setEncoding("utf8").on("data", text => { this.stderr = (this.stderr + text).slice(-4096); });
    const fail = (error: Error) => {
      this.failure = error;
      this.request?.fail(error);
    };
    this.child.on("error", fail);
    this.child.stdin.on("error", fail);
    this.child.on("close", (code, signal) => fail(new Error("Pikafish exited (" + (code ?? signal) + ") " + this.stderr)));
    createInterface({ input: this.child.stdout }).on("line", line => this.request?.receive(line.trim()));
  }

  run(commands: readonly string[], end: RegExp): Promise<string[]> {
    assert.ok(!this.request, "UCI requests must be sequential");
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolveResponse, reject) => {
      const lines: string[] = [];
      const stop = () => { clearTimeout(timeout); this.request = undefined; };
      const fail = (error: Error) => { stop(); reject(error); };
      const timeout = setTimeout(() => {
        fail(new Error("UCI timeout: " + commands.at(-1) + "\n" + lines.slice(-8).join("\n") + "\n" + this.stderr));
      }, timeoutMs);
      this.request = {
        fail,
        receive: line => {
          lines.push(line);
          if (/CRITICAL ERROR|ERROR:/.test(line)) fail(new Error(line));
          else if (end.test(line)) { stop(); resolveResponse(lines); }
        },
      };
      this.child.stdin.write(commands.join("\n") + "\n");
    });
  }

  async close(): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    const deadline = AbortSignal.timeout(1500);
    const done = once(this.child, "close", { signal: deadline }).catch(() => { this.child.kill(); });
    this.child.stdin.end("quit\n");
    await done;
  }
}

function fenCommand(initial: string, moves: readonly string[] = []): string {
  return "position fen " + initial + (moves.length ? " moves " + moves.join(" ") : "");
}

async function inspect(engine: Pikafish, command: string, position: Position): Promise<string> {
  const lines = await engine.run([command, "d", "isready"], /^readyok$/);
  const fen = lines.find(line => line.startsWith("Fen: "))?.slice(5);
  assert.ok(fen, "Pikafish did not report a FEN");
  assert.equal(fen.split(" ").slice(0, 4).join(" "), fenBoard(position));
  return fen;
}

function completeFrame(lines: Line[], count: number): Line[] {
  let frame: Line[] = [];
  let complete: Line[] = [];
  for (const line of lines) {
    if (line.rank === 1) frame = [];
    if (frame.length > 0 && frame[0]!.depth !== line.depth) continue;
    if (line.rank === frame.length + 1) frame.push(line);
    if (frame.length === count) complete = [...frame];
  }
  assert.equal(complete.length, count, "No complete analysis frame");
  return complete;
}

async function search(engine: Pikafish, root: Position, command: string, nodes: number, count: number, forced?: string) {
  await engine.run(["ucinewgame", "setoption name MultiPV value " + count, "isready"], /^readyok$/);
  const started = performance.now();
  const info = await engine.run([command, "go nodes " + nodes + (forced ? " searchmoves " + forced : "")], /^bestmove /);
  const elapsedMs = Math.round(performance.now() - started);
  const bestmove = info.at(-1)!.split(" ")[1]!;
  if (forced) assert.equal(bestmove, forced, "Pikafish ignored searchmoves");
  const updates = info.flatMap(line => {
    const parsed = parseLine(line);
    return parsed ? [parsed] : [];
  });
  const lines = completeFrame(updates, count);
  if (count === 1) assert.equal(lines[0]!.pv[0], bestmove);
  for (const { pv } of lines) {
    let position = root;
    for (const iccs of pv) {
      const move = fromIccs(iccs);
      assert.equal(toIccs(move), iccs);
      assert.ok(isLegal(position, ...move), "Illegal Pikafish PV move " + iccs + " from " + fenBoard(position));
      position = afterLegalMove(position, move);
    }
  }
  return { bestmove, elapsedMs, lines, updates, nnue: info.find(line => /NNUE evaluation using/i.test(line)) };
}

const scoreBySide = (line: Line, turn: Side) => ({ ...line, redScore: redScore(line.score, turn) });
const sample = ["b2b9", "a9b9", "h2e2", "h9g7"] as const;
const shuffle = ["b9c7", "b0c2", "c7b9", "c2b0"] as const;

async function probe(binary: string, network: string, nodes: number) {
  const sha256 = async (path: string) => createHash("sha256").update(await readFile(path)).digest("hex");
  const [engineHash, networkHash, networkSize] = await Promise.all([
    sha256(binary), sha256(network), stat(network).then(file => file.size),
  ]);
  const offlineLauncher = process.env.PIKAFISH_OFFLINE_LAUNCHER;
  const engine = new Pikafish(binary, offlineLauncher ? resolve(offlineLauncher) : undefined);
  try {
    const handshake = await engine.run(["uci"], /^uciok$/);
    const id = handshake.find(line => line.startsWith("id name Pikafish "));
    assert.ok(id, "Unexpected UCI engine identity");
    await engine.run(["setoption name Threads value " + threads, "setoption name Hash value " + hashMb,
      "setoption name EvalFile value " + network, "isready"], /^readyok$/);
    const game = new XiangqiGame();
    const initialFen = fenBoard(game.position) + " 0 1";
    assert.equal(initialFen, "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1");
    const plies = [];
    let nnue: string | undefined;
    for (const [i, actual] of sample.entries()) {
      const { position } = game;
      const command = fenCommand(initialFen, sample.slice(0, i));
      const fen = await inspect(engine, command, position);
      const best = await search(engine, position, command, nodes, 1);
      const played = await search(engine, position, command, nodes, 1, actual);
      const choices = await search(engine, position, command, nodes, 2);
      nnue ??= best.nnue ?? played.nnue ?? choices.nnue;
      assert.ok(game.play(...fromIccs(actual)), "Invalid sample move " + actual);
      const bestLine = best.lines[0]!, playedLine = played.lines[0]!;
      const comparison = compareExact(best.updates, played.updates);
      plies.push({
        ply: i + 1, fen, turn: position.turn, actual, notation: game.history.at(-1)!.text,
        best: scoreBySide(bestLine, position.turn), played: scoreBySide(playedLine, position.turn),
        comparison: comparison && {
          ...comparison, best: scoreBySide(comparison.best, position.turn), played: scoreBySide(comparison.played, position.turn),
        },
        candidates: choices.lines.map(line => scoreBySide(line, position.turn)),
        elapsedMs: { best: best.elapsedMs, played: played.elapsedMs, candidates: choices.elapsedMs },
      });
    }
    assert.ok(nnue?.includes(network), "Search did not report the requested NNUE file");
    const finalFen = await inspect(engine, fenCommand(initialFen, sample), game.position);

    const repetition = new XiangqiGame();
    const prefix = ["a3a4", ...shuffle, ...shuffle.slice(0, 3)];
    for (const move of prefix) assert.ok(repetition.play(...fromIccs(move)));
    const repeatCommand = fenCommand(initialFen, prefix);
    const sameFen = await inspect(engine, repeatCommand, repetition.position);
    const historySearch = await search(engine, repetition.position, repeatCommand, nodes, 1, shuffle[3]);
    const boardOnlySearch = await search(engine, repetition.position, fenCommand(sameFen), nodes, 1, shuffle[3]);
    assert.deepEqual(historySearch.lines[0]!.score, { unit: "cp", value: 0, bound: "exact" });
    assert.ok(repetition.play(...fromIccs(shuffle[3])));
    assert.equal(repetition.result, null, "The table must still be live at third occurrence");
    const tableAtThird = repetition.result;
    for (const move of shuffle) assert.ok(repetition.play(...fromIccs(move)));
    assert.deepEqual(repetition.result, { reason: "repetition", winner: null });

    const mate: Position = { board: Array(90).fill(null), turn: "red" };
    mate.board[4] = { side: "black", kind: "general" };
    mate.board[84] = { side: "red", kind: "general" };
    mate.board[18] = { side: "red", kind: "chariot" };
    mate.board[17] = { side: "red", kind: "chariot" };
    const mateSearch = await search(engine, mate, fenCommand(fenBoard(mate) + " 0 1"), nodes, 1, "a7a9");
    assert.deepEqual(mateSearch.lines[0]!.score, { unit: "mate", value: 1, bound: "exact" });
    const blackMate: Position = { board: Array(90).fill(null), turn: "black" };
    blackMate.board[85] = { side: "red", kind: "general" };
    blackMate.board[3] = { side: "black", kind: "general" };
    blackMate.board[63] = { side: "black", kind: "chariot" };
    blackMate.board[80] = { side: "black", kind: "chariot" };
    const blackMateSearch = await search(engine, blackMate, fenCommand(fenBoard(blackMate) + " 0 1"), nodes, 1, "a2a0");
    assert.deepEqual(blackMateSearch.lines[0]!.score, { unit: "mate", value: 1, bound: "exact" });

    console.log(JSON.stringify({
      engine: { id: id.slice(8), engineHash, networkHash, networkSize, nnue: nnue.replace(network, "<EvalFile>") },
      host: { platform: process.platform, arch: process.arch, node: process.versions.node, useOfflineLauncher: Boolean(offlineLauncher) },
      budget: { nodes, threads, hashMb, timeoutMs }, tableRule, initialFen, plies, finalFen,
      repetition: { fen: sameFen, prefix, played: shuffle[3], tableAtThird, tableAtFourth: repetition.result,
        withHistory: historySearch.lines[0], boardOnly: boardOnlySearch.lines[0] },
      mate: [
        { fen: fenBoard(mate) + " 0 1", played: "a7a9", ...scoreBySide(mateSearch.lines[0]!, "red") },
        { fen: fenBoard(blackMate) + " 0 1", played: "a2a0", ...scoreBySide(blackMateSearch.lines[0]!, "black") },
      ],
    }, null, 2));
  } finally {
    await engine.close();
  }
}

const [binary, net, budget = "15000", ...extra] = process.argv.slice(2);
const nodes = Number(budget);
if (!binary || !net || extra.length || !Number.isInteger(nodes) || nodes < 1000 || nodes > 1_000_000) {
  throw new Error("Usage: pnpm exec tsx scripts/analysis/xiangqi/probe.ts <Pikafish binary> <NNUE file> [nodes: 1000–1000000]");
}
if ([binary, net].some(path => /[\r\n]/.test(path))) throw new Error("File paths must be single-line");
await probe(resolve(binary), resolve(net), nodes);
