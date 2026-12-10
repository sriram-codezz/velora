export interface ExecutionLimits {
  cpuTimeMs: number;
  wallTimeMs: number;
  memoryBytes: number;
  maxOutputBytes: number;
  maxProcesses: number;
  maxFileSizeBytes: number;
}

export const DEFAULT_EXECUTION_LIMITS: ExecutionLimits = {
  cpuTimeMs: 5_000,
  wallTimeMs: 10_000,
  memoryBytes: 256 * 1024 * 1024, // 256 MB
  maxOutputBytes: 64 * 1024, // 64 KB
  maxProcesses: 64,
  maxFileSizeBytes: 10 * 1024 * 1024, // 10 MB
};

export interface ExecutionRequest {
  language: string;
  code: string;
  stdin?: string;
  limits?: Partial<ExecutionLimits>;
}

export interface ExecutionResult {
  stdout: string;
  stderr: string;
  compileOutput: string;
  exitCode: number;
  timeMs: number;
  memoryKb: number;
  timedOut?: boolean;
  provider: string;
  error?: string;
}

export interface ExecutionLanguage {
  id: string;
  version: string;
  aliases?: string[];
}

export interface ProviderHealth {
  ok: boolean;
  provider: string;
  latencyMs: number;
  message?: string;
}

export interface ExecutionProvider {
  readonly name: string;
  run(request: ExecutionRequest): Promise<ExecutionResult>;
  languages(): Promise<ExecutionLanguage[]>;
  health(): Promise<ProviderHealth>;
}

export function truncateOutput(
  text: string,
  maxBytes = DEFAULT_EXECUTION_LIMITS.maxOutputBytes,
): string {
  if (!text) return "";
  const encoder = new TextEncoder();
  const bytes = encoder.encode(text);
  if (bytes.byteLength <= maxBytes) {
    return text;
  }
  const sliced = new TextDecoder("utf-8", { fatal: false }).decode(
    bytes.subarray(0, maxBytes),
  );
  return `${sliced}\n\n[Output truncated at ${Math.round(maxBytes / 1024)} KB limit]`;
}

export function mergeLimits(
  overrides?: Partial<ExecutionLimits>,
): ExecutionLimits {
  return {
    ...DEFAULT_EXECUTION_LIMITS,
    ...overrides,
  };
}
