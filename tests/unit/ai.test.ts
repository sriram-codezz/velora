import { describe, expect, it, vi } from "vitest";
import { applyLineFix } from "@/components/ai-panel/DiffPreviewModal";
import { buildAiCacheKey } from "@/lib/ai/cache";
import {
  analyzeCodeLocally,
  buildFlowchartLocally,
  explainLinesLocally,
} from "@/lib/ai/local-analyzer";
import { flowchartToMermaid } from "@/lib/ai/mermaid";
import {
  AiExplainRequestSchema,
  type FlowchartGraph,
  FlowchartGraphSchema,
  MAX_AI_CODE_CHARS,
} from "@/lib/ai/schemas";
import { generateStructuredWithRetry } from "@/lib/ai/service";
import { z } from "zod";

describe("AI schemas, Mermaid export, cache, retry, and local analyzer", () => {
  it("enforces the 20,000-character input cap on AI requests", () => {
    const valid = AiExplainRequestSchema.safeParse({
      language: "python",
      code: "print(1)",
    });
    expect(valid.success).toBe(true);

    const oversized = AiExplainRequestSchema.safeParse({
      language: "python",
      code: "x".repeat(MAX_AI_CODE_CHARS + 1),
    });
    expect(oversized.success).toBe(false);
  });

  it("deterministically converts validated FlowchartGraph JSON to Mermaid syntax", () => {
    const graph: FlowchartGraph = {
      title: "Factorial",
      summary: "Computes factorial iteratively.",
      detectedConcepts: ["loops", "integers"],
      complexity: { time: "O(n)", space: "O(1)" },
      nodes: [
        { id: "1start", kind: "start", label: "Start", startLine: 1, endLine: 1 },
        { id: "check", kind: "decision", label: "n <= 1?", startLine: 2, endLine: 2 },
        { id: "loop1", kind: "loop", label: "Multiply acc", startLine: 3, endLine: 4 },
        { id: "print_res", kind: "io", label: "Print result", startLine: 5, endLine: 5 },
        { id: "done", kind: "end", label: "Return", startLine: 6, endLine: 6 },
      ],
      edges: [
        { id: "e1", source: "1start", target: "check" },
        { id: "e2", source: "check", target: "loop1", label: "false" },
        { id: "e3", source: "loop1", target: "print_res" },
        { id: "e4", source: "print_res", target: "done" },
      ],
    };

    const mermaid = flowchartToMermaid(graph);
    expect(mermaid).toContain("flowchart TD");
    expect(mermaid).toContain('n_1start(["Start"])');
    expect(mermaid).toContain('check{"n &lt;= 1?"}');
    expect(mermaid).toContain('loop1{{"Multiply acc"}}');
    expect(mermaid).toContain('print_res[/"Print result"/]');
    expect(mermaid).toContain("check -->|false| loop1");
  });

  it("produces stable SHA-256 cache keys sensitive to code and stderr", () => {
    const key1 = buildAiCacheKey({
      kind: "explain",
      language: "c",
      code: "int main(){}",
      stderr: "error",
    });
    const key2 = buildAiCacheKey({
      kind: "explain",
      language: "c",
      code: "int main(){}",
      stderr: "error",
    });
    const key3 = buildAiCacheKey({
      kind: "explain",
      language: "c",
      code: "int main(){return 0;}",
      stderr: "error",
    });

    expect(key1).toBe(key2);
    expect(key1).not.toBe(key3);
    expect(key1.startsWith("velora:ai:explain:")).toBe(true);
  });

  it("retries once when structured AI output fails validation and succeeds on retry", async () => {
    const TestSchema = z.object({ ok: z.boolean(), count: z.number() });
    const generateMock = vi
      .fn()
      .mockResolvedValueOnce({ object: { ok: "not-a-bool" } })
      .mockResolvedValueOnce({ object: { ok: true, count: 3 } });

    const output = await generateStructuredWithRetry({
      modelId: "test-model",
      system: "sys",
      prompt: "prompt",
      schema: TestSchema,
      generateFn: generateMock as never,
    });

    expect(generateMock).toHaveBeenCalledTimes(2);
    expect(output).toEqual({ ok: true, count: 3 });
  });

  it("falls back to next candidate model ID if primary model returns 404 not_found", async () => {
    const TestSchema = z.object({ ok: z.boolean() });
    const generateMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("404 model_not_found"))
      .mockResolvedValueOnce({ object: { ok: true } });

    const output = await generateStructuredWithRetry({
      modelId: "retired-model",
      fallbackModelIds: ["claude-sonnet-4-5"],
      system: "sys",
      prompt: "prompt",
      schema: TestSchema,
      generateFn: generateMock as never,
    });

    expect(generateMock).toHaveBeenCalledTimes(2);
    expect(output).toEqual({ ok: true });
  });

  it("applyLineFix replaces exact 1-based line ranges cleanly", () => {
    const source = [
      "int n = 5;",
      "for (int i = 0; i <= n; i++) {",
      '  printf("%d", arr[i]);',
      "}",
    ].join("\n");

    const fixed = applyLineFix(source, {
      startLine: 2,
      endLine: 2,
      replacement: "for (int i = 0; i < n; i++) {",
    });

    expect(fixed).toBe(
      [
        "int n = 5;",
        "for (int i = 0; i < n; i++) {",
        '  printf("%d", arr[i]);',
        "}",
      ].join("\n"),
    );
  });

  it("local analyzer detects static bugs with reviewable fixes and builds valid flowcharts", () => {
    const pythonBug = "def greet(name)\n    print(name)";
    const analysis = analyzeCodeLocally({
      language: "python",
      code: pythonBug,
      mode: "find-bugs",
    });

    expect(analysis.issues.length).toBeGreaterThan(0);
    expect(analysis.issues[0]?.fix?.replacement).toBe("def greet(name):");

    const lineSteps = explainLinesLocally(
      "python",
      "def greet(name):\n    print(name)",
    );
    expect(lineSteps.steps.length).toBe(2);

    const sampleCode = [
      "for i in range(5):",
      "    if i % 2 == 0:",
      "        print(i)",
    ].join("\n");
    const graph = buildFlowchartLocally("python", sampleCode);
    expect(FlowchartGraphSchema.safeParse(graph).success).toBe(true);
    expect(graph.complexity.time).toBe("O(n)");
    expect(flowchartToMermaid(graph)).toContain("flowchart TD");
  });
});
