import express from 'express';
import cors from 'cors';
import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { assistWithCode } from './ai.js';
import {
  executeInVercelSandbox,
  getSandboxByName,
  getSandboxRuntimes,
  isSandboxEnabled,
  startSandboxInteractiveSession,
  warmUpSandbox,
} from './sandbox.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3001);
const SERVE_DIST = process.argv.includes('--serve-dist');

app.use(cors());
app.use(express.json({ limit: '2mb' }));

const EXEC_TIMEOUT_MS = 8000;
const INTERACTIVE_TIMEOUT_MS = 60000;
const MAX_OUTPUT_BYTES = 256 * 1024;
const BIN_CACHE_ROOT = path.join(tmpdir(), 'c-studio-bin-cache');
const PTY_RUNNER_PATH = path.join(tmpdir(), 'c-studio-pty-runner.py');
const MAX_BIN_CACHE_ENTRIES = 24;
const binCacheMap = new Map(); // hash -> { dir, cmd, args, compileTimeMs, compileWarnings }
const interactiveSessions = new Map();
const sandboxSessionMeta = new Map();

const PTY_RUNNER_PY = `import os, pty, select, signal, subprocess, sys, termios

cmd = sys.argv[1:]
master, slave = pty.openpty()
attrs = termios.tcgetattr(slave)
attrs[3] = attrs[3] & ~termios.ECHO
termios.tcsetattr(slave, termios.TCSANOW, attrs)

proc = subprocess.Popen(cmd, stdin=slave, stdout=slave, stderr=slave, close_fds=True)
os.close(slave)

def handle_sig(*_):
    try:
        proc.kill()
    except Exception:
        pass
signal.signal(signal.SIGTERM, handle_sig)

stdin_fd = sys.stdin.fileno()
stdin_open = True
while True:
    watch = [master] + ([stdin_fd] if stdin_open else [])
    r, _, _ = select.select(watch, [], [], 0.05)
    if master in r:
        try:
            data = os.read(master, 4096)
            if not data:
                break
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()
        except OSError:
            break
    if stdin_open and stdin_fd in r:
        try:
            inp = os.read(stdin_fd, 4096)
            if inp:
                os.write(master, inp)
            else:
                os.write(master, b"\\x04")
                stdin_open = False
        except OSError:
            stdin_open = False
    if proc.poll() is not None:
        while True:
            r2, _, _ = select.select([master], [], [], 0.02)
            if master not in r2:
                break
            try:
                data = os.read(master, 4096)
                if not data:
                    break
                sys.stdout.buffer.write(data)
                sys.stdout.buffer.flush()
            except OSError:
                break
        break

os.close(master)
sys.exit(proc.wait())
`;

const C_STDIO_UNBUF_SHIM = `#include <stdio.h>

__attribute__((constructor))
static void _velora_unbuffer_stdio(void) {
  setvbuf(stdout, NULL, _IONBF, 0);
  setvbuf(stderr, NULL, _IONBF, 0);
}
`;

function getCodeHash(lang, code) {
  return createHash('sha256').update(`v2-unbuf:${lang}:${code}`).digest('hex').slice(0, 24);
}

async function getCachedBinary(hash) {
  const entry = binCacheMap.get(hash);
  if (!entry) return null;
  if (!existsSync(entry.dir)) {
    binCacheMap.delete(hash);
    return null;
  }
  // Refresh LRU order
  binCacheMap.delete(hash);
  binCacheMap.set(hash, entry);
  return entry;
}

async function setCachedBinary(hash, entry) {
  binCacheMap.set(hash, entry);
  if (binCacheMap.size > MAX_BIN_CACHE_ENTRIES) {
    const oldestKey = binCacheMap.keys().next().value;
    const oldest = binCacheMap.get(oldestKey);
    binCacheMap.delete(oldestKey);
    if (oldest?.dir) {
      await rm(oldest.dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

function checkBinary(bin, args = ['--version']) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: 2500 }, (err, stdout, stderr) => {
      if (err && err.code === 'ENOENT') {
        resolve({ available: false });
        return;
      }
      const line = String(stdout || stderr || '').split('\n')[0]?.trim() || 'available';
      resolve({ available: true, version: line.slice(0, 80) });
    });
  });
}

let cachedRuntimes = null;

function captureHeaderOidc(req) {
  const headerOidc = typeof req?.headers?.['x-vercel-oidc-token'] === 'string'
    ? req.headers['x-vercel-oidc-token'].trim()
    : '';
  if (headerOidc && !process.env.VERCEL_OIDC_TOKEN) {
    process.env.VERCEL_OIDC_TOKEN = headerOidc;
  }
}

function codeNeedsInteractivePty(lang, code) {
  if (!code) return false;
  switch (lang) {
    case 'c':
    case 'cpp':
      return /\b(scanf|vscanf|fscanf\s*\(\s*stdin|gets|fgets\s*\([^)]*stdin|getchar|getc\s*\(\s*stdin|fgetc\s*\(\s*stdin|getline|cin\s*>>|cin\.|getch|getche)\b/.test(code);
    case 'python':
      return /\b(input\s*\(|sys\.stdin)\b/.test(code);
    case 'javascript':
    case 'typescript':
      return /\b(readline|process\.stdin|prompt\s*\()\b/.test(code);
    case 'java':
      return /\b(Scanner|BufferedReader|Console|System\.in)\b/.test(code);
    case 'go':
      return /\b(fmt\.Scan|bufio\.New|os\.Stdin)\b/.test(code);
    case 'rust':
      return /\b(io::stdin|stdin\s*\(\))\b/.test(code);
    case 'csharp':
      return /\b(Console\.Read|Console\.In)\b/.test(code);
    case 'kotlin':
    case 'scala':
    case 'swift':
    case 'dart':
      return /\b(readLine|readln|StdIn|stdin\.readLine)\b/.test(code);
    case 'php':
      return /\b(readline|fgets\s*\(\s*STDIN|STDIN)\b/.test(code);
    case 'ruby':
      return /\b(gets|STDIN|readline)\b/.test(code);
    case 'lua':
      return /\b(io\.read|io\.stdin)\b/.test(code);
    case 'perl':
      return /(<STDIN>|<>|\breadline\b)/.test(code);
    case 'haskell':
      return /\b(getLine|getContents|interact)\b/.test(code);
    case 'r':
      return /\b(readline|readLines\s*\(\s*file\s*\(\s*["']stdin["'])\b/.test(code);
    case 'bash':
      return /(^|\s|;|&)read(\s|$)/m.test(code);
    default:
      return false;
  }
}

async function detectRuntimes() {
  if (cachedRuntimes) return cachedRuntimes;

  // On Vercel serverless, skip spawning 19 missing binaries and build capability map in 0ms
  if (process.env.VERCEL && isSandboxEnabled()) {
    const map = {
      ...getSandboxRuntimes(),
      javascript: { available: true, version: process.version },
      typescript: { available: true, version: `esbuild + ${process.version}` },
      html: { available: true, version: 'Built-in Live Browser' },
      css: { available: true, version: 'Built-in Live Browser' },
      markdown: { available: true, version: 'Built-in Preview' },
      svg: { available: true, version: 'Built-in Preview' },
      json: { available: true, version: 'Validator & Formatter' },
      yaml: { available: true, version: 'Syntax & Validator' },
      xml: { available: true, version: 'Built-in Preview' },
    };
    cachedRuntimes = map;
    return map;
  }

  const checks = {
    c: checkBinary('gcc', ['--version']),
    cpp: checkBinary('g++', ['--version']),
    python: checkBinary('python3', ['--version']),
    javascript: checkBinary('node', ['--version']),
    java: checkBinary('javac', ['-version']),
    bash: checkBinary('bash', ['--version']),
    go: checkBinary('go', ['version']),
    rust: checkBinary('rustc', ['--version']),
    php: checkBinary('php', ['--version']),
    ruby: checkBinary('ruby', ['--version']),
    perl: checkBinary('perl', ['--version']),
    lua: checkBinary('lua', ['-v']),
    r: checkBinary('Rscript', ['--version']),
    csharp: checkBinary('dotnet', ['--version']),
    kotlin: checkBinary('kotlinc', ['-version']),
    swift: checkBinary('swift', ['--version']),
    dart: checkBinary('dart', ['--version']),
    haskell: checkBinary('ghc', ['--version']),
    scala: checkBinary('scalac', ['-version']),
  };

  const entries = await Promise.all(
    Object.entries(checks).map(async ([k, p]) => [k, await p])
  );
  const map = Object.fromEntries(entries);
  map.typescript = { available: map.javascript.available, version: `esbuild + ${map.javascript.version || 'node'}` };
  map.sql = { available: map.python.available, version: 'SQLite3 (in-memory)' };
  map.html = { available: true, version: 'Built-in Live Browser' };
  map.css = { available: true, version: 'Built-in Live Browser' };
  map.markdown = { available: true, version: 'Built-in Preview' };
  map.svg = { available: true, version: 'Built-in Preview' };
  map.json = { available: true, version: 'Validator & Formatter' };
  map.yaml = { available: true, version: 'Syntax & Validator' };
  map.xml = { available: true, version: 'Built-in Preview' };

  if (isSandboxEnabled()) {
    const sandboxRuntimes = getSandboxRuntimes();
    for (const [k, info] of Object.entries(sandboxRuntimes)) {
      if (!map[k]?.available) {
        map[k] = info;
      }
    }
  }

  cachedRuntimes = map;
  return map;
}

function runProcess(cmd, args, { cwd, stdin = '', timeoutMs = EXEC_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    const start = performance.now();
    const child = spawn(cmd, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';
    let truncated = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_OUTPUT_BYTES) {
        stdout += chunk.toString('utf8');
        if (stdout.length >= MAX_OUTPUT_BYTES) {
          stdout = stdout.slice(0, MAX_OUTPUT_BYTES) + '\n... [output truncated at 256 KB]';
          truncated = true;
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_OUTPUT_BYTES) {
        stderr += chunk.toString('utf8');
        if (stderr.length >= MAX_OUTPUT_BYTES) {
          stderr = stderr.slice(0, MAX_OUTPUT_BYTES) + '\n... [stderr truncated]';
        }
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        stdout,
        stderr: stderr || err.message,
        exitCode: 127,
        durationMs: Math.round(performance.now() - start),
        timedOut: false,
        truncated,
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        stdout,
        stderr: timedOut ? `${stderr}\nExecution timed out after ${timeoutMs / 1000}s.`.trim() : stderr,
        exitCode: timedOut ? 124 : (code ?? 1),
        durationMs: Math.round(performance.now() - start),
        timedOut,
        truncated,
      });
    });

    if (stdin) {
      child.stdin.write(stdin);
    }
    child.stdin.end();
  });
}

function extractJavaClassName(code) {
  const pubMatch = code.match(/public\s+class\s+([A-Za-z_][A-Za-z0-9_]*)/);
  if (pubMatch) return pubMatch[1];
  const anyMatch = code.match(/class\s+([A-Za-z_][A-Za-z0-9_]*)/);
  return anyMatch ? anyMatch[1] : 'Main';
}

function parseErrorLines(stderr, filename) {
  const lines = [];
  if (!stderr) return lines;
  const regexes = [
    new RegExp(`${filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(\\d+)(?::(\\d+))?`, 'g'),
    /line\s+(\d+)/gi,
    /:(\d+):(\d+):/g,
  ];
  for (const rx of regexes) {
    let m;
    while ((m = rx.exec(stderr)) !== null) {
      const lineNum = Number(m[1]);
      if (Number.isFinite(lineNum) && lineNum > 0 && !lines.includes(lineNum)) {
        lines.push(lineNum);
      }
    }
    if (lines.length > 0) break;
  }
  return lines;
}

const SQL_RUNNER_PY = `
import sqlite3, sys, json

sql = open(sys.argv[1], 'r', encoding='utf-8').read()
conn = sqlite3.connect(':memory:')
cur = conn.cursor()

statements = []
buf = []
for line in sql.splitlines():
    buf.append(line)
    joined = '\\n'.join(buf)
    if sqlite3.complete_statement(joined):
        stmt = joined.strip()
        if stmt:
            statements.append(stmt)
        buf = []
leftover = '\\n'.join(buf).strip()
if leftover:
    statements.append(leftover)

for idx, stmt in enumerate(statements, 1):
    try:
        cur.execute(stmt)
        if cur.description:
            headers = [d[0] for d in cur.description]
            rows = cur.fetchall()
            widths = [max([len(str(h))] + [len(str(r[i])) for r in rows]) for i, h in enumerate(headers)]
            sep = '+-' + '-+-'.join('-' * w for w in widths) + '-+'
            hdr = '| ' + ' | '.join(str(h).ljust(widths[i]) for i, h in enumerate(headers)) + ' |'
            print(sep)
            print(hdr)
            print(sep)
            for r in rows:
                print('| ' + ' | '.join(str(r[i]).ljust(widths[i]) for i in range(len(headers))) + ' |')
            print(sep)
            print(f"({len(rows)} row{'s' if len(rows) != 1 else ''})\\n")
        else:
            conn.commit()
            if cur.rowcount >= 0:
                print(f"OK ({cur.rowcount} row{'s' if cur.rowcount != 1 else ''} affected)")
    except Exception as e:
        print(f"SQL Error (statement {idx}): {e}", file=sys.stderr)
        sys.exit(1)
`;

app.get('/api/health', async (_req, res) => {
  const runtimes = await detectRuntimes();
  res.json({ ok: true, runtimes });
});

app.get('/api/runtimes', async (_req, res) => {
  const runtimes = await detectRuntimes();
  res.json({ runtimes });
});

app.post('/api/warmup', async (req, res) => {
  if (!isSandboxEnabled()) {
    return res.json({ ok: true, mode: 'local', warmupMs: 0 });
  }
  const startedAt = performance.now();
  captureHeaderOidc(req);
  try {
    const sandboxName = await warmUpSandbox();
    return res.json({
      ok: true,
      sandboxName,
      warmupMs: Math.round(performance.now() - startedAt),
    });
  } catch (err) {
    return res.json({
      ok: false,
      warmupMs: Math.round(performance.now() - startedAt),
      error: err instanceof Error ? err.message : 'Warmup deferred',
    });
  }
});

app.get('/api/ai/status', (req, res) => {
  const headerOidc = typeof req.headers['x-vercel-oidc-token'] === 'string'
    ? req.headers['x-vercel-oidc-token'].trim()
    : '';
  res.json({
    ok: true,
    localEngine: true,
    geminiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    vercelAiGatewayConfigured: Boolean(
      (process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || headerOidc).trim()
    ),
  });
});

app.post('/api/ai/assist', async (req, res) => {
  try {
    const body = req.body || {};
    const headerOidc = typeof req.headers['x-vercel-oidc-token'] === 'string'
      ? req.headers['x-vercel-oidc-token'].trim()
      : '';
    const result = await assistWithCode({
      mode: body.mode || 'assist',
      prompt: typeof body.prompt === 'string' ? body.prompt : '',
      language: typeof body.language === 'string' ? body.language : 'javascript',
      code: typeof body.code === 'string' ? body.code : '',
      selectedCode: typeof body.selectedCode === 'string' ? body.selectedCode : '',
      lastStderr: typeof body.lastStderr === 'string' ? body.lastStderr : '',
      filename: typeof body.filename === 'string' ? body.filename : 'main',
      history: Array.isArray(body.history) ? body.history : [],
      apiKey: typeof body.apiKey === 'string' ? body.apiKey : '',
      oidcToken: headerOidc || process.env.VERCEL_OIDC_TOKEN || '',
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      replyMarkdown: `AI analysis error: ${err instanceof Error ? err.message : 'Unknown error'}`,
      issues: [],
      provider: 'nexcode-local',
    });
  }
});

async function prepareExecution(lang, code) {
  let workDir = null;
  const ensureWorkDir = async () => {
    if (!workDir) {
      workDir = await mkdtemp(path.join(tmpdir(), 'c-studio-run-'));
    }
    return workDir;
  };

  let compileTimeMs = 0;
  let compileWarnings = '';
  let sourceName = 'main.txt';

  if (lang === 'c' || lang === 'cpp' || lang === 'java') {
    const className = lang === 'java' ? extractJavaClassName(code) : null;
    sourceName = lang === 'c' ? 'main.c' : lang === 'cpp' ? 'main.cpp' : `${className}.java`;
    const hash = getCodeHash(lang, code);
    let cached = await getCachedBinary(hash);
    if (!cached) {
      const cacheDir = path.join(BIN_CACHE_ROOT, hash);
      await mkdir(cacheDir, { recursive: true });
      await writeFile(path.join(cacheDir, sourceName), code, 'utf8');
      if (lang === 'c' || lang === 'cpp') {
        const shimName = lang === 'c' ? '_velora_stdio_unbuf.c' : '_velora_stdio_unbuf.cpp';
        await writeFile(path.join(cacheDir, shimName), C_STDIO_UNBUF_SHIM, 'utf8');
      }
      const compileRes =
        lang === 'c'
          ? await runProcess('gcc', ['-O0', '-Wall', sourceName, '_velora_stdio_unbuf.c', '-o', 'main', '-lm'], { cwd: cacheDir })
          : lang === 'cpp'
          ? await runProcess('g++', ['-std=c++17', '-O0', '-Wall', sourceName, '_velora_stdio_unbuf.cpp', '-o', 'main'], { cwd: cacheDir })
          : await runProcess('javac', [sourceName], { cwd: cacheDir });

      if (compileRes.exitCode !== 0) {
        await rm(cacheDir, { recursive: true, force: true }).catch(() => {});
        return {
          compileError: {
            stdout: compileRes.stdout,
            stderr: compileRes.stderr,
            exitCode: compileRes.exitCode,
            durationMs: compileRes.durationMs,
            compileError: true,
            errorLines: parseErrorLines(compileRes.stderr, sourceName),
          },
        };
      }
      cached = {
        dir: cacheDir,
        cmd: lang === 'java' ? 'java' : './main',
        args: lang === 'java' ? ['-cp', '.', className] : [],
        compileTimeMs: compileRes.durationMs,
        compileWarnings: compileRes.stderr || '',
      };
      await setCachedBinary(hash, cached);
      compileTimeMs = compileRes.durationMs;
      compileWarnings = cached.compileWarnings;
    } else {
      compileWarnings = cached.compileWarnings;
    }
    return {
      cmd: cached.cmd,
      args: cached.args,
      cwd: cached.dir,
      sourceName,
      compileTimeMs,
      compileWarnings,
      cleanupWorkDir: null,
    };
  }

  const wd = await ensureWorkDir();
  if (lang === 'python') {
    sourceName = 'main.py';
    await writeFile(path.join(wd, sourceName), code, 'utf8');
    return { cmd: 'python3', args: ['-u', sourceName], cwd: wd, sourceName, compileTimeMs, compileWarnings, cleanupWorkDir: wd };
  }
  if (lang === 'javascript') {
    sourceName = 'main.mjs';
    await writeFile(path.join(wd, sourceName), code, 'utf8');
    return { cmd: process.execPath, args: [sourceName], cwd: wd, sourceName, compileTimeMs, compileWarnings, cleanupWorkDir: wd };
  }
  if (lang === 'typescript') {
    sourceName = 'main.ts';
    const transformed = await esbuild.transform(code, { loader: 'ts', format: 'esm', target: 'node20' });
    await writeFile(path.join(wd, 'main.mjs'), transformed.code, 'utf8');
    return { cmd: process.execPath, args: ['main.mjs'], cwd: wd, sourceName, compileTimeMs, compileWarnings, cleanupWorkDir: wd };
  }
  if (lang === 'bash') {
    sourceName = 'script.sh';
    await writeFile(path.join(wd, sourceName), code, 'utf8');
    return { cmd: 'bash', args: [sourceName], cwd: wd, sourceName, compileTimeMs, compileWarnings, cleanupWorkDir: wd };
  }
  if (lang === 'sql') {
    sourceName = 'query.sql';
    await writeFile(path.join(wd, sourceName), code, 'utf8');
    await writeFile(path.join(wd, 'runner.py'), SQL_RUNNER_PY, 'utf8');
    return { cmd: 'python3', args: ['runner.py', sourceName], cwd: wd, sourceName, compileTimeMs, compileWarnings, cleanupWorkDir: wd };
  }
  if (lang === 'go') {
    sourceName = 'main.go';
    await writeFile(path.join(wd, sourceName), code, 'utf8');
    return { cmd: 'go', args: ['run', sourceName], cwd: wd, sourceName, compileTimeMs, compileWarnings, cleanupWorkDir: wd };
  }
  if (lang === 'rust') {
    sourceName = 'main.rs';
    await writeFile(path.join(wd, sourceName), code, 'utf8');
    const compileRes = await runProcess('rustc', [sourceName, '-o', 'main'], { cwd: wd });
    if (compileRes.exitCode !== 0) {
      await rm(wd, { recursive: true, force: true }).catch(() => {});
      return {
        compileError: {
          stdout: compileRes.stdout,
          stderr: compileRes.stderr,
          exitCode: compileRes.exitCode,
          durationMs: compileRes.durationMs,
          compileError: true,
          errorLines: parseErrorLines(compileRes.stderr, sourceName),
        },
      };
    }
    return { cmd: './main', args: [], cwd: wd, sourceName, compileTimeMs: compileRes.durationMs, compileWarnings: compileRes.stderr || '', cleanupWorkDir: wd };
  }
  const interpMap = {
    php: ['php', 'main.php'],
    ruby: ['ruby', 'main.rb'],
    perl: ['perl', 'main.pl'],
    lua: ['lua', 'main.lua'],
    r: ['Rscript', 'main.R'],
    dart: ['dart', 'run', 'main.dart'],
    swift: ['swift', 'main.swift'],
  };
  if (interpMap[lang]) {
    const [bin, ...prefixArgs] = interpMap[lang];
    sourceName = prefixArgs[prefixArgs.length - 1];
    await writeFile(path.join(wd, sourceName), code, 'utf8');
    return { cmd: bin, args: prefixArgs, cwd: wd, sourceName, compileTimeMs, compileWarnings, cleanupWorkDir: wd };
  }

  await rm(wd, { recursive: true, force: true }).catch(() => {});
  return { unsupported: true };
}

app.post('/api/sessions', async (req, res) => {
  const { language, code = '', stdin = '', forceInteractive = false } = req.body || {};
  if (!language || typeof code !== 'string') {
    return res.status(400).json({ error: 'language and code are required.' });
  }

  const runtimes = await detectRuntimes();
  const lang = String(language).toLowerCase();

  if (lang === 'json') {
    try {
      const parsed = JSON.parse(code);
      return res.json({
        immediate: {
          stdout: JSON.stringify(parsed, null, 2),
          stderr: '',
          exitCode: 0,
          durationMs: 1,
        },
      });
    } catch (e) {
      return res.json({
        immediate: {
          stdout: '',
          stderr: `Invalid JSON: ${e.message}`,
          exitCode: 1,
          durationMs: 1,
        },
      });
    }
  }

  if (!runtimes[lang]?.available) {
    return res.json({
      immediate: {
        stdout: '',
        stderr: `Local runtime for "${language}" is not installed on this machine.\nInstalled runtimes include: ${Object.entries(runtimes)
          .filter(([, v]) => v.available)
          .map(([k]) => k)
          .join(', ')}.`,
        exitCode: 127,
        durationMs: 0,
        missingRuntime: true,
      },
    });
  }

  const interactiveNeeded = Boolean(forceInteractive) || codeNeedsInteractivePty(lang, code);

  try {
    if (process.env.VERCEL) {
      captureHeaderOidc(req);

      // Instant fast-path for non-interactive JS/TS right inside the serverless function (~15ms)
      if ((lang === 'javascript' || lang === 'typescript') && !interactiveNeeded) {
        const prep = await prepareExecution(lang, code);
        if (prep.compileError) return res.json({ immediate: prep.compileError });
        const execResult = await runProcess(prep.cmd, prep.args, { cwd: prep.cwd, stdin });
        if (prep.cleanupWorkDir) {
          await rm(prep.cleanupWorkDir, { recursive: true, force: true }).catch(() => {});
        }
        return res.json({
          immediate: {
            ...execResult,
            compileTimeMs: prep.compileTimeMs ?? 0,
            compileWarnings: prep.compileWarnings || '',
            errorLines: parseErrorLines(execResult.stderr, prep.sourceName),
          },
        });
      }

      // Single-roundtrip Cloud Sandbox fast-path for non-interactive code (C/C++/Python/Java/Go/Rust/etc.)
      if (!interactiveNeeded && getSandboxRuntimes()[lang]) {
        const sbResult = await executeInVercelSandbox({
          language: lang,
          code,
          stdin,
          extractJavaClassName,
          parseErrorLines,
        });
        return res.json({ immediate: sbResult });
      }

      // True Programiz-style interactive PTY session inside warm Velora Cloud Sandbox
      const sbxSession = await startSandboxInteractiveSession({
        language: lang,
        code,
        extractJavaClassName,
        parseErrorLines,
      });

      if (sbxSession.immediate) {
        return res.json({ immediate: sbxSession.immediate });
      }

      sandboxSessionMeta.set(sbxSession.sessionId, {
        sourceName: sbxSession.sourceName,
        compileWarnings: sbxSession.compileWarnings,
        startTime: performance.now(),
      });
      setTimeout(() => sandboxSessionMeta.delete(sbxSession.sessionId), 120_000);

      return res.json({ sessionId: sbxSession.sessionId });
    }

    const prep = await prepareExecution(lang, code);
    if (prep.compileError) {
      return res.json({ immediate: prep.compileError });
    }
    if (prep.unsupported) {
      return res.json({
        immediate: {
          stdout: '',
          stderr: `Execution for "${language}" uses the Built-in Browser or requires a local compiler.`,
          exitCode: 0,
          durationMs: 0,
        },
      });
    }

    if (process.env.VERCEL) {
      const execResult = await runProcess(prep.cmd, prep.args, { cwd: prep.cwd, stdin });
      if (prep.cleanupWorkDir) {
        await rm(prep.cleanupWorkDir, { recursive: true, force: true }).catch(() => {});
      }
      return res.json({
        immediate: {
          ...execResult,
          compileTimeMs: prep.compileTimeMs ?? 0,
          compileWarnings: prep.compileWarnings || '',
          errorLines: parseErrorLines(execResult.stderr, prep.sourceName),
        },
      });
    }

    if (!existsSync(PTY_RUNNER_PATH)) {
      await writeFile(PTY_RUNNER_PATH, PTY_RUNNER_PY, 'utf8');
    }

    const sessionId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const startTime = performance.now();
    const child = spawn('python3', ['-u', PTY_RUNNER_PATH, prep.cmd, ...prep.args], {
      cwd: prep.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const session = {
      id: sessionId,
      proc: child,
      sourceName: prep.sourceName,
      cleanupWorkDir: prep.cleanupWorkDir,
      compileTimeMs: prep.compileTimeMs,
      compileWarnings: prep.compileWarnings,
      events: [],
      clients: new Set(),
      exited: false,
      exitCode: 0,
      stopped: false,
      timedOut: false,
      totalOutput: '',
      startTime,
      timer: null,
    };

    const emit = (payload) => {
      session.events.push(payload);
      const encoded = `data: ${JSON.stringify(payload)}\n\n`;
      for (const client of session.clients) {
        client.write(encoded);
      }
    };

    if (prep.compileWarnings) {
      emit({ type: 'data', text: prep.compileWarnings + '\n' });
    }

    session.timer = setTimeout(() => {
      if (!session.exited) {
        session.timedOut = true;
        child.kill('SIGTERM');
      }
    }, INTERACTIVE_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8').replace(/\r\n/g, '\n');
      if (session.totalOutput.length < MAX_OUTPUT_BYTES) {
        session.totalOutput += text;
        emit({ type: 'data', text });
      }
    });

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8').replace(/\r\n/g, '\n');
      if (session.totalOutput.length < MAX_OUTPUT_BYTES) {
        session.totalOutput += text;
        emit({ type: 'data', text });
      }
    });

    child.on('close', async (codeVal) => {
      clearTimeout(session.timer);
      session.exited = true;
      session.exitCode = session.timedOut ? 124 : (codeVal ?? 1);
      const durationMs = Math.round(performance.now() - startTime);
      emit({
        type: 'exit',
        exitCode: session.exitCode,
        durationMs,
        timedOut: session.timedOut,
        stopped: session.stopped,
        errorLines: parseErrorLines(session.totalOutput, session.sourceName),
      });
      for (const client of session.clients) {
        client.end();
      }
      session.clients.clear();
      if (session.cleanupWorkDir) {
        await rm(session.cleanupWorkDir, { recursive: true, force: true }).catch(() => {});
      }
      setTimeout(() => interactiveSessions.delete(sessionId), 30000);
    });

    interactiveSessions.set(sessionId, session);
    return res.json({
      sessionId,
      compileTimeMs: prep.compileTimeMs,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to start session' });
  }
});

app.get('/api/sessions/:id/stream', async (req, res) => {
  const id = req.params.id;
  const session = interactiveSessions.get(id);
  if (session) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    for (const ev of session.events) {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    }

    if (session.exited) {
      res.end();
      return;
    }

    session.clients.add(res);
    req.on('close', () => {
      session.clients.delete(res);
    });
    return;
  }

  const sep = id.indexOf('__');
  if (sep <= 0 || !isSandboxEnabled()) {
    return res.status(404).end();
  }

  captureHeaderOidc(req);

  const sandboxName = id.slice(0, sep);
  const runId = id.slice(sep + 2);
  const runDir = `/tmp/vrun_${runId}`;
  const meta = sandboxSessionMeta.get(id);
  const startTime = meta?.startTime ?? performance.now();

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let closed = false;
  req.on('close', () => {
    closed = true;
  });

  try {
    const sandbox = await getSandboxByName(sandboxName);
    if (meta?.compileWarnings) {
      res.write(`data: ${JSON.stringify({ type: 'data', text: meta.compileWarnings + '\n' })}\n\n`);
    }

    const tailCmd = await sandbox.runCommand({
      cmd: 'python3',
      args: ['-u', '/tmp/_velora_pty_tail.py', runDir],
      detached: true,
    });

    let totalOut = '';
    let sentExit = false;
    let carry = '';

    for await (const log of tailCmd.logs()) {
      if (closed) break;
      const chunk = carry + String(log.data || '').replace(/\r\n/g, '\n');
      carry = '';

      const markerIdx = chunk.indexOf('\n__VELORA_EXIT__:');
      if (markerIdx !== -1) {
        const before = chunk.slice(0, markerIdx);
        if (before) {
          totalOut += before;
          res.write(`data: ${JSON.stringify({ type: 'data', text: before })}\n\n`);
        }
        const afterMarker = chunk.slice(markerIdx + '\n__VELORA_EXIT__:'.length).trim();
        let exitMeta = { exitCode: 0, timedOut: false, stopped: false };
        try {
          exitMeta = JSON.parse(afterMarker);
        } catch {
          // ignore parse errors
        }
        sentExit = true;
        res.write(
          `data: ${JSON.stringify({
            type: 'exit',
            exitCode: exitMeta.exitCode ?? 0,
            durationMs: Math.round(performance.now() - startTime),
            timedOut: Boolean(exitMeta.timedOut),
            stopped: Boolean(exitMeta.stopped),
            errorLines: parseErrorLines(totalOut, meta?.sourceName || 'main'),
          })}\n\n`
        );
        break;
      }

      // Guard against split marker boundary across chunks
      const partialIdx = chunk.lastIndexOf('\n__VELORA');
      if (partialIdx !== -1 && chunk.length - partialIdx < 24) {
        const safe = chunk.slice(0, partialIdx);
        carry = chunk.slice(partialIdx);
        if (safe) {
          totalOut += safe;
          res.write(`data: ${JSON.stringify({ type: 'data', text: safe })}\n\n`);
        }
      } else if (chunk) {
        totalOut += chunk;
        res.write(`data: ${JSON.stringify({ type: 'data', text: chunk })}\n\n`);
      }
    }

    if (!sentExit && !closed) {
      let recoveredExit = { exitCode: 0, timedOut: false, stopped: false };
      try {
        const exitBuf = await sandbox.readFileToBuffer({ path: `${runDir}/exit.json` });
        if (exitBuf) {
          recoveredExit = JSON.parse(exitBuf.toString('utf8'));
        }
      } catch {
        // exit.json absent or unreadable; fallback cleanly
      }
      res.write(
        `data: ${JSON.stringify({
          type: 'exit',
          exitCode: recoveredExit.exitCode ?? 0,
          durationMs: Math.round(performance.now() - startTime),
          timedOut: Boolean(recoveredExit.timedOut),
          stopped: Boolean(recoveredExit.stopped),
          errorLines: parseErrorLines(totalOut, meta?.sourceName || 'main'),
        })}\n\n`
      );
    }
    sandbox.runCommand({ cmd: 'rm', args: ['-rf', runDir], timeoutMs: 4000 }).catch(() => {});
  } catch (err) {
    if (!closed) {
      res.write(
        `data: ${JSON.stringify({
          type: 'data',
          text: `\nStream error: ${err instanceof Error ? err.message : 'Connection failed'}\n`,
        })}\n\n`
      );
      res.write(
        `data: ${JSON.stringify({ type: 'exit', exitCode: 1, durationMs: 0, timedOut: false, stopped: false })}\n\n`
      );
    }
  } finally {
    res.end();
  }
});

app.post('/api/sessions/:id/input', async (req, res) => {
  const id = req.params.id;
  const { data = '' } = req.body || {};
  const session = interactiveSessions.get(id);
  if (session) {
    if (session.exited) {
      return res.json({ ok: false, exited: true });
    }
    if (typeof data === 'string' && session.proc.stdin.writable) {
      session.proc.stdin.write(data);
    }
    return res.json({ ok: true });
  }

  const sep = id.indexOf('__');
  if (sep > 0 && isSandboxEnabled() && typeof data === 'string') {
    captureHeaderOidc(req);
    const sandboxName = id.slice(0, sep);
    const runId = id.slice(sep + 2);
    const runDir = `/tmp/vrun_${runId}`;
    try {
      const sandbox = await getSandboxByName(sandboxName);
      const stamp = `${Date.now().toString().padStart(15, '0')}_${Math.random().toString(36).slice(2, 6)}`;
      await sandbox.writeFiles([
        { path: `${runDir}/in_${stamp}.txt`, content: Buffer.from(data, 'utf8') },
      ]);
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Input write failed' });
    }
  }

  return res.status(404).json({ error: 'Session not found' });
});

app.post('/api/sessions/:id/stop', async (req, res) => {
  const id = req.params.id;
  const session = interactiveSessions.get(id);
  if (session) {
    if (!session.exited) {
      session.stopped = true;
      session.proc.kill('SIGTERM');
      setTimeout(() => {
        if (!session.exited) session.proc.kill('SIGKILL');
      }, 300);
    }
    return res.json({ ok: true });
  }

  const sep = id.indexOf('__');
  if (sep > 0 && isSandboxEnabled()) {
    const sandboxName = id.slice(0, sep);
    const runId = id.slice(sep + 2);
    const runDir = `/tmp/vrun_${runId}`;
    try {
      const sandbox = await getSandboxByName(sandboxName);
      await sandbox.writeFiles([{ path: `${runDir}/stop.flag`, content: Buffer.from('1', 'utf8') }]);
      return res.json({ ok: true });
    } catch {
      return res.status(500).json({ ok: false });
    }
  }

  return res.status(404).json({ error: 'Session not found' });
});

app.post('/api/execute', async (req, res) => {
  const { language, code = '', stdin = '' } = req.body || {};
  if (!language || typeof code !== 'string') {
    return res.status(400).json({ error: 'language and code are required.' });
  }

  const runtimes = await detectRuntimes();
  const lang = String(language).toLowerCase();
  const runtimeInfo = runtimes[lang];

  if (!runtimeInfo?.available) {
    return res.json({
      stdout: '',
      stderr: `Local runtime for "${language}" is not installed on this machine.\nInstalled runtimes include: ${Object.entries(runtimes)
        .filter(([, v]) => v.available)
        .map(([k]) => k)
        .join(', ')}.`,
      exitCode: 127,
      durationMs: 0,
      timedOut: false,
      missingRuntime: true,
    });
  }

  if (
    process.env.VERCEL &&
    lang !== 'javascript' &&
    lang !== 'typescript' &&
    lang !== 'json' &&
    getSandboxRuntimes()[lang]
  ) {
    try {
      captureHeaderOidc(req);
      const sbResult = await executeInVercelSandbox({
        language: lang,
        code,
        stdin,
        extractJavaClassName,
        parseErrorLines,
      });
      return res.json(sbResult);
    } catch (err) {
      return res.status(500).json({
        stdout: '',
        stderr: err instanceof Error ? err.message : 'Sandbox execution failed.',
        exitCode: 1,
        durationMs: 0,
      });
    }
  }

  let workDir = null;
  const ensureWorkDir = async () => {
    if (!workDir) {
      workDir = await mkdtemp(path.join(tmpdir(), 'c-studio-run-'));
    }
    return workDir;
  };
  try {
    let compileResult = null;
    let execResult = null;
    let sourceName = 'main.txt';

    if (lang === 'c') {
      sourceName = 'main.c';
      const hash = getCodeHash(lang, code);
      let cached = await getCachedBinary(hash);
      if (!cached) {
        const cacheDir = path.join(BIN_CACHE_ROOT, hash);
        await mkdir(cacheDir, { recursive: true });
        await writeFile(path.join(cacheDir, sourceName), code, 'utf8');
        await writeFile(path.join(cacheDir, '_velora_stdio_unbuf.c'), C_STDIO_UNBUF_SHIM, 'utf8');
        compileResult = await runProcess('gcc', ['-O0', '-Wall', sourceName, '_velora_stdio_unbuf.c', '-o', 'main', '-lm'], { cwd: cacheDir });
        if (compileResult.exitCode !== 0) {
          await rm(cacheDir, { recursive: true, force: true }).catch(() => {});
          return res.json({
            stdout: compileResult.stdout,
            stderr: compileResult.stderr,
            exitCode: compileResult.exitCode,
            durationMs: compileResult.durationMs,
            compileError: true,
            errorLines: parseErrorLines(compileResult.stderr, sourceName),
          });
        }
        cached = {
          dir: cacheDir,
          cmd: './main',
          args: [],
          compileTimeMs: compileResult.durationMs,
          compileWarnings: compileResult.stderr || '',
        };
        await setCachedBinary(hash, cached);
      }
      execResult = await runProcess(cached.cmd, cached.args, { cwd: cached.dir, stdin });
      compileResult = { durationMs: compileResult ? compileResult.durationMs : 0, stderr: cached.compileWarnings };
    } else if (lang === 'cpp') {
      sourceName = 'main.cpp';
      const hash = getCodeHash(lang, code);
      let cached = await getCachedBinary(hash);
      if (!cached) {
        const cacheDir = path.join(BIN_CACHE_ROOT, hash);
        await mkdir(cacheDir, { recursive: true });
        await writeFile(path.join(cacheDir, sourceName), code, 'utf8');
        await writeFile(path.join(cacheDir, '_velora_stdio_unbuf.cpp'), C_STDIO_UNBUF_SHIM, 'utf8');
        compileResult = await runProcess('g++', ['-std=c++17', '-O0', '-Wall', sourceName, '_velora_stdio_unbuf.cpp', '-o', 'main'], { cwd: cacheDir });
        if (compileResult.exitCode !== 0) {
          await rm(cacheDir, { recursive: true, force: true }).catch(() => {});
          return res.json({
            stdout: compileResult.stdout,
            stderr: compileResult.stderr,
            exitCode: compileResult.exitCode,
            durationMs: compileResult.durationMs,
            compileError: true,
            errorLines: parseErrorLines(compileResult.stderr, sourceName),
          });
        }
        cached = {
          dir: cacheDir,
          cmd: './main',
          args: [],
          compileTimeMs: compileResult.durationMs,
          compileWarnings: compileResult.stderr || '',
        };
        await setCachedBinary(hash, cached);
      }
      execResult = await runProcess(cached.cmd, cached.args, { cwd: cached.dir, stdin });
      compileResult = { durationMs: compileResult ? compileResult.durationMs : 0, stderr: cached.compileWarnings };
    } else if (lang === 'python') {
      sourceName = 'main.py';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      execResult = await runProcess('python3', ['-u', sourceName], { cwd: wd, stdin });
    } else if (lang === 'javascript') {
      sourceName = 'main.mjs';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      execResult = await runProcess(process.execPath, [sourceName], { cwd: wd, stdin });
    } else if (lang === 'typescript') {
      sourceName = 'main.ts';
      const wd = await ensureWorkDir();
      const transformed = await esbuild.transform(code, { loader: 'ts', format: 'esm', target: 'node20' });
      await writeFile(path.join(wd, 'main.mjs'), transformed.code, 'utf8');
      execResult = await runProcess(process.execPath, ['main.mjs'], { cwd: wd, stdin });
    } else if (lang === 'java') {
      const className = extractJavaClassName(code);
      sourceName = `${className}.java`;
      const hash = getCodeHash(lang, code);
      let cached = await getCachedBinary(hash);
      if (!cached) {
        const cacheDir = path.join(BIN_CACHE_ROOT, hash);
        await mkdir(cacheDir, { recursive: true });
        await writeFile(path.join(cacheDir, sourceName), code, 'utf8');
        compileResult = await runProcess('javac', [sourceName], { cwd: cacheDir });
        if (compileResult.exitCode !== 0) {
          await rm(cacheDir, { recursive: true, force: true }).catch(() => {});
          return res.json({
            stdout: compileResult.stdout,
            stderr: compileResult.stderr,
            exitCode: compileResult.exitCode,
            durationMs: compileResult.durationMs,
            compileError: true,
            errorLines: parseErrorLines(compileResult.stderr, sourceName),
          });
        }
        cached = {
          dir: cacheDir,
          cmd: 'java',
          args: ['-cp', '.', className],
          compileTimeMs: compileResult.durationMs,
          compileWarnings: compileResult.stderr || '',
        };
        await setCachedBinary(hash, cached);
      }
      execResult = await runProcess(cached.cmd, cached.args, { cwd: cached.dir, stdin });
      compileResult = { durationMs: compileResult ? compileResult.durationMs : 0, stderr: cached.compileWarnings };
    } else if (lang === 'bash') {
      sourceName = 'script.sh';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      execResult = await runProcess('bash', [sourceName], { cwd: wd, stdin });
    } else if (lang === 'sql') {
      sourceName = 'query.sql';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      await writeFile(path.join(wd, 'runner.py'), SQL_RUNNER_PY, 'utf8');
      execResult = await runProcess('python3', ['runner.py', sourceName], { cwd: wd, stdin });
    } else if (lang === 'go') {
      sourceName = 'main.go';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      execResult = await runProcess('go', ['run', sourceName], { cwd: wd, stdin });
    } else if (lang === 'rust') {
      sourceName = 'main.rs';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      compileResult = await runProcess('rustc', [sourceName, '-o', 'main'], { cwd: wd });
      if (compileResult.exitCode !== 0) {
        return res.json({
          stdout: compileResult.stdout,
          stderr: compileResult.stderr,
          exitCode: compileResult.exitCode,
          durationMs: compileResult.durationMs,
          compileError: true,
          errorLines: parseErrorLines(compileResult.stderr, sourceName),
        });
      }
      execResult = await runProcess('./main', [], { cwd: wd, stdin });
    } else if (lang === 'php') {
      sourceName = 'main.php';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      execResult = await runProcess('php', [sourceName], { cwd: wd, stdin });
    } else if (lang === 'ruby') {
      sourceName = 'main.rb';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      execResult = await runProcess('ruby', [sourceName], { cwd: wd, stdin });
    } else if (lang === 'perl') {
      sourceName = 'main.pl';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      execResult = await runProcess('perl', [sourceName], { cwd: wd, stdin });
    } else if (lang === 'lua') {
      sourceName = 'main.lua';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      execResult = await runProcess('lua', [sourceName], { cwd: wd, stdin });
    } else if (lang === 'r') {
      sourceName = 'main.R';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      execResult = await runProcess('Rscript', [sourceName], { cwd: wd, stdin });
    } else if (lang === 'dart') {
      sourceName = 'main.dart';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      execResult = await runProcess('dart', ['run', sourceName], { cwd: wd, stdin });
    } else if (lang === 'swift') {
      sourceName = 'main.swift';
      const wd = await ensureWorkDir();
      await writeFile(path.join(wd, sourceName), code, 'utf8');
      execResult = await runProcess('swift', [sourceName], { cwd: wd, stdin });
    } else if (lang === 'json') {
      try {
        const parsed = JSON.parse(code);
        execResult = {
          stdout: JSON.stringify(parsed, null, 2),
          stderr: '',
          exitCode: 0,
          durationMs: 1,
          timedOut: false,
        };
      } catch (e) {
        execResult = {
          stdout: '',
          stderr: `Invalid JSON: ${e.message}`,
          exitCode: 1,
          durationMs: 1,
          timedOut: false,
        };
      }
    } else {
      return res.json({
        stdout: '',
        stderr: `Execution for "${language}" uses the Built-in Browser or requires a local compiler.`,
        exitCode: 0,
        durationMs: 0,
      });
    }

    return res.json({
      ...execResult,
      compileTimeMs: compileResult?.durationMs ?? 0,
      compileWarnings: compileResult?.stderr || '',
      errorLines: parseErrorLines(execResult.stderr, sourceName),
    });
  } catch (err) {
    return res.status(500).json({
      stdout: '',
      stderr: err.message || 'Execution failed.',
      exitCode: 1,
      durationMs: 0,
    });
  } finally {
    if (workDir) {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

if (SERVE_DIST) {
  const distDir = path.resolve(__dirname, '../dist');
  if (existsSync(distDir)) {
    app.use('/assets', express.static(path.join(distDir, 'assets'), { maxAge: '1y', immutable: true }));
    app.use(express.static(distDir, { maxAge: 0 }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }
}

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`velora runner API listening on http://localhost:${PORT}`);
    // Warm up compiler/runtime detection immediately on startup
    detectRuntimes().catch(() => {});
  });
}

export default app;
