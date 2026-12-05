import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { build } from "vite";

const browser = process.env.SHOGI_LAN_BROWSER;
const fixture = String.raw`
import { createLanBoard } from "/src/lan/shogi-board.ts";
import { Square } from "/src/shogi.ts";
import "/src/style.css";

const root = document.querySelector("main");
const result = document.querySelector("output");
const board = createLanBoard();
const sent = [];
let bubbles = 0;
root.addEventListener("click", () => { bubbles++; });
const setView = (side, interactive = true) => board.render(root, side, interactive, action => sent.push(action));
const action = name => root.querySelector('[data-action="' + name + '"]');
const square = usi => root.querySelector('[data-action="square"][data-index="' + Square.all.find(sq => sq.sfen === usi).index + '"]');
const eq = (actual, expected, label) => {
  if (actual !== expected) throw new Error(label + ": " + actual + " !== " + expected);
};
const move = (from, to) => { square(from).click(); square(to).click(); };
const fit = () => root.querySelector(".board-frame").getBoundingClientRect().width <= root.getBoundingClientRect().width;
const apply = (side, usi) => eq(board.apply(side, usi), true, usi);

try {
  setView("first");
  eq(fit(), true, "board fits the narrow container");
  eq(action("square").dataset.index, String(Square.all[0].index), "black orientation");
  move("7g", "7f");
  eq(sent.join(","), "7g7f", "one proposed move");
  eq(board.status().text, "先手行棋", "no change before the host commits");
  apply("first", sent[0]);

  setView("second");
  eq(action("square").dataset.index, String(Square.all.at(-1).index), "white orientation");
  move("3c", "3d");
  eq(sent.join(","), "7g7f,3c3d", "rotated seat sends standard USI");
  apply("second", sent[1]);
  setView("second");
  eq(action("square").disabled, true, "await the other seat");
  setView("first", false);
  eq(action("square").disabled, true, "paused session locks input");
  move("8h", "2b");
  eq(sent.length, 2, "no move while paused");

  setView("first");
  move("8h", "2b");
  eq(document.activeElement, action("lan-shogi-promote"), "promotion is keyboard-focused");
  const stale = action("lan-shogi-promote");
  setView("first", false);
  stale.click();
  eq(sent.length, 2, "inactive promotion cannot send a move");
  eq(action("lan-shogi-promote"), null, "pausing dismisses the promotion choice");
  setView("first");
  move("8h", "2b");
  setView("first");
  action("lan-shogi-cancel").click();
  eq(sent.length, 2, "cancel does not send");
  square("2b").click();
  action("lan-shogi-keep").click();
  eq(sent.at(-1), "8h2b", "explicit decline");
  move("8h", "2b");
  action("lan-shogi-promote").click();
  eq(sent.at(-1), "8h2b+", "explicit promotion");
  apply("first", sent.at(-1));
  apply("second", "3a2b");

  setView("first");
  root.querySelector('[data-action="hand"][data-side="black"]').click();
  eq(square("5e").classList.contains("target"), true, "hand selection displays legal drops");
  square("5e").click();
  eq(sent.at(-1), "B*5e", "drop uses ASCII USI");
  eq(bubbles, 0, "shared event delegate is isolated");
  eq(fit(), true, "board still fits with hand buttons");
  result.dataset.result = "pass";
} catch (error) {
  result.dataset.result = "fail";
  result.textContent = error.message;
}
`;

test("the LAN Shogi board handles both seats, promotions and hand pieces at narrow width", { skip: !browser, timeout: 25000 }, async () => {
  const entry = "virtual:shogi-lan-board";
  const bundled = await build({
    configFile: false, logLevel: "silent",
    plugins: [{ name: "shogi-lan-board", resolveId: id => id === entry ? "\0" + entry : undefined,
      load: id => id === "\0" + entry ? fixture : undefined }],
    build: { write: false, rollupOptions: { input: entry, output: { entryFileNames: "fixture.js" } } },
  });
  assert("output" in bundled);
  const files = new Map(bundled.output.map(file => ["/" + file.fileName, file.type === "chunk" ? file.code : file.source]));
  const css = [...files.keys()].find(path => path.endsWith(".css"));
  assert(css);
  files.set("/", `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="${css}"><main style="width:300px"></main><output></output><script type="module" src="/fixture.js"></script></html>`);
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    const body = files.get(path);
    res.writeHead(body === undefined ? 404 : 200, {
      "Content-Type": path.endsWith(".css") ? "text/css" : path.endsWith(".js") ? "application/javascript" : "text/html; charset=utf-8",
    }).end(body);
  });
  const scratch = resolve(tmpdir());
  const profile = await mkdtemp(join(scratch, "shogi-lan-board-"));
  try {
    await new Promise<void>((ok, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", ok); });
    const address = server.address();
    assert(address && typeof address === "object");
    const { stdout } = await promisify(execFile)(browser!, ["--headless", "--disable-gpu", "--disable-background-networking",
      "--renderer-process-limit=1", "--no-first-run", "--no-default-browser-check", "--dump-dom", "--virtual-time-budget=5000",
      "--user-data-dir=" + profile, "http://127.0.0.1:" + address.port], { timeout: 15000, windowsHide: true });
    const status = stdout.match(/<output[^>]*>.*?<\/output>/)?.[0] ?? "browser status missing";
    assert.equal(status, '<output data-result="pass"></output>');
  } finally {
    server.closeAllConnections();
    server.close();
    assert.equal(dirname(profile), scratch);
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
});
