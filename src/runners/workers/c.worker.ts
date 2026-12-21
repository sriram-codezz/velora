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
const ERRNO_EXIST = 20;
const ERRNO_INVAL = 28;
const ERRNO_ISDIR = 31;
const ERRNO_NOENT = 44;
const ERRNO_NOSYS = 52;
const ERRNO_NOTDIR = 54;
const ERRNO_NOTEMPTY = 55;
const ERRNO_NOTSUP = 58;
const ERRNO_SPIPE = 70;

const FILETYPE_CHARACTER_DEVICE = 2;
const FILETYPE_DIRECTORY = 3;
const FILETYPE_REGULAR_FILE = 4;

const CLOCKID_REALTIME = 0;
const CLOCKID_MONOTONIC = 1;

const OFLAGS_CREAT = 1;
const OFLAGS_DIRECTORY = 2;
const OFLAGS_EXCL = 4;
const OFLAGS_TRUNC = 8;

const FDFLAGS_APPEND = 1;

const WHENCE_SET = 0;
const WHENCE_CUR = 1;
const WHENCE_END = 2;

const MAX_COMPILED_CACHE = 16;

const sleepInt32: Int32Array | null = (() => {
  try {
    if (typeof SharedArrayBuffer !== 'undefined' && typeof Atomics !== 'undefined') {
      return new Int32Array(new SharedArrayBuffer(4));
    }
  } catch {
    // Fallback to busy-wait if SharedArrayBuffer is unavailable
  }
  return null;
})();

function sleepSyncMs(ms: number): void {
  if (ms <= 0) return;
  const clamped = Math.min(ms, 60_000);
  if (sleepInt32) {
    try {
      Atomics.wait(sleepInt32, 0, 0, clamped);
      return;
    } catch {
      // Fallback below
    }
  }
  const end = performance.now() + clamped;
  while (performance.now() < end) {
    // Busy wait fallback when SAB is unavailable
  }
}

function normalizeVfsPath(raw: string): string {
  const parts: string[] = [];
  for (const seg of raw.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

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
  const openFds = new Set<number>([0, 1, 2, 3]);
  let memoryRef: WebAssembly.Memory | null = null;

  // Ephemeral per-run in-memory WASI virtual filesystem rooted at preopened fd 3 (".")
  interface VfsEntry {
    isDir: boolean;
    data: Uint8Array;
  }
  interface OpenFileHandle {
    path: string;
    isDir: boolean;
    pos: number;
    fdFlags: number;
  }
  const vfs = new Map<string, VfsEntry>([['', { isDir: true, data: new Uint8Array(0) }]]);
  const vfsHandles = new Map<number, OpenFileHandle>([
    [3, { path: '', isDir: true, pos: 0, fdFlags: 0 }],
  ]);
  let nextFd = 4;

  const getMemory = (): WebAssembly.Memory => {
    if (!memoryRef) throw new Error('WASI memory not initialized');
    return memoryRef;
  };

  const readMemString = (ptr: number, len: number): string => {
    const u8 = new Uint8Array(getMemory().buffer, ptr, len);
    return new TextDecoder('utf-8').decode(u8);
  };

  const resolveRelPath = (dirFd: number, rel: string): string | null => {
    const base = vfsHandles.get(dirFd);
    if (!base || !base.isDir) return null;
    const joined = base.path ? `${base.path}/${rel}` : rel;
    return normalizeVfsPath(joined);
  };

  const writeFilestat = (filestatPtr: number, ino: bigint, filetype: number, size: bigint) => {
    const buf = getMemory().buffer;
    const u8 = new Uint8Array(buf);
    u8.fill(0, filestatPtr, filestatPtr + 64);
    const view = new DataView(buf);
    view.setBigUint64(filestatPtr + 8, ino, true);
    view.setUint8(filestatPtr + 16, filetype);
    view.setBigUint64(filestatPtr + 24, 1n, true); // nlink
    view.setBigUint64(filestatPtr + 32, size, true);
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
      if (!openFds.has(fd)) return ERRNO_BADF;
      const buf = getMemory().buffer;
      const view = new DataView(buf);
      const u8 = new Uint8Array(buf);

      if (fd === 0) {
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
      }

      const handle = vfsHandles.get(fd);
      if (!handle) return ERRNO_BADF;
      if (handle.isDir) return ERRNO_ISDIR;
      const entry = vfs.get(handle.path);
      if (!entry) return ERRNO_NOENT;

      let totalRead = 0;
      for (let i = 0; i < iovsLen; i++) {
        const ptr = view.getUint32(iovsPtr + i * 8, true);
        const len = view.getUint32(iovsPtr + i * 8 + 4, true);
        if (len === 0) continue;
        const avail = Math.max(0, entry.data.byteLength - handle.pos);
        const take = Math.min(len, avail);
        if (take > 0) {
          u8.set(entry.data.subarray(handle.pos, handle.pos + take), ptr);
          handle.pos += take;
          totalRead += take;
        }
        if (take < len) break;
      }
      view.setUint32(nreadPtr, totalRead, true);
      return ERRNO_SUCCESS;
    },

    fd_write(fd: number, iovsPtr: number, iovsLen: number, nwrittenPtr: number): number {
      if (!openFds.has(fd)) return ERRNO_BADF;
      const buf = getMemory().buffer;
      const view = new DataView(buf);
      const u8 = new Uint8Array(buf);

      if (fd === 1 || fd === 2) {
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
      }

      const handle = vfsHandles.get(fd);
      if (!handle) return ERRNO_BADF;
      if (handle.isDir) return ERRNO_ISDIR;
      const entry = vfs.get(handle.path);
      if (!entry) return ERRNO_NOENT;

      if ((handle.fdFlags & FDFLAGS_APPEND) !== 0) {
        handle.pos = entry.data.byteLength;
      }

      let totalWritten = 0;
      for (let i = 0; i < iovsLen; i++) {
        const ptr = view.getUint32(iovsPtr + i * 8, true);
        const len = view.getUint32(iovsPtr + i * 8 + 4, true);
        if (len === 0) continue;
        const endPos = handle.pos + len;
        if (endPos > entry.data.byteLength) {
          const resized = new Uint8Array(endPos);
          resized.set(entry.data, 0);
          entry.data = resized;
        }
        entry.data.set(u8.subarray(ptr, ptr + len), handle.pos);
        handle.pos = endPos;
        totalWritten += len;
      }
      view.setUint32(nwrittenPtr, totalWritten, true);
      return ERRNO_SUCCESS;
    },

    fd_close(fd: number): number {
      if (!openFds.has(fd)) return ERRNO_BADF;
      openFds.delete(fd);
      vfsHandles.delete(fd);
      return ERRNO_SUCCESS;
    },

    fd_seek(fd: number, offset: bigint, whence: number, newoffsetPtr: number): number {
      if (!openFds.has(fd)) return ERRNO_BADF;
      const handle = vfsHandles.get(fd);
      if (!handle) return ERRNO_SPIPE;
      if (handle.isDir) return ERRNO_ISDIR;
      const entry = vfs.get(handle.path);
      if (!entry) return ERRNO_NOENT;

      let base = 0;
      if (whence === WHENCE_SET) base = 0;
      else if (whence === WHENCE_CUR) base = handle.pos;
      else if (whence === WHENCE_END) base = entry.data.byteLength;
      else return ERRNO_INVAL;

      const nextPos = base + Number(offset);
      if (nextPos < 0) return ERRNO_INVAL;
      handle.pos = nextPos;
      new DataView(getMemory().buffer).setBigUint64(newoffsetPtr, BigInt(handle.pos), true);
      return ERRNO_SUCCESS;
    },

    fd_tell(fd: number, offsetPtr: number): number {
      if (!openFds.has(fd)) return ERRNO_BADF;
      const handle = vfsHandles.get(fd);
      if (!handle) return ERRNO_SPIPE;
      new DataView(getMemory().buffer).setBigUint64(offsetPtr, BigInt(handle.pos), true);
      return ERRNO_SUCCESS;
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
      const handle = vfsHandles.get(fd);
      if (handle) {
        view.setUint8(fdstatPtr, handle.isDir ? FILETYPE_DIRECTORY : FILETYPE_REGULAR_FILE);
        view.setUint8(fdstatPtr + 1, 0);
        view.setUint16(fdstatPtr + 2, handle.fdFlags, true);
        view.setUint32(fdstatPtr + 4, 0, true);
        // Full read/write/seek/path rights for virtual files & preopen dir
        view.setBigUint64(fdstatPtr + 8, 0x0fffffffn, true);
        view.setBigUint64(fdstatPtr + 16, 0x0fffffffn, true);
        return ERRNO_SUCCESS;
      }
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

    fd_fdstat_set_flags(fd: number, flags: number): number {
      if (!openFds.has(fd)) return ERRNO_BADF;
      const handle = vfsHandles.get(fd);
      if (handle) handle.fdFlags = flags;
      return ERRNO_SUCCESS;
    },

    fd_fdstat_set_rights(fd: number): number {
      return openFds.has(fd) ? ERRNO_SUCCESS : ERRNO_BADF;
    },

    fd_filestat_get(fd: number, filestatPtr: number): number {
      if (!openFds.has(fd)) return ERRNO_BADF;
      const handle = vfsHandles.get(fd);
      if (handle) {
        const entry = vfs.get(handle.path);
        const size = entry ? BigInt(entry.data.byteLength) : 0n;
        writeFilestat(
          filestatPtr,
          BigInt(fd + 100),
          handle.isDir ? FILETYPE_DIRECTORY : FILETYPE_REGULAR_FILE,
          size
        );
        return ERRNO_SUCCESS;
      }
      writeFilestat(filestatPtr, BigInt(fd + 1), FILETYPE_CHARACTER_DEVICE, 0n);
      return ERRNO_SUCCESS;
    },

    fd_filestat_set_size(fd: number, size: bigint): number {
      const handle = vfsHandles.get(fd);
      if (!handle || handle.isDir) return ERRNO_BADF;
      const entry = vfs.get(handle.path);
      if (!entry) return ERRNO_NOENT;
      const nextLen = Math.max(0, Number(size));
      const resized = new Uint8Array(nextLen);
      resized.set(entry.data.subarray(0, Math.min(nextLen, entry.data.byteLength)), 0);
      entry.data = resized;
      if (handle.pos > nextLen) handle.pos = nextLen;
      return ERRNO_SUCCESS;
    },
    fd_filestat_set_times: () => ERRNO_SUCCESS,
    fd_allocate: () => ERRNO_SUCCESS,
    fd_pread(fd: number, iovsPtr: number, iovsLen: number, offset: bigint, nreadPtr: number): number {
      const handle = vfsHandles.get(fd);
      if (!handle) return ERRNO_SPIPE;
      if (handle.isDir) return ERRNO_ISDIR;
      const entry = vfs.get(handle.path);
      if (!entry) return ERRNO_NOENT;
      const buf = getMemory().buffer;
      const view = new DataView(buf);
      const u8 = new Uint8Array(buf);
      let pos = Math.max(0, Number(offset));
      let totalRead = 0;
      for (let i = 0; i < iovsLen; i++) {
        const ptr = view.getUint32(iovsPtr + i * 8, true);
        const len = view.getUint32(iovsPtr + i * 8 + 4, true);
        if (len === 0) continue;
        const avail = Math.max(0, entry.data.byteLength - pos);
        const take = Math.min(len, avail);
        if (take > 0) {
          u8.set(entry.data.subarray(pos, pos + take), ptr);
          pos += take;
          totalRead += take;
        }
        if (take < len) break;
      }
      view.setUint32(nreadPtr, totalRead, true);
      return ERRNO_SUCCESS;
    },
    fd_pwrite(fd: number, iovsPtr: number, iovsLen: number, offset: bigint, nwrittenPtr: number): number {
      const handle = vfsHandles.get(fd);
      if (!handle) return ERRNO_SPIPE;
      if (handle.isDir) return ERRNO_ISDIR;
      const entry = vfs.get(handle.path);
      if (!entry) return ERRNO_NOENT;
      const buf = getMemory().buffer;
      const view = new DataView(buf);
      const u8 = new Uint8Array(buf);
      let pos = Math.max(0, Number(offset));
      let totalWritten = 0;
      for (let i = 0; i < iovsLen; i++) {
        const ptr = view.getUint32(iovsPtr + i * 8, true);
        const len = view.getUint32(iovsPtr + i * 8 + 4, true);
        if (len === 0) continue;
        const endPos = pos + len;
        if (endPos > entry.data.byteLength) {
          const resized = new Uint8Array(endPos);
          resized.set(entry.data, 0);
          entry.data = resized;
        }
        entry.data.set(u8.subarray(ptr, ptr + len), pos);
        pos = endPos;
        totalWritten += len;
      }
      view.setUint32(nwrittenPtr, totalWritten, true);
      return ERRNO_SUCCESS;
    },
    fd_prestat_get(fd: number, bufPtr: number): number {
      if (fd !== 3 || !openFds.has(3)) return ERRNO_BADF;
      const view = new DataView(getMemory().buffer);
      view.setUint8(bufPtr, 0); // PREOPENTYPE_DIR
      view.setUint32(bufPtr + 4, 1, true); // "." length = 1
      return ERRNO_SUCCESS;
    },
    fd_prestat_dir_name(fd: number, pathPtr: number, pathLen: number): number {
      if (fd !== 3 || !openFds.has(3)) return ERRNO_BADF;
      if (pathLen < 1) return ERRNO_INVAL;
      const u8 = new Uint8Array(getMemory().buffer);
      u8[pathPtr] = 0x2e; // '.'
      return ERRNO_SUCCESS;
    },
    fd_readdir: () => ERRNO_NOSYS,
    fd_renumber(from: number, to: number): number {
      if (!openFds.has(from)) return ERRNO_BADF;
      const handle = vfsHandles.get(from);
      openFds.delete(from);
      openFds.add(to);
      if (handle) {
        vfsHandles.delete(from);
        vfsHandles.set(to, handle);
      }
      return ERRNO_SUCCESS;
    },

    path_create_directory(dirFd: number, pathPtr: number, pathLen: number): number {
      const target = resolveRelPath(dirFd, readMemString(pathPtr, pathLen));
      if (target === null) return ERRNO_BADF;
      if (vfs.has(target)) return ERRNO_EXIST;
      vfs.set(target, { isDir: true, data: new Uint8Array(0) });
      return ERRNO_SUCCESS;
    },
    path_filestat_get(
      dirFd: number,
      _flags: number,
      pathPtr: number,
      pathLen: number,
      filestatPtr: number
    ): number {
      const target = resolveRelPath(dirFd, readMemString(pathPtr, pathLen));
      if (target === null) return ERRNO_BADF;
      const entry = vfs.get(target);
      if (!entry) return ERRNO_NOENT;
      writeFilestat(
        filestatPtr,
        BigInt(target.length + 1000),
        entry.isDir ? FILETYPE_DIRECTORY : FILETYPE_REGULAR_FILE,
        BigInt(entry.data.byteLength)
      );
      return ERRNO_SUCCESS;
    },
    path_filestat_set_times: () => ERRNO_SUCCESS,
    path_link: () => ERRNO_NOTSUP,
    path_open(
      dirFd: number,
      _dirFlags: number,
      pathPtr: number,
      pathLen: number,
      oflags: number,
      _fsRightsBase: bigint,
      _fsRightsInheriting: bigint,
      fdFlags: number,
      openedFdPtr: number
    ): number {
      const target = resolveRelPath(dirFd, readMemString(pathPtr, pathLen));
      if (target === null) return ERRNO_BADF;
      let entry = vfs.get(target);

      const wantDir = (oflags & OFLAGS_DIRECTORY) !== 0;
      const wantCreat = (oflags & OFLAGS_CREAT) !== 0;
      const wantExcl = (oflags & OFLAGS_EXCL) !== 0;
      const wantTrunc = (oflags & OFLAGS_TRUNC) !== 0;

      if (entry) {
        if (wantCreat && wantExcl) return ERRNO_EXIST;
        if (wantDir && !entry.isDir) return ERRNO_NOTDIR;
        if (!wantDir && entry.isDir && wantTrunc) return ERRNO_ISDIR;
        if (wantTrunc && !entry.isDir) {
          entry.data = new Uint8Array(0);
        }
      } else {
        if (!wantCreat) return ERRNO_NOENT;
        entry = { isDir: wantDir, data: new Uint8Array(0) };
        vfs.set(target, entry);
      }

      const newFd = nextFd++;
      openFds.add(newFd);
      vfsHandles.set(newFd, {
        path: target,
        isDir: entry.isDir,
        pos: (fdFlags & FDFLAGS_APPEND) !== 0 ? entry.data.byteLength : 0,
        fdFlags,
      });
      new DataView(getMemory().buffer).setUint32(openedFdPtr, newFd, true);
      return ERRNO_SUCCESS;
    },
    path_readlink: () => ERRNO_NOENT,
    path_remove_directory(dirFd: number, pathPtr: number, pathLen: number): number {
      const target = resolveRelPath(dirFd, readMemString(pathPtr, pathLen));
      if (target === null || target === '') return ERRNO_BADF;
      const entry = vfs.get(target);
      if (!entry) return ERRNO_NOENT;
      if (!entry.isDir) return ERRNO_NOTDIR;
      const prefix = `${target}/`;
      for (const k of vfs.keys()) {
        if (k.startsWith(prefix)) return ERRNO_NOTEMPTY;
      }
      vfs.delete(target);
      return ERRNO_SUCCESS;
    },
    path_rename(
      oldFd: number,
      oldPathPtr: number,
      oldPathLen: number,
      newFd: number,
      newPathPtr: number,
      newPathLen: number
    ): number {
      const from = resolveRelPath(oldFd, readMemString(oldPathPtr, oldPathLen));
      const to = resolveRelPath(newFd, readMemString(newPathPtr, newPathLen));
      if (from === null || to === null) return ERRNO_BADF;
      const entry = vfs.get(from);
      if (!entry) return ERRNO_NOENT;
      vfs.delete(from);
      vfs.set(to, entry);
      return ERRNO_SUCCESS;
    },
    path_symlink: () => ERRNO_NOTSUP,
    path_unlink_file(dirFd: number, pathPtr: number, pathLen: number): number {
      const target = resolveRelPath(dirFd, readMemString(pathPtr, pathLen));
      if (target === null) return ERRNO_BADF;
      const entry = vfs.get(target);
      if (!entry) return ERRNO_NOENT;
      if (entry.isDir) return ERRNO_ISDIR;
      vfs.delete(target);
      return ERRNO_SUCCESS;
    },

    poll_oneoff(
      inPtr: number,
      outPtr: number,
      nsubscriptions: number,
      neventsPtr: number
    ): number {
      if (nsubscriptions === 0) return ERRNO_INVAL;
      const view = new DataView(getMemory().buffer);

      let earliestWaitNs: bigint | null = null;
      let firedUserdata = 0n;
      let firedType = 0;

      for (let i = 0; i < nsubscriptions; i++) {
        const subOff = inPtr + i * 48;
        const userdata = view.getBigUint64(subOff, true);
        const eventtype = view.getUint8(subOff + 8);
        if (eventtype !== 0) {
          // Non-clock subscriptions (fd_read/fd_write) resolve immediately
          firedUserdata = userdata;
          firedType = eventtype;
          earliestWaitNs = 0n;
          break;
        }
        const clockId = view.getUint32(subOff + 16, true);
        const timeout = view.getBigUint64(subOff + 24, true);
        const flags = view.getUint16(subOff + 40, true);
        const isAbstime = (flags & 1) !== 0;

        let waitNs = timeout;
        if (isAbstime) {
          const nowNs =
            clockId === CLOCKID_REALTIME
              ? BigInt(Date.now()) * 1_000_000n
              : BigInt(Math.round(performance.now() * 1e6));
          waitNs = timeout > nowNs ? timeout - nowNs : 0n;
        }
        if (earliestWaitNs === null || waitNs < earliestWaitNs) {
          earliestWaitNs = waitNs;
          firedUserdata = userdata;
          firedType = eventtype;
        }
      }

      if (earliestWaitNs !== null && earliestWaitNs > 0n) {
        const waitMs = Number(earliestWaitNs) / 1_000_000;
        sleepSyncMs(waitMs);
      }

      view.setBigUint64(outPtr, firedUserdata, true);
      view.setUint16(outPtr + 8, ERRNO_SUCCESS, true);
      view.setUint8(outPtr + 10, firedType);
      if (neventsPtr) {
        view.setUint32(neventsPtr, 1, true);
      }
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
      const escapedFile = safeFile.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      // Unbuffer stdout before main() so interactive prompts like `printf("Enter n: "); scanf(...)`
      // flush immediately before blocking on stdin, while `#line 1` preserves exact user line numbers.
      const unbufPreamble = `#include <stdio.h>\n__attribute__((constructor)) static void __velora_unbuf_stdout(void){setvbuf(stdout,0,_IONBF,0);}\n#line 1 "${escapedFile}"\n`;
      const sourceForCompile = `${unbufPreamble}${req.code}`;

      const compileStart = performance.now();
      const compiled = await toolchain.lock(() =>
        toolchain.captureCompilerOutput(() =>
          toolchain.runtime.compileArtifact(sourceForCompile, {
            language: isCpp ? 'CPP' : 'C',
            fileName: safeFile,
            compileArgs: [
              ...CLANG_DRIVER_DEFAULT_ARGS,
              isCpp ? '-std=gnu++23' : '-std=gnu23',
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
