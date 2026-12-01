import type { EngineRequest } from "./engine.worker";

export function engineWorker<T>(request: EngineRequest, signal: AbortSignal, timeoutMessage: string): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
    const abort = () => finish(() => reject(signal.reason));
    const timeout = window.setTimeout(() => finish(() => reject(new Error(timeoutMessage))), 5000);
    function finish(complete: () => void) {
      window.clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      worker.terminate();
      complete();
    }
    signal.addEventListener("abort", abort, { once: true });
    worker.addEventListener("message", (event: MessageEvent<{ value: T; error?: string }>) => {
      const { value, error } = event.data;
      finish(() => error ? reject(new Error(error)) : resolve(value));
    }, { once: true });
    worker.addEventListener("error", event => finish(() => reject(new Error(event.message))), { once: true });
    worker.postMessage(request);
  });
}
