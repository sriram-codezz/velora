import type { ExecutionResult } from "@/lib/execution/provider";

function formatValue(val: unknown): string {
  if (typeof val === "string") return val;
  if (val === undefined) return "undefined";
  if (val === null) return "null";
  if (typeof val === "object") {
    try {
      return JSON.stringify(val);
    } catch {
      return String(val);
    }
  }
  return String(val);
}

/**
 * Executes JavaScript in an isolated Web Worker with a strict wall-clock timeout.
 * Provides `readline()` / `prompt()` backed by stdin lines and captures console output.
 */
export function runJavaScriptInWorker(
  code: string,
  stdin = "",
  timeoutMs = 5_000,
): Promise<ExecutionResult> {
  return new Promise((resolve) => {
    if (typeof Worker === "undefined") {
      resolve({
        stdout: "",
        stderr: "Web Workers are not supported in this browser.",
        compileOutput: "",
        exitCode: 1,
        timeMs: 0,
        memoryKb: 0,
        provider: "browser-worker",
      });
      return;
    }

    const workerScript = `
      "use strict";
      self.onmessage = async (event) => {
        const { code, stdin } = event.data;
        const lines = String(stdin || "").split(/\\r?\\n/);
        let lineIndex = 0;
        const stdout = [];
        const stderr = [];

        const stringify = (args) => args.map((arg) => {
          if (typeof arg === "string") return arg;
          if (arg === undefined) return "undefined";
          if (arg === null) return "null";
          if (typeof arg === "object") {
            try { return JSON.stringify(arg); } catch { return String(arg); }
          }
          return String(arg);
        }).join(" ");

        const consoleProxy = {
          log: (...args) => stdout.push(stringify(args)),
          info: (...args) => stdout.push(stringify(args)),
          warn: (...args) => stderr.push(stringify(args)),
          error: (...args) => stderr.push(stringify(args)),
        };

        const readline = () => (lineIndex < lines.length ? lines[lineIndex++] : "");
        const prompt = readline;

        const startedAt = performance.now();
        try {
          const fn = new Function(
            "console",
            "readline",
            "prompt",
            "fetch",
            "XMLHttpRequest",
            "WebSocket",
            "importScripts",
            code
          );
          const maybePromise = fn(
            consoleProxy,
            readline,
            prompt,
            undefined,
            undefined,
            undefined,
            undefined
          );
          if (maybePromise && typeof maybePromise.then === "function") {
            await maybePromise;
          }
          self.postMessage({
            stdout: stdout.join("\\n") + (stdout.length ? "\\n" : ""),
            stderr: stderr.join("\\n") + (stderr.length ? "\\n" : ""),
            exitCode: 0,
            timeMs: Math.max(1, Math.round(performance.now() - startedAt)),
          });
        } catch (err) {
          const message = err && err.stack ? String(err.stack) : String(err);
          stderr.push(message);
          self.postMessage({
            stdout: stdout.join("\\n") + (stdout.length ? "\\n" : ""),
            stderr: stderr.join("\\n") + "\\n",
            exitCode: 1,
            timeMs: Math.max(1, Math.round(performance.now() - startedAt)),
          });
        }
      };
    `;

    const blob = new Blob([workerScript], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        stdout: "",
        stderr: `Execution timed out after ${timeoutMs}ms (infinite loop protection).`,
        compileOutput: "",
        exitCode: 124,
        timeMs: timeoutMs,
        memoryKb: 0,
        timedOut: true,
        provider: "browser-worker",
      });
    }, timeoutMs);

    worker.onmessage = (event) => {
      if (settled) return;
      settled = true;
      cleanup();
      const data = event.data as {
        stdout: string;
        stderr: string;
        exitCode: number;
        timeMs: number;
      };
      resolve({
        stdout: data.stdout ?? "",
        stderr: data.stderr ?? "",
        compileOutput: "",
        exitCode: data.exitCode ?? 0,
        timeMs: data.timeMs ?? 1,
        memoryKb: 0,
        provider: "browser-worker",
      });
    };

    worker.onerror = (event) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        stdout: "",
        stderr: formatValue(event.message || "Worker execution failed"),
        compileOutput: "",
        exitCode: 1,
        timeMs: 0,
        memoryKb: 0,
        provider: "browser-worker",
      });
    };

    worker.postMessage({ code, stdin });
  });
}
