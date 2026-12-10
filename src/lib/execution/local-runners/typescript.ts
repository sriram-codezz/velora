import { runJavaScriptInWorker } from "@/lib/execution/local-runners/javascript";
import type { ExecutionResult } from "@/lib/execution/provider";

/**
 * Transpiles TypeScript using the TypeScript compiler (loaded lazily) and
 * executes the resulting JavaScript in an isolated Web Worker.
 */
export async function runTypeScriptInWorker(
  code: string,
  stdin = "",
  timeoutMs = 5_000,
): Promise<ExecutionResult> {
  const ts = await import("typescript");
  const result = ts.transpileModule(code, {
    fileName: "index.ts",
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.None,
      jsx: ts.JsxEmit.None,
      esModuleInterop: true,
      removeComments: false,
    },
  });

  const errors = (result.diagnostics ?? []).filter(
    (d) => d.category === ts.DiagnosticCategory.Error,
  );

  if (errors.length > 0) {
    const formatted = errors
      .map((diag) => {
        const message = ts.flattenDiagnosticMessageText(diag.messageText, "\n");
        if (diag.file && typeof diag.start === "number") {
          const pos = diag.file.getLineAndCharacterOfPosition(diag.start);
          return `index.ts(${pos.line + 1},${pos.character + 1}): error TS${diag.code}: ${message}`;
        }
        return `index.ts: error TS${diag.code}: ${message}`;
      })
      .join("\n");

    return {
      stdout: "",
      stderr: "",
      compileOutput: formatted,
      exitCode: 1,
      timeMs: 1,
      memoryKb: 0,
      provider: "ts-browser-worker",
    };
  }

  const execResult = await runJavaScriptInWorker(
    result.outputText,
    stdin,
    timeoutMs,
  );

  return {
    ...execResult,
    provider: "ts-browser-worker",
  };
}
