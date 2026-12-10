import { Judge0Provider } from "./judge0";
import { MockProvider } from "./mock";
import { PistonProvider } from "./piston";
import type { ExecutionProvider, ExecutionRequest, ExecutionResult } from "./provider";
import { VercelSandboxProvider, hasVercelSandboxAuth } from "./vercel-sandbox";

export type ProviderKind = "piston" | "judge0" | "vercel-sandbox" | "mock";

export function isHostedRuntime(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.RAILWAY_ENVIRONMENT ||
      process.env.FLY_APP_NAME,
  );
}

export function hasRemoteExecutionConfig(): boolean {
  return Boolean(
    process.env.EXECUTION_PROVIDER?.trim() ||
      process.env.PISTON_URL?.trim() ||
      process.env.JUDGE0_URL?.trim(),
  );
}

export function createProvider(kind: ProviderKind): ExecutionProvider {
  switch (kind) {
    case "judge0":
      return new Judge0Provider();
    case "vercel-sandbox":
      return new VercelSandboxProvider();
    case "mock":
      return new MockProvider();
    case "piston":
    default:
      return new PistonProvider();
  }
}

export function getConfiguredProviders(): ExecutionProvider[] {
  const configured = (process.env.EXECUTION_PROVIDER || "").trim().toLowerCase();

  if (configured === "mock") {
    return [new MockProvider()];
  }

  if (configured === "vercel-sandbox") {
    return [new VercelSandboxProvider()];
  }

  if (configured === "judge0") {
    const providers: ExecutionProvider[] = [new Judge0Provider()];
    if (process.env.PISTON_URL) {
      providers.push(new PistonProvider());
    }
    return providers;
  }

  if (configured === "piston") {
    const providers: ExecutionProvider[] = [new PistonProvider()];
    if (process.env.JUDGE0_URL) {
      providers.push(new Judge0Provider());
    }
    return providers;
  }

  if (!process.env.PISTON_URL?.trim() && process.env.JUDGE0_URL?.trim()) {
    return [new Judge0Provider()];
  }

  if (isHostedRuntime() && !hasRemoteExecutionConfig()) {
    return hasVercelSandboxAuth() ? [new VercelSandboxProvider()] : [];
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
  if (providers.length === 0) {
    return {
      stdout: "",
      stderr: "",
      compileOutput: "",
      exitCode: 1,
      timeMs: 0,
      memoryKb: 0,
      provider: "vercel-browser-only",
      error:
        "No remote compiler backend is configured for this deployment. Python, JavaScript, and TypeScript run directly in your browser. To compile other languages (C, C++, Java, Go, Rust, etc.) on Vercel, set PISTON_URL or JUDGE0_URL (or EXECUTION_PROVIDER=mock) in Environment Variables.",
    };
  }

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
    error: `Execution sandbox unreachable (${detail}). If running locally, start Piston via \`docker compose up -d\`, or switch to Python / JavaScript / TypeScript to run directly in your browser.`,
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
