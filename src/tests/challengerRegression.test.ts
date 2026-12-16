// @ts-ignore -- node builtins available in Vitest runner without @types/node
import { spawnSync } from 'node:child_process';
// @ts-ignore -- node builtins available in Vitest runner without @types/node
import fs from 'node:fs';
// @ts-ignore -- node builtins available in Vitest runner without @types/node
import os from 'node:os';
// @ts-ignore -- node builtins available in Vitest runner without @types/node
import path from 'node:path';
// @ts-ignore -- node builtins available in Vitest runner without @types/node
import zlib from 'node:zlib';
// @ts-ignore -- node builtins available in Vitest runner without @types/node
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-ignore -- sql.js ships JS/WASM without bundled .d.ts
import initSqlJs from 'sql.js';
import { transform } from 'sucrase';
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  RELEASE_SYNC,
} from 'quickjs-emscripten';
import {
  SAB_DATA_BYTES,
  SabStdinHost,
  SabStdinWorkerReader,
} from '../runners/stdinBridge';
import {
  PathTraversalError,
  sanitizeRelativePath,
} from '../storage/workspaceFs';
import {
  assistOffline,
  explainCodeOffline,
  spotCodeErrorsOffline,
} from '../ai/offlineCopilot';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const DIST_DIR = path.join(REPO_ROOT, 'dist');

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

describe('Gate 2 Challenger: Built dist/ Offline & APK Budget Audit', () => {
  it('contains zero remote script/font/CSS/WASM URLs in dist/index.html and entry bundle', () => {
    expect(fs.existsSync(DIST_DIR)).toBe(true);
    const indexHtml = fs.readFileSync(path.join(DIST_DIR, 'index.html'), 'utf8');
    expect(indexHtml).not.toMatch(/https?:\/\//i);

    const assetsDir = path.join(DIST_DIR, 'assets');
    const entryFiles = fs.readdirSync(assetsDir).filter((n: string) => /^index-.*\.js$/.test(n));
    expect(entryFiles.length).toBe(1);

    const entryJs = fs.readFileSync(path.join(assetsDir, entryFiles[0]), 'utf8');
    // Must not statically bundle or eagerly reference heavy WASM modules
    for (const forbidden of ['pyodide.mjs', 'clang-wasm', 'sql-wasm', 'loadPyodide']) {
      expect(entryJs).not.toContain(forbidden);
    }

    // Only intentional GitHub Releases updater/social/XML-ns/test-fixture URLs allowed
    const urls = entryJs.match(/https?:\/\/[^\s"'`)\\>]+/g) ?? [];
    for (const u of urls) {
      const allowed =
        u === 'https://api.github.com/repos/sriram-codezz/velora/releases/latest' ||
        u === 'https://github.com/sriram-codezz/velora/releases/latest' ||
        u.startsWith('https://github.com/sriram-codezz') ||
        u.startsWith('https://www.linkedin.com/in/sriram-kumar') ||
        u.startsWith('https://shree-codezz.vercel.app') ||
        u.startsWith('http://www.w3.org/') ||
        u.startsWith('http://foo.com');
      expect(allowed, `Unexpected URL in entry bundle: ${u}`).toBe(true);
    }
  });

  it('keeps Universal APK (dist/ + 3 Rust ABI .so libs) within the 60 MiB R6/CI budget', () => {
    const files = walkFiles(DIST_DIR);
    let deflatedBytes = 0;
    for (const f of files) {
      const buf = fs.readFileSync(f);
      deflatedBytes += zlib.deflateRawSync(buf, { level: 6 }).byteLength;
    }

    const cargoToml = fs.readFileSync(path.join(REPO_ROOT, 'src-tauri/Cargo.toml'), 'utf8');
    const hasSizeProfile =
      cargoToml.includes('[profile.release]') &&
      /strip\s*=/.test(cargoToml) &&
      /lto\s*=/.test(cargoToml);

    // Without [profile.release] (strip + lto + opt-level="z"), Android Rust cdylib .so is ~9 MiB/ABI compressed;
    // with size-optimized [profile.release], it drops to ~4.5 MiB/ABI compressed.
    const perAbiCompressedBytes = hasSizeProfile ? 4.5 * 1024 * 1024 : 9 * 1024 * 1024;
    const threeAbisCompressedBytes = 3 * perAbiCompressedBytes + 1 * 1024 * 1024;
    const estimatedUniversalApkBytes = deflatedBytes + threeAbisCompressedBytes;
    const ciMaxApkBytes = 60 * 1024 * 1024; // 62,914,560 bytes enforced in release.yml & build-android.mjs

    // Empirical finding: dist/ alone is ~35.56 MiB deflated (due to 27.68 MiB pre-gzipped clang-wasm),
    // pushing universal APK (~63.56 MiB without Cargo release size profile) past the 60 MiB CI threshold.
    expect(estimatedUniversalApkBytes).toBeLessThanOrEqual(ciMaxApkBytes);
  });
});

describe('Gate 2 Challenger: Packaging & NSIS Consistency', () => {
  it('defines NSIS Sections.nsh and declares SecDesktopShortcut before referencing ${SecDesktopShortcut}', () => {
    const nsi = fs.readFileSync(
      path.join(REPO_ROOT, 'packaging/windows/velora-installer.nsi'),
      'utf8'
    );
    const refIdx = nsi.indexOf('${SecDesktopShortcut}');
    const declIdx = nsi.indexOf('Section "Desktop Shortcut" SecDesktopShortcut');
    expect(refIdx).toBeGreaterThan(-1);
    expect(declIdx).toBeGreaterThan(-1);

    // Regression check: in NSIS, ${SecDesktopShortcut} is undefined if referenced in .onInit above Section decl
    expect(declIdx).toBeLessThan(refIdx);
    expect(nsi).toMatch(/!include\s+["']?Sections\.nsh["']?/i);
  });
});

describe('Gate 2 Challenger: SAB Ring Buffer, QuickJS, sql.js, and Python Worker Edge Cases', () => {
  it('streams multiple full 64 KiB cycles through SabStdinHost/SabStdinWorkerReader without corruption', () => {
    const host = new SabStdinHost(SAB_DATA_BYTES);
    const reader = new SabStdinWorkerReader(host.getBuffers());
    const line = 'Velora-SAB-Cycle-0123456789-🚀-日本語\n';
    const lineByteLength = new TextEncoder().encode(line).byteLength;
    const targetCycles = 4;
    const totalLines = Math.ceil((SAB_DATA_BYTES * targetCycles) / lineByteLength);

    let received = '';
    for (let i = 0; i < totalLines; i++) {
      const written = host.writeText(line);
      expect(written).toBe(lineByteLength);
      const readLine = reader.readLineBlocking(true);
      expect(readLine).toBe(line);
      received += readLine;
    }
    host.signalEof();
    expect(reader.readLineBlocking(true)).toBeNull();
    expect(received.length).toBe(line.length * totalLines);
  });

  it('handles adversarial QuickJS + Sucrase inputs under blocked eval/Function', async () => {
    const wasmPath = path.join(REPO_ROOT, 'dist/wasm/quickjs/emscripten-module.wasm');
    const wasmBytes = fs.readFileSync(wasmPath);
    const variant = newVariant(RELEASE_SYNC, {
      wasmBinary: wasmBytes.buffer.slice(
        wasmBytes.byteOffset,
        wasmBytes.byteOffset + wasmBytes.byteLength
      ),
    });
    const QuickJS = await newQuickJSWASMModuleFromVariant(variant);

    // Unicode + empty + division by zero + syntax error
    expect(QuickJS.evalCode('')).toBeUndefined();
    expect(QuickJS.evalCode('"Velora 🚀 日本語 café"')).toBe('Velora 🚀 日本語 café');
    expect(QuickJS.evalCode('1 / 0')).toBe(Infinity);
    expect(() => QuickJS.evalCode('1n / 0n')).toThrow();
    expect(() => QuickJS.evalCode('const x = {')).toThrow();

    // Sucrase TS + export transform
    const tsOut = transform('export const v: number = 21 * 2; v;', {
      transforms: ['typescript', 'imports'],
      filePath: 'test.ts',
    }).code;
    const rt = QuickJS.newRuntime();
    const ctx = rt.newContext();
    const exportsObj = ctx.newObject();
    ctx.setProp(ctx.global, 'exports', exportsObj);
    exportsObj.dispose();
    const res = ctx.evalCode(tsOut, 'test.ts');
    expect(res.error).toBeUndefined();
    if (!res.error) {
      expect(ctx.dump(res.value)).toBe(42);
      res.value.dispose();
    }
    ctx.dispose();
    rt.dispose();
  });

  it('isolates adversarial SQL (DROP TABLE, comment-only, 1/0, Unicode) in sql.js', async () => {
    const wasmPath = path.join(REPO_ROOT, 'dist/wasm/sql/sql-wasm.wasm');
    const SQL = await initSqlJs({ locateFile: () => wasmPath });
    const db = new SQL.Database();
    try {
      expect(db.exec('-- comment only')).toEqual([]);
      expect(db.exec('SELECT 1/0;')[0].values).toEqual([[null]]);
      db.exec("CREATE TABLE u(s TEXT); INSERT INTO u VALUES ('🚀日本語');");
      expect(db.exec('SELECT s FROM u;')[0].values).toEqual([['🚀日本語']]);
      db.exec('DROP TABLE IF EXISTS workspaces; DROP TABLE IF EXISTS settings;');
      expect(() => db.exec('SELECT * FORM u;')).toThrow();
    } finally {
      db.close();
    }
  });

  it('python.worker.ts checks pendingAwait even if user Python catches EOFError around input()', () => {
    const pyWorkerSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/runners/workers/python.worker.ts'),
      'utf8'
    );
    // Extract the post-runPythonAsync block (between finally { ... } and post({ type: 'exit' ... }))
    const afterFinallyIdx = pyWorkerSrc.indexOf('globals.destroy();');
    const exitPostIdx = pyWorkerSrc.indexOf("type: 'exit'", afterFinallyIdx);
    const postRunSegment = pyWorkerSrc.slice(afterFinallyIdx, exitPostIdx);

    // Regression check: if Python catches EOFError from Emscripten's stdin throw,
    // runPythonAsync resolves instead of throwing; worker must still check pendingAwait before posting exit!
    expect(postRunSegment).toContain('pendingAwait');
  });
});

describe('Gate 2 Challenger: WorkspaceFs Traversal & OfflineCopilot Adversarial Probes', () => {
  it('handles adversarial path traversal inputs in sanitizeRelativePath', () => {
    const mustReject = [
      '',
      '   ',
      '/',
      '\\',
      'a\\..\\b',
      'src\\file.c',
      '../secret',
      'a/../../b',
      'a/./b',
      'bad\0file.c',
      'C:\\Windows\\win.ini',
    ];
    for (const bad of mustReject) {
      expect(() => sanitizeRelativePath(bad), `Should reject ${JSON.stringify(bad)}`).toThrow(
        PathTraversalError
      );
    }

    // URL-encoded dots are literal directory characters (never URL-decoded by WorkspaceFs)
    expect(sanitizeRelativePath('%2e%2e/main.c')).toBe('%2e%2e/main.c');
    // 300-char path and symlink-like literal names
    const longPath = `${'dir/'.repeat(60)}main.c`;
    expect(longPath.length).toBeGreaterThan(240);
    expect(sanitizeRelativePath(longPath)).toBe(longPath);
    expect(sanitizeRelativePath('link->target.txt')).toBe('link->target.txt');
  });

  it('handles empty, 5000-line, unclosed-string, and multi-error inputs in offlineCopilot within budget', async () => {
    // 1. Empty file
    const emptyScan = await spotCodeErrorsOffline({
      language: 'c',
      code: '',
      nativeIssues: [],
    });
    expect(emptyScan.issues).toEqual([]);
    const emptyExplain = explainCodeOffline({ language: 'c', code: '', filename: 'empty.c' });
    expect(emptyExplain.replyMarkdown).toContain('0 non-empty lines');

    // 2. 5000-line file performance (< 1000ms)
    const hugeCode = Array.from({ length: 5000 }, (_, i) => `int v_${i} = ${i};`).join('\n');
    const t0 = performance.now();
    const hugeRes = await assistOffline({
      mode: 'assist',
      language: 'c',
      code: hugeCode,
      filename: 'huge.c',
      nativeIssues: [],
    });
    const elapsedMs = performance.now() - t0;
    expect(hugeRes.provider).toBe('offline-copilot-v1');
    expect(elapsedMs).toBeLessThan(1000);

    // 3. Unclosed block comment + unclosed brace + multi-error C
    const malformedC = [
      '#include <stdio.h>',
      'int main() {',
      '  int x = 0;',
      '  if (x = 1) {',
      '    scanf("%d", x);',
      '  /* unclosed block comment',
    ].join('\n');
    const cScan = await spotCodeErrorsOffline({
      language: 'c',
      code: malformedC,
      nativeIssues: [],
    });
    expect(cScan.issues.some((i) => i.id.startsWith('c-if-assign'))).toBe(true);
    expect(cScan.issues.some((i) => i.id.startsWith('c-scanf-amp'))).toBe(true);
    expect(cScan.issues.some((i) => i.id.startsWith('brace-unclosed'))).toBe(true);

    // 4. Multi-error Python
    const malformedPy = [
      'def add_item(x=[]):',
      '\tx.append(1)',
      'try:',
      '    if 1 is 1:',
      '        pass',
      'except:',
      '    pass',
    ].join('\n');
    const pyScan = await spotCodeErrorsOffline({
      language: 'python',
      code: malformedPy,
      nativeIssues: [],
    });
    expect(pyScan.issues.some((i) => i.id.startsWith('py-mut-default'))).toBe(true);
    expect(pyScan.issues.some((i) => i.id.startsWith('py-tabs'))).toBe(true);
    expect(pyScan.issues.some((i) => i.id.startsWith('py-is-literal'))).toBe(true);
    expect(pyScan.issues.some((i) => i.id.startsWith('py-bare-except'))).toBe(true);

    // 5. Multi-error SQL
    const badSql = 'SELECT * FROM users;\nDELETE FROM users;\nUPDATE users SET a = 1;';
    const sqlScan = await spotCodeErrorsOffline({
      language: 'sql',
      code: badSql,
      nativeIssues: [],
    });
    expect(sqlScan.issues.some((i) => i.id.startsWith('sql-select-star'))).toBe(true);
    expect(sqlScan.issues.some((i) => i.id.startsWith('sql-no-where'))).toBe(true);
  });

  it('does not flag division-by-zero false positives inside string literals', async () => {
    const safePrint = await spotCodeErrorsOffline({
      language: 'c',
      code: '#include <stdio.h>\nint main(void) {\n  printf("ratio 1 / 0 example\\n");\n  return 0;\n}',
      nativeIssues: [],
    });
    expect(safePrint.issues.some((i) => i.id.startsWith('div-zero'))).toBe(false);
  });

  it('loads dist/wasm/sql/sql-wasm.mjs in strict ES module mode without ReferenceError (sql.worker runtime)', () => {
    const sqlMjsUrl = pathToFileURL(path.join(DIST_DIR, 'wasm/sql/sql-wasm.mjs')).href;
    const sqlWasmPath = path.join(DIST_DIR, 'wasm/sql/sql-wasm.wasm');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'velora-sql-esm-'));
    const probeScript = path.join(tmpDir, 'probe.mjs');
    try {
      fs.writeFileSync(
        probeScript,
        [
          "import fs from 'node:fs';",
          `import initSqlJs from ${JSON.stringify(sqlMjsUrl)};`,
          `const wasmBinary = fs.readFileSync(${JSON.stringify(sqlWasmPath)});`,
          'const SQL = await initSqlJs({ wasmBinary });',
          'const db = new SQL.Database();',
          "db.exec(\"CREATE TABLE t(s TEXT); INSERT INTO t VALUES ('ok');\");",
          "const res = db.exec('SELECT s FROM t;');",
          'db.close();',
          'console.log(JSON.stringify(res[0].values));',
        ].join('\n'),
        'utf8'
      );
      // @ts-ignore -- process available in Vitest Node runner without @types/node
      const res = spawnSync(process.execPath, [probeScript], { encoding: 'utf8' });
      expect(res.status, res.stderr || res.stdout).toBe(0);
      expect(res.stdout.trim()).toBe('[["ok"]]');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
