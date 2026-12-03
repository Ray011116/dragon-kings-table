import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export function openPort(): Promise<number> {
  return new Promise(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const address = server.address();
      assert(address && typeof address === "object");
      server.close(() => resolve(address.port));
    });
  });
}

export function spawnPreview(path: string, data: string, port: number) {
  return spawn(path, ["--p1-ui-check", data], {
    cwd: dirname(path), stdio: "ignore",
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: join(data, "webview"),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port,
    },
  });
}

export async function wait<T>(condition: () => Promise<T>, description: string, ms = 12_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const result = await condition();
    if (result) return result;
    await sleep(35);
  }
  throw new Error("Timed out: " + description);
}

export async function closeWindow(app: ChildProcess) {
  assert(app.pid);
  execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${app.pid}).CloseMainWindow()`], { windowsHide: true });
  await wait(async () => app.exitCode === 0, "normal close and shutdown");
}

export async function connectToApp(port: number) {
  const socketUrl = await wait(async () => {
    try {
      const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json() as {
        url: string; webSocketDebuggerUrl: string;
      }[];
      return targets.find(target => target.url.startsWith("http://tauri.localhost"))?.webSocketDebuggerUrl;
    } catch { return undefined; }
  }, "WebView2 debugger");
  const ws = new WebSocket(socketUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  let id = 0;
  const requests = new Map<number, (message: { error?: unknown; result?: unknown }) => void>();
  ws.addEventListener("message", event => {
    const message = JSON.parse(event.data as string);
    requests.get(message.id)?.(message);
    requests.delete(message.id);
  });
  const call = <T>(method: string, params = {}) => new Promise<T>((resolve, reject) => {
    requests.set(++id, message => message.error ? reject(message.error) : resolve(message.result as T));
    ws.send(JSON.stringify({ method, params, id }));
  });
  const evaluate = async <T>(expression: string): Promise<T> => {
    const response = await call<{ exceptionDetails?: unknown; result: { value: T } }>(
      "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true },
    );
    assert(!response.exceptionDetails, JSON.stringify(response.exceptionDetails));
    return response.result.value;
  };
  const click = (selector: string) => wait(() => evaluate(`(() => {
    const button = document.querySelector(${JSON.stringify(selector)});
    if (!button || button.disabled) return false; button.click(); return true;
  })()`), "click " + selector);
  const text = (selector: string) => evaluate<string | null>(
    `document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
  const count = (selector: string) => evaluate<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
  await wait(() => evaluate('Boolean(document.querySelector(".sidebar")) && !document.body.textContent.includes("正在读取本地存档")'),
    "app and database");
  return { ws, call, evaluate, click, text, count };
}

export async function switchTable(client: Awaited<ReturnType<typeof connectToApp>>, id: string) {
  await client.click(".desktop-desk");
  await client.click(`.desk-picker[open] [data-desk="${id}"]`);
  await wait(() => client.count(`.shell[data-desk="${id}"][data-page="home"]`), id + " overview");
}
