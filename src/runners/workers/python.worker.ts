/// <reference lib="webworker" />
import {
  ReplayStdinController,
  SabStdinWorkerReader,
  StdinAwaitInterrupt,
  splitBatchStdinLines,
} from '../stdinBridge';
import type { WorkerResponseMessage, WorkerRunRequest } from './workerProtocol';

interface PyodideProxy {
  destroy?: () => void;
}

interface PyodideRuntime {
  runPythonAsync: (
    code: string,
    options?: { globals?: unknown; locals?: unknown; filename?: string }
  ) => Promise<unknown>;
  runPython: (code: string) => unknown;
  toPy: (obj: unknown) => PyodideProxy & Record<string, unknown>;
  setStdin: (opts?: {
    read?: (buf: Uint8Array) => number;
    isatty?: boolean;
  }) => void;
  setStdout: (opts?: {
    write?: (buf: Uint8Array) => number;
    isatty?: boolean;
  }) => void;
  setStderr: (opts?: {
    write?: (buf: Uint8Array) => number;
    isatty?: boolean;
  }) => void;
  FS: {
    writeFile: (path: string, data: string | Uint8Array) => void;
  };
}

let pyodidePromise: Promise<PyodideRuntime> | null = null;

function post(msg: WorkerResponseMessage): void {
  self.postMessage(msg);
}

function extractPythonErrorLines(stderr: string): number[] | undefined {
  const lines: number[] = [];
  const rx = /(?:File\s+"[^"]+",\s*line\s+(\d+)|line\s+(\d+))/gi;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(stderr)) !== null) {
    const ln = Number(m[1] || m[2]);
    if (Number.isFinite(ln) && ln > 0 && !lines.includes(ln)) {
      lines.push(ln);
    }
  }
  return lines.length > 0 ? lines : undefined;
}

async function ensurePyodide(runId: string): Promise<PyodideRuntime> {
  if (!pyodidePromise) {
    post({
      type: 'status',
      runId,
      text: 'Loading offline Python WASM runtime (first run only)...',
    });

    pyodidePromise = (async () => {
      // Ensure module-worker compatibility in WebKit/Firefox/Chromium when pyodide.mjs loads pyodide.asm.js
      if (typeof (globalThis as { importScripts?: unknown }).importScripts !== 'function') {
        (globalThis as { importScripts?: (...urls: string[]) => void }).importScripts = () => {
          throw new TypeError('Module worker does not support importScripts');
        };
      }

      const pyodideUrl = new URL('/wasm/pyodide/pyodide.mjs', self.location.origin).href;
      const indexURL = new URL('/wasm/pyodide/', self.location.origin).href;
      const pyodideMod = (await import(/* @vite-ignore */ pyodideUrl)) as {
        loadPyodide: (opts: {
          indexURL: string;
          fullStdLib?: boolean;
          checkAPIVersion?: boolean;
        }) => Promise<PyodideRuntime>;
      };

      return pyodideMod.loadPyodide({
        indexURL,
        fullStdLib: false,
        checkAPIVersion: true,
      });
    })().catch((err) => {
      pyodidePromise = null;
      throw err;
    });
  }
  return pyodidePromise;
}

self.onmessage = async (event: MessageEvent<WorkerRunRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'run') return;

  const startMs = performance.now();
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const stdoutDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const stderrDecoder = new TextDecoder('utf-8', { ignoreBOM: true });

  let pendingAwait: StdinAwaitInterrupt | null = null;
  let replayCtrl: ReplayStdinController | null = null;
  let sabReader: SabStdinWorkerReader | null = null;

  if (req.stdinMode === 'sab' && req.sabBuffers) {
    sabReader = new SabStdinWorkerReader(req.sabBuffers);
  } else if (req.stdinMode === 'replay') {
    replayCtrl = new ReplayStdinController(
      req.replayCheckpoint ?? { stdinQueue: [], eof: false }
    );
  } else {
    replayCtrl = new ReplayStdinController({
      stdinQueue: splitBatchStdinLines(req.batchStdin ?? ''),
      eof: true,
    });
  }

  const emitChunk = (stream: 'stdout' | 'stderr', text: string) => {
    if (!text || pendingAwait) return;
    const filtered = replayCtrl ? replayCtrl.filterOutput(text) : text;
    if (!filtered) return;
    if (stream === 'stdout') {
      stdoutChunks.push(filtered);
      post({ type: 'stdout', runId: req.runId, text: filtered });
    } else {
      stderrChunks.push(filtered);
      post({ type: 'stderr', runId: req.runId, text: filtered });
    }
  };

  try {
    const pyodide = await ensurePyodide(req.runId);

    pyodide.setStdout({
      isatty: true,
      write: (buf: Uint8Array) => {
        const text = stdoutDecoder.decode(buf, { stream: true });
        emitChunk('stdout', text);
        return buf.byteLength;
      },
    });

    pyodide.setStderr({
      isatty: true,
      write: (buf: Uint8Array) => {
        const text = stderrDecoder.decode(buf, { stream: true });
        emitChunk('stderr', text);
        return buf.byteLength;
      },
    });

    pyodide.setStdin({
      isatty: true,
      read: (buf: Uint8Array) => {
        if (pendingAwait) return 0;
        if (sabReader) {
          const bytes = sabReader.readBytesBlocking(buf.byteLength);
          if (bytes.byteLength === 0) return 0;
          buf.set(bytes);
          return bytes.byteLength;
        }
        if (replayCtrl) {
          try {
            const bytes = replayCtrl.consumeBytes(buf.byteLength);
            if (bytes.byteLength === 0) return 0;
            buf.set(bytes);
            return bytes.byteLength;
          } catch (err) {
            if (err instanceof StdinAwaitInterrupt) {
              pendingAwait = err;
              throw err;
            }
            throw err;
          }
        }
        return 0;
      },
    });

    // Write user file into Pyodide MEMFS and execute in an isolated __main__ dict
    const safeFile = req.filename || 'main.py';
    try {
      pyodide.FS.writeFile(safeFile, req.code);
    } catch {
      // Non-fatal if nested dir didn't exist
    }

    const globals = pyodide.toPy({
      __name__: '__main__',
      __file__: safeFile,
      __velora_src__: req.code,
      __velora_file__: safeFile,
      __velora_exit_code__: 0,
    });
    let exitCode = 0;

    // Run synchronously via compile()+exec() when there is no top-level await so SystemExit
    // is caught cleanly without triggering an unhandled Pyodide webloop exception.
    const hasTopLevelAwait = /^\s*await\b/m.test(req.code);
    const runnerSnippet = `
import sys as _velora_sys
try:
    _velora_code = compile(__velora_src__, __velora_file__, 'exec')
    exec(_velora_code, globals(), globals())
except SystemExit as _velora_se:
    _c = _velora_se.code
    if _c is None:
        __velora_exit_code__ = 0
    elif isinstance(_c, int):
        __velora_exit_code__ = _c
    else:
        _velora_sys.stderr.write(str(_c) + "\\n")
        __velora_exit_code__ = 1
`;

    try {
      if (hasTopLevelAwait) {
        const result = await pyodide.runPythonAsync(req.code, {
          globals,
          filename: safeFile,
        });
        if (result && typeof (result as PyodideProxy).destroy === 'function') {
          (result as PyodideProxy).destroy!();
        }
      } else {
        const result = await pyodide.runPythonAsync(runnerSnippet, {
          globals,
          filename: '<velora-runner>',
        });
        if (result && typeof (result as PyodideProxy).destroy === 'function') {
          (result as PyodideProxy).destroy!();
        }
        const capturedCode = Number((globals as { get?: (k: string) => unknown }).get?.('__velora_exit_code__') ?? 0);
        if (Number.isFinite(capturedCode)) {
          exitCode = capturedCode;
        }
      }
    } catch (err) {
      if (pendingAwait) {
        const interrupt = pendingAwait as StdinAwaitInterrupt;
        post({
          type: 'waiting-stdin',
          runId: req.runId,
          promptIndex: interrupt.promptIndex,
          emittedLineCount: interrupt.emittedLineCount,
          emittedBytes: interrupt.emittedBytes,
          promptHint: interrupt.promptHint,
        });
        return;
      }

      const msg = err instanceof Error ? err.message : String(err);
      // Handle Python sys.exit(code) gracefully
      const sysExitMatch = msg.match(/SystemExit:\s*(\d+)/);
      if (sysExitMatch) {
        exitCode = Number(sysExitMatch[1]) || 0;
      } else {
        exitCode = 1;
        emitChunk('stderr', msg.endsWith('\n') ? msg : `${msg}\n`);
      }
    } finally {
      if (typeof globals.destroy === 'function') {
        globals.destroy();
      }
    }

    if (pendingAwait) {
      const interrupt = pendingAwait as StdinAwaitInterrupt;
      post({
        type: 'waiting-stdin',
        runId: req.runId,
        promptIndex: interrupt.promptIndex,
        emittedLineCount: interrupt.emittedLineCount,
        emittedBytes: interrupt.emittedBytes,
        promptHint: interrupt.promptHint,
      });
      return;
    }

    const trailingOut = stdoutDecoder.decode();
    if (trailingOut) emitChunk('stdout', trailingOut);
    const trailingErr = stderrDecoder.decode();
    if (trailingErr) emitChunk('stderr', trailingErr);

    const stdout = stdoutChunks.join('');
    const stderr = stderrChunks.join('');

    post({
      type: 'exit',
      runId: req.runId,
      result: {
        stdout,
        stderr,
        exitCode,
        durationMs: Math.round(performance.now() - startMs),
        errorLines: extractPythonErrorLines(stderr),
        backend: 'wasm',
      },
    });
  } catch (err) {
    if (pendingAwait) {
      const interrupt = pendingAwait as StdinAwaitInterrupt;
      post({
        type: 'waiting-stdin',
        runId: req.runId,
        promptIndex: interrupt.promptIndex,
        emittedLineCount: interrupt.emittedLineCount,
        emittedBytes: interrupt.emittedBytes,
        promptHint: interrupt.promptHint,
      });
      return;
    }

    const msg = err instanceof Error ? err.message : String(err);
    emitChunk('stderr', `${msg}\n`);
    const stderr = stderrChunks.join('');
    post({
      type: 'exit',
      runId: req.runId,
      result: {
        stdout: stdoutChunks.join(''),
        stderr,
        exitCode: 1,
        durationMs: Math.round(performance.now() - startMs),
        errorLines: extractPythonErrorLines(stderr),
        backend: 'wasm',
      },
    });
  }
};
