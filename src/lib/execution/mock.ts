import { LANGUAGES, getLanguage } from "@/lib/languages";
import {
  type ExecutionLanguage,
  type ExecutionProvider,
  type ExecutionRequest,
  type ExecutionResult,
  type ProviderHealth,
} from "./provider";

/**
 * Deterministic mock execution provider for offline unit tests and UI previews
 * when `EXECUTION_PROVIDER=mock`. Never runs untrusted code on the host.
 */
export class MockProvider implements ExecutionProvider {
  readonly name = "mock";

  async run(request: ExecutionRequest): Promise<ExecutionResult> {
    const lang = getLanguage(request.language);
    if (!lang) {
      return {
        stdout: "",
        stderr: "",
        compileOutput: "",
        exitCode: 1,
        timeMs: 1,
        memoryKb: 0,
        provider: this.name,
        error: `Unsupported language: ${request.language}`,
      };
    }

    const stdinNote = request.stdin?.trim()
      ? `\nStdin received: ${request.stdin.trim()}`
      : "";

    return {
      stdout: `[mock:${lang.id}] Simulated run of ${lang.fileName} (${request.code.length} bytes).${stdinNote}\nStart Piston with \`docker compose up -d\` for live sandbox execution.`,
      stderr: "",
      compileOutput: "",
      exitCode: 0,
      timeMs: 12,
      memoryKb: 1024,
      provider: this.name,
    };
  }

  async languages(): Promise<ExecutionLanguage[]> {
    return LANGUAGES.map((l) => ({
      id: l.id,
      version: l.pistonVersion,
    }));
  }

  async health(): Promise<ProviderHealth> {
    return {
      ok: true,
      provider: this.name,
      latencyMs: 1,
      message: "Mock execution provider active",
    };
  }
}
