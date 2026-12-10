import { createHash } from 'node:crypto';
import * as esbuild from 'esbuild';

const DEFAULT_BASE_SANDBOX = 'velora-toolchain-v1';
const MAX_OUTPUT_BYTES = 256 * 1024;
const WARM_SANDBOX_IDLE_MS = 300_000; // 5 min warm lifetime on Fluid Compute

const SANDBOX_SPECS = {
  c: {
    fileName: 'main.c',
    compileCmd: (fileName, outBin) => ['gcc', '-O0', '-Wall', fileName, '-lm', '-o', outBin],
    runCmd: (_fileName, _code, _extract, outBin) => [outBin],
    requiresToolchainSnapshot: true,
    compiled: true,
  },
  cpp: {
    fileName: 'main.cpp',
    compileCmd: (fileName, outBin) => ['g++', '-std=c++17', '-O0', '-Wall', fileName, '-o', outBin],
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
    compileCmd: (fileName) => ['javac', fileName],
    runCmd: (_fileName, code, extractJavaClassName) => ['java', extractJavaClassName(code)],
    compileTimeoutMs: 20_000,
    runTimeoutMs: 12_000,
    requiresToolchainSnapshot: true,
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
    compileCmd: (fileName, outBin) => ['go', 'build', '-o', outBin, fileName],
    runCmd: (_fileName, _code, _extract, outBin) => [outBin],
    compileTimeoutMs: 20_000,
    requiresToolchainSnapshot: true,
    compiled: true,
  },
  rust: {
    fileName: 'main.rs',
    compileCmd: (fileName, outBin) => ['rustc', fileName, '-o', outBin],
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
    compileCmd: (fileName, outBin) => ['mcs', `-out:${outBin}`, fileName],
    runCmd: (_fileName, _code, _extract, outBin) => ['mono', outBin],
    compileTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
    compiled: true,
    binExt: '.exe',
  },
  kotlin: {
    fileName: 'Main.kt',
    compileCmd: (fileName, outBin) => ['kotlinc', fileName, '-include-runtime', '-d', outBin],
    runCmd: (_fileName, _code, _extract, outBin) => ['java', '-jar', outBin],
    compileTimeoutMs: 30_000,
    runTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
    compiled: true,
    binExt: '.jar',
  },
  swift: {
    fileName: 'main.swift',
    compileCmd: (fileName, outBin) => ['swiftc', fileName, '-o', outBin],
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
    compileCmd: (fileName, outBin) => ['ghc', '-O0', '-o', outBin, fileName],
    runCmd: (_fileName, _code, _extract, outBin) => [outBin],
    compileTimeoutMs: 30_000,
    requiresToolchainSnapshot: true,
    compiled: true,
  },
  scala: {
    fileName: 'Main.scala',
    compileCmd: (fileName) => ['scalac', fileName],
    runCmd: () => ['scala', 'Main'],
    compileTimeoutMs: 30_000,
    runTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
  },
};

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
    r, _, _ = select.select([master], [], [], 0.015)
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
            r2, _, _ = select.select([master], [], [], 0.02)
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
stop_path = os.path.join(run_dir, "stop.flag")

for _ in range(100):
    if os.path.exists(out_path) or os.path.exists(exit_path):
        break
    time.sleep(0.015)

pos = 0
start_t = time.monotonic()
while True:
    if os.path.exists(out_path):
        with open(out_path, "rb") as f:
            f.seek(pos)
            chunk = f.read(8192)
            if chunk:
                pos += len(chunk)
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
    if time.monotonic() - start_t > 65.0:
        sys.stdout.buffer.write(b'\\n__VELORA_EXIT__:{"exitCode":124,"timedOut":true,"stopped":false}\\n')
        sys.stdout.buffer.flush()
        break
    time.sleep(0.02)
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

// Module-level warm sandbox cache for Fluid Compute instance reuse (slashes latency from ~3s to ~150ms!)
let warmSandbox = null;
let warmSandboxLastUsed = 0;
let warmSandboxPromise = null;
const bootstrappedSandboxes = new Set();

async function getSdk() {
  return await import('./vercel-sandbox-sdk.mjs');
}

export async function acquireWarmSandbox(requireToolchain = true) {
  const { Sandbox } = await getSdk();
  const now = Date.now();

  if (warmSandbox && now - warmSandboxLastUsed < WARM_SANDBOX_IDLE_MS - 30_000) {
    try {
      warmSandboxLastUsed = now;
      if (now - warmSandboxLastUsed > 90_000) {
        await warmSandbox.extendTimeout(180_000).catch(() => {});
      }
      return warmSandbox;
    } catch {
      warmSandbox = null;
    }
  }

  if (warmSandboxPromise) {
    return await warmSandboxPromise;
  }

  warmSandboxPromise = (async () => {
    const baseSandboxName = (process.env.VERCEL_SANDBOX_BASE || DEFAULT_BASE_SANDBOX).trim();
    const commonOpts = {
      persistent: false,
      networkPolicy: 'deny-all',
      resources: { vcpus: 2 },
      timeout: WARM_SANDBOX_IDLE_MS,
    };

    let sbx;
    try {
      sbx = await Sandbox.fork({
        sourceSandbox: baseSandboxName,
        ...commonOpts,
      });
    } catch (err) {
      if (!requireToolchain) {
        sbx = await Sandbox.create(commonOpts);
      } else {
        throw err;
      }
    }
    warmSandbox = sbx;
    warmSandboxLastUsed = Date.now();
    return sbx;
  })();

  try {
    return await warmSandboxPromise;
  } finally {
    warmSandboxPromise = null;
  }
}

export async function getSandboxByName(name) {
  if (warmSandbox && warmSandbox.name === name) {
    warmSandboxLastUsed = Date.now();
    return warmSandbox;
  }
  const { Sandbox } = await getSdk();
  return await Sandbox.get({ name });
}

async function ensureSandboxBootstrapped(sandbox) {
  if (bootstrappedSandboxes.has(sandbox.name)) return;
  await sandbox.writeFiles([
    { path: '/tmp/_velora_pty_bridge.py', content: Buffer.from(SANDBOX_PTY_BRIDGE_PY, 'utf8') },
    { path: '/tmp/_velora_pty_tail.py', content: Buffer.from(SANDBOX_PTY_TAIL_PY, 'utf8') },
  ]);
  await sandbox.runCommand({
    cmd: 'mkdir',
    args: ['-p', '/tmp/velora-bin-cache'],
    timeoutMs: 5000,
  });
  bootstrappedSandboxes.add(sandbox.name);
}

async function prepareInSandbox(sandbox, { language, code, extractJavaClassName, parseErrorLines }) {
  const lang = String(language).toLowerCase();
  const spec = SANDBOX_SPECS[lang];
  if (!spec) {
    return { unsupported: true };
  }

  const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const runDir = `/tmp/vrun_${runId}`;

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

  const codeHash = createHash('sha256').update(`${lang}:${code}`).digest('hex').slice(0, 20);
  const cachedBinPath = spec.compiled
    ? `/tmp/velora-bin-cache/${lang}_${codeHash}${spec.binExt || ''}`
    : null;

  let compileTimeMs = 0;
  let compileWarnings = '';

  if (spec.compiled && cachedBinPath) {
    // Check if binary already exists in /tmp/velora-bin-cache to skip recompilation!
    const chk = await sandbox.runCommand({
      cmd: 'test',
      args: ['-f', cachedBinPath],
      timeoutMs: 4000,
    });

    if (chk.exitCode !== 0) {
      await sandbox.writeFiles([
        { path: `${runDir}/${fileName}`, content: Buffer.from(sourceText, 'utf8') },
      ]);
      const compileCmd = spec.compileCmd(fileName, cachedBinPath);
      const cStart = Date.now();
      const compileRes = await sandbox.runCommand({
        cmd: compileCmd[0],
        args: compileCmd.slice(1),
        cwd: runDir,
        timeoutMs: spec.compileTimeoutMs ?? 20_000,
      });
      compileTimeMs = Date.now() - cStart;
      const [cStdout, cStderr] = await Promise.all([
        compileRes.stdout().catch(() => ''),
        compileRes.stderr().catch(() => ''),
      ]);
      const combinedCompileErr = [cStderr, cStdout].filter(Boolean).join('\n');
      if (compileRes.exitCode !== 0) {
        await sandbox.runCommand({ cmd: 'rm', args: ['-rf', runDir], timeoutMs: 4000 }).catch(() => {});
        return {
          compileError: {
            stdout: '',
            stderr: truncateText(combinedCompileErr),
            exitCode: compileRes.exitCode ?? 1,
            durationMs: compileTimeMs,
            compileTimeMs,
            compileError: true,
            errorLines: parseErrorLines(combinedCompileErr, fileName),
          },
        };
      }
      compileWarnings = combinedCompileErr;
    } else {
      await sandbox.runCommand({ cmd: 'mkdir', args: ['-p', runDir], timeoutMs: 4000 });
    }
  } else {
    await sandbox.writeFiles([
      { path: `${runDir}/${fileName}`, content: Buffer.from(sourceText, 'utf8') },
    ]);
    if (spec.compileCmd) {
      // Java / Scala class compilation inside runDir
      const compileCmd =
        typeof spec.compileCmd === 'function'
          ? spec.compileCmd(fileName, cachedBinPath)
          : spec.compileCmd;
      const cStart = Date.now();
      const compileRes = await sandbox.runCommand({
        cmd: compileCmd[0],
        args: compileCmd.slice(1),
        cwd: runDir,
        timeoutMs: spec.compileTimeoutMs ?? 20_000,
      });
      compileTimeMs = Date.now() - cStart;
      const [cStdout, cStderr] = await Promise.all([
        compileRes.stdout().catch(() => ''),
        compileRes.stderr().catch(() => ''),
      ]);
      const combinedCompileErr = [cStderr, cStdout].filter(Boolean).join('\n');
      if (compileRes.exitCode !== 0) {
        await sandbox.runCommand({ cmd: 'rm', args: ['-rf', runDir], timeoutMs: 4000 }).catch(() => {});
        return {
          compileError: {
            stdout: '',
            stderr: truncateText(combinedCompileErr),
            exitCode: compileRes.exitCode ?? 1,
            durationMs: compileTimeMs,
            compileTimeMs,
            compileError: true,
            errorLines: parseErrorLines(combinedCompileErr, fileName),
          },
        };
      }
      compileWarnings = combinedCompileErr;
    }
  }

  const runCmd = spec.runCmd(fileName, code, extractJavaClassName, cachedBinPath);
  return {
    runId,
    runDir,
    fileName,
    runCmd,
    runTimeoutMs: spec.runTimeoutMs ?? 10_000,
    compileTimeMs,
    compileWarnings,
  };
}

export async function startSandboxInteractiveSession({
  language,
  code,
  extractJavaClassName,
  parseErrorLines,
}) {
  const lang = String(language).toLowerCase();
  const spec = SANDBOX_SPECS[lang];
  if (!spec) {
    return {
      immediate: {
        stdout: '',
        stderr: `Execution for "${language}" uses the Built-in Browser or is not supported in Sandbox.`,
        exitCode: 0,
        durationMs: 0,
      },
    };
  }

  let sandbox = await acquireWarmSandbox(Boolean(spec.requiresToolchainSnapshot));
  try {
    await ensureSandboxBootstrapped(sandbox);
  } catch {
    // Warm sandbox expired; recreate cleanly
    warmSandbox = null;
    bootstrappedSandboxes.delete(sandbox.name);
    sandbox = await acquireWarmSandbox(Boolean(spec.requiresToolchainSnapshot));
    await ensureSandboxBootstrapped(sandbox);
  }

  const prep = await prepareInSandbox(sandbox, {
    language: lang,
    code,
    extractJavaClassName,
    parseErrorLines,
  });

  if (prep.compileError) {
    return { immediate: prep.compileError };
  }
  if (prep.unsupported) {
    return {
      immediate: {
        stdout: '',
        stderr: `Execution for "${language}" uses the Built-in Browser.`,
        exitCode: 0,
        durationMs: 0,
      },
    };
  }

  await sandbox.runCommand({
    cmd: 'python3',
    args: ['-u', '/tmp/_velora_pty_bridge.py', prep.runDir, ...prep.runCmd],
    detached: true,
  });

  return {
    sessionId: `${sandbox.name}__${prep.runId}`,
    sandbox,
    runDir: prep.runDir,
    sourceName: prep.fileName,
    compileWarnings: prep.compileWarnings,
  };
}

export async function executeInVercelSandbox({
  language,
  code,
  stdin = '',
  extractJavaClassName,
  parseErrorLines,
}) {
  const lang = String(language).toLowerCase();
  const spec = SANDBOX_SPECS[lang];
  if (!spec) {
    return {
      stdout: '',
      stderr: `Execution for "${language}" uses the Built-in Browser or is not supported in Sandbox.`,
      exitCode: 0,
      durationMs: 0,
    };
  }

  let sandbox = await acquireWarmSandbox(Boolean(spec.requiresToolchainSnapshot));
  try {
    await ensureSandboxBootstrapped(sandbox);
  } catch {
    warmSandbox = null;
    bootstrappedSandboxes.delete(sandbox.name);
    sandbox = await acquireWarmSandbox(Boolean(spec.requiresToolchainSnapshot));
    await ensureSandboxBootstrapped(sandbox);
  }

  const startedAt = Date.now();
  const prep = await prepareInSandbox(sandbox, {
    language: lang,
    code,
    extractJavaClassName,
    parseErrorLines,
  });

  if (prep.compileError) {
    return prep.compileError;
  }
  if (prep.unsupported) {
    return {
      stdout: '',
      stderr: `Execution for "${language}" uses the Built-in Browser.`,
      exitCode: 0,
      durationMs: 0,
    };
  }

  try {
    await sandbox.writeFiles([
      { path: `${prep.runDir}/_stdin.txt`, content: Buffer.from(stdin || '', 'utf8') },
    ]);

    const runRes = await sandbox.runCommand({
      cmd: 'bash',
      args: ['-c', 'exec "$@" < _stdin.txt', '--', ...prep.runCmd],
      cwd: prep.runDir,
      timeoutMs: prep.runTimeoutMs,
    });

    const [stdoutRaw, stderrRaw] = await Promise.all([
      runRes.stdout().catch(() => ''),
      runRes.stderr().catch(() => ''),
    ]);

    const timedOut = runRes.exitCode === 137 || runRes.exitCode === 124;

    return {
      stdout: truncateText(stdoutRaw),
      stderr: truncateText(stderrRaw),
      exitCode: runRes.exitCode ?? (timedOut ? 124 : 1),
      durationMs: Date.now() - startedAt,
      timedOut,
      compileTimeMs: prep.compileTimeMs,
      compileWarnings: prep.compileWarnings,
      errorLines: parseErrorLines(stderrRaw, prep.fileName),
    };
  } finally {
    sandbox.runCommand({ cmd: 'rm', args: ['-rf', prep.runDir], timeoutMs: 4000 }).catch(() => {});
  }
}
