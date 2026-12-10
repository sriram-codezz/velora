import type { Sandbox as SandboxInstance } from "@vercel/sandbox";
import { getLanguage } from "@/lib/languages";
import {
  type ExecutionLanguage,
  type ExecutionProvider,
  type ExecutionRequest,
  type ExecutionResult,
  type ProviderHealth,
  mergeLimits,
  truncateOutput,
} from "./provider";

interface SandboxCommandSpec {
  compileCmd?: string[];
  runCmd: string[];
  compileTimeoutMs?: number;
  runTimeoutMs?: number;
  requiresToolchainSnapshot?: boolean;
}

const DEFAULT_BASE_SANDBOX = "velora-toolchain-v1";

const SANDBOX_SPECS: Record<string, SandboxCommandSpec> = {
  python: {
    runCmd: ["python3", "main.py"],
  },
  javascript: {
    runCmd: ["node", "index.js"],
  },
  typescript: {
    runCmd: ["bun", "run", "index.ts"],
  },
  c: {
    compileCmd: ["gcc", "-O2", "-Wall", "main.c", "-lm", "-o", "main"],
    runCmd: ["./main"],
    requiresToolchainSnapshot: true,
  },
  cpp: {
    compileCmd: ["g++", "-O2", "-std=c++17", "-Wall", "main.cpp", "-o", "main"],
    runCmd: ["./main"],
    requiresToolchainSnapshot: true,
  },
  java: {
    compileCmd: ["javac", "Main.java"],
    runCmd: ["java", "Main"],
    compileTimeoutMs: 20_000,
    runTimeoutMs: 12_000,
    requiresToolchainSnapshot: true,
  },
  go: {
    compileCmd: ["go", "build", "-o", "main", "main.go"],
    runCmd: ["./main"],
    compileTimeoutMs: 20_000,
    requiresToolchainSnapshot: true,
  },
  rust: {
    compileCmd: ["rustc", "main.rs", "-o", "main"],
    runCmd: ["./main"],
    compileTimeoutMs: 25_000,
    requiresToolchainSnapshot: true,
  },
  csharp: {
    compileCmd: ["mcs", "-out:main.exe", "Program.cs"],
    runCmd: ["mono", "main.exe"],
    compileTimeoutMs: 15_000,
    runTimeoutMs: 10_000,
    requiresToolchainSnapshot: true,
  },
  php: {
    runCmd: ["php", "main.php"],
    requiresToolchainSnapshot: true,
  },
  kotlin: {
    compileCmd: ["kotlinc", "Main.kt", "-include-runtime", "-d", "Main.jar"],
    runCmd: ["java", "-jar", "Main.jar"],
    compileTimeoutMs: 30_000,
    runTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
  },
  ruby: {
    runCmd: ["ruby", "main.rb"],
    requiresToolchainSnapshot: true,
  },
  swift: {
    compileCmd: ["swiftc", "main.swift", "-o", "main"],
    runCmd: ["./main"],
    compileTimeoutMs: 30_000,
    requiresToolchainSnapshot: true,
  },
  dart: {
    runCmd: ["dart", "run", "main.dart"],
    runTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
  },
  r: {
    runCmd: ["Rscript", "main.R"],
    runTimeoutMs: 12_000,
    requiresToolchainSnapshot: true,
  },
  bash: {
    runCmd: ["bash", "script.sh"],
  },
  sql: {
    runCmd: ["bash", "-c", "sqlite3 < query.sql"],
  },
  scala: {
    compileCmd: ["scalac", "Main.scala"],
    runCmd: ["scala", "Main"],
    compileTimeoutMs: 30_000,
    runTimeoutMs: 15_000,
    requiresToolchainSnapshot: true,
  },
  lua: {
    runCmd: ["lua5.4", "main.lua"],
    requiresToolchainSnapshot: true,
  },
  haskell: {
    compileCmd: ["ghc", "-O0", "-o", "main", "Main.hs"],
    runCmd: ["./main"],
    compileTimeoutMs: 30_000,
    requiresToolchainSnapshot: true,
  },
};

export function hasVercelSandboxAuth(): boolean {
  return Boolean(
    process.env.VERCEL_OIDC_TOKEN?.trim() ||
      process.env.VERCEL?.trim() ||
      process.env.VERCEL_ENV?.trim() ||
      (process.env.VERCEL_TOKEN?.trim() &&
        process.env.VERCEL_PROJECT_ID?.trim() &&
        process.env.VERCEL_TEAM_ID?.trim()),
  );
}

export class VercelSandboxProvider implements ExecutionProvider {
  readonly name = "vercel-sandbox";
  private readonly baseSandboxName: string;

  constructor(
    baseSandboxName = process.env.VERCEL_SANDBOX_BASE || DEFAULT_BASE_SANDBOX,
  ) {
    this.baseSandboxName = baseSandboxName;
  }

  private async createIsolatedSandbox(
    spec: SandboxCommandSpec,
  ): Promise<SandboxInstance> {
    const { Sandbox } = await import("@vercel/sandbox");
    const commonOpts = {
      persistent: false as const,
      networkPolicy: "deny-all" as const,
      resources: { vcpus: 2 },
      timeout: 60_000,
    };

    try {
      return await Sandbox.fork({
        sourceSandbox: this.baseSandboxName,
        ...commonOpts,
      });
    } catch (err) {
      if (!spec.requiresToolchainSnapshot) {
        return await Sandbox.create(commonOpts);
      }
      throw err;
    }
  }

  async run(request: ExecutionRequest): Promise<ExecutionResult> {
    const langConfig = getLanguage(request.language);
    const spec = langConfig ? SANDBOX_SPECS[langConfig.id] : undefined;

    if (!langConfig || !spec) {
      return {
        stdout: "",
        stderr: "",
        compileOutput: "",
        exitCode: 1,
        timeMs: 0,
        memoryKb: 0,
        provider: this.name,
        error: `Unsupported language: ${request.language}`,
      };
    }

    const limits = mergeLimits(request.limits);
    const startedAt = Date.now();
    const sandbox = await this.createIsolatedSandbox(spec);

    try {
      await sandbox.writeFiles([
        {
          path: langConfig.fileName,
          content: Buffer.from(request.code, "utf8"),
        },
        {
          path: "_stdin.txt",
          content: Buffer.from(request.stdin ?? "", "utf8"),
        },
      ]);

      let compileOutput = "";

      if (spec.compileCmd) {
        const compileRes = await sandbox.runCommand({
          cmd: spec.compileCmd[0],
          args: spec.compileCmd.slice(1),
          timeoutMs: spec.compileTimeoutMs ?? Math.max(limits.wallTimeMs, 15_000),
        });

        const [compileStderr, compileStdout] = await Promise.all([
          compileRes.stderr().catch(() => ""),
          compileRes.stdout().catch(() => ""),
        ]);

        compileOutput = truncateOutput(
          [compileStderr, compileStdout].filter(Boolean).join("\n"),
          limits.maxOutputBytes,
        );

        if (compileRes.exitCode !== 0) {
          return {
            stdout: "",
            stderr: "",
            compileOutput,
            exitCode: compileRes.exitCode ?? 1,
            timeMs: Date.now() - startedAt,
            memoryKb: 0,
            provider: this.name,
          };
        }
      }

      const runTimeoutMs = spec.runTimeoutMs ?? Math.max(limits.cpuTimeMs, 8_000);
      const runStartedAt = Date.now();
      const runRes = await sandbox.runCommand({
        cmd: "bash",
        args: ["-c", 'exec "$@" < _stdin.txt', "--", ...spec.runCmd],
        timeoutMs: runTimeoutMs,
      });

      const [stdoutRaw, stderrRaw] = await Promise.all([
        runRes.stdout().catch(() => ""),
        runRes.stderr().catch(() => ""),
      ]);

      const timedOut = runRes.exitCode === 137 || runRes.exitCode === 124;

      return {
        stdout: truncateOutput(stdoutRaw, limits.maxOutputBytes),
        stderr: truncateOutput(stderrRaw, limits.maxOutputBytes),
        compileOutput,
        exitCode: runRes.exitCode ?? (timedOut ? 124 : 1),
        timeMs: runRes.durationMs ?? Date.now() - runStartedAt,
        memoryKb: 0,
        timedOut,
        provider: this.name,
      };
    } finally {
      await sandbox.stop().catch(() => {});
    }
  }

  async languages(): Promise<ExecutionLanguage[]> {
    return Object.keys(SANDBOX_SPECS).map((id) => ({
      id,
      version: "vercel-sandbox",
    }));
  }

  async health(): Promise<ProviderHealth> {
    const ok = hasVercelSandboxAuth();
    return {
      ok,
      provider: this.name,
      latencyMs: 1,
      message: ok
        ? `Vercel Sandbox ready (base: ${this.baseSandboxName})`
        : "Vercel Sandbox credentials not present",
    };
  }
}
