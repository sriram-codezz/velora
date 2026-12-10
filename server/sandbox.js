import * as esbuild from 'esbuild';

const DEFAULT_BASE_SANDBOX = 'velora-toolchain-v1';
const MAX_OUTPUT_BYTES = 256 * 1024;

const SANDBOX_SPECS = {
  c: {
    fileName: 'main.c',
    compileCmd: ['gcc', '-O0', '-Wall', 'main.c', '-lm', '-o', 'main'],
    runCmd: ['./main'],
    requiresToolchainSnapshot: true,
  },
  cpp: {
    fileName: 'main.cpp',
    compileCmd: ['g++', '-std=c++17', '-O0', '-Wall', 'main.cpp', '-o', 'main'],
    runCmd: ['./main'],
    requiresToolchainSnapshot: true,
  },
  python: {
    fileName: 'main.py',
    runCmd: ['python3', '-u', 'main.py'],
  },
  javascript: {
    fileName: 'main.mjs',
    runCmd: ['node', 'main.mjs'],
  },
  typescript: {
    fileName: 'main.mjs',
    runCmd: ['node', 'main.mjs'],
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
    runCmd: ['bash', '-c', 'sqlite3 < query.sql'],
  },
  bash: {
    fileName: 'script.sh',
    runCmd: ['bash', 'script.sh'],
  },
  go: {
    fileName: 'main.go',
    compileCmd: ['go', 'build', '-o', 'main', 'main.go'],
    runCmd: ['./main'],
    compileTimeoutMs: 20_000,
    requiresToolchainSnapshot: true,
  },
  rust: {
    fileName: 'main.rs',
    compileCmd: ['rustc', 'main.rs', '-o', 'main'],
    runCmd: ['./main'],
    compileTimeoutMs: 25_000,
    requiresToolchainSnapshot: true,
  },
  php: {
    fileName: 'main.php',
    runCmd: ['php', 'main.php'],
    requiresToolchainSnapshot: true,
  },
  ruby: {
    fileName: 'main.rb',
    runCmd: ['ruby', 'main.rb'],
    requiresToolchainSnapshot: true,
  },
  csharp: {
    fileName: 'Program.cs',
    compileCmd: ['mcs', '-out:main.exe', 'Program.cs'],
    runCmd: ['mono', 'main.exe'],
    compileTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
  },
  kotlin: {
    fileName: 'Main.kt',
    compileCmd: ['kotlinc', 'Main.kt', '-include-runtime', '-d', 'Main.jar'],
    runCmd: ['java', '-jar', 'Main.jar'],
    compileTimeoutMs: 30_000,
    runTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
  },
  swift: {
    fileName: 'main.swift',
    compileCmd: ['swiftc', 'main.swift', '-o', 'main'],
    runCmd: ['./main'],
    compileTimeoutMs: 30_000,
    requiresToolchainSnapshot: true,
  },
  dart: {
    fileName: 'main.dart',
    runCmd: ['dart', 'run', 'main.dart'],
    runTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
  },
  lua: {
    fileName: 'main.lua',
    runCmd: ['lua5.4', 'main.lua'],
    requiresToolchainSnapshot: true,
  },
  r: {
    fileName: 'main.R',
    runCmd: ['Rscript', 'main.R'],
    runTimeoutMs: 12_000,
    requiresToolchainSnapshot: true,
  },
  perl: {
    fileName: 'main.pl',
    runCmd: ['perl', 'main.pl'],
  },
  haskell: {
    fileName: 'Main.hs',
    compileCmd: ['ghc', '-O0', '-o', 'main', 'Main.hs'],
    runCmd: ['./main'],
    compileTimeoutMs: 30_000,
    requiresToolchainSnapshot: true,
  },
  scala: {
    fileName: 'Main.scala',
    compileCmd: ['scalac', 'Main.scala'],
    runCmd: ['scala', 'Main'],
    compileTimeoutMs: 30_000,
    runTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
  },
};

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
      version: `Vercel Sandbox (${process.env.VERCEL_SANDBOX_BASE || DEFAULT_BASE_SANDBOX})`,
    };
  }
  return out;
}

function truncateText(str) {
  if (!str) return '';
  if (str.length <= MAX_OUTPUT_BYTES) return str;
  return `${str.slice(0, MAX_OUTPUT_BYTES)}\n\n[Output truncated at 256 KB]`;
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

  const { Sandbox } = await import('./vercel-sandbox-sdk.mjs');
  const baseSandboxName = (process.env.VERCEL_SANDBOX_BASE || DEFAULT_BASE_SANDBOX).trim();

  const commonOpts = {
    persistent: false,
    networkPolicy: 'deny-all',
    resources: { vcpus: 2 },
    timeout: 60_000,
  };

  let sandbox;
  try {
    sandbox = await Sandbox.fork({
      sourceSandbox: baseSandboxName,
      ...commonOpts,
    });
  } catch (err) {
    if (!spec.requiresToolchainSnapshot) {
      sandbox = await Sandbox.create(commonOpts);
    } else {
      throw err;
    }
  }

  const startedAt = Date.now();
  try {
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

    await sandbox.writeFiles([
      { path: fileName, content: Buffer.from(sourceText, 'utf8') },
      { path: '_stdin.txt', content: Buffer.from(stdin || '', 'utf8') },
    ]);

    let compileTimeMs = 0;
    let compileWarnings = '';

    if (spec.compileCmd) {
      const compileCmd =
        typeof spec.compileCmd === 'function'
          ? spec.compileCmd(fileName)
          : spec.compileCmd;

      const compileStart = Date.now();
      const compileRes = await sandbox.runCommand({
        cmd: compileCmd[0],
        args: compileCmd.slice(1),
        timeoutMs: spec.compileTimeoutMs ?? 20_000,
      });
      compileTimeMs = Date.now() - compileStart;

      const [cStdout, cStderr] = await Promise.all([
        compileRes.stdout().catch(() => ''),
        compileRes.stderr().catch(() => ''),
      ]);

      const combinedCompileErr = [cStderr, cStdout].filter(Boolean).join('\n');
      if (compileRes.exitCode !== 0) {
        return {
          stdout: '',
          stderr: truncateText(combinedCompileErr),
          exitCode: compileRes.exitCode ?? 1,
          durationMs: Date.now() - startedAt,
          compileTimeMs,
          compileError: true,
          errorLines: parseErrorLines(combinedCompileErr, fileName),
        };
      }
      compileWarnings = combinedCompileErr;
    }

    const runCmd =
      typeof spec.runCmd === 'function'
        ? spec.runCmd(fileName, code, extractJavaClassName)
        : spec.runCmd;

    const runRes = await sandbox.runCommand({
      cmd: 'bash',
      args: ['-c', 'exec "$@" < _stdin.txt', '--', ...runCmd],
      timeoutMs: spec.runTimeoutMs ?? 10_000,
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
      compileTimeMs,
      compileWarnings,
      errorLines: parseErrorLines(stderrRaw, fileName),
    };
  } finally {
    await sandbox.stop().catch(() => {});
  }
}
