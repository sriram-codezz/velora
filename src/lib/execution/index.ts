import { Judge0Provider } from "./judge0";
import { MockProvider } from "./mock";
import { PistonProvider } from "./piston";
import type { ExecutionProvider, ExecutionRequest, ExecutionResult } from "./provider";

export type ProviderKind = "piston" | "judge0" | "mock";

export function createProvider(kind: ProviderKind): ExecutionProvider {
  switch (kind) {
    case "judge0":
      return new Judge0Provider();
    case "mock":
      return new MockProvider();
    case "piston":
    default:
      return new PistonProvider();
  }
}

export function getConfiguredProviders(): ExecutionProvider[] {
  const configured = (process.env.EXECUTION_PROVIDER || "piston").toLowerCase();

  if (configured === "mock") {
    return [new MockProvider()];
  }

  if (configured === "judge0") {
    const providers: ExecutionProvider[] = [new Judge0Provider()];
    if (process.env.PISTON_URL) {
      providers.push(new PistonProvider());
    }
    return providers;
  }

  const providers: ExecutionProvider[] = [new PistonProvider()];
  if (process.env.JUDGE0_URL) {
    providers.push(new Judge0Provider());
  }
  return providers;
}

export async function runWithFailover(
  request: ExecutionRequest,
  providers: ExecutionProvider[] = getConfiguredProviders(),
): Promise<ExecutionResult> {
  let lastError: unknown;

  for (const provider of providers) {
    try {
      return await provider.run(request);
    } catch (err) {
      lastError = err;
    }
  }

  const detail =
    lastError instanceof Error
      ? lastError.message
      : "Execution engine is unavailable";

  return {
    stdout: "",
    stderr: "",
    compileOutput: "",
    exitCode: 1,
    timeMs: 0,
    memoryKb: 0,
    provider: providers[0]?.name ?? "piston",
    error: `Execution sandbox unreachable (${detail}). If running locally, start Piston via \`docker compose up -d\` or switch to Python / JavaScript to run directly in your browser.`,
  };
}

export type {
  ExecutionLanguage,
  ExecutionLimits,
  ExecutionProvider,
  ExecutionRequest,
  ExecutionResult,
  ProviderHealth,
} from "./provider";
export { DEFAULT_EXECUTION_LIMITS, truncateOutput } from "./provider";
