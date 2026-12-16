/// <reference lib="webworker" />
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSHandle,
  type QuickJSSyncVariant,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import { transform } from 'sucrase';
import {
  ReplayStdinController,
  SabStdinWorkerReader,
  StdinAwaitInterrupt,
  splitBatchStdinLines,
} from '../stdinBridge';
import type { WorkerResponseMessage, WorkerRunRequest } from './workerProtocol';

let quickjsPromise: Promise<QuickJSWASMModule> | null = null;

function post(msg: WorkerResponseMessage): void {
  self.postMessage(msg);
}

async function ensureQuickJs(runId: string): Promise<QuickJSWASMModule> {
  if (!quickjsPromise) {
    post({
      type: 'status',
      runId,
      text: 'Loading offline QuickJS WASM engine (first JS/TS run only)...',
    });

    quickjsPromise = (async () => {
      const moduleUrl = new URL(
        '/wasm/quickjs/emscripten-module.browser.mjs',
        self.location.origin
      ).href;
      const wasmUrl = new URL('/wasm/quickjs/emscripten-module.wasm', self.location.origin).href;

      const baseVariant: QuickJSSyncVariant = {
        type: 'sync',
        importFFI: () =>
          import('@jitl/quickjs-wasmfile-release-sync/ffi').then((mod) => mod.QuickJSFFI),
        importModuleLoader: () =>
          import(/* @vite-ignore */ moduleUrl).then(
            (mod: { default: Awaited<ReturnType<QuickJSSyncVariant['importModuleLoader']>> }) =>
              mod.default
          ),
      };

      const variant = newVariant(baseVariant, {
        locateFile: () => wasmUrl,
      });
      return newQuickJSWASMModuleFromVariant(variant);
    })().catch((err) => {
      quickjsPromise = null;
      throw err;
    });
  }
  return quickjsPromise;
}

function extractJsErrorLines(errText: string): number[] | undefined {
  const lines: number[] = [];
  const rx = /:(\d+)(?::(\d+))?/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(errText)) !== null) {
    const ln = Number(m[1]);
    if (Number.isFinite(ln) && ln > 0 && !lines.includes(ln)) {
      lines.push(ln);
    }
  }
  return lines.length > 0 ? lines : undefined;
}

function formatQuickJsValue(val: unknown): string {
  if (val === undefined) return 'undefined';
  if (val === null) return 'null';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'bigint') {
    return String(val);
  }
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

self.onmessage = async (event: MessageEvent<WorkerRunRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'run') return;

  const startMs = performance.now();
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];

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

  const readLineSync = (promptText?: string): string | null => {
    if (promptText) {
      emitChunk('stdout', promptText);
    }
    if (sabReader) {
      return sabReader.readLineBlocking(false);
    }
    if (replayCtrl) {
      try {
        return replayCtrl.consumeLine(false, promptText);
      } catch (err) {
        if (err instanceof StdinAwaitInterrupt) {
          pendingAwait = err;
        }
        throw err;
      }
    }
    return null;
  };

  const readAllStdinSync = (): string => {
    if (req.stdinMode === 'batch') {
      return req.batchStdin ?? '';
    }
    const collected: string[] = [];
    while (true) {
      const line = readLineSync();
      if (line === null) break;
      collected.push(line);
    }
    return collected.join('\n');
  };

  try {
    // 1. Transpile TypeScript (and ESM import syntax for QuickJS global evaluation)
    let compiledCode = req.code;
    const isTs = req.languageId === 'typescript' || /\.tsx?$/i.test(req.filename);
    const hasModuleSyntax = /^\s*(import|export)\b/m.test(req.code);

    if (isTs || hasModuleSyntax) {
      try {
        const transforms: ('typescript' | 'imports')[] = [];
        if (isTs) transforms.push('typescript');
        if (hasModuleSyntax) transforms.push('imports');
        compiledCode = transform(req.code, {
          transforms,
          filePath: req.filename || (isTs ? 'index.ts' : 'app.js'),
        }).code;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const formatted = msg.endsWith('\n') ? msg : `${msg}\n`;
        emitChunk('stderr', formatted);
        post({
          type: 'exit',
          runId: req.runId,
          result: {
            stdout: '',
            stderr: formatted,
            exitCode: 1,
            durationMs: Math.round(performance.now() - startMs),
            compileError: true,
            errorLines: extractJsErrorLines(formatted),
            backend: 'wasm',
          },
        });
        return;
      }
    }

    // 2. Lazy-load QuickJS WASM VM
    const quickjs = await ensureQuickJs(req.runId);
    const runtime = quickjs.newRuntime();
    runtime.setMemoryLimit(64 * 1024 * 1024);
    runtime.setMaxStackSize(1024 * 1024);

    const ctx = runtime.newContext();
    let exitCode = 0;

    try {
      const handlesToDispose: QuickJSHandle[] = [];
      const track = <T extends QuickJSHandle>(h: T): T => {
        handlesToDispose.push(h);
        return h;
      };

      const logFn = (stream: 'stdout' | 'stderr') =>
        track(
          ctx.newFunction(stream, (...args: QuickJSHandle[]) => {
            const parts = args.map((arg) => formatQuickJsValue(ctx.dump(arg)));
            emitChunk(stream, `${parts.join(' ')}\n`);
          })
        );

      const consoleObj = track(ctx.newObject());
      const outFn = logFn('stdout');
      const errFn = logFn('stderr');
      ctx.setProp(consoleObj, 'log', outFn);
      ctx.setProp(consoleObj, 'info', outFn);
      ctx.setProp(consoleObj, 'debug', outFn);
      ctx.setProp(consoleObj, 'warn', errFn);
      ctx.setProp(consoleObj, 'error', errFn);
      ctx.setProp(ctx.global, 'console', consoleObj);

      const printFn = track(
        ctx.newFunction('print', (...args: QuickJSHandle[]) => {
          const parts = args.map((arg) => formatQuickJsValue(ctx.dump(arg)));
          emitChunk('stdout', `${parts.join(' ')}\n`);
        })
      );
      ctx.setProp(ctx.global, 'print', printFn);

      const readlineFn = track(
        ctx.newFunction('readline', (promptHandle?: QuickJSHandle) => {
          const promptStr = promptHandle ? String(ctx.dump(promptHandle) ?? '') : undefined;
          const line = readLineSync(promptStr);
          if (line === null) return ctx.null;
          return ctx.newString(line);
        })
      );
      ctx.setProp(ctx.global, 'readline', readlineFn);
      ctx.setProp(ctx.global, 'prompt', readlineFn);

      // Minimal CommonJS / node:fs shim so starter snippets like `import fs from 'node:fs'` work offline
      const readAllStdinFn = track(
        ctx.newFunction('__veloraReadAllStdin', () => {
          return ctx.newString(readAllStdinSync());
        })
      );
      ctx.setProp(ctx.global, '__veloraReadAllStdin', readAllStdinFn);

      const exportsObj = track(ctx.newObject());
      ctx.setProp(ctx.global, 'exports', exportsObj);
      const moduleObj = track(ctx.newObject());
      ctx.setProp(moduleObj, 'exports', exportsObj);
      ctx.setProp(ctx.global, 'module', moduleObj);

      const shimSetup = `
        var require = function(id) {
          if (id === 'fs' || id === 'node:fs') {
            return {
              readFileSync: function(fdOrPath) {
                if (fdOrPath === 0 || fdOrPath === '/dev/stdin') {
                  return __veloraReadAllStdin();
                }
                throw new Error('Offline QuickJS sandbox only supports stdin (fd 0) for readFileSync.');
              }
            };
          }
          throw new Error('Module "' + id + '" is not available in offline QuickJS sandbox.');
        };
      `;
      const setupRes = ctx.evalCode(shimSetup, 'velora-shim.js');
      ctx.unwrapResult(setupRes).dispose();

      // Execute user code
      const evalRes = ctx.evalCode(compiledCode, req.filename || 'main.js');
      if (evalRes.error) {
        if (pendingAwait) {
          evalRes.error.dispose();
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
        const dumped = ctx.dump(evalRes.error);
        evalRes.error.dispose();
        const errMsg =
          dumped && typeof dumped === 'object' && 'message' in dumped
            ? `${(dumped as { name?: string }).name || 'Error'}: ${
                (dumped as { message?: string }).message
              }${(dumped as { stack?: string }).stack ? `\n${(dumped as { stack?: string }).stack}` : ''}`
            : formatQuickJsValue(dumped);
        emitChunk('stderr', errMsg.endsWith('\n') ? errMsg : `${errMsg}\n`);
        exitCode = 1;
      } else {
        // Drain any pending microtasks/promises
        while (runtime.hasPendingJob()) {
          const jobRes = runtime.executePendingJobs();
          if (jobRes.error) {
            const dumped = ctx.dump(jobRes.error);
            jobRes.error.dispose();
            emitChunk('stderr', `${formatQuickJsValue(dumped)}\n`);
            exitCode = 1;
            break;
          }
        }
        const promiseState = ctx.getPromiseState(evalRes.value);
        if (promiseState.type === 'rejected') {
          const dumped = ctx.dump(promiseState.error);
          promiseState.error.dispose();
          const errMsg =
            dumped && typeof dumped === 'object' && 'message' in dumped
              ? `${(dumped as { name?: string }).name || 'UnhandledPromiseRejection'}: ${
                  (dumped as { message?: string }).message
                }`
              : formatQuickJsValue(dumped);
          emitChunk('stderr', errMsg.endsWith('\n') ? errMsg : `${errMsg}\n`);
          exitCode = 1;
        } else if (promiseState.type === 'fulfilled' && !promiseState.notAPromise) {
          promiseState.value.dispose();
        }
        evalRes.value.dispose();
      }

      for (const h of handlesToDispose) {
        if (h.alive) h.dispose();
      }
    } finally {
      if (ctx.alive) ctx.dispose();
      if (runtime.alive) runtime.dispose();
    }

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
        errorLines: extractJsErrorLines(stderr),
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
        errorLines: extractJsErrorLines(stderr),
        backend: 'wasm',
      },
    });
  }
};
