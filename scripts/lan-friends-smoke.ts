import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { createConnection, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Square } from "../src/shogi";
import { openAndroidTest } from "./android-ui-test";
import { closeWindow, connectToApp, openPort, spawnPreview, switchTable, wait } from "./windows-app-test";

const [executable, adb, serial, pkg] = process.argv.slice(2);
assert(executable && (!adb || (serial && pkg)), "Pass the Windows EXE and, optionally, ADB, serial and package.");
const component = "com.ray011116.dragon_kings_table.MainActivity";
const appUrl = resolve(executable);
const physical = process.env.DKT_LAN_SMOKE_PHYSICAL === "1";
const androidHost = process.env.DKT_LAN_SMOKE_ANDROID_HOST === "1";
const adbCall = (...args: string[]) => execFileSync(adb!, ["-s", serial!, ...args],
  { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim();
if (physical) {
  assert(adb && serial && /^com\.ray011116\.dragon_kings_table\.lanphoneqa$/.test(pkg ?? ""),
    "Physical tests only operate on the dedicated QA app.");
  assert(!serial.startsWith("emulator-") && !serial.includes(":") && adbCall("shell", "getprop", "ro.kernel.qemu") !== "1",
    "The physical run requires a USB-connected phone.");
  assert.match(adbCall("shell", "cmd", "wifi", "status"), /^Wifi is enabled/m, "The phone must start with Wi-Fi enabled.");
}
assert(!androidHost || physical, "Android hosting uses the physical local network.");

function browserSide(web: Awaited<ReturnType<typeof connectToApp>>, tap = web.click) {
  return {
    ...web, tap,
    async input(selector: string, value: string) {
      await wait(() => web.evaluate<boolean>(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) return false;
        element.value = ${JSON.stringify(value)};
        element.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      })()`), "input " + selector);
    },
  };
}
type Client = ReturnType<typeof browserSide>;

async function windows() {
  const port = await openPort();
  const app = spawnPreview(appUrl, await mkdtemp(join(tmpdir(), "dkt-lan-friends-")), port);
  const web = await connectToApp(port);
  await web.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  return { client: browserSide(web), select: (id: string) => switchTable(web, id),
    close: async () => { await closeWindow(app); web.ws.close(); } };
}

async function android() {
  if (!physical) assert.equal(adbCall("shell", "getprop", "ro.kernel.qemu"), "1", "This run is for the emulator.");
  const web = await openAndroidTest(adb!, serial!, pkg!, component);
  return { client: browserSide(web, web.tap), select: web.desk, close: async () => { web.close(); } };
}

async function allowNetworkPermission() {
  if (Number(adbCall("shell", "getprop", "ro.build.version.sdk")) < 37) return;
  const permission = "android.permission.ACCESS_LOCAL_NETWORK";
  const granted = () => adbCall("shell", "dumpsys", "package", pkg!).includes(permission + ": granted=true");
  if (granted()) return;
  await wait(async () => {
    if (granted()) return true;
    if (!adbCall("shell", "dumpsys", "window").split("\n").some(line => line.includes("mCurrentFocus") &&
        line.toLowerCase().includes("permissioncontroller"))) return false;
    const file = "/data/local/tmp/dkt-lan-permission.xml";
    adbCall("shell", "uiautomator", "dump", file);
    const xml = adbCall("shell", "cat", file);
    const node = xml.match(/<node[^>]*resource-id="[^"]+:id\/permission_allow_button"[^>]*>/)?.[0];
    const bounds = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (!bounds) return false;
    const [, x1, y1, x2, y2] = bounds.map(Number);
    adbCall("shell", "input", "tap", String(Math.floor((x1! + x2!) / 2)), String(Math.floor((y1! + y2!) / 2)));
    return granted();
  }, "Android system local network permission", 15_000);
}

async function interruptPhoneNetwork(host: Client, guest: Client) {
  try {
    adbCall("shell", "svc", "wifi", "disable");
    await shownText(host, ".lan-match > aside", /等待重连/, "host notes the phone lost Wi-Fi");
    await shownText(guest, ".lan-match > aside", /等待重连/, "guest notes the phone lost Wi-Fi");
  } finally {
    adbCall("shell", "svc", "wifi", "enable");
  }
  await shownText(host, ".lan-match > aside", /已连接/, "host reconnects after Wi-Fi returns", 35_000);
  await shownText(guest, ".lan-match > aside", /已连接/, "guest reconnects after Wi-Fi returns", 35_000);
}

async function reconnectProxy(target: string) {
  const port = Number(target.split(":").at(-1));
  assert(Number.isInteger(port) && port > 0 && port < 65536);
  const sockets = new Set<Socket>();
  let reachable = true;
  const server = createServer(client => {
    if (!reachable) { client.destroy(); return; }
    const host = createConnection({ host: "127.0.0.1", port });
    sockets.add(client);
    sockets.add(host);
    const close = () => { client.destroy(); host.destroy(); sockets.delete(client); sockets.delete(host); };
    for (const socket of [client, host]) socket.on("close", close).on("error", close);
    client.pipe(host).pipe(client);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert(address && typeof address === "object");
  return {
    endpoint: `127.0.0.1:${address.port}`,
    block() { reachable = false; for (const socket of sockets) socket.destroy(); },
    restore() { reachable = true; },
    close() { for (const socket of sockets) socket.destroy(); server.close(); },
  };
}

const action = (side: Client, id: string) => side.tap(`[data-lan="${id}"]`);
async function enterLan(side: Client) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await side.count('[data-lan-form="join"]')) return;
    await side.tap('main [data-route="lan"]');
    if (await wait(() => side.count('[data-lan-form="join"]'), "LAN landing page", 2000).catch(() => false)) return;
  }
  assert.fail("The LAN landing page did not open");
}
const board = "[data-lan-board]";
const roomForm = (kind: string) => `[data-lan-form="${kind}"] [type="submit"]`;
const revision = (side: Client, value: number) => wait(() => side.count(`.lan-match[data-revision="${value}"]`), "revision " + value);
const shownText = (side: Client, selector: string, expected: RegExp, label: string, timeout = 18_000) =>
  wait(async () => expected.test(await side.text(selector) ?? ""), label, timeout);

const shogiSquare = (file: number, rank: number) => `[data-action="square"][data-index="${new Square(file, rank).index}"]`;
const cases = [
  { desk: "chess", prefix: "C", first: ['[data-chess-square="e2"]','[data-chess-square="e4"]'],
    second: ['[data-chess-square="e7"]','[data-chess-square="e5"]'], third: ['[data-chess-square="g1"]','[data-chess-square="f3"]'] },
  { desk: "go", prefix: "G", first: ['[data-go-point="180"]'], second: ['[data-go-point="181"]'],
    third: ['[data-go-point="182"]'] },
  { desk: "xiangqi", prefix: "X", first: ['[data-xq-point="54"]','[data-xq-point="45"]'],
    second: ['[data-xq-point="27"]','[data-xq-point="36"]'], third: ['[data-xq-point="56"]','[data-xq-point="47"]'] },
  { desk: "shogi", prefix: "S", first: [shogiSquare(7, 7), shogiSquare(7, 6)],
    second: [shogiSquare(3, 3), shogiSquare(3, 4)], third: [shogiSquare(2, 7), shogiSquare(2, 6)] },
] as const;

for (const sample of cases.filter(entry => !process.env.DKT_LAN_SMOKE_DESK || entry.desk === process.env.DKT_LAN_SMOKE_DESK)) {
  const host = androidHost ? await android() : await windows();
  let guest: Awaited<ReturnType<typeof windows>> | undefined;
  let proxy: Awaited<ReturnType<typeof reconnectProxy>> | undefined;
  try {
    guest = adb && !androidHost ? await android() : await windows();
    const h = host.client, g = guest.client;
    await host.select(sample.desk);
    await enterLan(h);
    await enterLan(g);
    await action(h, "host");
    if (androidHost) await allowNetworkPermission();
    const code = await wait(async () => {
      const code = await h.text(".lan-connection .lan-code");
      return code?.startsWith(sample.prefix + "-") ? code.trim() : undefined;
    }, sample.desk + " host room code");
    if ((adb && !physical) || (!adb && process.env.DKT_LAN_SMOKE_RECONNECT === "1")) {
      const address = await wait(() => h.text(".lan-connection code"), "host port for emulator");
      const port = address?.trim().split(":").at(-1);
      assert.match(port ?? "", /^\d+$/);
      if (!adb) proxy = await reconnectProxy(address);
      await g.tap("[data-lan-form=join] summary");
      await g.input('[name="lan-address"]', proxy?.endpoint ?? "10.0.2.2:" + port);
    }
    await g.input('[name="lan-code"]', code.replace("-", "").toLowerCase());
    await g.tap(roomForm("join"));
    if (adb && !androidHost) await allowNetworkPermission();
    await wait(() => g.count(`.shell[data-desk="${sample.desk}"][data-page="lan"]`), "joining switches to the host table");
    await wait(() => g.count('[data-lan="verify"]'), "guest can verify", 25_000);
    await wait(() => h.count('[data-lan="verify"]'), "host can verify", 25_000);
    const verification = async (web: Client) => web.evaluate<string>(
      'document.querySelector("[data-lan=verify]").previousElementSibling.textContent');
    assert.equal(await verification(h), await verification(g));
    await action(g, "verify");
    await action(h, "verify");
    await h.tap(roomForm("start"));
    await revision(h, 0);
    await revision(g, 0);
    assert.equal(await g.count('.lan-match[data-side="second"]'), 1);
    for (const target of sample.first) await h.tap(board + " " + target);
    await revision(g, 1);
    for (const target of sample.second) await g.tap(board + " " + target);
    await revision(h, 2);
    await action(g, "undo-request");
    await revision(h, 3);
    await action(h, "undo-accept");
    await revision(g, 4);
    for (const target of sample.second) await g.tap(board + " " + target);
    await revision(h, 5);
    await revision(g, 5);
    if (physical) await interruptPhoneNetwork(h, g);
    if (proxy) {
      proxy.block();
      await shownText(h, ".lan-match > aside", /等待重连/, "host switches to reconnect state");
      await shownText(g, ".lan-match > aside", /等待重连/, "guest switches to reconnect state");
      proxy.restore();
      await shownText(h, ".lan-match > aside", /已连接/, "host reconnects");
      await shownText(g, ".lan-match > aside", /已连接/, "guest reconnects");
    }
    await revision(h, 5);
    await revision(g, 5);
    for (const target of sample.third) await h.tap(board + " " + target);
    await revision(g, 6);
    await action(g, "resign");
    await action(g, "confirm-resign");
    await revision(h, 7);
    await shownText(h, ".lan-match > aside", /认输.*已保存到棋谱/s, sample.desk + " host sees result and saved record");
    await shownText(g, ".lan-match > aside", /认输.*已保存到棋谱/s, sample.desk + " guest sees result and saved record");
    await action(g, "leave");
    await action(h, "leave");
    console.log(`PASS ${sample.desk} ${physical ? androidHost ? "Android hosts Windows via short code and Wi-Fi reconnect" :
      "Windows hosts Android via short code and Wi-Fi reconnect" : adb ? "Windows to Android emulator" :
      proxy ? "Windows TCP reconnect" : "Windows short-code discovery"}: pairing, three legal moves, undo, resignation and both archives`);
  } catch (error) {
    console.error(sample.desk, "host", await host.client.text("[data-lan-room]"), "guest", await guest?.client.text("[data-lan-room]"));
    console.error("guest heading", await guest?.client.text("main h1"));
    throw error;
  } finally {
    proxy?.close();
    await guest?.close();
    await host.close();
  }
}
