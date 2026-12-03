import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { arch, platform, release } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { InitialPositionSFEN } from "../../../src/shogi";
import { engineFixtures } from "../../shogi-engine-fixtures";
import { scoreRecord, type ShortRecord } from "./score";

const records: ShortRecord[] = [
  { name: "project-opening", initial: InitialPositionSFEN.STANDARD,
    moves: ["7g7f", "3c3d", "8h2b+", "3a2b", "1i1h", "8c8d", "2g2f", "8d8e"] },
  { name: "project-mate-in-one", initial: engineFixtures[3]!.sfen, moves: ["R*5b"] },
];

class UsiProbe {
  private readonly child: ChildProcessWithoutNullStreams;
  private receive?: (line: string) => void;
  private fail?: (error: Error) => void;
  private error?: Error;
  private diagnostic = "";

  constructor(executable: string) {
    this.child = spawn(executable, [], { cwd: dirname(executable), windowsHide: true, stdio: "pipe" });
    createInterface({ input: this.child.stdout }).on("line", line => this.receive?.(line.trim()));
    this.child.stderr.on("data", data => { this.diagnostic = (this.diagnostic + String(data)).slice(-2048); });
    const failed = (error: Error) => {
      this.error ??= error;
      this.fail?.(error);
    };
    this.child.on("error", failed);
    this.child.stdin.on("error", failed);
    this.child.on("close", (code, signal) => failed(new Error("USI process closed: " + (code ?? signal))));
  }

  async command(commands: string[], done: (line: string) => boolean, timeout: number) {
    if (this.error) throw this.error;
    const lines: string[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        this.fail = reject;
        this.receive = line => {
          lines.push(line);
          if (done(line)) resolve();
        };
        timer = setTimeout(() => reject(new Error("USI timeout: " + commands.at(-1))), timeout);
        this.child.stdin.write(commands.join("\n") + "\n");
      });
      return lines;
    } catch (error) {
      throw new Error([String(error), ...lines.slice(-6), this.diagnostic].filter(Boolean).join("\n"), { cause: error });
    } finally {
      clearTimeout(timer);
      this.receive = this.fail = undefined;
    }
  }

  close() {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    this.child.stdin.end("quit\n");
    setTimeout(() => this.child.kill(), 1500).unref();
  }
}

async function fingerprint(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { file: basename(path), bytes: (await stat(path)).size, sha256: hash.digest("hex") };
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { "budget-ms": { type: "string", default: "850" }, "eval-dir": { type: "string" } },
  });
  const [input] = positionals;
  const movetimeMs = Number(values["budget-ms"]);
  if (positionals.length !== 1 || !input || !Number.isInteger(movetimeMs) || movetimeMs < 100 || movetimeMs > 5000) {
    throw new Error("Usage: node --import tsx scripts/analysis/shogi/probe.ts <YaneuraOu executable> [--budget-ms 850] [--eval-dir path]");
  }
  const executable = resolve(input);
  const engineFile = await fingerprint(executable);
  const engine = new UsiProbe(executable);
  try {
    const hello = await engine.command(["usi"], line => line === "usiok", 10_000);
    const name = hello.find(line => line.startsWith("id name "))?.slice("id name ".length);
    if (!name?.includes("YaneuraOu")) throw new Error("This probe expects YaneuraOu, received: " + name);
    const offered = new Set(hello.flatMap(line => line.match(/^option name (.+?) type /)?.[1] ?? []));
    const options = {
      Threads: 1, USI_Hash: 32, Hash: 32, MultiPV: 1, DepthLimit: 0, PvInterval: 0,
      BookFile: "no_book", USI_OwnBook: false, USI_Ponder: false, GenerateAllLegalMoves: true,
      FV_SCALE: 24, EnteringKingRule: "NoEnteringKing",
    };
    const evalDir = resolve(values["eval-dir"] ?? join(dirname(executable), "eval"));
    const settings = Object.fromEntries(Object.entries({
      ...options, ...(values["eval-dir"] ? { EvalDir: evalDir } : {}),
    }).filter(([key]) => offered.has(key)));
    if (values["eval-dir"] && !offered.has("EvalDir")) throw new Error("Engine does not expose the EvalDir option");
    const weights = offered.has("EvalDir") ? await fingerprint(join(evalDir, "nn.bin")) : null;
    const ready = async (commands: string[] = []) => {
      const lines = await engine.command([...commands, "isready"], line => line === "readyok", 20_000);
      const failure = lines.find(line => /error!|failed to load|cannot open|not found/i.test(line));
      if (failure) throw new Error(failure);
    };
    const startup = performance.now();
    await ready(Object.entries(settings).map(([key, value]) => `setoption name ${key} value ${value}`));
    const readyMs = Math.round(performance.now() - startup);

    const scored = [];
    const start = performance.now();
    for (const record of records) {
      scored.push(await scoreRecord(record, async (initial, prefix, only) => {
        // YaneuraOu clears its transposition table and thread histories at isready.
        await ready();
        const position = `position sfen ${initial}${prefix.length ? " moves " + prefix.join(" ") : ""}`;
        const go = `go movetime ${movetimeMs}${only ? " searchmoves " + only : ""}`;
        const before = performance.now();
        const lines = await engine.command(["usinewgame", position, go], line => line.startsWith("bestmove "), movetimeMs + 5000);
        return { lines, elapsedMs: Math.round(performance.now() - before) };
      }));
    }
    console.log(JSON.stringify({
      source: "real-usi-process", engine: { name, executable: engineFile, weights, settings, readyMs },
      host: { platform: platform(), arch: arch(), release: release() },
      budget: { movetimeMs, perspective: "side-to-move", resetBeforeSearch: "isready" },
      elapsedMs: Math.round(performance.now() - start), records: scored,
    }, null, 2));
  } finally {
    engine.close();
  }
}

await main();
