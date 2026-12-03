import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

// Two launches share an isolated WebView profile. Drive all moves through the home cards.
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
  await w.click(`main .card[data-route=${id}]`);
  await wait(() => w.count("[data-table-root][data-ready]"), id + " mounted");
}
async function home(w: Client) {
  await w.click('nav [data-route="home"]');
  await wait(() => w.count("main .card[data-route=chess]"), "home");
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
        const deal = await snapshot(w, id);
        await w.click('button[data-mj^="discard:"]:enabled');
        await wait(async () => await snapshot(w, id) !== deal, "mahjong discard saved");
        break;
      }
    }
    await home(w);
    saved.set(id, await wait(() => snapshot(w, id), id + " saved"));
  }
  // A quick return can race a pending dynamic import.
  await w.evaluate(`document.querySelector('main [data-route=go]').click(); queueMicrotask(() => document.querySelector('nav [data-route=home]').click())`);
  await wait(() => w.count("main .card[data-route=go]"), "returned during load");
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
console.log("Four tables passed offline play, route switching, restart recovery and settlement.", profile);
