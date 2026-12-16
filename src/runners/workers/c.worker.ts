/// <reference lib="webworker" />
import {
  CLANG_DRIVER_DEFAULT_ARGS,
  compilerDiagnostics,
  createToolchain,
} from '@live-codes/clang-wasm/toolchain';
import {
  ReplayStdinController,
  SabStdinWorkerReader,
  StdinAwaitInterrupt,
  splitBatchStdinLines,
} from '../stdinBridge';
import type { WorkerResponseMessage, WorkerRunRequest } from './workerProtocol';

const ERRNO_SUCCESS = 0;
const ERRNO_BADF = 8;
const ERRNO_INVAL = 28;
const ERRNO_NOSYS = 52;
const ERRNO_NOTSUP = 58;
const ERRNO_SPIPE = 70;

const FILETYPE_CHARACTER_DEVICE = 2;
const CLOCKID_REALTIME = 0;
const CLOCKID_MONOTONIC = 1;

const MAX_COMPILED_CACHE = 16;

interface ToolchainHandle {
  runtime: {
    compileArtifact: (
      code: string,
      opts: {
        language: string;
        fileName: string;
        compileArgs: string[];
      }
    ) => Promise<{ bytes: Uint8Array; target: string; format: string; fileName: string }>;
  };
  lock: <T>(work: () => Promise<T>) => Promise<T>;
  captureCompilerOutput: <T>(
    work: () => Promise<T>
  ) => Promise<{ result: T; raw: string; error: unknown }>;
}

class WasiExitError extends Error {
  readonly code: number;
  constructor(code: number) {
    super(`WASI process exited with code ${code}`);
    this.name = 'WasiExitError';
    this.code = code;
  }
}

let toolchainPromise: Promise<ToolchainHandle> | null = null;
const compiledModuleCache = new Map<string, WebAssembly.Module>();

function post(msg: WorkerResponseMessage): void {
  self.postMessage(msg);
}

function extractCErrorLines(stderr: string): number[] | undefined {
  const lines: number[] = [];
  const rx = /^[^\s:][^:]*:(\d+):(?:\d+:)?/gm;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(stderr)) !== null) {
    const ln = Number(m[1]);
    if (Number.isFinite(ln) && ln > 0 && !lines.includes(ln)) {
      lines.push(ln);
    }
  }
  return lines.length > 0 ? lines : undefined;
}

function getCachedModule(key: string): WebAssembly.Module | undefined {
  const hit = compiledModuleCache.get(key);
  if (hit) {
    compiledModuleCache.delete(key);
    compiledModuleCache.set(key, hit);
  }
  return hit;
}

function setCachedModule(key: string, mod: WebAssembly.Module): void {
  if (compiledModuleCache.size >= MAX_COMPILED_CACHE) {
    const oldest = compiledModuleCache.keys().next().value;
    if (oldest !== undefined) compiledModuleCache.delete(oldest);
  }
  compiledModuleCache.set(key, mod);
}

async function ensureToolchain(runId: string): Promise<ToolchainHandle> {
  if (!toolchainPromise) {
    post({
      type: 'status',
      runId,
      text: 'Loading offline Clang/LLVM WASM toolchain (first C/C++ run only)...',
    });

    const baseUrl = new URL('/wasm/c/', self.location.origin).href;
    toolchainPromise = (
      createToolchain({
        baseUrl,
        onProgress: (fraction: number) => {
          const pct = Math.min(100, Math.max(0, Math.round(fraction * 100)));
          if (pct > 0 && pct < 100 && pct % 25 === 0) {
            post({
              type: 'status',
              runId,
              text: `Initializing offline Clang WASM (${pct}%)...`,
            });
          }
        },
      }) as Promise<ToolchainHandle>
    ).catch((err) => {
      toolchainPromise = null;
      throw err;
    });
  }
  return toolchainPromise;
}

function runWasiModule(
  module: WebAssembly.Module,
  opts: {
    programName: string;
    readStdin: (maxBytes: number) => Uint8Array;
    onStdout: (chunk: string) => void;
    onStderr: (chunk: string) => void;
  }
): Promise<number> {
  const textEncoder = new TextEncoder();
  const stdoutDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const stderrDecoder = new TextDecoder('utf-8', { ignoreBOM: true });

  const args = [opts.programName];
  const envEntries = ['PWD=/', 'HOME=/'];
  const openFds = new Set<number>([0, 1, 2]);
  let memoryRef: WebAssembly.Memory | null = null;

  const getMemory = (): WebAssembly.Memory => {
    if (!memoryRef) throw new Error('WASI memory not initialized');
    return memoryRef;
  };

  const wasiImport: Record<string, (...params: any[]) => number> = {
    args_sizes_get(argcPtr: number, argvBufSizePtr: number): number {
      const view = new DataView(getMemory().buffer);
      view.setUint32(argcPtr, args.length, true);
      const totalBytes = args.reduce((sum, a) => sum + textEncoder.encode(a).length + 1, 0);
      view.setUint32(argvBufSizePtr, totalBytes, true);
      return ERRNO_SUCCESS;
    },

    args_get(argvPtr: number, argvBufPtr: number): number {
      const buf = getMemory().buffer;
      const view = new DataView(buf);
      const u8 = new Uint8Array(buf);
      let cursor = argvBufPtr;
      for (let i = 0; i < args.length; i++) {
        view.setUint32(argvPtr + i * 4, cursor, true);
        const encoded = textEncoder.encode(args[i]);
        u8.set(encoded, cursor);
        u8[cursor + encoded.length] = 0;
        cursor += encoded.length + 1;
      }
      return ERRNO_SUCCESS;
    },

    environ_sizes_get(countPtr: number, bufSizePtr: number): number {
      const view = new DataView(getMemory().buffer);
      view.setUint32(countPtr, envEntries.length, true);
      const totalBytes = envEntries.reduce((sum, e) => sum + textEncoder.encode(e).length + 1, 0);
      view.setUint32(bufSizePtr, totalBytes, true);
      return ERRNO_SUCCESS;
    },

    environ_get(environPtr: number, environBufPtr: number): number {
      const buf = getMemory().buffer;
      const view = new DataView(buf);
      const u8 = new Uint8Array(buf);
      let cursor = environBufPtr;
      for (let i = 0; i < envEntries.length; i++) {
        view.setUint32(environPtr + i * 4, cursor, true);
        const encoded = textEncoder.encode(envEntries[i]);
        u8.set(encoded, cursor);
        u8[cursor + encoded.length] = 0;
        cursor += encoded.length + 1;
      }
      return ERRNO_SUCCESS;
    },

    clock_res_get(clockId: number, resPtr: number): number {
      const view = new DataView(getMemory().buffer);
      if (clockId === CLOCKID_MONOTONIC) {
        view.setBigUint64(resPtr, 5000n, true);
        return ERRNO_SUCCESS;
      }
      if (clockId === CLOCKID_REALTIME) {
        view.setBigUint64(resPtr, 1000000n, true);
        return ERRNO_SUCCESS;
      }
      return ERRNO_INVAL;
    },

    clock_time_get(clockId: number, _precision: bigint, timePtr: number): number {
      const view = new DataView(getMemory().buffer);
      if (clockId === CLOCKID_REALTIME) {
        view.setBigUint64(timePtr, BigInt(Date.now()) * 1000000n, true);
        return ERRNO_SUCCESS;
      }
      if (clockId === CLOCKID_MONOTONIC) {
        view.setBigUint64(timePtr, BigInt(Math.round(performance.now() * 1e6)), true);
        return ERRNO_SUCCESS;
      }
      view.setBigUint64(timePtr, 0n, true);
      return ERRNO_SUCCESS;
    },

    fd_read(fd: number, iovsPtr: number, iovsLen: number, nreadPtr: number): number {
      if (fd !== 0 || !openFds.has(fd)) return ERRNO_BADF;
      const buf = getMemory().buffer;
      const view = new DataView(buf);
      const u8 = new Uint8Array(buf);

      let totalRead = 0;
      for (let i = 0; i < iovsLen; i++) {
        const ptr = view.getUint32(iovsPtr + i * 8, true);
        const len = view.getUint32(iovsPtr + i * 8 + 4, true);
        if (len === 0) continue;

        const chunk = opts.readStdin(len);
        if (chunk.byteLength > 0) {
          u8.set(chunk.subarray(0, len), ptr);
          totalRead += Math.min(len, chunk.byteLength);
        }
        // Stop reading further iovecs once we received a short read or EOF
        if (chunk.byteLength < len) break;
      }

      view.setUint32(nreadPtr, totalRead, true);
      return ERRNO_SUCCESS;
    },

    fd_write(fd: number, iovsPtr: number, iovsLen: number, nwrittenPtr: number): number {
      if ((fd !== 1 && fd !== 2) || !openFds.has(fd)) return ERRNO_BADF;
      const buf = getMemory().buffer;
      const view = new DataView(buf);
      const u8 = new Uint8Array(buf);

      let totalWritten = 0;
      for (let i = 0; i < iovsLen; i++) {
        const ptr = view.getUint32(iovsPtr + i * 8, true);
        const len = view.getUint32(iovsPtr + i * 8 + 4, true);
        if (len === 0) continue;
        const slice = u8.slice(ptr, ptr + len);
        totalWritten += len;
        if (fd === 1) {
          const text = stdoutDecoder.decode(slice, { stream: true });
          if (text) opts.onStdout(text);
        } else {
          const text = stderrDecoder.decode(slice, { stream: true });
          if (text) opts.onStderr(text);
        }
      }

      view.setUint32(nwrittenPtr, totalWritten, true);
      return ERRNO_SUCCESS;
    },

    fd_close(fd: number): number {
      if (!openFds.has(fd)) return ERRNO_BADF;
      openFds.delete(fd);
      return ERRNO_SUCCESS;
    },

    fd_seek(fd: number): number {
      if (!openFds.has(fd)) return ERRNO_BADF;
      return ERRNO_SPIPE;
    },

    fd_tell(fd: number): number {
      if (!openFds.has(fd)) return ERRNO_BADF;
      return ERRNO_SPIPE;
    },

    fd_sync(fd: number): number {
      return openFds.has(fd) ? ERRNO_SUCCESS : ERRNO_BADF;
    },

    fd_datasync(fd: number): number {
      return openFds.has(fd) ? ERRNO_SUCCESS : ERRNO_BADF;
    },

    fd_advise(fd: number): number {
      return openFds.has(fd) ? ERRNO_SUCCESS : ERRNO_BADF;
    },

    fd_fdstat_get(fd: number, fdstatPtr: number): number {
      if (!openFds.has(fd)) return ERRNO_BADF;
      const view = new DataView(getMemory().buffer);
      // struct fdstat: u8 fs_filetype, u16 fs_flags, u64 fs_rights_base, u64 fs_rights_inheriting
      view.setUint8(fdstatPtr, FILETYPE_CHARACTER_DEVICE);
      view.setUint8(fdstatPtr + 1, 0);
      view.setUint16(fdstatPtr + 2, 0, true);
      view.setUint32(fdstatPtr + 4, 0, true);
      const rights = fd === 0 ? 0x02n : 0x40n; // RIGHTS_FD_READ (1<<1) or RIGHTS_FD_WRITE (1<<6)
      view.setBigUint64(fdstatPtr + 8, rights, true);
      view.setBigUint64(fdstatPtr + 16, 0n, true);
      return ERRNO_SUCCESS;
    },

    fd_fdstat_set_flags(fd: number): number {
      return openFds.has(fd) ? ERRNO_SUCCESS : ERRNO_BADF;
    },

    fd_fdstat_set_rights(fd: number): number {
      return openFds.has(fd) ? ERRNO_SUCCESS : ERRNO_BADF;
    },

    fd_filestat_get(fd: number, filestatPtr: number): number {
      if (!openFds.has(fd)) return ERRNO_BADF;
      const u8 = new Uint8Array(getMemory().buffer);
      u8.fill(0, filestatPtr, filestatPtr + 64);
      const view = new DataView(getMemory().buffer);
      view.setBigUint64(filestatPtr + 8, BigInt(fd + 1), true);
      view.setUint8(filestatPtr + 16, FILETYPE_CHARACTER_DEVICE);
      return ERRNO_SUCCESS;
    },

    fd_filestat_set_size: () => ERRNO_BADF,
    fd_filestat_set_times: () => ERRNO_BADF,
    fd_allocate: () => ERRNO_BADF,
    fd_pread: () => ERRNO_SPIPE,
    fd_pwrite: () => ERRNO_SPIPE,
    fd_prestat_get: () => ERRNO_BADF,
    fd_prestat_dir_name: () => ERRNO_BADF,
    fd_readdir: () => ERRNO_BADF,
    fd_renumber: () => ERRNO_BADF,

    path_create_directory: () => ERRNO_BADF,
    path_filestat_get: () => ERRNO_BADF,
    path_filestat_set_times: () => ERRNO_BADF,
    path_link: () => ERRNO_BADF,
    path_open: () => ERRNO_BADF,
    path_readlink: () => ERRNO_BADF,
    path_remove_directory: () => ERRNO_BADF,
    path_rename: () => ERRNO_BADF,
    path_symlink: () => ERRNO_NOTSUP,
    path_unlink_file: () => ERRNO_BADF,

    poll_oneoff(inPtr: number, outPtr: number, nsubscriptions: number): number {
      if (nsubscriptions === 0) return ERRNO_INVAL;
      const view = new DataView(getMemory().buffer);
      // Minimal single clock subscription support
      const userdata = view.getBigUint64(inPtr, true);
      const eventtype = view.getUint8(inPtr + 8);
      if (eventtype !== 0) return ERRNO_NOTSUP; // EVENTTYPE_CLOCK = 0
      view.setBigUint64(outPtr, userdata, true);
      view.setUint16(outPtr + 8, ERRNO_SUCCESS, true);
      view.setUint8(outPtr + 10, eventtype);
      return ERRNO_SUCCESS;
    },

    proc_exit(code: number): never {
      throw new WasiExitError(code);
    },

    proc_raise(sig: number): number {
      throw new WasiExitError(128 + sig);
    },

    sched_yield(): number {
      return ERRNO_SUCCESS;
    },

    random_get(bufPtr: number, bufLen: number): number {
      const memBuf = getMemory().buffer;
      const target = new Uint8Array(memBuf, bufPtr, bufLen);
      if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        const copy = new Uint8Array(bufLen);
        for (let i = 0; i < bufLen; i += 65536) {
          crypto.getRandomValues(copy.subarray(i, Math.min(bufLen, i + 65536)));
        }
        target.set(copy);
      } else {
        for (let i = 0; i < bufLen; i++) {
          target[i] = (Math.random() * 256) | 0;
        }
      }
      return ERRNO_SUCCESS;
    },

    sock_recv: () => ERRNO_NOSYS,
    sock_send: () => ERRNO_NOSYS,
    sock_shutdown: () => ERRNO_NOSYS,
    sock_accept: () => ERRNO_NOSYS,
  };

  return WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: wasiImport,
    wasi_unstable: wasiImport,
  }).then((instance) => {
    const exports = instance.exports as {
      memory?: WebAssembly.Memory;
      _start?: () => void;
    };
    if (!exports.memory) {
      throw new Error('Compiled WASI module did not export memory');
    }
    memoryRef = exports.memory;

    let exitCode = 0;
    try {
      exports._start?.();
    } catch (err) {
      if (err instanceof WasiExitError) {
        exitCode = err.code;
      } else {
        throw err;
      }
    } finally {
      const tailOut = stdoutDecoder.decode();
      if (tailOut) opts.onStdout(tailOut);
      const tailErr = stderrDecoder.decode();
      if (tailErr) opts.onStderr(tailErr);
    }
    return exitCode;
  });
}

self.onmessage = async (event: MessageEvent<WorkerRunRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'run') return;

  const totalStart = performance.now();
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];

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
    if (!text) return;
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
    if (!req.code.trim()) {
      const errMsg = 'Source file is empty — add a main() function to run.\n';
      emitChunk('stderr', errMsg);
      post({
        type: 'exit',
        runId: req.runId,
        result: {
          stdout: '',
          stderr: errMsg,
          exitCode: 1,
          durationMs: Math.round(performance.now() - totalStart),
          compileTimeMs: 0,
          compileError: true,
          errorLines: [1],
          backend: 'wasm',
        },
      });
      return;
    }

    const isCpp = req.languageId === 'cpp' || req.languageId === 'c++';
    const cacheKey = `${isCpp ? 'cpp' : 'c'}:${req.code}`;
    let wasmModule = getCachedModule(cacheKey);
    let compileTimeMs = 0;
    let compileWarnings: string | undefined;

    if (!wasmModule) {
      const toolchain = await ensureToolchain(req.runId);
      const safeFile = req.filename || (isCpp ? 'main.cpp' : 'main.c');
      const compileStart = performance.now();
      const compiled = await toolchain.lock(() =>
        toolchain.captureCompilerOutput(() =>
          toolchain.runtime.compileArtifact(req.code, {
            language: isCpp ? 'CPP' : 'C',
            fileName: safeFile,
            compileArgs: [
              ...CLANG_DRIVER_DEFAULT_ARGS,
              isCpp ? '-std=gnu++17' : '-std=gnu17',
              '-Wall',
            ],
          })
        )
      );
      compileTimeMs = Math.round(performance.now() - compileStart);

      const diags = compilerDiagnostics(compiled.raw);
      if (compiled.error) {
        const errText =
          diags.length > 0
            ? diags.join('\n')
            : compiled.error instanceof Error
            ? compiled.error.message
            : String(compiled.error);
        const formatted = errText.endsWith('\n') ? errText : `${errText}\n`;
        emitChunk('stderr', formatted);
        post({
          type: 'exit',
          runId: req.runId,
          result: {
            stdout: '',
            stderr: formatted,
            exitCode: 1,
            durationMs: Math.round(performance.now() - totalStart),
            compileTimeMs,
            compileError: true,
            errorLines: extractCErrorLines(formatted),
            backend: 'wasm',
          },
        });
        return;
      }

      if (diags.length > 0) {
        compileWarnings = diags.join('\n');
      }

      const bytes = new Uint8Array(compiled.result.bytes);
      wasmModule = await WebAssembly.compile(bytes);
      setCachedModule(cacheKey, wasmModule);
    }

    const exitCode = await runWasiModule(wasmModule, {
      programName: req.filename || (isCpp ? 'main.cpp' : 'main.c'),
      readStdin: (maxBytes: number) => {
        if (sabReader) {
          return sabReader.readBytesBlocking(maxBytes);
        }
        if (replayCtrl) {
          return replayCtrl.consumeBytes(maxBytes);
        }
        return new Uint8Array(0);
      },
      onStdout: (chunk) => emitChunk('stdout', chunk),
      onStderr: (chunk) => emitChunk('stderr', chunk),
    });

    const stdout = stdoutChunks.join('');
    const stderr = stderrChunks.join('');

    post({
      type: 'exit',
      runId: req.runId,
      result: {
        stdout,
        stderr,
        exitCode,
        durationMs: Math.round(performance.now() - totalStart),
        compileTimeMs,
        compileWarnings,
        compileError: false,
        errorLines: extractCErrorLines(stderr),
        backend: 'wasm',
      },
    });
  } catch (err) {
    if (err instanceof StdinAwaitInterrupt) {
      post({
        type: 'waiting-stdin',
        runId: req.runId,
        promptIndex: err.promptIndex,
        emittedLineCount: err.emittedLineCount,
        emittedBytes: err.emittedBytes,
        promptHint: err.promptHint,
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
        durationMs: Math.round(performance.now() - totalStart),
        errorLines: extractCErrorLines(stderr),
        backend: 'wasm',
      },
    });
  }
};
