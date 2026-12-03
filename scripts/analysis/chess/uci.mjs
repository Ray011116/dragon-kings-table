import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export function parseInfo(line) {
  if (!line.startsWith("info ") || line.startsWith("info string ")) return null;
  const fields = line.split(/\s+/);
  const value = key => {
    const index = fields.indexOf(key);
    return index < 0 ? undefined : fields[index + 1];
  };
  const depth = Number(value("depth"));
  const rank = Number(value("multipv") ?? 1);
  const pvIndex = fields.indexOf("pv");
  const scoreIndex = fields.indexOf("score");
  if (!Number.isInteger(depth) || depth < 0 || !Number.isInteger(rank) || rank < 1 ||
      scoreIndex < 0 || pvIndex <= scoreIndex + 2 || pvIndex >= fields.length - 1) return null;
  const unit = fields[scoreIndex + 1];
  const scoreValue = Number(fields[scoreIndex + 2]);
  if ((unit !== "cp" && unit !== "mate") || !Number.isInteger(scoreValue)) return null;
  const qualifier = fields[scoreIndex + 3];
  const bound = qualifier === "lowerbound" ? "lower" : qualifier === "upperbound" ? "upper" : "exact";
  const metric = key => {
    const number = Number(value(key));
    return Number.isSafeInteger(number) && number >= 0 ? number : null;
  };
  return {
    depth, rank, score: { unit, value: scoreValue, bound },
    pv: fields.slice(pvIndex + 1), nodes: metric("nodes"), milliseconds: metric("time"),
  };
}

export class UciProcess {
  #child;
  #lines;
  #pending;
  #failure;
  #diagnostics = [];
  #closed;

  constructor(executable, { cwd, args = [], timeoutMs = 15_000 } = {}) {
    this.timeoutMs = timeoutMs;
    this.#child = spawn(executable, args, { cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.#closed = new Promise(resolve => this.#child.once("close", resolve));
    this.#lines = createInterface({ input: this.#child.stdout, crlfDelay: Infinity });
    this.#lines.on("line", line => {
      const value = line.trim();
      if (value.startsWith("info string ")) this.#remember(value);
      this.#pending?.receive(value);
    });
    this.#child.stderr.setEncoding("utf8");
    this.#child.stderr.on("data", chunk => this.#remember(chunk.trim().slice(-1000)));
    this.#child.on("error", error => this.#fail(error));
    this.#child.stdin.on("error", error => this.#fail(error));
    this.#child.on("exit", (code, signal) => this.#fail(new Error(`UCI process exited (${signal ?? code})`)));
  }

  #remember(value) {
    this.#diagnostics.push(value);
    if (this.#diagnostics.length > 8) this.#diagnostics.shift();
  }

  #fail(error) {
    this.#failure ??= new Error([error.message, ...this.#diagnostics].join("\n"), { cause: error });
    this.#pending?.reject(this.#failure);
  }

  async #exchange(commands, done, observe = () => {}) {
    if (this.#failure) throw this.#failure;
    if (this.#pending) throw new Error("Only one UCI exchange is allowed at a time");
    if (commands.some(command => /[\r\n]/.test(command))) throw new Error("Expected single-line UCI commands");
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        this.#pending = { receive: line => {
          try {
            if (done(line)) resolve(line);
            else observe(line);
          } catch (error) { reject(error); }
        }, reject };
        timer = setTimeout(() => {
          this.#fail(new Error(`UCI timeout after ${this.timeoutMs} ms (${commands.at(-1)?.split(" ")[0]})`));
          this.#child.kill();
        }, this.timeoutMs);
        this.#child.stdin.write(commands.join("\n") + "\n");
      });
    } finally {
      clearTimeout(timer);
      this.#pending = undefined;
    }
  }

  async initialize() {
    const id = {};
    const options = new Map();
    await this.#exchange(["uci"], line => line === "uciok", line => {
      const identity = /^id (name|author) (.+)$/.exec(line);
      if (identity) id[identity[1]] = identity[2];
      const option = /^option name (.+?) type (\w+)(?: default (.*?))?(?: min (-?\d+) max (-?\d+))?$/.exec(line);
      if (option) options.set(option[1], { type: option[2], default: option[3], min: Number(option[4]), max: Number(option[5]) });
    });
    if (!id.name) throw new Error("Engine did not identify itself");
    return { id, options };
  }

  ready(commands = []) {
    return this.#exchange([...commands, "isready"], line => line === "readyok");
  }

  async search(position, { budget, count, rootMove }) {
    const frames = new Map();
    const complete = new Map();
    const go = `go ${budget.mode} ${budget.limit}${rootMove ? ` searchmoves ${rootMove}` : ""}`;
    const best = await this.#exchange([position, go], line => line.startsWith("bestmove "), line => {
      const info = parseInfo(line);
      if (!info || info.rank > count) return;
      let frame = frames.get(info.depth);
      // Rank 1 starts the next iteration snapshot, including a repeated depth.
      if (info.rank === 1 || !frame) frames.set(info.depth, frame = new Map());
      frame.set(info.rank, info);
      if (frame.size === count) complete.set(info.depth, [...frame.values()].sort((left, right) => left.rank - right.rank));
    });
    const bestMove = best.split(/\s+/)[1];
    const choices = [...complete.entries()].sort(([left], [right]) => right - left)
      .find(([, lines]) => lines[0]?.pv[0] === bestMove)?.[1];
    if (!choices) throw new Error(`No complete set of ${count} UCI lines matching bestmove ${bestMove}`);
    return choices;
  }

  async close() {
    this.#lines.close();
    if (!this.#child.stdin.destroyed && !this.#failure) this.#child.stdin.end("quit\n");
    const forced = setTimeout(() => this.#child.kill(), 750);
    try { await this.#closed; }
    finally { clearTimeout(forced); }
  }
}
