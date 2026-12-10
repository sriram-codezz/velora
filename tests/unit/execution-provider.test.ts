import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_EXECUTION_LIMITS,
  getConfiguredProviders,
  runWithFailover,
  truncateOutput,
} from "@/lib/execution";
import { Judge0Provider } from "@/lib/execution/judge0";
import {
  PYTHON_RUNNER_SCRIPT,
  buildPyodideWorkerScript,
} from "@/lib/execution/local-runners/python";
import { runTypeScriptInWorker } from "@/lib/execution/local-runners/typescript";
import { MockProvider } from "@/lib/execution/mock";
import { PistonProvider } from "@/lib/execution/piston";
import type { ExecutionProvider } from "@/lib/execution/provider";

describe("ExecutionProvider & failover", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("truncates output larger than 64 KB", () => {
    const oversized = "a".repeat(DEFAULT_EXECUTION_LIMITS.maxOutputBytes + 100);
    const truncated = truncateOutput(oversized);
    expect(truncated.length).toBeLessThan(oversized.length);
    expect(truncated).toContain("[Output truncated at 64 KB limit]");
  });

  it("fails over to the backup provider when the primary throws", async () => {
    const failingPrimary: ExecutionProvider = {
      name: "piston",
      async run() {
        throw new Error("Connection refused");
      },
      async languages() {
        return [];
      },
      async health() {
        return { ok: false, provider: "piston", latencyMs: 5 };
      },
    };

    const result = await runWithFailover(
      { language: "python", code: "print(1)" },
      [failingPrimary, new MockProvider()],
    );

    expect(result.exitCode).toBe(0);
    expect(result.provider).toBe("mock");
    expect(result.stdout).toContain("[mock:python]");
  });

  it("returns an actionable error if all providers fail", async () => {
    const downProvider: ExecutionProvider = {
      name: "piston",
      async run() {
        throw new Error("ECONNREFUSED");
      },
      async languages() {
        return [];
      },
      async health() {
        return { ok: false, provider: "piston", latencyMs: 1 };
      },
    };

    const result = await runWithFailover(
      { language: "python", code: "print(1)" },
      [downProvider],
    );

    expect(result.exitCode).toBe(1);
    expect(result.error).toContain("Execution sandbox unreachable");
    expect(result.error).toContain("ECONNREFUSED");
  });

  it("PistonProvider maps compile errors and resource limits properly", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        language: "c",
        version: "10.2.0",
        compile: {
          code: 1,
          stderr: "main.c:1:1: error: expected ';'",
          output: "main.c:1:1: error: expected ';'",
          wall_time: 42,
        },
        run: {
          stdout: "",
          stderr: "",
          code: null,
        },
      }),
    });

    vi.stubGlobal("fetch", fetchMock);

    const piston = new PistonProvider("http://piston.test:2000", "secret-token");
    const result = await piston.run({
      language: "c",
      code: "int main() { return 0 }",
      stdin: "",
    });

    expect(result.exitCode).toBe(1);
    expect(result.compileOutput).toContain("error: expected ';'");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://piston.test:2000/api/v2/execute");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer secret-token",
    );
  });

  it("selects vercel-sandbox automatically on Vercel when no remote sandbox URL is configured", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("EXECUTION_PROVIDER", "");
    vi.stubEnv("PISTON_URL", "");
    vi.stubEnv("JUDGE0_URL", "");

    const providers = getConfiguredProviders();
    expect(providers.map((p) => p.name)).toEqual(["vercel-sandbox"]);
    const health = await providers[0].health();
    expect(health.ok).toBe(true);
  });

  it("returns actionable message when runWithFailover receives no providers", async () => {
    const result = await runWithFailover(
      { language: "c", code: "int main() { return 0; }" },
      [],
    );
    expect(result.exitCode).toBe(1);
    expect(result.provider).toBe("vercel-browser-only");
    expect(result.error).toContain("No remote compiler backend is configured");
  });

  it("uses Judge0 directly when JUDGE0_URL is set without PISTON_URL", () => {
    vi.stubEnv("EXECUTION_PROVIDER", "");
    vi.stubEnv("PISTON_URL", "");
    vi.stubEnv("JUDGE0_URL", "https://judge0-ce.p.rapidapi.com");

    const providers = getConfiguredProviders();
    expect(providers.map((p) => p.name)).toEqual(["judge0"]);
  });

  it("sends RapidAPI headers when Judge0Provider targets rapidapi.com", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        stdout: Buffer.from("ok\n").toString("base64"),
        stderr: null,
        compile_output: null,
        message: null,
        time: "0.01",
        memory: 1024,
        exit_code: 0,
        status: { id: 3, description: "Accepted" },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const judge0 = new Judge0Provider(
      "https://judge0-ce.p.rapidapi.com",
      "rapid-key-123",
    );
    const result = await judge0.run({ language: "c", code: "int main(){}" });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("ok\n");
    const [, init] = fetchMock.mock.calls[0];
    const headers = init.headers as Record<string, string>;
    expect(headers["X-RapidAPI-Key"]).toBe("rapid-key-123");
    expect(headers["X-RapidAPI-Host"]).toBe("judge0-ce.p.rapidapi.com");
  });

  it("reports TypeScript syntax diagnostics from runTypeScriptInWorker", async () => {
    const result = await runTypeScriptInWorker("const x: number = ;");
    expect(result.exitCode).toBe(1);
    expect(result.provider).toBe("ts-browser-worker");
    expect(result.compileOutput).toContain("index.ts(");
    expect(result.compileOutput).toContain("error TS");
  });

  it("serializes Pyodide runner Python script without unterminated string literals", () => {
    const workerScript = buildPyodideWorkerScript();
    expect(() => new Function(workerScript)).not.toThrow();
    expect(PYTHON_RUNNER_SCRIPT).toContain('_stdout.write(val + "\\n")');
    expect(workerScript).toContain('val + \\"\\\\n\\"');
  });
});
