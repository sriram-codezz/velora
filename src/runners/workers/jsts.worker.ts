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

/**
 * Lightweight offline TypeScript type-mismatch checker for primitive variable annotations.
 * Catches obvious errors like `const n: number = "not a number"` without bundling the 9MB tsc compiler.
 */
function checkBasicTypeScriptTypes(code: string, filename: string): { stderr: string; errorLines: number[] } | null {
  const lines = code.split('\n');
  const diagnostics: string[] = [];
  const errorLines: number[] = [];

  const declRx = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*:\s*(number|string|boolean|bigint)\s*=\s*(.+?)\s*;?\s*$/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = declRx.exec(line);
    if (!m) continue;
    const [, varName, declaredType, rawInit] = m;
    const init = rawInit.replace(/\/\/.*$/, '').trim();
    if (!init) continue;

    let inferred: string | null = null;
    if (/^(['"`])(?:\\.|(?!\1).)*\1$/.test(init)) {
      inferred = 'string';
    } else if (/^-?(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(init)) {
      inferred = 'number';
    } else if (/^-?\d+n$/.test(init)) {
      inferred = 'bigint';
    } else if (init === 'true' || init === 'false') {
      inferred = 'boolean';
    } else if (init === 'null') {
      inferred = 'null';
    } else if (init === 'undefined') {
      inferred = 'undefined';
    }

    if (inferred && inferred !== declaredType) {
      const lineNum = i + 1;
      errorLines.push(lineNum);
      diagnostics.push(
        `${filename}:${lineNum}:1 - error TS2322: Type '${inferred}' is not assignable to type '${declaredType}' (variable '${varName}').`
      );
    }
  }

  if (diagnostics.length === 0) return null;
  return {
    stderr: `${diagnostics.join('\n')}\n`,
    errorLines,
  };
}

/**
 * In-VM JavaScript runtime shim providing Node-compatible `console`, `process`,
 * `setTimeout`/`setInterval`, `readline`, `fs`, `structuredClone`, ES2023 Array methods, and `Intl`.
 */
const VELORA_JS_RUNTIME_SHIM = `
(function(globalObj) {
  var __indent = 0;
  var __timers = Object.create(null);
  var __nextTimerId = 1;
  var __timeLabels = Object.create(null);
  var __counts = Object.create(null);

  function __padIndent(text) {
    if (__indent <= 0) return text;
    var prefix = '  '.repeat(__indent);
    return text.split('\\n').map(function(l) { return l ? prefix + l : l; }).join('\\n');
  }

  function __isPlainObject(v) {
    if (!v || typeof v !== 'object') return false;
    var proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  }

  function __inspect(val, depth, seen) {
    if (depth === undefined) depth = 3;
    if (!seen) seen = new Set();

    if (val === undefined) return 'undefined';
    if (val === null) return 'null';
    var t = typeof val;
    if (t === 'boolean') return String(val);
    if (t === 'number') return Object.is(val, -0) ? '-0' : String(val);
    if (t === 'bigint') return val.toString() + 'n';
    if (t === 'symbol') return String(val);
    if (t === 'function') return '[Function' + (val.name ? ': ' + val.name : ' (anonymous)') + ']';
    if (t === 'string') {
      return "'" + val.replace(/\\\\/g, '\\\\\\\\').replace(/'/g, "\\\\'") + "'";
    }

    if (val instanceof Date) {
      return isNaN(val.getTime()) ? 'Invalid Date' : val.toISOString();
    }
    if (val instanceof RegExp) return val.toString();
    if (val instanceof Error) return val.stack || (val.name + ': ' + val.message);

    if (seen.has(val)) return '[Circular]';
    if (depth < 0) return Array.isArray(val) ? '[Array]' : '[Object]';
    seen.add(val);

    try {
      if (val instanceof Map) {
        var mParts = [];
        val.forEach(function(mv, mk) {
          mParts.push(__inspect(mk, depth - 1, seen) + ' => ' + __inspect(mv, depth - 1, seen));
        });
        return 'Map(' + val.size + ') { ' + mParts.join(', ') + (mParts.length ? ' ' : '') + '}';
      }
      if (val instanceof Set) {
        var sParts = [];
        val.forEach(function(sv) {
          sParts.push(__inspect(sv, depth - 1, seen));
        });
        return 'Set(' + val.size + ') { ' + sParts.join(', ') + (sParts.length ? ' ' : '') + '}';
      }
      if (Array.isArray(val)) {
        if (val.length === 0) return '[]';
        // Node-style numeric array wrapping when long
        var allNums = val.length > 10 && val.every(function(x) { return typeof x === 'number' && !Object.is(x, -0); });
        if (allNums) {
          var strs = val.map(function(x) { return String(x); });
          var maxW = 0;
          for (var wi = 0; wi < strs.length; wi++) {
            if (strs[wi].length > maxW) maxW = strs[wi].length;
          }
          var cols = 10;
          var rows = [];
          for (var r = 0; r < strs.length; r += cols) {
            var slice = strs.slice(r, r + cols).map(function(s) {
              return s.length < maxW ? ' '.repeat(maxW - s.length) + s : s;
            });
            var isLast = r + cols >= strs.length;
            rows.push('  ' + slice.join(', ') + (isLast ? '' : ','));
          }
          return '[\\n' + rows.join('\\n') + '\\n]';
        }
        var items = [];
        for (var i = 0; i < val.length; i++) {
          items.push(__inspect(val[i], depth - 1, seen));
        }
        var oneLine = '[ ' + items.join(', ') + ' ]';
        if (oneLine.length <= 80 && oneLine.indexOf('\\n') === -1) return oneLine;
        return '[\\n' + items.map(function(it) { return '  ' + it.replace(/\\n/g, '\\n  '); }).join(',\\n') + '\\n]';
      }

      var keys = Object.keys(val);
      if (keys.length === 0) return '{}';
      var pairs = keys.map(function(k) {
        var keyStr = /^[A-Za-z_$][\\w$]*$/.test(k) ? k : __inspect(k, depth - 1, seen);
        return keyStr + ': ' + __inspect(val[k], depth - 1, seen);
      });
      var objLine = '{ ' + pairs.join(', ') + ' }';
      if (objLine.length <= 80 && objLine.indexOf('\\n') === -1) return objLine;
      return '{\\n' + pairs.map(function(p) { return '  ' + p.replace(/\\n/g, '\\n  '); }).join(',\\n') + '\\n}';
    } finally {
      seen.delete(val);
    }
  }

  function __formatArgs(args) {
    if (args.length === 0) return '';
    var first = args[0];
    var parts = [];
    var argIdx = 1;

    if (typeof first === 'string' && args.length > 1 && /%[sdifjoO%]/.test(first)) {
      var formatted = first.replace(/%([sdifjoO%])/g, function(match, spec) {
        if (spec === '%') return '%';
        if (argIdx >= args.length) return match;
        var v = args[argIdx++];
        if (spec === 's') return typeof v === 'string' ? v : __inspect(v);
        if (spec === 'd' || spec === 'i') return String(parseInt(v, 10));
        if (spec === 'f') return String(parseFloat(v));
        if (spec === 'j') {
          try { return JSON.stringify(v); } catch (e) { return '[Circular]'; }
        }
        return __inspect(v);
      });
      parts.push(formatted);
    } else {
      parts.push(typeof first === 'string' ? first : __inspect(first));
    }

    while (argIdx < args.length) {
      var next = args[argIdx++];
      parts.push(typeof next === 'string' ? next : __inspect(next));
    }
    return parts.join(' ');
  }

  function __formatTable(data) {
    if (!Array.isArray(data) || data.length === 0) {
      return __inspect(data);
    }
    var colSet = [];
    for (var i = 0; i < data.length; i++) {
      var row = data[i];
      if (row && typeof row === 'object') {
        var ks = Object.keys(row);
        for (var k = 0; k < ks.length; k++) {
          if (colSet.indexOf(ks[k]) === -1) colSet.push(ks[k]);
        }
      }
    }
    var cols = ['(index)'].concat(colSet);
    var rows = data.map(function(row, idx) {
      var cells = [String(idx)];
      for (var c = 0; c < colSet.length; c++) {
        var v = row && typeof row === 'object' ? row[colSet[c]] : undefined;
        cells.push(v === undefined ? '' : __inspect(v));
      }
      return cells;
    });
    var widths = cols.map(function(col, ci) {
      var w = col.length;
      for (var r = 0; r < rows.length; r++) {
        if (rows[r][ci].length > w) w = rows[r][ci].length;
      }
      return w;
    });
    function pad(s, w) { return s + ' '.repeat(Math.max(0, w - s.length)); }
    var top = '┌' + widths.map(function(w) { return '─'.repeat(w + 2); }).join('┬') + '┐';
    var mid = '├' + widths.map(function(w) { return '─'.repeat(w + 2); }).join('┼') + '┤';
    var bot = '└' + widths.map(function(w) { return '─'.repeat(w + 2); }).join('┴') + '┘';
    var hdr = '│ ' + cols.map(function(c, ci) { return pad(c, widths[ci]); }).join(' │ ') + ' │';
    var body = rows.map(function(r) {
      return '│ ' + r.map(function(cell, ci) { return pad(cell, widths[ci]); }).join(' │ ') + ' │';
    });
    return [top, hdr, mid].concat(body, [bot]).join('\\n');
  }

  globalObj.console = {
    log: function() { __veloraWriteStdout(__padIndent(__formatArgs(arguments)) + '\\n'); },
    info: function() { __veloraWriteStdout(__padIndent(__formatArgs(arguments)) + '\\n'); },
    debug: function() { __veloraWriteStdout(__padIndent(__formatArgs(arguments)) + '\\n'); },
    warn: function() { __veloraWriteStderr(__padIndent(__formatArgs(arguments)) + '\\n'); },
    error: function() { __veloraWriteStderr(__padIndent(__formatArgs(arguments)) + '\\n'); },
    dir: function(obj) { __veloraWriteStdout(__padIndent(__inspect(obj)) + '\\n'); },
    table: function(data) { __veloraWriteStdout(__padIndent(__formatTable(data)) + '\\n'); },
    assert: function(cond) {
      if (!cond) {
        var rest = Array.prototype.slice.call(arguments, 1);
        __veloraWriteStderr(__padIndent('Assertion failed' + (rest.length ? ': ' + __formatArgs(rest) : '')) + '\\n');
      }
    },
    group: function() {
      if (arguments.length > 0) {
        __veloraWriteStdout(__padIndent(__formatArgs(arguments)) + '\\n');
      }
      __indent++;
    },
    groupCollapsed: function() {
      if (arguments.length > 0) {
        __veloraWriteStdout(__padIndent(__formatArgs(arguments)) + '\\n');
      }
      __indent++;
    },
    groupEnd: function() { if (__indent > 0) __indent--; },
    time: function(label) { __timeLabels[label || 'default'] = Date.now(); },
    timeEnd: function(label) {
      var k = label || 'default';
      var start = __timeLabels[k];
      if (start !== undefined) {
        __veloraWriteStdout(__padIndent(k + ': ' + (Date.now() - start) + 'ms') + '\\n');
        delete __timeLabels[k];
      }
    },
    count: function(label) {
      var k = label || 'default';
      __counts[k] = (__counts[k] || 0) + 1;
      __veloraWriteStdout(__padIndent(k + ': ' + __counts[k]) + '\\n');
    },
    clear: function() {},
  };

  globalObj.print = function() {
    __veloraWriteStdout(__padIndent(__formatArgs(arguments)) + '\\n');
  };

  globalObj.setTimeout = function(fn, delay) {
    var args = Array.prototype.slice.call(arguments, 2);
    var id = __nextTimerId++;
    var ms = Math.max(0, Number(delay) || 0);
    __timers[id] = { fn: fn, args: args, interval: false };
    __veloraScheduleTimer(id, ms, false);
    return id;
  };
  globalObj.clearTimeout = function(id) {
    delete __timers[id];
    __veloraClearTimer(Number(id) || 0);
  };
  globalObj.setInterval = function(fn, delay) {
    var args = Array.prototype.slice.call(arguments, 2);
    var id = __nextTimerId++;
    var ms = Math.max(1, Number(delay) || 1);
    __timers[id] = { fn: fn, args: args, interval: true };
    __veloraScheduleTimer(id, ms, true);
    return id;
  };
  globalObj.clearInterval = function(id) {
    delete __timers[id];
    __veloraClearTimer(Number(id) || 0);
  };
  globalObj.queueMicrotask = function(fn) {
    Promise.resolve().then(fn);
  };
  globalObj.__veloraInvokeTimer = function(id) {
    var t = __timers[id];
    if (!t) return;
    if (!t.interval) delete __timers[id];
    if (typeof t.fn === 'function') {
      t.fn.apply(undefined, t.args);
    }
  };

  // Process global
  globalObj.process = {
    argv: ['velora', __veloraFilename],
    env: {},
    platform: 'wasm',
    version: 'v20.0.0',
    cwd: function() { return '/'; },
    exit: function(code) {
      __veloraSetExitCode(Number(code) || 0);
      throw new Error('__VELORA_PROCESS_EXIT__');
    },
    stdout: {
      write: function(chunk) {
        __veloraWriteStdout(String(chunk));
        return true;
      }
    },
    stderr: {
      write: function(chunk) {
        __veloraWriteStderr(String(chunk));
        return true;
      }
    },
    stdin: {
      isTTY: false,
      setEncoding: function() {},
      resume: function() {},
      pause: function() {},
    }
  };

  // Modern ES2023+ & Web API polyfills missing in QuickJS
  if (typeof globalObj.structuredClone !== 'function') {
    globalObj.structuredClone = function(value) {
      function clone(v, map) {
        if (v === null || typeof v !== 'object') return v;
        if (map.has(v)) return map.get(v);
        if (v instanceof Date) return new Date(v.getTime());
        if (v instanceof RegExp) return new RegExp(v.source, v.flags);
        if (v instanceof Map) {
          var m = new Map();
          map.set(v, m);
          v.forEach(function(mv, mk) { m.set(clone(mk, map), clone(mv, map)); });
          return m;
        }
        if (v instanceof Set) {
          var s = new Set();
          map.set(v, s);
          v.forEach(function(sv) { s.add(clone(sv, map)); });
          return s;
        }
        if (ArrayBuffer.isView(v)) {
          return new v.constructor(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
        }
        if (v instanceof ArrayBuffer) return v.slice(0);
        if (Array.isArray(v)) {
          var arr = [];
          map.set(v, arr);
          for (var i = 0; i < v.length; i++) arr[i] = clone(v[i], map);
          return arr;
        }
        var out = {};
        map.set(v, out);
        var ks = Object.keys(v);
        for (var j = 0; j < ks.length; j++) out[ks[j]] = clone(v[ks[j]], map);
        return out;
      }
      return clone(value, new Map());
    };
  }

  if (typeof Array.prototype.toSorted !== 'function') {
    Object.defineProperty(Array.prototype, 'toSorted', {
      value: function(cmp) { return this.slice().sort(cmp); },
      writable: true, configurable: true,
    });
  }
  if (typeof Array.prototype.toReversed !== 'function') {
    Object.defineProperty(Array.prototype, 'toReversed', {
      value: function() { return this.slice().reverse(); },
      writable: true, configurable: true,
    });
  }
  if (typeof Array.prototype.toSpliced !== 'function') {
    Object.defineProperty(Array.prototype, 'toSpliced', {
      value: function() {
        var copy = this.slice();
        Array.prototype.splice.apply(copy, arguments);
        return copy;
      },
      writable: true, configurable: true,
    });
  }
  if (typeof Array.prototype.with !== 'function') {
    Object.defineProperty(Array.prototype, 'with', {
      value: function(index, value) {
        var copy = this.slice();
        var i = index < 0 ? copy.length + index : index;
        if (i < 0 || i >= copy.length) throw new RangeError('Invalid index');
        copy[i] = value;
        return copy;
      },
      writable: true, configurable: true,
    });
  }

  // Host-bridged Intl + Number.prototype.toLocaleString
  if (typeof globalObj.Intl === 'undefined') {
    globalObj.Intl = {
      NumberFormat: function(locales, options) {
        var loc = locales === undefined ? '' : String(locales);
        var optJson = options ? JSON.stringify(options) : '';
        return {
          format: function(num) {
            return __veloraFormatNumber(Number(num), loc, optJson);
          }
        };
      },
      DateTimeFormat: function(locales, options) {
        var loc = locales === undefined ? '' : String(locales);
        var optJson = options ? JSON.stringify(options) : '';
        return {
          format: function(d) {
            var ts = d instanceof Date ? d.getTime() : Number(d);
            return __veloraFormatDate(ts, loc, optJson);
          }
        };
      },
    };
  }
  Number.prototype.toLocaleString = function(locales, options) {
    var loc = locales === undefined ? '' : String(locales);
    var optJson = options ? JSON.stringify(options) : '';
    return __veloraFormatNumber(Number(this), loc, optJson);
  };

  // Minimal CommonJS require() shim for fs, readline, path
  globalObj.require = function(id) {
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
    if (id === 'readline' || id === 'node:readline') {
      return {
        createInterface: function() {
          var listeners = Object.create(null);
          var closed = false;
          var rl = {
            on: function(ev, cb) {
              if (!listeners[ev]) listeners[ev] = [];
              listeners[ev].push(cb);
              return rl;
            },
            once: function(ev, cb) {
              var wrap = function() {
                rl.off(ev, wrap);
                cb.apply(undefined, arguments);
              };
              return rl.on(ev, wrap);
            },
            off: function(ev, cb) {
              if (!listeners[ev]) return rl;
              listeners[ev] = listeners[ev].filter(function(f) { return f !== cb; });
              return rl;
            },
            question: function(q, cb) {
              var ans = globalObj.readline(q);
              if (typeof cb === 'function') cb(ans === null ? '' : ans);
            },
            close: function() {
              if (closed) return;
              closed = true;
              var cbs = listeners['close'] || [];
              for (var i = 0; i < cbs.length; i++) cbs[i]();
            }
          };
          globalObj.setTimeout(function() {
            if (closed) return;
            var all = __veloraReadAllStdin();
            if (all.length > 0) {
              var rawLines = all.split(/\\r?\\n/);
              if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '' && all.endsWith('\\n')) {
                rawLines.pop();
              }
              var lineCbs = listeners['line'] || [];
              for (var i = 0; i < rawLines.length; i++) {
                if (closed) break;
                for (var j = 0; j < lineCbs.length; j++) lineCbs[j](rawLines[i]);
              }
            }
            rl.close();
          }, 0);
          return rl;
        }
      };
    }
    if (id === 'path' || id === 'node:path') {
      return {
        join: function() { return Array.prototype.slice.call(arguments).join('/').replace(/\\/+/g, '/'); },
        basename: function(p) { return String(p).split(/[\\\\/]/).pop() || ''; },
        extname: function(p) { var m = /(\\.[^./\\\\]+)$/.exec(String(p)); return m ? m[1] : ''; },
      };
    }
    throw new Error('Module "' + id + '" is not available in offline QuickJS sandbox.');
  };
})(globalThis);
`;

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
    // 1. TypeScript basic type-check + Sucrase transpilation
    let compiledCode = req.code;
    const isTs = req.languageId === 'typescript' || /\.tsx?$/i.test(req.filename);
    const hasModuleSyntax = /^\s*(import|export)\b/m.test(req.code);

    if (isTs) {
      const typeCheck = checkBasicTypeScriptTypes(req.code, req.filename || 'index.ts');
      if (typeCheck) {
        emitChunk('stderr', typeCheck.stderr);
        post({
          type: 'exit',
          runId: req.runId,
          result: {
            stdout: '',
            stderr: typeCheck.stderr,
            exitCode: 1,
            durationMs: Math.round(performance.now() - startMs),
            compileError: true,
            errorLines: typeCheck.errorLines,
            backend: 'wasm',
          },
        });
        return;
      }
    }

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
    let processExited = false;

    interface ScheduledTimer {
      id: number;
      dueAt: number;
      intervalMs: number | null;
    }
    const scheduledTimers = new Map<number, ScheduledTimer>();

    try {
      const handlesToDispose: QuickJSHandle[] = [];
      const track = <T extends QuickJSHandle>(h: T): T => {
        handlesToDispose.push(h);
        return h;
      };

      const filenameHandle = track(ctx.newString(req.filename || 'main.js'));
      ctx.setProp(ctx.global, '__veloraFilename', filenameHandle);

      const writeStdoutFn = track(
        ctx.newFunction('__veloraWriteStdout', (textHandle: QuickJSHandle) => {
          emitChunk('stdout', String(ctx.dump(textHandle) ?? ''));
        })
      );
      ctx.setProp(ctx.global, '__veloraWriteStdout', writeStdoutFn);

      const writeStderrFn = track(
        ctx.newFunction('__veloraWriteStderr', (textHandle: QuickJSHandle) => {
          emitChunk('stderr', String(ctx.dump(textHandle) ?? ''));
        })
      );
      ctx.setProp(ctx.global, '__veloraWriteStderr', writeStderrFn);

      const setExitCodeFn = track(
        ctx.newFunction('__veloraSetExitCode', (codeHandle: QuickJSHandle) => {
          exitCode = Number(ctx.dump(codeHandle)) || 0;
          processExited = true;
        })
      );
      ctx.setProp(ctx.global, '__veloraSetExitCode', setExitCodeFn);

      const scheduleTimerFn = track(
        ctx.newFunction(
          '__veloraScheduleTimer',
          (idH: QuickJSHandle, msH: QuickJSHandle, isIntervalH: QuickJSHandle) => {
            const id = Number(ctx.dump(idH));
            const ms = Math.max(0, Number(ctx.dump(msH)) || 0);
            const isInterval = Boolean(ctx.dump(isIntervalH));
            scheduledTimers.set(id, {
              id,
              dueAt: performance.now() + ms,
              intervalMs: isInterval ? Math.max(1, ms) : null,
            });
          }
        )
      );
      ctx.setProp(ctx.global, '__veloraScheduleTimer', scheduleTimerFn);

      const clearTimerFn = track(
        ctx.newFunction('__veloraClearTimer', (idH: QuickJSHandle) => {
          scheduledTimers.delete(Number(ctx.dump(idH)));
        })
      );
      ctx.setProp(ctx.global, '__veloraClearTimer', clearTimerFn);

      const formatNumberFn = track(
        ctx.newFunction(
          '__veloraFormatNumber',
          (numH: QuickJSHandle, locH: QuickJSHandle, optH: QuickJSHandle) => {
            const num = Number(ctx.dump(numH));
            const loc = String(ctx.dump(locH) ?? '') || undefined;
            const optRaw = String(ctx.dump(optH) ?? '');
            let opts: Intl.NumberFormatOptions | undefined;
            if (optRaw) {
              try {
                opts = JSON.parse(optRaw) as Intl.NumberFormatOptions;
              } catch {
                opts = undefined;
              }
            }
            return ctx.newString(new Intl.NumberFormat(loc, opts).format(num));
          }
        )
      );
      ctx.setProp(ctx.global, '__veloraFormatNumber', formatNumberFn);

      const formatDateFn = track(
        ctx.newFunction(
          '__veloraFormatDate',
          (tsH: QuickJSHandle, locH: QuickJSHandle, optH: QuickJSHandle) => {
            const ts = Number(ctx.dump(tsH));
            const loc = String(ctx.dump(locH) ?? '') || undefined;
            const optRaw = String(ctx.dump(optH) ?? '');
            let opts: Intl.DateTimeFormatOptions | undefined;
            if (optRaw) {
              try {
                opts = JSON.parse(optRaw) as Intl.DateTimeFormatOptions;
              } catch {
                opts = undefined;
              }
            }
            return ctx.newString(new Intl.DateTimeFormat(loc, opts).format(new Date(ts)));
          }
        )
      );
      ctx.setProp(ctx.global, '__veloraFormatDate', formatDateFn);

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

      const setupRes = ctx.evalCode(VELORA_JS_RUNTIME_SHIM, 'velora-shim.js');
      ctx.unwrapResult(setupRes).dispose();

      const formatDumpedError = (dumped: unknown): string =>
        dumped && typeof dumped === 'object' && 'message' in dumped
          ? `${(dumped as { name?: string }).name || 'Error'}: ${
              (dumped as { message?: string }).message
            }${(dumped as { stack?: string }).stack ? `\n${(dumped as { stack?: string }).stack}` : ''}`
          : formatQuickJsValue(dumped);

      const drainMicrotasks = (): boolean => {
        while (runtime.hasPendingJob()) {
          const jobRes = runtime.executePendingJobs();
          if (jobRes.error) {
            const dumped = ctx.dump(jobRes.error);
            jobRes.error.dispose();
            if (processExited) return false;
            emitChunk('stderr', `${formatDumpedError(dumped)}\n`);
            exitCode = 1;
            return false;
          }
        }
        return true;
      };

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
        if (!processExited) {
          const errMsg = formatDumpedError(dumped);
          emitChunk('stderr', errMsg.endsWith('\n') ? errMsg : `${errMsg}\n`);
          exitCode = 1;
        }
      } else {
        const ok = drainMicrotasks();

        // Pump scheduled setTimeout / setInterval callbacks until event loop is idle
        let timerTicks = 0;
        const maxTimerTicks = 10_000;
        while (ok && !processExited && scheduledTimers.size > 0 && timerTicks < maxTimerTicks) {
          timerTicks++;
          let nextTimer: ScheduledTimer | null = null;
          for (const t of scheduledTimers.values()) {
            if (!nextTimer || t.dueAt < nextTimer.dueAt) {
              nextTimer = t;
            }
          }
          if (!nextTimer) break;

          const waitMs = nextTimer.dueAt - performance.now();
          if (waitMs > 0) {
            await new Promise((r) => setTimeout(r, Math.min(waitMs, 1000)));
            continue;
          }

          if (nextTimer.intervalMs !== null) {
            nextTimer.dueAt = performance.now() + nextTimer.intervalMs;
          } else {
            scheduledTimers.delete(nextTimer.id);
          }

          const invokeRes = ctx.evalCode(`__veloraInvokeTimer(${nextTimer.id});`, 'velora-timer.js');
          if (invokeRes.error) {
            if (pendingAwait) {
              invokeRes.error.dispose();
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
            const dumped = ctx.dump(invokeRes.error);
            invokeRes.error.dispose();
            if (!processExited) {
              const errMsg = formatDumpedError(dumped);
              emitChunk('stderr', errMsg.endsWith('\n') ? errMsg : `${errMsg}\n`);
              exitCode = 1;
            }
            break;
          }
          invokeRes.value.dispose();
          if (!drainMicrotasks()) break;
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
