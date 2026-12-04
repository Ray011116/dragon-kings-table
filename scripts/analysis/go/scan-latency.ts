import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { coordinateOf } from "../../../src/variants/go/review-analysis";
import { applyAction, black, createGame } from "../../../src/variants/go/rules";
import { fixtureQuery, localAction, readReplies, type Query } from "./protocol";

const config = fileURLToPath(new URL("./analysis.cfg", import.meta.url));
const visits = 32;
const batchSize = 6;
const positions = 24;
const timeoutMs = 30_000;
type Size = 9 | 19;
type Mode = "fresh" | "reuse";

export function latencyQueries(size: Size): Query[] {
  const fixture = fixtureQuery(size, visits);
  const game = createGame(size);
  const moves = fixture.moves.slice(0, -2);
  for (const [, move] of moves) {
    const error = applyAction(game, localAction(move, size));
    if (error) throw new Error(error);
  }
  const area = size ** 2;
  for (let i = 0; moves.length < positions - 1 && i < area; i++) {
    const point = (i * 17 + size + 1) % area;
    const player = game.turn === black ? "B" : "W";
    if (!applyAction(game, { type: "play", point })) moves.push([player, coordinateOf(point, size)]);
  }
  if (game.phase !== "play" || moves.length !== positions - 1) throw new Error("Incomplete latency fixture.");
  return Array.from({ length: positions / batchSize }, (_, batch) => {
    const start = batch * batchSize;
    const end = start + batchSize - 1;
    return {
      ...fixture,
      id: `scan-${size}-${batch}`,
      moves: moves.slice(0, end),
      analyzeTurns: Array.from({ length: batchSize }, (_, offset) => start + offset),
    };
  });
}

function engineSession(engine: string, weights: string) {
  const started = performance.now();
  const child = spawn(engine, ["analysis", "-config", config, "-model", weights], {
    cwd: dirname(engine), windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
  });
  const done = new Promise<void>(resolve => child.once("close", () => resolve()));
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const output = lines[Symbol.asyncIterator]();
  let failure = "";
  let readyMs: number | null = null;
  let stderr = "";
  const diagnostics = createInterface({ input: child.stderr, crlfDelay: Infinity });
  diagnostics.on("line", line => {
    stderr = (stderr + line + "\n").slice(-2_000);
    if (readyMs === null && line.includes("Started, ready to begin handling requests")) {
      readyMs = performance.now() - started;
    }
  });
  child.on("error", error => { failure = error.message; });
  child.stdin.on("error", error => { failure = error.message; });
  lines.on("error", error => { failure = error.message; });

  async function batch(query: Query) {
    child.stdin.write(JSON.stringify(query) + "\n");
    const responses: string[] = [];
    const read = async () => {
      let complete = 0;
      while (complete < query.analyzeTurns.length) {
        const line = await output.next();
        if (line.done) throw new Error(failure || "KataGo exited before finishing the batch.");
        if (!line.value.startsWith("{")) continue;
        const value = JSON.parse(line.value);
        if (value.error || value.warning) throw new Error(line.value);
        if (value.isDuringSearch === true) continue;
        responses.push(line.value);
        complete++;
      }
      const replies = readReplies(responses.join("\n"), [query]);
      for (const { root, candidates } of replies.values()) {
        if (root.visits !== visits || !candidates.some(candidate => candidate.visits > 0)) {
          throw new Error("KataGo did not use the requested budget or return a visited legal candidate.");
        }
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([read(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`KataGo batch timed out after ${timeoutMs} ms.`)), timeoutMs);
      })]);
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : String(error)}\n${stderr}`);
    } finally {
      clearTimeout(timer);
    }
  }

  async function close() {
    child.kill();
    await done;
    lines.close();
    diagnostics.close();
  }
  return { batch, close, get readyMs() { return readyMs; } };
}

async function measure(engine: string, weights: string, size: Size, round: number, mode: Mode) {
  const queries = latencyQueries(size);
  const readyTimes: (number | null)[] = [];
  const batchTimes: number[] = [];
  const started = performance.now();
  let session: ReturnType<typeof engineSession> | undefined;
  let firstBatchMs = 0;
  let starts = 0;

  async function close() {
    if (!session) return;
    const finished = session;
    session = undefined;
    await finished.close();
    readyTimes.push(finished.readyMs === null ? null : Math.round(finished.readyMs));
  }
  try {
    for (const [index, query] of queries.entries()) {
      const batchStart = performance.now();
      if (!session) {
        session = engineSession(engine, weights);
        starts++;
      }
      await session.batch(query);
      if (index === 0) firstBatchMs = Math.round(performance.now() - started);
      if (mode === "fresh") await close();
      batchTimes.push(Math.round(performance.now() - batchStart));
    }
  } finally {
    await close();
  }
  return {
    size, round, mode, positions, visits, batchSize, starts, firstBatchMs,
    totalMs: Math.round(performance.now() - started), batchMs: batchTimes,
    startupToReadyMs: readyTimes,
  };
}

async function sha256(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function main() {
  const [program, model, argument = "2", extra] = process.argv.slice(2);
  const rounds = Number(argument);
  if (!program || !model || extra || !Number.isInteger(rounds) || rounds < 1 || rounds > 5) {
    throw new Error("Usage: scan-latency.ts <katago executable> <model> [rounds 1–5]");
  }
  const engine = resolve(program);
  const weights = resolve(model);
  const results: Awaited<ReturnType<typeof measure>>[] = [];
  for (let round = 1; round <= rounds; round++) {
    const modes: Mode[] = round % 2 ? ["fresh", "reuse"] : ["reuse", "fresh"];
    for (const size of (round % 2 ? [9, 19] : [19, 9]) as Size[]) {
      for (const mode of modes) {
        const result = await measure(engine, weights, size, round, mode);
        results.push(result);
        console.error(`${size}路 · ${mode} · 第${round}轮 · ${result.totalMs} ms`);
      }
    }
  }
  console.log(JSON.stringify({
    host: `${process.platform}-${process.arch}`, engineSha256: await sha256(engine),
    modelSha256: await sha256(weights), configSha256: await sha256(config), results,
  }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
