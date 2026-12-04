import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { connectToApp, openPort, wait } from "./windows-app-test";

export async function openAndroidTest(adbPath: string, serial: string, packageName: string, activity: string) {
  const adb = (...args: string[]) => execFileSync(adbPath, ["-s", serial, ...args], {
    encoding: "utf8", timeout: 18_000, windowsHide: true,
  }).trim();
  adb("shell", "am", "force-stop", packageName);
  adb("shell", "am", "start", "-n", packageName + "/" + activity);
  const pid = await wait(async () => {
    try { return adb("shell", "pidof", packageName).split(/\s+/)[0]; }
    catch { return undefined; }
  }, "Android app process");
  const port = await openPort();
  adb("forward", "tcp:" + port, "localabstract:webview_devtools_remote_" + pid);
  const removeForward = () => adb("forward", "--remove", "tcp:" + port);
  try {
    const app = await connectToApp(port);
    const { evaluate, call, text } = app;
    const visible = (selector: string) => evaluate<boolean>(
      `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some(node => node.getClientRects().length > 0)`);
    async function tap(selector: string) {
      const point = await wait(() => evaluate<{ x: number; y: number } | false>(`(() => {
        const node = Array.from(document.querySelectorAll(${JSON.stringify(selector)}))
          .find(node => !node.disabled && node.getClientRects().length);
        if (!node) return false;
        node.scrollIntoView({block:"center", inline:"center", behavior:"instant"});
        const {left, top, width, height} = node.getBoundingClientRect();
        const x = left + width / 2, y = top + height / 2;
        return node.contains(document.elementFromPoint(x, y)) ? {x,y} : false;
      })()`), "touch " + selector);
      await call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      await call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    const expectText = (selector: string, expected: RegExp, timeout = 12_000) => wait(async () => {
      const value = await text(selector);
      return value && expected.test(value.replace(/\s+/g, " ")) ? value : null;
    }, selector + " matches " + expected, timeout);
    const input = (selector: string, value: string) => wait(() => evaluate<boolean>(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      if (!input) return false;
      input.value = ${JSON.stringify(value)};
      input.dispatchEvent(new Event("input", {bubbles:true}));
      input.dispatchEvent(new Event("change", {bubbles:true}));
      return true;
    })()`), "input " + selector);
    const key = (name: string) => adb("shell", "input", "keyevent", "KEYCODE_" + name);
    const invoke = <T>(command: string, args: object = {}) => evaluate<T>(
      `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)},${JSON.stringify(args)})`);
    const page = (name: string) => wait(() => app.count(`.shell[data-page="${name}"]`), name + " page");
    async function desk(name: string) {
      await tap(".mobile-desk");
      await tap(`.desk-picker[open] [data-desk="${name}"]`);
      await page("home");
    }
    async function offline(value = true) {
      await call("Network.enable");
      await call("Network.emulateNetworkConditions", { offline:value, latency:0, downloadThroughput:0, uploadThroughput:0 });
      assert.equal(await evaluate("navigator.onLine"), !value);
    }
    return { ...app, adb, visible, tap, key, invoke, expectText, input, page, desk, offline,
      close() {
        app.ws.close();
        try { adb("shell", "am", "force-stop", packageName); }
        finally { removeForward(); }
      },
    };
  } catch (error) {
    removeForward();
    throw error;
  }
}
