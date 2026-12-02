import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { basename, dirname, resolve } from "node:path";
import { existsSync, statSync } from "node:fs";
import assert from "node:assert/strict";
import {
  BLACK, Position, afterMove, legalMoves, makePly, matchResult, readPosition,
  type Ply,
} from "../src/shogi";
import { chooseMove } from "../src/engine";
import { engineFixtures as fixtures } from "./shogi-engine-fixtures";

type ReportedLine = {
  depth: number;
  multiPV: number;
  score: { kind: "cp" | "mate"; value: string };
  moves: string[];
};

type Android = { adb: string; serial: string };

class UsiSession {
  readonly process: ChildProcessWithoutNullStreams;
  private wait?: { accept: (line: string) => boolean; resolve: () => void; reject: (reason: Error) => void };
  private output: string[] = [];
  private error?: Error;

  constructor(path: string, android?: Android) {
    const launcher = process.env.DKT_P0_LAUNCHER;
    const executable = android?.adb ?? (launcher || path);
    const args = android
      ? ["-s", android.serial, "shell", "-T", "cd /data/local/tmp/dkt-p7-engine && exec ./yaneuraou"]
      : launcher ? [path] : [];
    this.process = spawn(executable, args, {
      cwd: dirname(path),
      windowsHide: true,
      stdio: "pipe",
    });
    createInterface({ input: this.process.stdout }).on("line", line => {
      this.output.push(line);
      if (this.output.length > 5000) this.output.shift();
      if (this.wait?.accept(line)) {
        const { resolve } = this.wait;
        this.wait = undefined;
        resolve();
      }
    });
    this.process.stderr.on("data", chunk => this.output.push(String(chunk).trim()));
    this.process.stdin.on("error", error => this.fail(error));
    this.process.on("error", error => this.fail(error));
    this.process.on("exit", (code, signal) => this.fail(new Error("engine exited " + (code ?? signal))));
  }

  private fail(error: Error) {
    this.error = error;
    this.wait?.reject(error);
    this.wait = undefined;
  }

  async command(command: string, accept: (line: string) => boolean, timeout = 15000) {
    if (this.error) throw this.error;
    this.output = [];
    const timer = setTimeout(() => this.fail(new Error("engine timed out: " + command)), timeout);
    try {
      await new Promise<void>((resolve, reject) => {
        this.wait = { accept, resolve, reject };
        this.process.stdin.write(command + "\n");
      });
      return [...this.output];
    } catch (error) {
      throw new Error(String(error) + "\n" + this.output.slice(-8).join("\n"));
    } finally {
      clearTimeout(timer);
    }
  }

  setOption(name: string, value: string | number) {
    this.process.stdin.write("setoption name " + name + " value " + value + "\n");
  }

  close() {
    if (this.process.exitCode !== null) return;
    this.process.stdin.end("quit\n");
    const timer = setTimeout(() => this.process.kill(), 1500);
    timer.unref();
  }
}

const start = (sfen: string) => "position sfen " + sfen;
const variations = (lines: string[]): ReportedLine[] => {
  const byRank = new Map<number, ReportedLine>();
  for (const line of lines) {
    const depth = /\bdepth (\d+)/.exec(line);
    const score = /\bscore (cp|mate) ([+\-0-9]+)/.exec(line);
    const pv = /\bpv (.+)/.exec(line);
    const rank = Number(/\bmultipv (\d+)/.exec(line)?.[1] ?? 1);
    if (depth?.[1] && score?.[1] && score[2] && pv?.[1]) {
      byRank.set(rank, {
        depth: Number(depth[1]), multiPV: rank,
        score: { kind: score[1] as "cp" | "mate", value: score[2] }, moves: pv[1].split(" "),
      });
    }
  }
  return [...byRank.values()].sort((a, b) => a.multiPV - b.multiPV);
};

function assertMove(position: Position, notation: string) {
  const valid = [...legalMoves(position)].find(move => move.usi === notation);
  assert.ok(valid, "illegal engine move " + notation + " in " + position.sfen);
  return valid;
}

async function ready(path: string, config: Record<string, string | number>, android?: Android) {
  const session = new UsiSession(path, android);
  try {
    const hello = await session.command("usi", line => line === "usiok");
    const options = hello.flatMap(line => {
      const option = /^option name (.+?) type /.exec(line);
      return option?.[1] ? [option[1]] : [];
    });
    for (const [name, value] of Object.entries(config)) {
      if (options.includes(name)) session.setOption(name, value);
    }
    const before = performance.now();
    const messages = await session.command("isready", line => line === "readyok", 45000);
    if (messages.some(line => /failed to load|file (not found|.*cannot open)|Error!/.test(line))) {
      throw new Error(messages.join("\n"));
    }
    return { session, hello, options, messages, startupMs: Math.round(performance.now() - before) };
  } catch (error) {
    session.close();
    throw error;
  }
}

async function search(session: UsiSession, command: string, budget: number) {
  const before = performance.now();
  const lines = await session.command(command + "\ngo movetime " + budget, line => line.startsWith("bestmove "), budget + 5000);
  const best = /^bestmove (\S+)/.exec(lines.at(-1) ?? "")?.[1];
  assert.ok(best, "engine returned no bestmove");
  return { best, elapsedMs: Math.round(performance.now() - before), lines: variations(lines) };
}

async function main() {
  const args = process.argv.slice(2);
  let android: Android | undefined;
  if (args[0] === "--android") {
    const [, serial, adb] = args.splice(0, 3);
    assert.ok(serial && adb, "pass an Android serial and the path to adb.exe");
    android = { serial, adb };
  }
  assert.ok(args.length > 0, "pass one or more USI engine executables");
  for (const input of args) {
    const path = resolve(input);
    assert.ok(existsSync(path), "engine executable missing: " + path);
    const cfg = { Threads: 1, USI_Hash: 32, Hash: 32, MultiPV: 3, USI_Ponder: "false", BookFile: "no_book", FV_SCALE: 24 };
    const { session, hello, options, messages, startupMs } = await ready(path, cfg, android);
    try {
      let stopMs: number | undefined;
      if (android) {
        await session.command(start(fixtures[0]!.sfen) + "\ngo infinite", line => line.includes(" pv "));
        const stop = performance.now();
        await session.command("stop", line => line.startsWith("bestmove "));
        stopMs = Math.round(performance.now() - stop);
      }
      const searches = [];
      for (const budget of [80, 350, 1500]) {
        for (const sample of fixtures) {
          const pos = readPosition(sample.sfen);
          const reply = await search(session, "usinewgame\n" + start(sample.sfen), budget).catch(error => { throw new Error(sample.name + " @ " + budget, { cause: error }); });
          const next = afterMove(pos, assertMove(pos, reply.best));
          for (const line of reply.lines) {
            if (line.moves[0] && !["none", "win", "resign"].includes(line.moves[0])) {
              assertMove(pos, line.moves[0]);
            }
          }
          if (sample.name === "mate in one") assert.equal(matchResult(sample.sfen, [], next)?.reason, "mate");
          searches.push({ fixture: sample.name, budget, ...reply });
        }
      }

      if (options.includes("MultiPV")) session.setOption("MultiPV", 1);
      for (const sample of [fixtures[0]!, fixtures[3]!]) {
        let pos = readPosition(sample.sfen);
        const plies: Ply[] = [];
        const limit = sample.name === "opening" ? 500 : 10;
        let result = matchResult(sample.sfen, plies, pos);
        while (!result && plies.length < limit) {
          const cmd = (plies.length ? "" : "usinewgame\n") + start(sample.sfen) + (plies.length ? " moves " + plies.map(ply => ply.usi).join(" ") : "");
          const reply = await search(session, cmd, 32);
          const move = assertMove(pos, reply.best);
          pos = afterMove(pos, move);
          plies.push(makePly(move, pos));
          result = matchResult(sample.sfen, plies, pos);
        }
        assert.ok(result, sample.name + " game did not terminate in " + limit + " plies");
        console.log(JSON.stringify({ engine: basename(path), game: sample.name, plies: plies.length, result, last: plies.at(-1)?.usi }));
      }

      console.log(JSON.stringify({
        engine: basename(path), bytes: statSync(path).size,
        name: hello.find(line => line.startsWith("id name ")), options, readyOutput: messages, startupMs,
        searches, stopMs, androidSerial: android?.serial, ranThroughLauncher: Boolean(process.env.DKT_P0_LAUNCHER),
      }));
    } finally {
      session.close();
    }
  }

  const baseline = [fixtures[0]!, fixtures[2]!, fixtures[3]!].flatMap(sample =>
    (["easy", "normal", "hard"] as const).map(level => {
      const position = readPosition(sample.sfen);
      const before = performance.now();
      const move = chooseMove(position, level);
      assert.ok(move);
      assertMove(position, move);
      return { fixture: sample.name, level, elapsedMs: Math.round(performance.now() - before), move };
    }),
  );
  console.log(JSON.stringify({ baseline: "TypeScript", searches: baseline }));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
