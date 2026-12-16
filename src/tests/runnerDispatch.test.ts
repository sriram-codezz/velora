// @ts-ignore -- node builtins available in Vitest runner without @types/node
import fs from 'node:fs';
// @ts-ignore -- node builtins available in Vitest runner without @types/node
import path from 'node:path';
// @ts-ignore -- node builtins available in Vitest runner without @types/node
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-ignore -- sql.js ships JS/WASM without bundled .d.ts
import initSqlJs from 'sql.js';
import { transform } from 'sucrase';
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  RELEASE_SYNC,
} from 'quickjs-emscripten';
import { RunnerManager } from '../runners/RunnerManager';
import { WasmWorkerRunner } from '../runners/WasmWorkerRunner';
import { NativeTauriRunner } from '../runners/NativeTauriRunner';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const origWorker = globalThis.Worker;
const origFetch = globalThis.fetch;

afterEach(() => {
  globalThis.Worker = origWorker;
  globalThis.fetch = origFetch;
  vi.restoreAllMocks();
});

describe('RunnerManager Unified Runner Interface & Dispatch', () => {
  it('implements LanguageRunner capabilities consistently for preview, data, wasm, and syntax-only languages', async () => {
    // Provide a mock Worker so WasmWorkerRunner reports Worker availability without spawning real browser workers
    class MockWorker {
      addEventListener() {}
      removeEventListener() {}
      postMessage() {}
      terminate() {}
    }
    globalThis.Worker = MockWorker as unknown as typeof Worker;

    const manager = new RunnerManager(new NativeTauriRunner(), new WasmWorkerRunner());

    const pyCap = await manager.getCapability('python');
    expect(pyCap.backend).toBe('wasm');
    expect(pyCap.available).toBe(true);
    expect(pyCap.interactiveStdin).toBe(true);
    expect(pyCap.lazyLoadRequired).toBe(true);

    const cCap = await manager.getCapability('c');
    expect(cCap.backend).toBe('wasm');
    expect(cCap.lazyLoadRequired).toBe(true);

    const sqlCap = await manager.getCapability('sql');
    expect(sqlCap.backend).toBe('wasm');
    expect(sqlCap.interactiveStdin).toBe(false);
    expect(sqlCap.lazyLoadRequired).toBe(true);

    const htmlCap = await manager.getCapability('html');
    expect(htmlCap.backend).toBe('browser-preview');
    expect(htmlCap.available).toBe(true);
    expect(htmlCap.lazyLoadRequired).toBe(false);

    const jsonCap = await manager.getCapability('json');
    expect(jsonCap.backend).toBe('worker-js');
    expect(jsonCap.available).toBe(true);

    const hsCap = await manager.getCapability('haskell');
    expect(hsCap.backend).toBe('syntax-only');
    expect(hsCap.available).toBe(false);

    const allRuntimes = await manager.detectAllRuntimes();
    expect(allRuntimes.python?.available).toBe(true);
    expect(allRuntimes.c?.available).toBe(true);
    expect(allRuntimes.cpp?.available).toBe(true);
    expect(allRuntimes.sql?.available).toBe(true);
    expect(allRuntimes.javascript?.available).toBe(true);
    expect(allRuntimes.typescript?.available).toBe(true);
    expect(allRuntimes.html?.available).toBe(true);
    expect(allRuntimes.json?.available).toBe(true);
  });

  it('executes JSON/YAML offline validators, preview notice, and syntax-only fallback via batch and interactive interfaces', async () => {
    const manager = new RunnerManager(new NativeTauriRunner(), new WasmWorkerRunner());

    // Valid JSON
    const okJson = await manager.executeBatch({
      runId: 'r-json-ok',
      languageId: 'json',
      filename: 'data.json',
      code: '{"velora":true,"v":1}',
      stdin: '',
      interactive: false,
    });
    expect(okJson.exitCode).toBe(0);
    expect(okJson.stdout).toContain('"velora": true');

    // Invalid JSON
    const badJson = await manager.executeBatch({
      runId: 'r-json-bad',
      languageId: 'json',
      filename: 'data.json',
      code: '{bad json}',
      stdin: '',
      interactive: false,
    });
    expect(badJson.exitCode).toBe(1);
    expect(badJson.stderr.length).toBeGreaterThan(0);

    // YAML tab error
    const badYaml = await manager.executeBatch({
      runId: 'r-yaml-bad',
      languageId: 'yaml',
      filename: 'cfg.yaml',
      code: 'studio:\n\tname: Velora\n',
      stdin: '',
      interactive: false,
    });
    expect(badYaml.exitCode).toBe(1);
    expect(badYaml.errorLines).toEqual([2]);

    // Interactive JSON emits stdout + exit
    const events: string[] = [];
    const session = await manager.startInteractive(
      {
        runId: 'r-json-int',
        languageId: 'json',
        filename: 'data.json',
        code: '{"ok":1}',
        stdin: '',
        interactive: true,
      },
      (ev) => events.push(ev.type)
    );
    expect(events).toEqual(['stdout', 'exit']);
    await session.stop();

    // Unsupported native-only language without Tauri returns missingRuntime
    const missing = await manager.executeBatch({
      runId: 'r-go-missing',
      languageId: 'go',
      filename: 'main.go',
      code: 'package main',
      stdin: '',
      interactive: false,
    });
    expect(missing.exitCode).toBe(127);
    expect(missing.missingRuntime).toBe(true);
    expect(missing.backend).toBe('syntax-only');
  });
});

describe('Lazy-Loading Invariant (R2 / AC5)', () => {
  it('statically keeps pyodide, @live-codes/clang-wasm, sql.js, and quickjs-emscripten out of App, RunnerManager, and WasmWorkerRunner', () => {
    const startupFiles = [
      'src/App.tsx',
      'src/main.tsx',
      'src/runners/RunnerManager.ts',
      'src/runners/WasmWorkerRunner.ts',
      'src/runners/NativeTauriRunner.ts',
    ];

    const forbiddenStaticImports = [
      /from\s+['"]pyodide/,
      /from\s+['"]@live-codes\/clang-wasm/,
      /from\s+['"]sql\.js/,
      /from\s+['"]quickjs-emscripten/,
    ];

    for (const rel of startupFiles) {
      const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      for (const rx of forbiddenStaticImports) {
        expect(content, `${rel} must not statically import ${rx}`).not.toMatch(rx);
      }
    }

    // Also verify workers guard heavy loads inside on-demand functions (ensurePyodide / ensureToolchain / ensureSqlJs)
    const pyWorker = fs.readFileSync(
      path.join(REPO_ROOT, 'src/runners/workers/python.worker.ts'),
      'utf8'
    );
    expect(pyWorker).toContain('async function ensurePyodide');
    expect(pyWorker).not.toMatch(/^import\s+.*from\s+['"]pyodide/m);

    const sqlWorker = fs.readFileSync(
      path.join(REPO_ROOT, 'src/runners/workers/sql.worker.ts'),
      'utf8'
    );
    expect(sqlWorker).toContain('async function ensureSqlJs');
    expect(sqlWorker).not.toMatch(/^import\s+.*from\s+['"]sql\.js/m);
  });

  it('dynamically spawns zero Workers and zero WASM fetches at startup or capability probing', async () => {
    const workerConstructed: string[] = [];
    class SpyWorker {
      constructor(url: string | URL) {
        workerConstructed.push(String(url));
      }
      addEventListener() {}
      removeEventListener() {}
      postMessage() {}
      terminate() {}
    }
    globalThis.Worker = SpyWorker as unknown as typeof Worker;

    const fetchSpy = vi.fn(async () => new Response('', { status: 200 }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const manager = new RunnerManager(new NativeTauriRunner(), new WasmWorkerRunner());
    await manager.detectAllRuntimes();
    await manager.getCapability('python');
    await manager.getCapability('c');
    await manager.getCapability('cpp');
    await manager.getCapability('sql');

    expect(workerConstructed).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Only on the FIRST Python run does it lazily create python.worker
    const timedOut = await manager.executeBatch({
      runId: 'lazy-py-1',
      languageId: 'python',
      filename: 'main.py',
      code: 'print(1)',
      stdin: '',
      interactive: false,
      timeoutMs: 20,
    });
    expect(workerConstructed).toHaveLength(1);
    expect(workerConstructed[0]).toContain('python.worker');
    expect(timedOut.timedOut).toBe(true);
    await manager.dispose();
  });
});

describe('Bundled Sucrase + QuickJS WASM & sql.js Execution', () => {
  it('transpiles TypeScript with sucrase and executes it inside QuickJS WASM', async () => {
    const tsSource = `
      interface Item { name: string; score: number; }
      const items: Item[] = [{ name: 'Velora', score: 100 }];
      const total: number = items.reduce((a, b) => a + b.score, 0);
      total * 2;
    `;
    const transpiled = transform(tsSource, {
      transforms: ['typescript'],
      filePath: 'index.ts',
    }).code;

    const wasmPath = path.join(REPO_ROOT, 'public/wasm/quickjs/emscripten-module.wasm');
    const wasmBinary = fs.readFileSync(wasmPath);
    const variant = newVariant(RELEASE_SYNC, {
      wasmBinary: wasmBinary.buffer.slice(
        wasmBinary.byteOffset,
        wasmBinary.byteOffset + wasmBinary.byteLength
      ),
    });
    const QuickJS = await newQuickJSWASMModuleFromVariant(variant);
    const result = QuickJS.evalCode(transpiled);
    expect(result).toBe(200);
  });

  it('executes SQL queries in an isolated in-memory sql.js WASM database', async () => {
    const wasmPath = path.join(REPO_ROOT, 'public/wasm/sql/sql-wasm.wasm');
    const SQL = await initSqlJs({ locateFile: () => wasmPath });
    const db = new SQL.Database();
    try {
      db.run('CREATE TABLE lang (id INT, name TEXT);');
      db.run("INSERT INTO lang VALUES (1, 'C'), (2, 'Python'), (3, 'SQL');");
      const res = db.exec('SELECT name FROM lang WHERE id >= 2 ORDER BY id ASC;');
      expect(res).toHaveLength(1);
      expect(res[0].columns).toEqual(['name']);
      expect(res[0].values).toEqual([['Python'], ['SQL']]);
    } finally {
      db.close();
    }
  });
});
