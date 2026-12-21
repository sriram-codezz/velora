import type { ExecutionResult } from '../types';
import type {
  LanguageRunner,
  RunRequest,
  RunnerCapabilities,
  RunnerEvent,
  RunnerSession,
} from './RunnerInterface';
import { SabStdinHost, splitBatchStdinLines, supportsSab } from './stdinBridge';
import type { WorkerResponseMessage, WorkerRunRequest } from './workers/workerProtocol';

type WorkerKind = 'python' | 'c' | 'sql' | 'jsts';

const WORKER_LANG_MAP: Record<string, WorkerKind> = {
  python: 'python',
  c: 'c',
  cpp: 'c',
  sql: 'sql',
  javascript: 'jsts',
  typescript: 'jsts',
};

const WORKER_VERSION_LABELS: Record<WorkerKind, string> = {
  python: 'Pyodide WASM 0.27',
  c: 'Clang/LLVM 22 WASM',
  sql: 'SQLite WASM (:memory:)',
  jsts: 'QuickJS WASM + Sucrase',
};

function createTypedWorker(kind: WorkerKind): Worker {
  switch (kind) {
    case 'python':
      return new Worker(new URL('./workers/python.worker.ts', import.meta.url), {
        type: 'module',
      });
    case 'c':
      return new Worker(new URL('./workers/c.worker.ts', import.meta.url), {
        type: 'module',
      });
    case 'sql':
      return new Worker(new URL('./workers/sql.worker.ts', import.meta.url), {
        type: 'module',
      });
    case 'jsts':
      return new Worker(new URL('./workers/jsts.worker.ts', import.meta.url), {
        type: 'module',
      });
  }
}

export class WasmWorkerRunner implements LanguageRunner {
  readonly id = 'wasm-worker';
  private workers = new Map<WorkerKind, Worker>();
  private warmedKinds = new Set<WorkerKind>();
  private activeRunKind = new Map<string, WorkerKind>();
  private activeBatchCancelers = new Map<string, () => void>();

  supports(languageId: string): boolean {
    return languageId.toLowerCase() in WORKER_LANG_MAP;
  }

  async getCapability(languageId: string): Promise<RunnerCapabilities> {
    const lang = languageId.toLowerCase();
    const kind = WORKER_LANG_MAP[lang];
    if (!kind) {
      return {
        languageId: lang,
        backend: 'wasm',
        available: false,
        interactiveStdin: false,
        lazyLoadRequired: false,
        versionLabel: 'Unsupported in WASM',
      };
    }

    const canWorkersRun = typeof Worker !== 'undefined';
    return {
      languageId: lang,
      backend: 'wasm',
      available: canWorkersRun,
      interactiveStdin: canWorkersRun && kind !== 'sql',
      lazyLoadRequired: !this.warmedKinds.has(kind),
      versionLabel: WORKER_VERSION_LABELS[kind],
    };
  }

  private getOrCreateWorker(kind: WorkerKind): Worker {
    const existing = this.workers.get(kind);
    if (existing) return existing;
    const worker = createTypedWorker(kind);
    this.workers.set(kind, worker);
    return worker;
  }

  private terminateWorker(kind: WorkerKind): void {
    const worker = this.workers.get(kind);
    if (worker) {
      worker.terminate();
      this.workers.delete(kind);
      this.warmedKinds.delete(kind);
    }
  }

  async executeBatch(req: RunRequest): Promise<ExecutionResult> {
    const lang = req.languageId.toLowerCase();
    const kind = WORKER_LANG_MAP[lang];
    if (!kind) {
      return {
        stdout: '',
        stderr: `WASM runner does not support language: ${req.languageId}`,
        exitCode: 127,
        durationMs: 0,
        missingRuntime: true,
        backend: 'wasm',
      };
    }

    if (typeof Worker === 'undefined') {
      return {
        stdout: '',
        stderr: 'Web Workers are not available in this environment.',
        exitCode: 127,
        durationMs: 0,
        missingRuntime: true,
        backend: 'wasm',
      };
    }

    const wasWarm = this.warmedKinds.has(kind);
    const timeoutMs = req.timeoutMs ?? (wasWarm ? 8000 : 35000);
    const worker = this.getOrCreateWorker(kind);
    this.activeRunKind.set(req.runId, kind);

    const startMs = performance.now();
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];

    return new Promise<ExecutionResult>((resolve) => {
      let settled = false;

      const finish = (result: ExecutionResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        this.activeRunKind.delete(req.runId);
        this.activeBatchCancelers.delete(req.runId);
        resolve(result);
      };

      this.activeBatchCancelers.set(req.runId, () => {
        this.terminateWorker(kind);
        const stderr = stderrChunks.join('');
        const stopMsg = 'Execution stopped by user.';
        finish({
          stdout: stdoutChunks.join(''),
          stderr: stderr ? `${stderr.trimEnd()}\n${stopMsg}` : stopMsg,
          exitCode: 130,
          durationMs: Math.round(performance.now() - startMs),
          backend: 'wasm',
        });
      });

      const timer = setTimeout(() => {
        this.terminateWorker(kind);
        const stderr = stderrChunks.join('');
        const timeoutMsg = `Execution timed out after ${timeoutMs} ms.`;
        finish({
          stdout: stdoutChunks.join(''),
          stderr: stderr ? `${stderr.trimEnd()}\n${timeoutMsg}` : timeoutMsg,
          exitCode: 124,
          durationMs: Math.round(performance.now() - startMs),
          timedOut: true,
          backend: 'wasm',
        });
      }, timeoutMs);

      const onMessage = (ev: MessageEvent<WorkerResponseMessage>) => {
        const msg = ev.data;
        if (!msg || msg.runId !== req.runId) return;

        if (msg.type === 'stdout') {
          stdoutChunks.push(msg.text);
        } else if (msg.type === 'stderr') {
          stderrChunks.push(msg.text);
        } else if (msg.type === 'exit') {
          this.warmedKinds.add(kind);
          finish({
            ...msg.result,
            backend: 'wasm',
          });
        }
      };

      const onError = (err: ErrorEvent) => {
        this.terminateWorker(kind);
        finish({
          stdout: stdoutChunks.join(''),
          stderr: err.message || 'WASM worker crashed during execution.',
          exitCode: 1,
          durationMs: Math.round(performance.now() - startMs),
          backend: 'wasm',
        });
      };

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);

      const payload: WorkerRunRequest = {
        type: 'run',
        runId: req.runId,
        languageId: lang,
        filename: req.filename,
        code: req.code,
        interactive: false,
        stdinMode: 'batch',
        batchStdin: req.stdin ?? '',
      };
      worker.postMessage(payload);
    });
  }

  async startInteractive(
    req: RunRequest,
    onEvent: (ev: RunnerEvent) => void
  ): Promise<RunnerSession> {
    const lang = req.languageId.toLowerCase();
    const kind = WORKER_LANG_MAP[lang];
    if (!kind || typeof Worker === 'undefined') {
      const result: ExecutionResult = {
        stdout: '',
        stderr: !kind
          ? `WASM runner does not support language: ${req.languageId}`
          : 'Web Workers are not available in this environment.',
        exitCode: 127,
        durationMs: 0,
        missingRuntime: true,
        backend: 'wasm',
      };
      onEvent({ type: 'exit', result });
      return {
        runId: req.runId,
        writeStdin: async () => {},
        stop: async () => {},
      };
    }

    const useSab = supportsSab();
    const worker = this.getOrCreateWorker(kind);
    this.activeRunKind.set(req.runId, kind);

    const startMs = performance.now();
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    let settled = false;

    const sabHost = useSab ? new SabStdinHost() : null;
    if (sabHost && req.stdin) {
      sabHost.writeText(req.stdin);
    }

    // Replay fallback state (only used when !useSab)
    const replayQueue: string[] = req.stdin ? splitBatchStdinLines(req.stdin) : [];
    const replayTypeAhead: string[] = [];
    let waitingForStdin = false;
    let lastCheckpoint = {
      promptIndex: -1,
      emittedLineCount: 0,
      emittedBytes: 0,
    };

    const timeoutMs = req.timeoutMs ?? 60000;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      this.activeRunKind.delete(req.runId);
    };

    const finishWithExit = (result: ExecutionResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      onEvent({
        type: 'exit',
        result: {
          ...result,
          backend: 'wasm',
        },
      });
    };

    const resetTimeout = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (settled) return;
        this.terminateWorker(kind);
        const stderr = stderrChunks.join('');
        const timeoutMsg = `Interactive session timed out after ${timeoutMs} ms.`;
        onEvent({ type: 'stderr', text: `${timeoutMsg}\n` });
        finishWithExit({
          stdout: stdoutChunks.join(''),
          stderr: stderr ? `${stderr.trimEnd()}\n${timeoutMsg}` : timeoutMsg,
          exitCode: 124,
          durationMs: Math.round(performance.now() - startMs),
          timedOut: true,
          backend: 'wasm',
        });
      }, timeoutMs);
    };

    const postReplayPass = () => {
      resetTimeout();
      const payload: WorkerRunRequest = {
        type: 'run',
        runId: req.runId,
        languageId: lang,
        filename: req.filename,
        code: req.code,
        interactive: true,
        stdinMode: 'replay',
        replayCheckpoint: {
          stdinQueue: [...replayQueue],
          suppressUntilPromptIndex: lastCheckpoint.promptIndex,
          suppressUntilLineCount: lastCheckpoint.emittedLineCount,
          suppressUntilBytes: lastCheckpoint.emittedBytes,
          eof: false,
        },
      };
      worker.postMessage(payload);
    };

    const onMessage = (ev: MessageEvent<WorkerResponseMessage>) => {
      const msg = ev.data;
      if (!msg || msg.runId !== req.runId || settled) return;

      if (msg.type === 'status') {
        onEvent({ type: 'status', text: msg.text });
      } else if (msg.type === 'stdout') {
        stdoutChunks.push(msg.text);
        onEvent({ type: 'stdout', text: msg.text });
      } else if (msg.type === 'stderr') {
        stderrChunks.push(msg.text);
        onEvent({ type: 'stderr', text: msg.text });
      } else if (msg.type === 'waiting-stdin') {
        this.warmedKinds.add(kind);
        lastCheckpoint = {
          promptIndex: msg.promptIndex,
          emittedLineCount: msg.emittedLineCount,
          emittedBytes: msg.emittedBytes,
        };
        if (replayTypeAhead.length > 0) {
          replayQueue.push(...replayTypeAhead.splice(0, replayTypeAhead.length));
          postReplayPass();
        } else {
          waitingForStdin = true;
          onEvent({ type: 'waiting-stdin', promptHint: msg.promptHint });
        }
      } else if (msg.type === 'exit') {
        this.warmedKinds.add(kind);
        finishWithExit({
          ...msg.result,
          stdout: stdoutChunks.join('') || msg.result.stdout,
          stderr: stderrChunks.join('') || msg.result.stderr,
        });
      }
    };

    const onError = (err: ErrorEvent) => {
      if (settled) return;
      this.terminateWorker(kind);
      const errText = err.message || 'WASM worker crashed during execution.';
      onEvent({ type: 'stderr', text: `${errText}\n` });
      finishWithExit({
        stdout: stdoutChunks.join(''),
        stderr: errText,
        exitCode: 1,
        durationMs: Math.round(performance.now() - startMs),
        backend: 'wasm',
      });
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    resetTimeout();

    const initialPayload: WorkerRunRequest = {
      type: 'run',
      runId: req.runId,
      languageId: lang,
      filename: req.filename,
      code: req.code,
      interactive: true,
      stdinMode: useSab ? 'sab' : 'replay',
      sabBuffers: sabHost?.getBuffers(),
      replayCheckpoint: useSab
        ? undefined
        : {
            stdinQueue: [...replayQueue],
            suppressUntilPromptIndex: -1,
            suppressUntilLineCount: 0,
            suppressUntilBytes: 0,
            eof: false,
          },
    };
    worker.postMessage(initialPayload);

    return {
      runId: req.runId,
      writeStdin: async (data: string) => {
        if (settled) return;
        resetTimeout();
        if (sabHost) {
          sabHost.writeText(data);
          return;
        }
        const lines = splitBatchStdinLines(data.endsWith('\n') ? data : `${data}\n`);
        if (waitingForStdin) {
          waitingForStdin = false;
          replayQueue.push(...lines);
          postReplayPass();
        } else {
          replayTypeAhead.push(...lines);
        }
      },
      stop: async () => {
        if (settled) return;
        if (sabHost) {
          sabHost.signalEof();
          await new Promise((r) => setTimeout(r, 120));
        }
        if (!settled) {
          this.terminateWorker(kind);
          finishWithExit({
            stdout: stdoutChunks.join(''),
            stderr: stderrChunks.join(''),
            exitCode: 130,
            durationMs: Math.round(performance.now() - startMs),
            backend: 'wasm',
          });
        }
      },
    };
  }

  cancelRun(runId: string): boolean {
    const cancel = this.activeBatchCancelers.get(runId);
    if (cancel) {
      cancel();
      return true;
    }
    return false;
  }

  async dispose(): Promise<void> {
    for (const cancel of Array.from(this.activeBatchCancelers.values())) {
      cancel();
    }
    this.activeBatchCancelers.clear();
    for (const kind of Array.from(this.workers.keys())) {
      this.terminateWorker(kind);
    }
    this.activeRunKind.clear();
  }
}
