import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { sizes, type Size } from "../../../src/variants/go/rules";
import { fixtureQuery, moverDifference, readReplies, restrictActual, visitedCandidate, type Query } from "./protocol";

const config = fileURLToPath(new URL("./analysis.cfg", import.meta.url));
const timeout = 45_000;

function execute(engine: string, args: string[], input = ""): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = execFile(engine, args, { cwd: dirname(engine), timeout, windowsHide: true, maxBuffer: 2 ** 22 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`KataGo ${args[0]} failed (limit ${timeout} ms): ${error.message}\n${stderr.slice(-2_000)}`));
        } else {
          resolve({ stdout, stderr });
        }
      });
    // The execFile callback reports a child that exits before it can consume stdin.
    proc.stdin?.on("error", () => {});
    proc.stdin?.end(input);
  });
}

async function analyze(engine: string, model: string, queries: Query[]) {
  const start = performance.now();
  const input = queries.map(q => JSON.stringify(q)).join("\n") + "\n";
  const { stdout, stderr } = await execute(engine, ["analysis", "-config", config, "-model", model], input);
  return {
    results: readReplies(stdout, queries),
    elapsedMs: Math.round(performance.now() - start),
    log: stderr,
  };
}

async function sha256(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function main() {
  const [engineArg, modelArg, sizeArg = "9", visitsArg = "32"] = process.argv.slice(2);
  const size = Number(sizeArg) as Size;
  const visits = Number(visitsArg);
  if (!engineArg || !modelArg || !sizes.includes(size) || !Number.isInteger(visits) || visits < 2 || visits > 256) {
    throw new Error("Usage: tsx scripts/analysis/go/probe.ts <katago executable> <model> [9|13|19] [maxVisits: 2–256]");
  }
  const engine = resolve(engineArg);
  const model = resolve(modelArg);
  const [version, engineSha256, modelSha256] = await Promise.all([
    execute(engine, ["version"]), sha256(engine), sha256(model),
  ]);
  const query = fixtureQuery(size, visits);
  const normal = await analyze(engine, model, [query]);
  const positions = query.moves.map(([player, move], turn) => {
    const result = normal.results.get(`${query.id}:${turn}`)!;
    return { turn, player, move, ...result, normalActual: visitedCandidate(result, move) };
  });
  const requests = positions.filter(row => !row.normalActual).map(row => restrictActual(query, row.turn));
  const restricted = requests.length ? await analyze(engine, model, requests) : null;
  const rows = positions.map(({ turn, player, move, root, candidates, normalActual }) => {
    const result = restricted?.results.get(`actual-${turn}:${turn}`);
    const actual = normalActual ?? (result ? visitedCandidate(result, move) : undefined);
    const best = candidates.find(candidate => candidate.visits > 0);
    return {
      turn, player, move, root, candidates: candidates.slice(0, 3),
      actual: actual ?? null,
      actualSource: normalActual ? "normal" : actual ? "root-restricted" : "unavailable",
      lossForMover: best && actual ? moverDifference(player, best, actual) : null,
    };
  });
  process.stderr.write(normal.log + (restricted?.log ?? ""));
  console.log(JSON.stringify({
    engine: { version: (version.stdout + version.stderr).trim(), sha256: engineSha256 },
    model: { name: basename(model), sha256: modelSha256 },
    platform: `${process.platform}-${process.arch}`, perspective: "BLACK", query,
    elapsedMs: { normal: normal.elapsedMs, rootRestricted: restricted?.elapsedMs ?? null },
    rows,
  }, null, 2));
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
