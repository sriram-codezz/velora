export const SAB_CONTROL_BYTES = 16; // 4 x Int32
export const SAB_DATA_BYTES = 64 * 1024; // 64 KiB circular ring buffer

const CTRL_WRITE_POS = 0;
const CTRL_READ_POS = 1;
const CTRL_EOF = 2;
const CTRL_NOTIFY = 3;

const textEncoder = new TextEncoder();

export interface SabBuffers {
  controlSab: SharedArrayBuffer;
  dataSab: SharedArrayBuffer;
}

export function supportsSab(): boolean {
  try {
    return (
      typeof SharedArrayBuffer !== 'undefined' &&
      typeof Atomics !== 'undefined' &&
      (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true
    );
  } catch {
    return false;
  }
}

export class StdinAwaitInterrupt extends Error {
  readonly promptIndex: number;
  readonly emittedLineCount: number;
  readonly emittedBytes: number;
  readonly promptHint?: string;

  constructor(
    promptIndex: number,
    emittedLineCount: number,
    emittedBytes: number,
    promptHint?: string
  ) {
    super(`Waiting for stdin at prompt #${promptIndex}`);
    this.name = 'StdinAwaitInterrupt';
    this.promptIndex = promptIndex;
    this.emittedLineCount = emittedLineCount;
    this.emittedBytes = emittedBytes;
    this.promptHint = promptHint;
  }
}

export function isStdinAwaitInterrupt(err: unknown): err is StdinAwaitInterrupt {
  if (err instanceof StdinAwaitInterrupt) return true;
  if (err && typeof err === 'object') {
    const rec = err as { name?: unknown; message?: unknown };
    if (rec.name === 'StdinAwaitInterrupt') return true;
    if (typeof rec.message === 'string' && rec.message.includes('StdinAwaitInterrupt')) {
      return true;
    }
  }
  return false;
}

/**
 * Main-thread host side of the SharedArrayBuffer circular ring buffer for interactive stdin.
 */
export class SabStdinHost {
  readonly controlSab: SharedArrayBuffer;
  readonly dataSab: SharedArrayBuffer;
  private readonly ctrl: Int32Array;
  private readonly data: Uint8Array;

  constructor(dataByteLength = SAB_DATA_BYTES) {
    this.controlSab = new SharedArrayBuffer(SAB_CONTROL_BYTES);
    this.dataSab = new SharedArrayBuffer(dataByteLength);
    this.ctrl = new Int32Array(this.controlSab);
    this.data = new Uint8Array(this.dataSab);
  }

  getBuffers(): SabBuffers {
    return {
      controlSab: this.controlSab,
      dataSab: this.dataSab,
    };
  }

  reset(): void {
    Atomics.store(this.ctrl, CTRL_WRITE_POS, 0);
    Atomics.store(this.ctrl, CTRL_READ_POS, 0);
    Atomics.store(this.ctrl, CTRL_EOF, 0);
    Atomics.add(this.ctrl, CTRL_NOTIFY, 1);
    Atomics.notify(this.ctrl, CTRL_NOTIFY);
  }

  writeLine(str: string): number {
    const normalized = str.endsWith('\n') ? str : `${str}\n`;
    return this.writeBytes(textEncoder.encode(normalized));
  }

  writeText(str: string): number {
    if (!str) return 0;
    return this.writeBytes(textEncoder.encode(str));
  }

  writeBytes(bytes: Uint8Array): number {
    if (bytes.byteLength === 0) return 0;
    const cap = this.data.byteLength;
    let written = 0;

    while (written < bytes.byteLength) {
      const w = Atomics.load(this.ctrl, CTRL_WRITE_POS);
      const r = Atomics.load(this.ctrl, CTRL_READ_POS);
      const free = (r - w - 1 + cap) % cap;
      if (free === 0) {
        Atomics.add(this.ctrl, CTRL_NOTIFY, 1);
        Atomics.notify(this.ctrl, CTRL_NOTIFY);
        break;
      }

      const chunkLen = Math.min(free, bytes.byteLength - written);
      const firstPart = Math.min(chunkLen, cap - w);
      this.data.set(bytes.subarray(written, written + firstPart), w);
      if (chunkLen > firstPart) {
        this.data.set(bytes.subarray(written + firstPart, written + chunkLen), 0);
      }

      const nextW = (w + chunkLen) % cap;
      Atomics.store(this.ctrl, CTRL_WRITE_POS, nextW);
      written += chunkLen;
    }

    if (written > 0) {
      Atomics.add(this.ctrl, CTRL_NOTIFY, 1);
      Atomics.notify(this.ctrl, CTRL_NOTIFY);
    }
    return written;
  }

  /**
   * Async chunked write for payloads larger than the 64 KiB ring buffer capacity;
   * yields to the event loop while the worker drains buffered bytes.
   */
  async writeBytesAsync(bytes: Uint8Array, maxWaitMs = 5000): Promise<number> {
    if (bytes.byteLength === 0) return 0;
    let offset = 0;
    const deadline = Date.now() + maxWaitMs;
    while (offset < bytes.byteLength) {
      const wrote = this.writeBytes(bytes.subarray(offset));
      offset += wrote;
      if (offset >= bytes.byteLength) break;
      if (Atomics.load(this.ctrl, CTRL_EOF) === 1 || Date.now() >= deadline) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    return offset;
  }

  signalEof(): void {
    Atomics.store(this.ctrl, CTRL_EOF, 1);
    Atomics.add(this.ctrl, CTRL_NOTIFY, 1);
    Atomics.notify(this.ctrl, CTRL_NOTIFY);
  }
}

/**
 * Worker-thread reader side of the SharedArrayBuffer circular ring buffer.
 * Uses Atomics.wait with zero polling.
 */
export class SabStdinWorkerReader {
  private readonly ctrl: Int32Array;
  private readonly data: Uint8Array;
  private readonly decoder = new TextDecoder('utf-8', { ignoreBOM: false });
  private pendingBytes: number[] = [];

  constructor(buffers: SabBuffers) {
    this.ctrl = new Int32Array(buffers.controlSab);
    this.data = new Uint8Array(buffers.dataSab);
  }

  isEof(): boolean {
    const w = Atomics.load(this.ctrl, CTRL_WRITE_POS);
    const r = Atomics.load(this.ctrl, CTRL_READ_POS);
    const eof = Atomics.load(this.ctrl, CTRL_EOF) === 1;
    return eof && r === w && this.pendingBytes.length === 0;
  }

  private drainFromRing(maxBytes: number): Uint8Array {
    const cap = this.data.byteLength;
    const w = Atomics.load(this.ctrl, CTRL_WRITE_POS);
    const r = Atomics.load(this.ctrl, CTRL_READ_POS);
    const available = (w - r + cap) % cap;
    if (available === 0) return new Uint8Array(0);

    const take = Math.min(maxBytes, available);
    const out = new Uint8Array(take);
    const firstPart = Math.min(take, cap - r);
    out.set(this.data.subarray(r, r + firstPart), 0);
    if (take > firstPart) {
      out.set(this.data.subarray(0, take - firstPart), firstPart);
    }

    const nextR = (r + take) % cap;
    Atomics.store(this.ctrl, CTRL_READ_POS, nextR);
    // Notify in case producer was waiting on buffer space
    Atomics.notify(this.ctrl, CTRL_NOTIFY);
    return out;
  }

  readBytesBlocking(maxBytes: number): Uint8Array {
    if (maxBytes <= 0) return new Uint8Array(0);

    if (this.pendingBytes.length > 0) {
      const take = Math.min(maxBytes, this.pendingBytes.length);
      return new Uint8Array(this.pendingBytes.splice(0, take));
    }

    while (true) {
      const seq = Atomics.load(this.ctrl, CTRL_NOTIFY);
      const drained = this.drainFromRing(maxBytes);
      if (drained.byteLength > 0) {
        return drained;
      }
      if (Atomics.load(this.ctrl, CTRL_EOF) === 1) {
        return new Uint8Array(0);
      }
      Atomics.wait(this.ctrl, CTRL_NOTIFY, seq);
    }
  }

  readLineBlocking(includeNewline = true): string | null {
    const lineBytes: number[] = [];

    while (true) {
      // Check buffered bytes first
      const nlIdx = this.pendingBytes.indexOf(0x0a);
      if (nlIdx !== -1) {
        const consumed = this.pendingBytes.splice(0, nlIdx + 1);
        lineBytes.push(...consumed);
        break;
      }
      if (this.pendingBytes.length > 0) {
        lineBytes.push(...this.pendingBytes.splice(0, this.pendingBytes.length));
      }

      const chunk = this.readBytesBlocking(4096);
      if (chunk.byteLength === 0) {
        // EOF reached
        if (lineBytes.length === 0) return null;
        break;
      }

      const chunkNl = chunk.indexOf(0x0a);
      if (chunkNl !== -1) {
        for (let i = 0; i <= chunkNl; i++) {
          lineBytes.push(chunk[i]);
        }
        for (let i = chunkNl + 1; i < chunk.byteLength; i++) {
          this.pendingBytes.push(chunk[i]);
        }
        break;
      }

      for (let i = 0; i < chunk.byteLength; i++) {
        lineBytes.push(chunk[i]);
      }
    }

    let text = this.decoder.decode(new Uint8Array(lineBytes));
    if (!includeNewline) {
      text = text.replace(/\r?\n$/, '');
    }
    return text;
  }
}

export interface ReplayCheckpoint {
  stdinQueue: string[];
  suppressUntilPromptIndex?: number;
  suppressUntilLineCount?: number;
  suppressUntilBytes?: number;
  eof?: boolean;
}

/**
 * Deterministic prompt-checkpoint + line-boundary output suppression controller
 * for automatic non-SAB interactive stdin fallback (and batch pre-supplied stdin).
 */
export class ReplayStdinController {
  readonly stdinQueue: string[];
  readCursor = 0;
  promptIndex = 0;
  emittedLineCount = 0;
  emittedBytes = 0;

  private entryByteOffset = 0;
  private currentEntryBytes: Uint8Array | null = null;
  private readonly suppressUntilPromptIndex: number;
  private readonly suppressUntilLineCount: number;
  private readonly suppressUntilBytes: number;
  private readonly eofOnExhausted: boolean;

  constructor(checkpoint: ReplayCheckpoint) {
    this.stdinQueue = [...checkpoint.stdinQueue];
    this.suppressUntilPromptIndex = checkpoint.suppressUntilPromptIndex ?? -1;
    this.suppressUntilLineCount = checkpoint.suppressUntilLineCount ?? 0;
    this.suppressUntilBytes = checkpoint.suppressUntilBytes ?? 0;
    this.eofOnExhausted = checkpoint.eof ?? false;
  }

  /**
   * Filters a newly produced stdout/stderr chunk during replay.
   * Returns only the unsuppressed suffix that occurred after the prior checkpoint.
   */
  filterOutput(chunk: string): string {
    if (!chunk) return '';
    const chunkBytes = textEncoder.encode(chunk);
    const prevBytes = this.emittedBytes;
    const prevLines = this.emittedLineCount;

    let newLines = 0;
    for (let i = 0; i < chunk.length; i++) {
      if (chunk.charCodeAt(i) === 10) newLines++;
    }

    this.emittedBytes += chunkBytes.byteLength;
    this.emittedLineCount += newLines;

    // Past the last completed prompt checkpoint -> emit everything
    if (this.promptIndex > this.suppressUntilPromptIndex) {
      return chunk;
    }

    // Still replaying output prior to the suspended prompt checkpoint
    if (this.suppressUntilBytes > 0) {
      if (this.emittedBytes <= this.suppressUntilBytes) {
        return '';
      }
      if (prevBytes < this.suppressUntilBytes) {
        const skipBytes = this.suppressUntilBytes - prevBytes;
        const remainder = chunkBytes.subarray(skipBytes);
        return new TextDecoder('utf-8').decode(remainder);
      }
      return chunk;
    }

    if (this.suppressUntilLineCount > 0) {
      if (this.emittedLineCount <= this.suppressUntilLineCount) {
        return '';
      }
      if (prevLines < this.suppressUntilLineCount) {
        let linesToSkip = this.suppressUntilLineCount - prevLines;
        let idx = 0;
        while (linesToSkip > 0 && idx < chunk.length) {
          if (chunk.charCodeAt(idx) === 10) linesToSkip--;
          idx++;
        }
        return chunk.slice(idx);
      }
    }

    return chunk;
  }

  consumeLine(includeNewline = true, promptHint?: string): string | null {
    // If bytes were partially consumed from current entry, finish remaining slice
    if (this.currentEntryBytes !== null) {
      const rem = this.currentEntryBytes.subarray(this.entryByteOffset);
      this.currentEntryBytes = null;
      this.entryByteOffset = 0;
      this.readCursor++;
      this.promptIndex++;
      let line = new TextDecoder('utf-8').decode(rem);
      if (!includeNewline) line = line.replace(/\r?\n$/, '');
      return line;
    }

    if (this.readCursor >= this.stdinQueue.length) {
      if (this.eofOnExhausted) {
        return null;
      }
      throw new StdinAwaitInterrupt(
        this.promptIndex,
        this.emittedLineCount,
        this.emittedBytes,
        promptHint
      );
    }

    const raw = this.stdinQueue[this.readCursor++];
    this.promptIndex++;
    const normalized = raw.endsWith('\n') ? raw : `${raw}\n`;
    return includeNewline ? normalized : normalized.replace(/\r?\n$/, '');
  }

  consumeBytes(maxBytes: number, promptHint?: string): Uint8Array {
    if (maxBytes <= 0) return new Uint8Array(0);

    if (this.currentEntryBytes === null) {
      if (this.readCursor >= this.stdinQueue.length) {
        if (this.eofOnExhausted) {
          return new Uint8Array(0);
        }
        throw new StdinAwaitInterrupt(
          this.promptIndex,
          this.emittedLineCount,
          this.emittedBytes,
          promptHint
        );
      }
      const raw = this.stdinQueue[this.readCursor];
      const normalized = raw.endsWith('\n') ? raw : `${raw}\n`;
      this.currentEntryBytes = textEncoder.encode(normalized);
      this.entryByteOffset = 0;
    }

    const available = this.currentEntryBytes.byteLength - this.entryByteOffset;
    const take = Math.min(maxBytes, available);
    const slice = this.currentEntryBytes.slice(this.entryByteOffset, this.entryByteOffset + take);
    this.entryByteOffset += take;

    if (this.entryByteOffset >= this.currentEntryBytes.byteLength) {
      this.currentEntryBytes = null;
      this.entryByteOffset = 0;
      this.readCursor++;
      this.promptIndex++;
    }

    return slice;
  }
}

export function splitBatchStdinLines(stdin: string): string[] {
  if (!stdin) return [];
  const lines = stdin.split(/\r?\n/);
  // Drop trailing empty element caused by final newline
  if (lines.length > 0 && lines[lines.length - 1] === '' && stdin.endsWith('\n')) {
    lines.pop();
  }
  return lines.map((line) => `${line}\n`);
}
