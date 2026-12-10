import type { ExecutionResult } from "@/lib/execution/provider";

const PYODIDE_BASE_URL = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/";

export const PYTHON_RUNNER_SCRIPT = `
import builtins
import io
import sys
import traceback

_stdout = io.StringIO()
_stderr = io.StringIO()
_stdin_lines = __velora_stdin__.splitlines()
_stdin_idx = 0

def _velora_input(prompt=""):
    global _stdin_idx
    if prompt:
        _stdout.write(str(prompt))
    if _stdin_idx < len(_stdin_lines):
        val = _stdin_lines[_stdin_idx]
        _stdin_idx += 1
        _stdout.write(val + "\\n")
        return val
    raise EOFError("EOF when reading a line (provide input in the Input (stdin) panel)")

_orig_stdout = sys.stdout
_orig_stderr = sys.stderr
_orig_input = builtins.input

sys.stdout = _stdout
sys.stderr = _stderr
builtins.input = _velora_input
_exit_code = 0

try:
    _ns = {"__name__": "__main__"}
    exec(compile(__velora_code__, "main.py", "exec"), _ns)
except SystemExit as _se:
    _exit_code = int(_se.code) if isinstance(_se.code, int) else 0
except BaseException:
    _exit_code = 1
    traceback.print_exc(file=_stderr)
finally:
    sys.stdout = _orig_stdout
    sys.stderr = _orig_stderr
    builtins.input = _orig_input

(_stdout.getvalue(), _stderr.getvalue(), _exit_code)
`;

let cachedWorker: Worker | null = null;
let cachedWorkerUrl: string | null = null;

export function buildPyodideWorkerScript(): string {
  return `
    "use strict";
    importScripts(${JSON.stringify(`${PYODIDE_BASE_URL}pyodide.js`)});

    let pyodideReady = null;
    async function getPyodide() {
      if (!pyodideReady) {
        pyodideReady = loadPyodide({ indexURL: ${JSON.stringify(PYODIDE_BASE_URL)} });
      }
      return pyodideReady;
    }

    self.onmessage = async (event) => {
      const { id, code, stdin } = event.data;
      try {
        const pyodide = await getPyodide();
        self.postMessage({ id, type: "ready" });
        const startedAt = performance.now();

        pyodide.globals.set("__velora_code__", String(code));
        pyodide.globals.set("__velora_stdin__", String(stdin || ""));

        const rawResult = await pyodide.runPythonAsync(${JSON.stringify(PYTHON_RUNNER_SCRIPT)});

        const [stdout, stderr, exitCode] = rawResult.toJs
          ? rawResult.toJs()
          : rawResult;

        if (rawResult && typeof rawResult.destroy === "function") {
          rawResult.destroy();
        }

        self.postMessage({
          id,
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
          exitCode: Number(exitCode || 0),
          timeMs: Math.max(1, Math.round(performance.now() - startedAt)),
        });
      } catch (err) {
        self.postMessage({
          id,
          stdout: "",
          stderr: err && err.message ? String(err.message) : String(err),
          exitCode: 1,
          timeMs: 0,
        });
      }
    };
  `;
}

function createPyodideWorker(): Worker {
  const workerScript = buildPyodideWorkerScript();

  const blob = new Blob([workerScript], { type: "application/javascript" });
  cachedWorkerUrl = URL.createObjectURL(blob);
  cachedWorker = new Worker(cachedWorkerUrl);
  return cachedWorker;
}

function resetPyodideWorker() {
  if (cachedWorker) {
    cachedWorker.terminate();
    cachedWorker = null;
  }
  if (cachedWorkerUrl) {
    URL.revokeObjectURL(cachedWorkerUrl);
    cachedWorkerUrl = null;
  }
}

/**
 * Executes Python 3 directly in the browser via Pyodide (WebAssembly) inside
 * an isolated Web Worker with stdin/stdout redirection and timeout protection.
 */
export function runPythonInWorker(
  code: string,
  stdin = "",
  timeoutMs = 15_000,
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
        provider: "pyodide-wasm",
      });
      return;
    }

    let worker: Worker;
    try {
      worker = cachedWorker ?? createPyodideWorker();
    } catch (err) {
      resolve({
        stdout: "",
        stderr:
          err instanceof Error
            ? `Failed to start Python WebAssembly worker: ${err.message}`
            : "Failed to start Python WebAssembly worker.",
        compileOutput: "",
        exitCode: 1,
        timeMs: 0,
        memoryKb: 0,
        provider: "pyodide-wasm",
      });
      return;
    }

    const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const loadTimeoutMs = 45_000;
    let settled = false;
    let execTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanupListeners = () => {
      clearTimeout(loadTimer);
      if (execTimer) clearTimeout(execTimer);
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
    };

    const loadTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      resetPyodideWorker();
      resolve({
        stdout: "",
        stderr:
          "Python runtime (Pyodide) took too long to initialize. Check your network connection and try again.",
        compileOutput: "",
        exitCode: 124,
        timeMs: loadTimeoutMs,
        memoryKb: 0,
        timedOut: true,
        provider: "pyodide-wasm",
      });
    }, loadTimeoutMs);

    const onMessage = (event: MessageEvent) => {
      const data = event.data as {
        id?: string;
        type?: string;
        stdout?: string;
        stderr?: string;
        exitCode?: number;
        timeMs?: number;
      };
      if (data?.id !== runId || settled) return;

      if (data.type === "ready") {
        clearTimeout(loadTimer);
        execTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanupListeners();
          resetPyodideWorker();
          resolve({
            stdout: "",
            stderr: `Python execution timed out after ${Math.round(timeoutMs / 1000)}s.`,
            compileOutput: "",
            exitCode: 124,
            timeMs: timeoutMs,
            memoryKb: 0,
            timedOut: true,
            provider: "pyodide-wasm",
          });
        }, timeoutMs);
        return;
      }

      settled = true;
      cleanupListeners();
      resolve({
        stdout: data.stdout ?? "",
        stderr: data.stderr ?? "",
        compileOutput: "",
        exitCode: data.exitCode ?? 0,
        timeMs: data.timeMs ?? 1,
        memoryKb: 0,
        provider: "pyodide-wasm",
      });
    };

    const onError = (event: ErrorEvent) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      resetPyodideWorker();
      resolve({
        stdout: "",
        stderr:
          event.message ||
          "Pyodide failed to load. Check internet access and try again.",
        compileOutput: "",
        exitCode: 1,
        timeMs: 0,
        memoryKb: 0,
        provider: "pyodide-wasm",
      });
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.postMessage({ id: runId, code, stdin });
  });
}
