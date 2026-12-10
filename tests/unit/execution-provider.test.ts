import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_EXECUTION_LIMITS,
  runWithFailover,
  truncateOutput,
} from "@/lib/execution";
import { MockProvider } from "@/lib/execution/mock";
import { PistonProvider } from "@/lib/execution/piston";
import type { ExecutionProvider } from "@/lib/execution/provider";

describe("ExecutionProvider & failover", () => {
  afterEach(() => {
    vi.restoreAllMocks();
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
});
