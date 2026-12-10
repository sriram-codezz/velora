import { describe, expect, it } from "vitest";
import { DEFAULT_EXECUTION_LIMITS, runWithFailover } from "@/lib/execution";
import { LANGUAGES } from "@/lib/languages";
import { GOLDEN_SPECS } from "../golden/cases";

const RUN_LIVE_GOLDEN = process.env.RUN_GOLDEN === "1";

describe("Golden language matrix", () => {
  it("provides all 7 golden scenario specs for every supported language", () => {
    expect(GOLDEN_SPECS.length).toBe(LANGUAGES.length);
    for (const spec of GOLDEN_SPECS) {
      expect(spec.helloWorld.code.length).toBeGreaterThan(0);
      expect(spec.stdinEcho.code.length).toBeGreaterThan(0);
      expect(spec.compileOrSyntaxError.code.length).toBeGreaterThan(0);
      expect(spec.runtimeError.code.length).toBeGreaterThan(0);
      expect(spec.infiniteLoop.code.length).toBeGreaterThan(0);
      expect(spec.memoryBlowup.code.length).toBeGreaterThan(0);
      expect(spec.hugeOutput.code.length).toBeGreaterThan(0);
    }
  });

  const liveIt = RUN_LIVE_GOLDEN ? it : it.skip;

  for (const spec of GOLDEN_SPECS.slice(0, 10)) {
    liveIt(
      `[live engine] executes golden suite for ${spec.language}`,
      async () => {
        const hello = await runWithFailover({
          language: spec.language,
          code: spec.helloWorld.code,
        });
        expect(hello.exitCode).toBe(0);
        if (spec.helloWorld.expectedStdout) {
          expect(hello.stdout).toContain(spec.helloWorld.expectedStdout);
        }

        const echo = await runWithFailover({
          language: spec.language,
          code: spec.stdinEcho.code,
          stdin: spec.stdinEcho.stdin,
        });
        expect(echo.exitCode).toBe(0);
        if (spec.stdinEcho.expectedStdout) {
          expect(echo.stdout).toContain(spec.stdinEcho.expectedStdout);
        }

        const compileErr = await runWithFailover({
          language: spec.language,
          code: spec.compileOrSyntaxError.code,
        });
        expect(compileErr.exitCode).not.toBe(0);

        const runtimeErr = await runWithFailover({
          language: spec.language,
          code: spec.runtimeError.code,
        });
        expect(runtimeErr.exitCode).not.toBe(0);

        const loop = await runWithFailover({
          language: spec.language,
          code: spec.infiniteLoop.code,
        });
        expect(loop.timedOut || loop.exitCode !== 0).toBe(true);

        const huge = await runWithFailover({
          language: spec.language,
          code: spec.hugeOutput.code,
        });
        expect(Buffer.byteLength(huge.stdout, "utf8")).toBeLessThanOrEqual(
          DEFAULT_EXECUTION_LIMITS.maxOutputBytes + 256,
        );
      },
      30_000,
    );
  }
});
