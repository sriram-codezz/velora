import { createHash } from 'node:crypto';
import * as esbuild from 'esbuild';

const DEFAULT_BASE_SANDBOX = 'velora-toolchain-v1';
const HOT_POOL_SANDBOX = 'velora-hot-pool-v2';
const MAX_OUTPUT_BYTES = 256 * 1024;
const SANDBOX_TTL_MS = 300_000; // 5 min idle timeout, extended dynamically on reuse

const C_STDIO_UNBUF_SHIM = `#include <stdio.h>

__attribute__((constructor))
static void _velora_unbuffer_stdio(void) {
  setvbuf(stdout, NULL, _IONBF, 0);
  setvbuf(stderr, NULL, _IONBF, 0);
}
`;

const SANDBOX_SPECS = {
  c: {
    fileName: 'main.c',
    compileCmd: (fileName, outBin) =>
      `gcc -pipe -O0 -Wall ${shellQuote(fileName)} /tmp/_velora_stdio_unbuf.c -lm -o ${shellQuote(outBin)}`,
    runCmd: (_fileName, _code, _extract, outBin) => [outBin],
    requiresToolchainSnapshot: true,
    compiled: true,
  },
  cpp: {
    fileName: 'main.cpp',
    compileCmd: (fileName, outBin) =>
      `g++ -pipe -std=c++17 -O0 -Wall ${shellQuote(fileName)} /tmp/_velora_stdio_unbuf.cpp -o ${shellQuote(outBin)}`,
    runCmd: (_fileName, _code, _extract, outBin) => [outBin],
    requiresToolchainSnapshot: true,
    compiled: true,
  },
  python: {
    fileName: 'main.py',
    runCmd: () => ['python3', '-u', 'main.py'],
  },
  javascript: {
    fileName: 'main.mjs',
    runCmd: () => ['node', 'main.mjs'],
  },
  typescript: {
    fileName: 'main.mjs',
    runCmd: () => ['node', 'main.mjs'],
    transpileTs: true,
  },
  java: {
    fileName: (code, extractJavaClassName) => `${extractJavaClassName(code)}.java`,
    compileCmd: (fileName, outDir) =>
      `mkdir -p ${shellQuote(outDir)} && javac -Xlint:none -d ${shellQuote(outDir)} ${shellQuote(fileName)}`,
    runCmd: (_fileName, code, extractJavaClassName, outDir) => [
      'java',
      '-cp',
      outDir,
      extractJavaClassName(code),
    ],
    compileTimeoutMs: 20_000,
    runTimeoutMs: 12_000,
    requiresToolchainSnapshot: true,
    compiled: true,
    binExt: '.d',
  },
  sql: {
    fileName: 'query.sql',
    runCmd: () => ['bash', '-c', 'sqlite3 < query.sql'],
  },
  bash: {
    fileName: 'script.sh',
    runCmd: () => ['bash', 'script.sh'],
  },
  go: {
    fileName: 'main.go',
    compileCmd: (fileName, outBin) =>
      `GOCACHE=/tmp/velora-go-cache go build -o ${shellQuote(outBin)} ${shellQuote(fileName)}`,
    runCmd: (_fileName, _code, _extract, outBin) => [outBin],
    compileTimeoutMs: 25_000,
    requiresToolchainSnapshot: true,
    compiled: true,
  },
  rust: {
    fileName: 'main.rs',
    compileCmd: (fileName, outBin) =>
      `rustc -C opt-level=0 ${shellQuote(fileName)} -o ${shellQuote(outBin)}`,
    runCmd: (_fileName, _code, _extract, outBin) => [outBin],
    compileTimeoutMs: 25_000,
    requiresToolchainSnapshot: true,
    compiled: true,
  },
  php: {
    fileName: 'main.php',
    runCmd: () => ['php', 'main.php'],
    requiresToolchainSnapshot: true,
  },
  ruby: {
    fileName: 'main.rb',
    runCmd: () => ['ruby', 'main.rb'],
    requiresToolchainSnapshot: true,
  },
  csharp: {
    fileName: 'Program.cs',
    compileCmd: (fileName, outBin) =>
      `mcs -out:${shellQuote(outBin)} ${shellQuote(fileName)}`,
    runCmd: (_fileName, _code, _extract, outBin) => ['mono', outBin],
    compileTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
    compiled: true,
    binExt: '.exe',
  },
  kotlin: {
    fileName: 'Main.kt',
    compileCmd: (fileName, outBin) =>
      `kotlinc ${shellQuote(fileName)} -include-runtime -d ${shellQuote(outBin)}`,
    runCmd: (_fileName, _code, _extract, outBin) => ['java', '-jar', outBin],
    compileTimeoutMs: 30_000,
    runTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
    compiled: true,
    binExt: '.jar',
  },
  swift: {
    fileName: 'main.swift',
    compileCmd: (fileName, outBin) =>
      `swiftc -Onone ${shellQuote(fileName)} -o ${shellQuote(outBin)}`,
    runCmd: (_fileName, _code, _extract, outBin) => [outBin],
    compileTimeoutMs: 30_000,
    requiresToolchainSnapshot: true,
    compiled: true,
  },
  dart: {
    fileName: 'main.dart',
    runCmd: () => ['dart', 'run', 'main.dart'],
    runTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
  },
  lua: {
    fileName: 'main.lua',
    runCmd: () => ['lua5.4', 'main.lua'],
    requiresToolchainSnapshot: true,
  },
  r: {
    fileName: 'main.R',
    runCmd: () => ['Rscript', 'main.R'],
    runTimeoutMs: 12_000,
    requiresToolchainSnapshot: true,
  },
  perl: {
    fileName: 'main.pl',
    runCmd: () => ['perl', 'main.pl'],
  },
  haskell: {
    fileName: 'Main.hs',
    compileCmd: (fileName, outBin) =>
      `ghc -O0 -outputdir /tmp/velora-ghc-cache -o ${shellQuote(outBin)} ${shellQuote(fileName)}`,
    runCmd: (_fileName, _code, _extract, outBin) => [outBin],
    compileTimeoutMs: 30_000,
    requiresToolchainSnapshot: true,
    compiled: true,
  },
  scala: {
    fileName: 'Main.scala',
    compileCmd: (fileName, outDir) =>
      `mkdir -p ${shellQuote(outDir)} && scalac -d ${shellQuote(outDir)} ${shellQuote(fileName)}`,
    runCmd: (_fileName, _code, _extract, outDir) => ['scala', '-cp', outDir, 'Main'],
    compileTimeoutMs: 30_000,
    runTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
    compiled: true,
    binExt: '.d',
  },
};

function shellQuote(arg) {
  return `'${String(arg).replace(/'/g, `'\\''`)}'`;
}

export const SANDBOX_PTY_BRIDGE_PY = `import json, os, pty, select, signal, subprocess, sys, termios, time

run_dir = sys.argv[1]
cmd = sys.argv[2:]
out_path = os.path.join(run_dir, "out.log")
exit_path = os.path.join(run_dir, "exit.json")
exit_tmp = os.path.join(run_dir, "exit.tmp")
stop_path = os.path.join(run_dir, "stop.flag")

os.makedirs(run_dir, exist_ok=True)
with open(out_path, "wb") as f:
    pass

master, slave = pty.openpty()
attrs = termios.tcgetattr(slave)
attrs[3] = attrs[3] & ~termios.ECHO
termios.tcsetattr(slave, termios.TCSANOW, attrs)

env = os.environ.copy()
env["PYTHONUNBUFFERED"] = "1"
env["TERM"] = "xterm-256color"

proc = subprocess.Popen(cmd, cwd=run_dir, stdin=slave, stdout=slave, stderr=slave, env=env, close_fds=True)
os.close(slave)

consumed_inputs = set()
timed_out = False
stopped = False
start_t = time.monotonic()

def append_out(data: bytes):
    if not data:
        return
    with open(out_path, "ab") as f:
        f.write(data)

def drain_inputs():
    try:
        names = sorted(n for n in os.listdir(run_dir) if n.startswith("in_") and n.endswith(".txt"))
    except OSError:
        return
    for name in names:
        if name in consumed_inputs:
            continue
        p = os.path.join(run_dir, name)
        try:
            with open(p, "rb") as f:
                data = f.read()
            consumed_inputs.add(name)
            if data:
                os.write(master, data)
        except OSError:
            pass

while True:
    if os.path.exists(stop_path):
        stopped = True
        try:
            proc.kill()
        except Exception:
            pass
    if time.monotonic() - start_t > 60.0:
        timed_out = True
        try:
            proc.kill()
        except Exception:
            pass

    drain_inputs()
    r, _, _ = select.select([master], [], [], 0.005)
    if master in r:
        try:
            data = os.read(master, 4096)
            if data:
                append_out(data)
            else:
                break
        except OSError:
            break

    if proc.poll() is not None:
        while True:
            r2, _, _ = select.select([master], [], [], 0.01)
            if master not in r2:
                break
            try:
                data = os.read(master, 4096)
                if not data:
                    break
                append_out(data)
            except OSError:
                break
        break

os.close(master)
code = proc.wait()
with open(exit_tmp, "w", encoding="utf-8") as f:
    json.dump({"exitCode": code, "timedOut": timed_out, "stopped": stopped}, f)
os.replace(exit_tmp, exit_path)
`;

export const SANDBOX_PTY_TAIL_PY = `import os, sys, time

run_dir = sys.argv[1]
out_path = os.path.join(run_dir, "out.log")
exit_path = os.path.join(run_dir, "exit.json")

for _ in range(150):
    if os.path.exists(out_path) or os.path.exists(exit_path):
        break
    time.sleep(0.005)

pos = 0
start_t = time.monotonic()
last_io = start_t
while True:
    if os.path.exists(out_path):
        with open(out_path, "rb") as f:
            f.seek(pos)
            chunk = f.read(8192)
            if chunk:
                pos += len(chunk)
                last_io = time.monotonic()
                sys.stdout.buffer.write(chunk)
                sys.stdout.buffer.flush()
                continue
    if os.path.exists(exit_path):
        if os.path.exists(out_path):
            with open(out_path, "rb") as f:
                f.seek(pos)
                rest = f.read()
                if rest:
                    pos += len(rest)
                    sys.stdout.buffer.write(rest)
                    sys.stdout.buffer.flush()
        with open(exit_path, "r", encoding="utf-8") as ef:
            meta = ef.read().strip()
        sys.stdout.buffer.write(("\\n__VELORA_EXIT__:" + meta + "\\n").encode("utf-8"))
        sys.stdout.buffer.flush()
        break
    now = time.monotonic()
    if now - start_t > 65.0:
        sys.stdout.buffer.write(b'\\n__VELORA_EXIT__:{"exitCode":124,"timedOut":true,"stopped":false}\\n')
        sys.stdout.buffer.flush()
        break
    time.sleep(0.005 if now - last_io < 1.5 else 0.015)
`;

export function isSandboxEnabled() {
  return Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.VERCEL_SANDBOX_BASE ||
      process.env.VERCEL_OIDC_TOKEN
  );
}

export function getSandboxRuntimes() {
  const out = {};
  for (const id of Object.keys(SANDBOX_SPECS)) {
    out[id] = {
      available: true,
      version: `Velora Cloud Sandbox (${process.env.VERCEL_SANDBOX_BASE || DEFAULT_BASE_SANDBOX})`,
    };
  }
  return out;
}

function truncateText(str) {
  if (!str) return '';
  if (str.length <= MAX_OUTPUT_BYTES) return str;
  return `${str.slice(0, MAX_OUTPUT_BYTES)}\n\n[Output truncated at 256 KB]`;
}

// Module-level caches reused across requests on warm Fluid Compute instances
let warmSandbox = null;
let warmSandboxExpiresAt = 0;
let warmSandboxPromise = null;
const bootstrappedSandboxes = new Set();
const compiledBinsCache = new Map(); // sandboxName -> Set<string>

function markBinCompiled(sandboxName, binPath) {
  let set = compiledBinsCache.get(sandboxName);
  if (!set) {
    set = new Set();
    compiledBinsCache.set(sandboxName, set);
  }
  set.add(binPath);
}

function unmarkBinCompiled(sandboxName, binPath) {
  compiledBinsCache.get(sandboxName)?.delete(binPath);
}

function isBinKnownCompiled(sandboxName, binPath) {
  return Boolean(compiledBinsCache.get(sandboxName)?.has(binPath));
}

function invalidateSandboxCache(sandboxName) {
  if (!sandboxName || warmSandbox?.name === sandboxName) {
    warmSandbox = null;
    warmSandboxExpiresAt = 0;
  }
  if (sandboxName) {
    bootstrappedSandboxes.delete(sandboxName);
    compiledBinsCache.delete(sandboxName);
  }
}

async function getSdk() {
  return await import('./vercel-sandbox-sdk.mjs');
}

function computeSandboxExpiry(sbx) {
  if (sbx?.expiresAt instanceof Date) return sbx.expiresAt.getTime();
  if (typeof sbx?.expiresAt === 'number') return sbx.expiresAt;
  return Date.now() + SANDBOX_TTL_MS;
}

async function maybeExtendSandbox(sbx) {
  const expiresAt = computeSandboxExpiry(sbx);
  const remaining = expiresAt - Date.now();
  if (remaining < 160_000) {
    await sbx.extendTimeout(SANDBOX_TTL_MS).catch(() => {});
    warmSandboxExpiresAt = Date.now() + SANDBOX_TTL_MS;
  } else {
    warmSandboxExpiresAt = expiresAt;
  }
}

export async function acquireWarmSandbox(requireToolchain = true, forceFresh = false) {
  const { Sandbox } = await getSdk();
  const now = Date.now();

  if (!forceFresh && warmSandbox && now < warmSandboxExpiresAt - 20_000) {
    try {
      await maybeExtendSandbox(warmSandbox);
      return warmSandbox;
    } catch {
      invalidateSandboxCache(warmSandbox?.name);
    }
  }

  if (warmSandboxPromise && !forceFresh) {
    return await warmSandboxPromise;
  }

  const acquireTask = (async () => {
    const baseSandboxName = (process.env.VERCEL_SANDBOX_BASE || DEFAULT_BASE_SANDBOX).trim();
    const poolName = (process.env.VERCEL_SANDBOX_HOT_NAME || HOT_POOL_SANDBOX).trim();

    // 1. Try reusing the shared named hot pool sandbox across all serverless workers
    if (!forceFresh) {
      try {
        const existing = await Sandbox.get({ name: poolName, resume: true });
        if (existing && (existing.status === 'running' || existing.status === 'pending')) {
          warmSandbox = existing;
          await maybeExtendSandbox(existing);
          return existing;
        }
      } catch {
        // Pool sandbox doesn't exist yet or failed; fork a fresh one below
      }
    }

    const commonOpts = {
      persistent: true,
      networkPolicy: 'deny-all',
      resources: { vcpus: 2 },
      timeout: SANDBOX_TTL_MS,
    };

    let sbx;
    try {
      sbx = await Sandbox.fork({
        sourceSandbox: baseSandboxName,
        name: forceFresh ? undefined : poolName,
        ...commonOpts,
      });
    } catch (err) {
      // Handle race condition if another concurrent worker just forked the named pool
      if (!forceFresh) {
        try {
          const raced = await Sandbox.get({ name: poolName, resume: true });
          if (raced && raced.status === 'running') {
            warmSandbox = raced;
            await maybeExtendSandbox(raced);
            return raced;
          }
        } catch {
          // Fall through to anonymous fork
        }
      }

      try {
        sbx = await Sandbox.fork({
          sourceSandbox: baseSandboxName,
          persistent: false,
          networkPolicy: 'deny-all',
          resources: { vcpus: 2 },
          timeout: SANDBOX_TTL_MS,
        });
      } catch (forkErr) {
        if (!requireToolchain) {
          sbx = await Sandbox.create({
            persistent: false,
            networkPolicy: 'deny-all',
            resources: { vcpus: 2 },
            timeout: SANDBOX_TTL_MS,
          });
        } else {
          throw forkErr;
        }
      }
    }

    warmSandbox = sbx;
    warmSandboxExpiresAt = computeSandboxExpiry(sbx);
    return sbx;
  })();

  if (!forceFresh) {
    warmSandboxPromise = acquireTask;
  }

  try {
    return await acquireTask;
  } finally {
    if (warmSandboxPromise === acquireTask) {
      warmSandboxPromise = null;
    }
  }
}

export async function warmUpSandbox() {
  const sbx = await acquireWarmSandbox(true, false);
  await ensureSandboxBootstrapped(sbx);
  return sbx.name;
}

export async function getSandboxByName(name) {
  if (warmSandbox && warmSandbox.name === name && Date.now() < warmSandboxExpiresAt - 10_000) {
    await maybeExtendSandbox(warmSandbox);
    return warmSandbox;
  }
  const { Sandbox } = await getSdk();
  return await Sandbox.get({ name, resume: true });
}

async function ensureSandboxBootstrapped(sandbox) {
  if (bootstrappedSandboxes.has(sandbox.name)) return;
  await sandbox.writeFiles([
    { path: '/tmp/_velora_pty_bridge.py', content: Buffer.from(SANDBOX_PTY_BRIDGE_PY, 'utf8') },
    { path: '/tmp/_velora_pty_tail.py', content: Buffer.from(SANDBOX_PTY_TAIL_PY, 'utf8') },
    { path: '/tmp/_velora_stdio_unbuf.c', content: Buffer.from(C_STDIO_UNBUF_SHIM, 'utf8') },
    { path: '/tmp/_velora_stdio_unbuf.cpp', content: Buffer.from(C_STDIO_UNBUF_SHIM, 'utf8') },
  ]);
  await sandbox.runCommand({
    cmd: 'mkdir',
    args: ['-p', '/tmp/velora-bin-cache', '/tmp/velora-go-cache', '/tmp/velora-ghc-cache'],
    timeoutMs: 5000,
  });
  bootstrappedSandboxes.add(sandbox.name);
}

async function withHealthySandbox(requireToolchain, fn) {
  let sandbox = await acquireWarmSandbox(requireToolchain, false);
  try {
    await ensureSandboxBootstrapped(sandbox);
    return await fn(sandbox);
  } catch (err) {
    // Self-heal once if the cached/pool sandbox expired, stopped, or errored mid-flight
    invalidateSandboxCache(sandbox?.name);
    sandbox = await acquireWarmSandbox(requireToolchain, true);
    await ensureSandboxBootstrapped(sandbox);
    return await fn(sandbox);
  }
}

function parseCompilerAndRuntimeOutput(rawStdout, rawStderr, rawExitCode) {
  let stdout = rawStdout || '';
  let stderr = rawStderr || '';
  let compileWarnings = '';

  const warnStart = stderr.indexOf('__VELORA_WARN_B__\n');
  const warnEnd = stderr.indexOf('\n__VELORA_WARN_E__\n');
  if (warnStart !== -1 && warnEnd !== -1 && warnEnd > warnStart) {
    compileWarnings = stderr.slice(warnStart + '__VELORA_WARN_B__\n'.length, warnEnd).trim();
    stderr =
      stderr.slice(0, warnStart) +
      stderr.slice(warnEnd + '\n__VELORA_WARN_E__\n'.length);
  }

  if (rawExitCode === 101 && stderr.startsWith('__VELORA_COMP_ERR__\n')) {
    return {
      isCompileError: true,
      compileStderr: stderr.slice('__VELORA_COMP_ERR__\n'.length),
      stdout: '',
      compileWarnings: '',
    };
  }

  return {
    isCompileError: false,
    stdout,
    stderr,
    compileWarnings,
  };
}

async function resolveSpecPayload({ language, code, extractJavaClassName }) {
  const lang = String(language).toLowerCase();
  const spec = SANDBOX_SPECS[lang];
  if (!spec) return { unsupported: true };

  let sourceText = code;
  if (spec.transpileTs) {
    const transformed = await esbuild.transform(code, {
      loader: 'ts',
      format: 'esm',
      target: 'node22',
    });
    sourceText = transformed.code;
  }

  const fileName =
    typeof spec.fileName === 'function'
      ? spec.fileName(code, extractJavaClassName)
      : spec.fileName;

  const codeHash = createHash('sha256').update(`v2-unbuf:${lang}:${code}`).digest('hex').slice(0, 20);
  const cachedBinPath = spec.compiled
    ? `/tmp/velora-bin-cache/${lang}_${codeHash}${spec.binExt || ''}`
    : null;

  return { lang, spec, sourceText, fileName, cachedBinPath };
}

export async function startSandboxInteractiveSession({
  language,
  code,
  extractJavaClassName,
  parseErrorLines,
}) {
  const resolved = await resolveSpecPayload({ language, code, extractJavaClassName });
  if (resolved.unsupported) {
    return {
      immediate: {
        stdout: '',
        stderr: `Execution for "${language}" uses the Built-in Browser or is not supported in Sandbox.`,
        exitCode: 0,
        durationMs: 0,
      },
    };
  }

  const { lang, spec, sourceText, fileName, cachedBinPath } = resolved;

  return await withHealthySandbox(Boolean(spec.requiresToolchainSnapshot), async (sandbox) => {
    const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const runDir = `/tmp/vrun_${runId}`;
    const runCmd = spec.runCmd(fileName, code, extractJavaClassName, cachedBinPath);

    let compileTimeMs = 0;
    let compileWarnings = '';
    const cacheKnown = Boolean(spec.compiled && cachedBinPath && isBinKnownCompiled(sandbox.name, cachedBinPath));

    if (!cacheKnown) {
      await sandbox.writeFiles([
        { path: `${runDir}/${fileName}`, content: Buffer.from(sourceText, 'utf8') },
      ]);
    }

    if (spec.compiled && cachedBinPath) {
      const compileExpr = spec.compileCmd(fileName, cachedBinPath);
      const script = [
        `mkdir -p /tmp/velora-bin-cache ${shellQuote(runDir)}`,
        `cd ${shellQuote(runDir)}`,
        `if [ ! -e ${shellQuote(cachedBinPath)} ]; then`,
        `  if [ ! -f ${shellQuote(fileName)} ]; then echo "__VELORA_CACHE_MISS__" >&2; exit 99; fi`,
        `  if ! (${compileExpr}) >_cerr.txt 2>&1; then`,
        `    echo "__VELORA_COMP_ERR__" >&2`,
        `    cat _cerr.txt >&2`,
        `    rm -rf ${shellQuote(cachedBinPath)} ${shellQuote(runDir)}`,
        `    exit 101`,
        `  fi`,
        `  if [ -s _cerr.txt ]; then`,
        `    echo "__VELORA_WARN_B__" >&2`,
        `    cat _cerr.txt >&2`,
        `    echo "" >&2`,
        `    echo "__VELORA_WARN_E__" >&2`,
        `  fi`,
        `fi`,
      ].join('\n');

      const cStart = Date.now();
      let prepRes = await sandbox.runCommand({
        cmd: 'bash',
        args: ['-c', script],
        timeoutMs: spec.compileTimeoutMs ?? 20_000,
      });
      compileTimeMs = Date.now() - cStart;
      let [cStdout, cStderr] = await Promise.all([
        prepRes.stdout().catch(() => ''),
        prepRes.stderr().catch(() => ''),
      ]);

      // Self-heal if in-memory binary cache missed on disk
      if (prepRes.exitCode === 99 || cStderr.includes('__VELORA_CACHE_MISS__')) {
        unmarkBinCompiled(sandbox.name, cachedBinPath);
        await sandbox.writeFiles([
          { path: `${runDir}/${fileName}`, content: Buffer.from(sourceText, 'utf8') },
        ]);
        const retryStart = Date.now();
        prepRes = await sandbox.runCommand({
          cmd: 'bash',
          args: ['-c', script],
          timeoutMs: spec.compileTimeoutMs ?? 20_000,
        });
        compileTimeMs = Date.now() - retryStart;
        [cStdout, cStderr] = await Promise.all([
          prepRes.stdout().catch(() => ''),
          prepRes.stderr().catch(() => ''),
        ]);
      }

      const parsed = parseCompilerAndRuntimeOutput(cStdout, cStderr, prepRes.exitCode);
      if (parsed.isCompileError) {
        return {
          immediate: {
            stdout: '',
            stderr: truncateText(parsed.compileStderr),
            exitCode: 1,
            durationMs: compileTimeMs,
            compileTimeMs,
            compileError: true,
            errorLines: parseErrorLines(parsed.compileStderr, fileName),
          },
        };
      }
      compileWarnings = parsed.compileWarnings;
      markBinCompiled(sandbox.name, cachedBinPath);
    }

    await sandbox.runCommand({
      cmd: 'python3',
      args: ['-u', '/tmp/_velora_pty_bridge.py', runDir, ...runCmd],
      detached: true,
    });

    return {
      sessionId: `${sandbox.name}__${runId}`,
      sandbox,
      runDir,
      sourceName: fileName,
      compileWarnings,
      compileTimeMs,
    };
  });
}

export async function executeInVercelSandbox({
  language,
  code,
  stdin = '',
  extractJavaClassName,
  parseErrorLines,
}) {
  const resolved = await resolveSpecPayload({ language, code, extractJavaClassName });
  if (resolved.unsupported) {
    return {
      stdout: '',
      stderr: `Execution for "${language}" uses the Built-in Browser or is not supported in Sandbox.`,
      exitCode: 0,
      durationMs: 0,
    };
  }

  const { lang, spec, sourceText, fileName, cachedBinPath } = resolved;

  return await withHealthySandbox(Boolean(spec.requiresToolchainSnapshot), async (sandbox) => {
    const startedAt = Date.now();
    const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const runDir = `/tmp/vrun_${runId}`;
    const runCmd = spec.runCmd(fileName, code, extractJavaClassName, cachedBinPath);
    const runSec = Math.max(2, Math.ceil((spec.runTimeoutMs ?? 10_000) / 1000));
    const stdinB64 = stdin ? Buffer.from(stdin, 'utf8').toString('base64') : '';
    const cacheKnown = Boolean(spec.compiled && cachedBinPath && isBinKnownCompiled(sandbox.name, cachedBinPath));

    const runExecLine = stdin
      ? stdinB64.length <= 16384
        ? `printf '%s' ${shellQuote(stdinB64)} | base64 -d | timeout -s KILL ${runSec}s ${runCmd.map(shellQuote).join(' ')}`
        : `timeout -s KILL ${runSec}s ${runCmd.map(shellQuote).join(' ')} < _stdin.txt`
      : `timeout -s KILL ${runSec}s ${runCmd.map(shellQuote).join(' ')} </dev/null`;

    const buildSingleBashScript = () => {
      const lines = [
        `mkdir -p /tmp/velora-bin-cache ${shellQuote(runDir)}`,
        `cd ${shellQuote(runDir)}`,
      ];
      if (spec.compiled && cachedBinPath) {
        const compileExpr = spec.compileCmd(fileName, cachedBinPath);
        lines.push(
          `if [ ! -e ${shellQuote(cachedBinPath)} ]; then`,
          `  if [ ! -f ${shellQuote(fileName)} ]; then echo "__VELORA_CACHE_MISS__" >&2; exit 99; fi`,
          `  if ! (${compileExpr}) >_cerr.txt 2>&1; then`,
          `    echo "__VELORA_COMP_ERR__" >&2`,
          `    cat _cerr.txt >&2`,
          `    rm -rf ${shellQuote(cachedBinPath)} ${shellQuote(runDir)}`,
          `    exit 101`,
          `  fi`,
          `  if [ -s _cerr.txt ]; then`,
          `    echo "__VELORA_WARN_B__" >&2`,
          `    cat _cerr.txt >&2`,
          `    echo "" >&2`,
          `    echo "__VELORA_WARN_E__" >&2`,
          `  fi`,
          `fi`
        );
      }
      lines.push(
        runExecLine,
        `rc=$?`,
        `rm -rf ${shellQuote(runDir)}`,
        `exit $rc`
      );
      return lines.join('\n');
    };

    const writeLargeStdinOrSource = async () => {
      const filesToWrite = [
        { path: `${runDir}/${fileName}`, content: Buffer.from(sourceText, 'utf8') },
      ];
      if (stdin && stdinB64.length > 16384) {
        filesToWrite.push({ path: `${runDir}/_stdin.txt`, content: Buffer.from(stdin, 'utf8') });
      }
      await sandbox.writeFiles(filesToWrite);
    };

    // Cached binaries skip writeFiles completely unless stdin is huge (>16KB)
    if (!cacheKnown || (stdin && stdinB64.length > 16384)) {
      await writeLargeStdinOrSource();
    }

    const totalTimeout = (spec.compileTimeoutMs ?? 12_000) + (spec.runTimeoutMs ?? 10_000) + 3000;
    let res = await sandbox.runCommand({
      cmd: 'bash',
      args: ['-c', buildSingleBashScript()],
      timeoutMs: totalTimeout,
    });

    let [stdoutRaw, stderrRaw] = await Promise.all([
      res.stdout().catch(() => ''),
      res.stderr().catch(() => ''),
    ]);

    if (res.exitCode === 99 || stderrRaw.includes('__VELORA_CACHE_MISS__')) {
      unmarkBinCompiled(sandbox.name, cachedBinPath);
      await writeLargeStdinOrSource();
      res = await sandbox.runCommand({
        cmd: 'bash',
        args: ['-c', buildSingleBashScript()],
        timeoutMs: totalTimeout,
      });
      [stdoutRaw, stderrRaw] = await Promise.all([
        res.stdout().catch(() => ''),
        res.stderr().catch(() => ''),
      ]);
    }

    const parsed = parseCompilerAndRuntimeOutput(stdoutRaw, stderrRaw, res.exitCode);
    const totalMs = Date.now() - startedAt;

    if (parsed.isCompileError) {
      return {
        stdout: '',
        stderr: truncateText(parsed.compileStderr),
        exitCode: 1,
        durationMs: totalMs,
        compileTimeMs: totalMs,
        compileError: true,
        errorLines: parseErrorLines(parsed.compileStderr, fileName),
      };
    }

    if (spec.compiled && cachedBinPath) {
      markBinCompiled(sandbox.name, cachedBinPath);
    }

    const timedOut = res.exitCode === 137 || res.exitCode === 124;

    return {
      stdout: truncateText(parsed.stdout),
      stderr: truncateText(parsed.stderr),
      exitCode: res.exitCode ?? (timedOut ? 124 : 1),
      durationMs: totalMs,
      timedOut,
      compileTimeMs: 0,
      compileWarnings: parsed.compileWarnings,
      errorLines: parseErrorLines(parsed.stderr, fileName),
    };
  });
}
