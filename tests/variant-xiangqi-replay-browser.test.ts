import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { build } from "vite";

const browser = process.env.XIANGQI_REPLAY_BROWSER;
const fixture = String.raw`
import { describeRecord, importRecord, mount, mountReplay } from "/src/variants/xiangqi/index.ts";

const root = document.querySelector("main");
const result = document.querySelector("output");
const get = selector => root.querySelector(selector);
const eq = (actual, expected, what) => {
  if (actual !== expected) throw new Error(what + ": " + actual + " !== " + expected);
};
const point = index => get('[data-xq-point="' + index + '"]');
const seek = step => get('[data-xq-seek="' + step + '"]');
const status = () => get(".xq-status h2").textContent;
const text = index => point(index).textContent;
const ply = index => get('[data-xq-ply="' + index + '"]');

try {
  root.style.width = "304px";
  let release = mountReplay(root, importRecord("B2-B9 a9b9"));
  eq(get("h1").textContent, "中国象棋棋谱", "heading");
  eq(status(), "红方行棋", "start turn");
  eq(text(1), "马", "initial black horse");
  eq(text(64), "炮", "initial red cannon");
  eq(seek("first").disabled, true, "start boundary");
  eq(root.querySelectorAll(".xq-point:disabled").length, 90, "read-only board");
  seek("next").click();
  eq(status(), "黑方行棋", "turn after Red");
  eq(text(1), "炮", "red cannon captures");
  eq(text(64), "", "origin cleared");
  eq(ply(1).textContent, "1 · 红方炮八进七", "red notation");
  eq(ply(1).getAttribute("aria-current"), "step", "current ply");
  seek("last").click();
  eq(text(1), "车", "black chariot recaptures");
  eq(ply(2).textContent, "2 · 黑方车1平2", "black notation");
  eq(seek("next").disabled, true, "end boundary");
  seek("prev").click();
  eq(text(1), "炮", "previous restores capture");
  get(".xq-replay-controls").dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  eq(text(1), "马", "Home restores opening");
  ply(2).click();
  eq(seek("last").disabled, true, "move list seeks");
  seek("first").click();
  eq(text(1), "马", "first button restores opening");
  eq(root.scrollWidth <= root.clientWidth, true, "304px host has no overflow");
  release();
  eq(root.childElementCount, 0, "replay unload");

  const shuffle = "b9c7 b0c2 c7b9 c2b0";
  const raw = importRecord("a3a4 " + [shuffle, shuffle, shuffle].join(" "));
  release = mountReplay(root, raw);
  ply(9).click();
  eq(status(), "黑方行棋", "third occurrence stays live");
  seek("last").click();
  eq(status(), "和棋 · 四次重复", "fourth occurrence is a draw");
  point(27).click();
  eq(status(), "和棋 · 四次重复", "cannot play in replay");
  seek("prev").click();
  eq(status(), "红方行棋", "stepping back leaves draw");
  release();

  const saved = [];
  let slot = {
    read: () => saved.at(-1)?.raw ?? null,
    write: (raw, finished) => saved.push({ raw, finished }),
  };
  release = mount(root, slot);
  for (const [from, to] of JSON.parse(raw).moves) { point(from).click(); point(to).click(); }
  eq(status(), "和棋 · 四次重复", "live table still renders draw");
  eq(saved.length, 14, "start plus 13 legal writes");
  eq(saved.filter(entry => entry.finished).length, 1, "one terminal write");
  eq(saved.at(-1).finished, true, "notify the slot of a terminal write");
  eq(saved.at(-1).raw, raw, "live and imported raw agree");
  eq(describeRecord(saved.at(-1).raw).finished, true, "archived snapshot describes a terminal game");
  release();
  release = mountReplay(root, saved.at(-1).raw);
  seek("last").click();
  release();
  release = mount(root, slot);
  eq(status(), "和棋 · 四次重复", "live table restores after review");
  eq(saved.length, 14, "review and reopening do not write the slot");
  release();
  result.dataset.result = "pass";
} catch (error) {
  result.textContent = error.message;
  result.dataset.result = "fail";
}
`;

test("Chromium shows read-only Xiangqi replay and signals terminal archives", { skip: !browser, timeout: 30000 }, async () => {
  const entry = "virtual:xiangqi-replay-smoke";
  const result = await build({
    configFile: false, logLevel: "silent",
    plugins: [{
      name: "xiangqi-replay-test",
      resolveId(id) { return id === entry ? "\0" + entry : undefined; },
      load(id) { return id === "\0" + entry ? fixture : undefined; },
    }],
    build: { write: false, rollupOptions: { input: entry, output: { entryFileNames: "fixture.js" } } },
  });
  assert.ok("output" in result);
  const files = new Map(result.output.map(file => ["/" + file.fileName, file.type === "chunk" ? file.code : file.source]));
  const css = [...files.keys()].find(path => path.endsWith(".css"));
  assert.ok(css);
  files.set("/", '<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="' + css +
    '"><main></main><output></output><script type="module" src="/fixture.js"></script></html>');
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    const body = files.get(path);
    res.writeHead(body === undefined ? 404 : 200, {
      "Content-Security-Policy": "default-src 'self'; style-src 'self'",
      "Content-Type": path.endsWith(".css") ? "text/css" : path.endsWith(".js") ? "application/javascript" : "text/html; charset=utf-8",
    }).end(body);
  });
  const scratch = resolve(tmpdir());
  const profile = await mkdtemp(join(scratch, "xq-replay-test-"));
  try {
    await new Promise<void>((ok, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", ok); });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const { stdout } = await promisify(execFile)(browser!, [
      "--headless", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--dump-dom",
      "--virtual-time-budget=2000", "--user-data-dir=" + profile, "http://127.0.0.1:" + address.port,
    ], { timeout: 15000, windowsHide: true });
    assert.match(stdout, /<output data-result="pass"><\/output>/, stdout.match(/<output[^>]*>.*?<\/output>/)?.[0] ?? stdout);
  } finally {
    server.closeAllConnections();
    server.close();
    assert.equal(dirname(profile), scratch);
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
});
