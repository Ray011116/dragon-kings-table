import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "./windows-app-test";

// Relaunch against the same isolated SQLite database and WebView profile.
const exe = process.argv[2];
assert(exe, "Pass the path to the Windows executable");
const profile = await mkdtemp(join(tmpdir(), "dkt-variants-"));
type Client = Awaited<ReturnType<typeof connectToApp>>;

async function launch(test: (client: Client) => Promise<void>) {
  const port = await openPort();
  const app = spawnPreview(resolve(exe!), profile, port);
  let client: Client | undefined;
  try {
    client = await connectToApp(port);
    await client.call("Network.enable");
    await client.call("Network.emulateNetworkConditions", {
      offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
    });
    await wait(() => client!.evaluate("!navigator.onLine"), "offline play");
    await test(client);
    await closeWindow(app);
  } finally {
    client?.ws.close();
    if (app.exitCode === null) app.kill();
  }
}

const ids = ["chess", "go", "xiangqi", "mahjong"] as const;
type Id = typeof ids[number];
const saved = new Map<Id, string>();
const snapshot = (w: Client, id: Id) =>
  w.evaluate<string | null>(`localStorage.getItem("dragon-kings-table.variant.${id}")`);
async function open(w: Client, id: Id) {
  await switchTable(w, id);
  await w.click('main [data-route="variant-play"]');
  await wait(() => w.count("[data-table-root][data-ready]"), id + " mounted");
}
async function home(w: Client) {
  await w.click('nav [data-route="home"]');
  await wait(() => w.count('.shell[data-page="home"]'), "home");
}

await launch(async w => {
  await w.call("Emulation.setDeviceMetricsOverride", {
    width: 360, height: 780, deviceScaleFactor: 1, mobile: true,
  });
  for (const id of ids) {
    await open(w, id);
    assert.ok(await w.evaluate("document.documentElement.scrollWidth <= 360"), id + " fits a narrow window");
    switch (id) {
      case "chess":
        await w.click('[data-chess-square="e2"]');
        await w.click('[data-chess-square="e4"]');
        assert.equal(await w.text('[data-chess-ply="1"]'), "e4");
        break;
      case "go":
        await w.click('[data-go-cmd="start"]');
        await w.click('[data-go-point="40"]');
        assert.match(await w.text(".go-status") ?? "", /白/);
        break;
      case "xiangqi":
        await w.click('[data-xq-point="54"]');
        await w.click('[data-xq-point="45"]');
        assert.match(await w.text(".xq-status h2") ?? "", /黑/);
        break;
      case "mahjong": {
        await w.click('[data-mj="start:east-one"]');
        const deal = await snapshot(w, id);
        await w.click('button[data-mj^="discard:"]:enabled');
        await wait(async () => await snapshot(w, id) !== deal, "mahjong discard saved");
        break;
      }
    }
    await w.click('[data-record-tool="save"]');
    await wait(async () => (await w.text(".table-record-feedback"))?.includes("已保存"), id + " save snapshot");
    await home(w);
    saved.set(id, await wait(() => snapshot(w, id), id + " saved"));
  }
  // A quick return can race a pending dynamic import.
  await switchTable(w, "go");
  await w.evaluate(`document.querySelector('main [data-route=variant-play]').click(); queueMicrotask(() => document.querySelector('nav [data-route=home]').click())`);
  await wait(() => w.count('.shell[data-desk="go"][data-page="home"]'), "returned during load");
});

await launch(async w => {
  for (const id of ids) {
    assert.equal(await snapshot(w, id), saved.get(id), id + " persisted across restarts");
    await open(w, id);
    if (id === "chess") {
      assert.equal(await w.text('[data-chess-ply="1"]'), "e4");
      for (const square of ["e7", "e5", "f1", "c4", "b8", "c6", "d1", "h5", "g8", "f6", "h5", "f7"]) {
        await w.click(`[data-chess-square="${square}"]`);
      }
      assert.match(await w.text("main") ?? "", /白方将死黑王/);
    }
    if (id === "go") {
      assert.match(await w.text(".go-status h2") ?? "", /白/);
      for (const cmd of ["pass", "pass", "agree-1", "agree-2"]) await w.click(`[data-go-cmd="${cmd}"]`);
      assert.match(await w.text(".go-status") ?? "", /数子完毕/);
    }
    if (id === "xiangqi") {
      assert.match(await w.text(".xq-status h2") ?? "", /黑/);
      for (let cycle = 0; cycle < 3; cycle++) {
        for (const point of [1, 20, 82, 65, 20, 1, 65, 82]) await w.click(`[data-xq-point="${point}"]`);
      }
      assert.match(await w.text(".xq-status h2") ?? "", /和棋/);
    }
    if (id === "mahjong") {
      // Play only the East seat. The other seats use the app's normal timers and AI.
      await w.click('[data-mj="resume"]');
      await wait(() => w.evaluate(`(() => {
        if (document.querySelector(".mj-result")) return true;
        const hand = document.querySelector(".mj-hand");
        const action = hand?.querySelector('[data-mj="win"]') ?? hand?.querySelector('[data-mj="pass"]') ??
          hand?.querySelector('button[data-mj^="discard:"]:enabled');
        action?.click();
        return false;
      })()`), "mahjong settlement", 125_000);
      assert.equal(await w.count(".mj-balances b"), 4);
    }
    await home(w);
  }
});
async function openLibrary(w: Client, count: number) {
  await w.click('[data-record-tool="library"]');
  await wait(async () => await w.count("[data-table-open]") === count, "library row count " + count);
}

await launch(async w => {
  for (const id of ids) {
    await open(w, id);
    const live = await snapshot(w, id);
    await openLibrary(w, 2); // manual in-progress snapshot and auto-archived result
    await w.evaluate(`(() => {const f=document.querySelector("[data-record-filter]");f.value="yes";f.dispatchEvent(new Event("change"));})()`);
    await wait(async () => await w.count("[data-table-open]") === 1, "finished filter");
    await w.click("[data-table-open]");
    if (id === "mahjong") {
      await w.click('[data-mj-replay="reveal"]');
      await w.click('[data-mj-replay="next"]');
    } else {
      const next = id === "go" ? '[data-go-cmd="next"]' : id === "xiangqi" ? '[data-xq-seek="next"]' : '[data-chess-cmd="next"]';
      await w.click(next);
    }
    assert.equal(await snapshot(w, id), live, id + " archived replay preserved active slot");
    await openLibrary(w, 1);
    assert.equal(await w.evaluate(`document.querySelector("[data-record-filter]").value`), "yes");
    await w.evaluate(`(() => {const f=document.querySelector("[data-record-filter]");f.value="";f.dispatchEvent(new Event("change"));})()`);
    await wait(async () => await w.count("[data-table-open]") === 2, "all records");
    if (id !== "mahjong") {
      const input = {chess:"1. d4 d5 2. c4 *",go:"(;GM[1]FF[4]SZ[9]KM[7.5];B[dd];W[ee])",xiangqi:"b2b9 a9b9"}[id];
      if (id === "go") {
        await w.evaluate(`(() => {
          const chooser = document.querySelector("[data-record-file]");
          const files = new DataTransfer();
          files.items.add(new File([${JSON.stringify(input)}], "example.sgf"));
          chooser.files = files.files;
          chooser.dispatchEvent(new Event("change"));
        })()`);
        await wait(() => w.evaluate(`document.querySelector(".table-import textarea").value === ${JSON.stringify(input)}`), "SGF file read");
      } else await w.evaluate(`document.querySelector(".table-import textarea").value=${JSON.stringify(input)}`);
      await w.click('.table-import [type="submit"]');
      await wait(() => w.count('[data-record-tool="library"]'), "imported " + id);
      if (id === "chess" && process.argv.includes("--stockfish")) {
        await w.click('[data-chess-cmd="analyze"]');
        await wait(() => w.count(".ch-analysis-result"), "real Stockfish evaluation", 26_000);
        await w.click('[data-chess-cmd="analysis-line"]');
        await w.click('[data-chess-cmd="mainline"]');
      }
      assert.equal(await snapshot(w, id), live, id + " import preserved active slot");
      await openLibrary(w, 3);
      await w.click("[data-table-remove]");
      await w.click("dialog[open] [data-keep-record]");
      assert.equal(await w.count("[data-table-open]"), 3);
      await w.click("[data-table-remove]");
      await w.click("dialog[open] [data-confirm-remove]");
      await wait(async () => await w.count("[data-table-open]") === 2, "removed only the imported record");
    }
    await home(w);
  }
  // Seed a previous-version Go slot. Opening it twice must keep its contents and add just one row.
  const legacy = JSON.stringify({version:1,size:13,actions:[{type:"play",point:45}]});
  await w.evaluate(`localStorage.setItem("dragon-kings-table.variant.go",${JSON.stringify(legacy)});localStorage.removeItem("dragon-kings-table.variant.go.library-v1")`);
  for (let visit = 0; visit < 2; visit++) {
    await open(w, "go");
    await openLibrary(w, 3);
    assert.equal(await snapshot(w, "go"), legacy);
    await home(w);
  }
});
console.log("Offline play, restart recovery, four libraries, imports, read-only replay and legacy migration passed.", profile);
