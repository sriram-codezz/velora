import { afterEach, describe, expect, it } from 'vitest';
import {
  ReplayStdinController,
  SabStdinHost,
  SabStdinWorkerReader,
  StdinAwaitInterrupt,
  isStdinAwaitInterrupt,
  splitBatchStdinLines,
  supportsSab,
} from '../runners/stdinBridge';

const origCrossOriginIsolated = Object.getOwnPropertyDescriptor(
  globalThis,
  'crossOriginIsolated'
);

afterEach(() => {
  if (origCrossOriginIsolated) {
    Object.defineProperty(globalThis, 'crossOriginIsolated', origCrossOriginIsolated);
  } else {
    delete (globalThis as { crossOriginIsolated?: unknown }).crossOriginIsolated;
  }
});

describe('SabStdinHost & SabStdinWorkerReader', () => {
  it('handles circular ring buffer wrap-around, multi-line UTF-8, and EOF signaling', () => {
    // 32-byte ring buffer forces wrap-around across multiple writes/reads
    const host = new SabStdinHost(32);
    const reader = new SabStdinWorkerReader(host.getBuffers());

    expect(reader.isEof()).toBe(false);

    // Write 18 bytes -> writePos=18
    const line1 = 'Alpha-0123456789\n'; // 17 bytes
    expect(host.writeLine(line1.trimEnd())).toBe(17);
    expect(reader.readLineBlocking(true)).toBe(line1);
    host.signalEof();
    expect(reader.readLineBlocking(false)).toBeNull();
  });

  it('wraps around ring buffer cleanly with multi-line UTF-8 and returns null on EOF', () => {
    const host = new SabStdinHost(32);
    const reader = new SabStdinWorkerReader(host.getBuffers());

    // Pass 1: 18 bytes written & drained -> readPos = writePos = 18
    host.writeLine('0123456789abcdef!'); // 18 bytes
    expect(reader.readLineBlocking(false)).toBe('0123456789abcdef!');

    // Pass 2: 24 bytes UTF-8 written -> wraps past 32-byte boundary (18 -> 32 -> 10)
    const utf8Line = 'héllo 🚀 日本語';
    const written = host.writeLine(utf8Line);
    expect(written).toBeGreaterThan(14);
    expect(reader.readLineBlocking(false)).toBe(utf8Line);

    // Pass 3: Multi-line write + EOF signaling
    host.writeText('first line\nsecond line');
    host.signalEof();

    expect(reader.readLineBlocking(true)).toBe('first line\n');
    expect(reader.readLineBlocking(false)).toBe('second line');
    expect(reader.isEof()).toBe(true);
    expect(reader.readLineBlocking(true)).toBeNull();
    expect(reader.readBytesBlocking(16).byteLength).toBe(0);
  });

  it('supports reset() to reuse ring buffer cleanly', () => {
    const host = new SabStdinHost(64);
    const reader = new SabStdinWorkerReader(host.getBuffers());

    host.writeLine('before-reset');
    host.signalEof();
    expect(reader.readLineBlocking(false)).toBe('before-reset');
    expect(reader.readLineBlocking(false)).toBeNull();

    host.reset();
    expect(reader.isEof()).toBe(false);
    host.writeLine('after-reset');
    host.signalEof();
    expect(reader.readLineBlocking(false)).toBe('after-reset');
    expect(reader.readLineBlocking(false)).toBeNull();
  });
});

describe('ReplayStdinController (Non-SAB Fallback)', () => {
  it('suspends at prompt checkpoints with StdinAwaitInterrupt and resumes deterministically without duplicate output', () => {
    // Simulated interactive program:
    //   print("Welcome!\n")
    //   name = input("Enter name: ")
    //   print("Got name\n")
    //   age = input("Enter age: ")
    //   print(f"Result: {name} ({age})\n")
    const runSimulatedProgram = (ctrl: ReplayStdinController) => {
      let emitted = '';
      const emit = (chunk: string) => {
        emitted += ctrl.filterOutput(chunk);
      };
      const input = (prompt: string): string => {
        emit(prompt);
        const line = ctrl.consumeLine(false, prompt);
        if (line === null) throw new Error('Unexpected EOF');
        return line;
      };

      try {
        emit('Welcome!\n');
        const name = input('Enter name: ');
        emit('Got name\n');
        const age = input('Enter age: ');
        emit(`Result: ${name} (${age})\n`);
        return { status: 'exit' as const, emitted };
      } catch (err) {
        if (isStdinAwaitInterrupt(err)) {
          return { status: 'waiting' as const, emitted, interrupt: err };
        }
        throw err;
      }
    };

    // Pass 1: empty stdinQueue -> suspends at prompt #0
    const ctrl1 = new ReplayStdinController({ stdinQueue: [] });
    const pass1 = runSimulatedProgram(ctrl1);
    expect(pass1.status).toBe('waiting');
    if (pass1.status !== 'waiting') throw new Error('expected waiting');
    expect(pass1.interrupt).toBeInstanceOf(StdinAwaitInterrupt);
    expect(pass1.interrupt.promptIndex).toBe(0);
    expect(pass1.interrupt.promptHint).toBe('Enter name: ');
    expect(pass1.emitted).toBe('Welcome!\nEnter name: ');

    // Pass 2: supply 'Ada' -> suppresses 'Welcome!\nEnter name: ', emits only new output until prompt #1
    const ctrl2 = new ReplayStdinController({
      stdinQueue: ['Ada'],
      suppressUntilPromptIndex: pass1.interrupt.promptIndex,
      suppressUntilLineCount: pass1.interrupt.emittedLineCount,
      suppressUntilBytes: pass1.interrupt.emittedBytes,
    });
    const pass2 = runSimulatedProgram(ctrl2);
    expect(pass2.status).toBe('waiting');
    if (pass2.status !== 'waiting') throw new Error('expected waiting');
    expect(pass2.interrupt.promptIndex).toBe(1);
    expect(pass2.interrupt.promptHint).toBe('Enter age: ');
    expect(pass2.emitted).toBe('Got name\nEnter age: ');

    // Pass 3: supply 'Ada', '36' -> suppresses prior output, emits final line only
    const ctrl3 = new ReplayStdinController({
      stdinQueue: ['Ada', '36'],
      suppressUntilPromptIndex: pass2.interrupt.promptIndex,
      suppressUntilLineCount: pass2.interrupt.emittedLineCount,
      suppressUntilBytes: pass2.interrupt.emittedBytes,
    });
    const pass3 = runSimulatedProgram(ctrl3);
    expect(pass3.status).toBe('exit');
    expect(pass3.emitted).toBe('Result: Ada (36)\n');

    // Combined streamed output across all passes equals exact program output with zero duplicates
    expect(pass1.emitted + pass2.emitted + pass3.emitted).toBe(
      'Welcome!\nEnter name: Got name\nEnter age: Result: Ada (36)\n'
    );
  });

  it('supports byte-level consumeBytes() for C/WASM fd_read and splitBatchStdinLines()', () => {
    expect(splitBatchStdinLines('')).toEqual([]);
    expect(splitBatchStdinLines('5\n10 20\n')).toEqual(['5\n', '10 20\n']);
    expect(splitBatchStdinLines('one\r\ntwo')).toEqual(['one\n', 'two\n']);

    const ctrl = new ReplayStdinController({ stdinQueue: ['hello'], eof: true });
    const dec = new TextDecoder();
    const first = ctrl.consumeBytes(2);
    const second = ctrl.consumeBytes(10);
    expect(dec.decode(first)).toBe('he');
    expect(dec.decode(second)).toBe('llo\n');
    expect(ctrl.consumeBytes(4).byteLength).toBe(0);
  });
});

describe('supportsSab() detection', () => {
  it('returns true only when crossOriginIsolated === true and SharedArrayBuffer exists', () => {
    Object.defineProperty(globalThis, 'crossOriginIsolated', {
      value: true,
      configurable: true,
    });
    expect(supportsSab()).toBe(typeof SharedArrayBuffer !== 'undefined');

    Object.defineProperty(globalThis, 'crossOriginIsolated', {
      value: false,
      configurable: true,
    });
    expect(supportsSab()).toBe(false);
  });
});
