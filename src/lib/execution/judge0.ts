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

interface Judge0SubmissionResponse {
  stdout: string | null;
  stderr: string | null;
  compile_output: string | null;
  message: string | null;
  time: string | null;
  memory: number | null;
  exit_code: number | null;
  status: {
    id: number;
    description: string;
  };
}

interface Judge0Language {
  id: number;
  name: string;
}

function encodeBase64(input: string): string {
  return Buffer.from(input, "utf8").toString("base64");
}

function decodeBase64(input: string | null | undefined): string {
  if (!input) return "";
  return Buffer.from(input, "base64").toString("utf8");
}

export class Judge0Provider implements ExecutionProvider {
  readonly name = "judge0";
  private readonly baseUrl: string;
  private readonly token?: string;

  constructor(
    baseUrl = process.env.JUDGE0_URL || "http://localhost:2358",
    token = process.env.JUDGE0_TOKEN,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.token = token || undefined;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const isRapidApi =
      this.baseUrl.includes("rapidapi.com") ||
      Boolean(process.env.JUDGE0_RAPIDAPI_HOST);
    if (isRapidApi) {
      const apiKey = this.token || process.env.RAPIDAPI_KEY;
      const host =
        process.env.JUDGE0_RAPIDAPI_HOST ||
        (() => {
          try {
            return new URL(this.baseUrl).host;
          } catch {
            return "judge0-ce.p.rapidapi.com";
          }
        })();
      if (apiKey) {
        h["X-RapidAPI-Key"] = apiKey;
      }
      h["X-RapidAPI-Host"] = host;
    } else if (this.token) {
      h["X-Auth-Token"] = this.token;
    }
    return h;
  }

  async run(request: ExecutionRequest): Promise<ExecutionResult> {
    const langConfig = getLanguage(request.language);
    if (!langConfig) {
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

    const response = await fetch(
      `${this.baseUrl}/submissions?base64_encoded=true&wait=true`,
      {
        method: "POST",
        headers: this.headers(),
        signal: AbortSignal.timeout(limits.wallTimeMs + 5_000),
        body: JSON.stringify({
          language_id: langConfig.judge0Id,
          source_code: encodeBase64(request.code),
          stdin: encodeBase64(request.stdin ?? ""),
          cpu_time_limit: limits.cpuTimeMs / 1000,
          wall_time_limit: limits.wallTimeMs / 1000,
          memory_limit: Math.round(limits.memoryBytes / 1024),
          max_processes_and_or_threads: limits.maxProcesses,
          max_file_size: Math.round(limits.maxFileSizeBytes / 1024),
        }),
      },
    );

    const elapsedMs = Date.now() - startedAt;

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(
        `Judge0 returned HTTP ${response.status}: ${text || response.statusText}`,
      );
    }

    const data = (await response.json()) as Judge0SubmissionResponse;
    const statusId = data.status?.id ?? 0;
    const timedOut = statusId === 5;
    const compileError = statusId === 6;

    const stdout = truncateOutput(decodeBase64(data.stdout), limits.maxOutputBytes);
    const stderr = truncateOutput(
      decodeBase64(data.stderr) || decodeBase64(data.message),
      limits.maxOutputBytes,
    );
    const compileOutput = truncateOutput(
      decodeBase64(data.compile_output),
      limits.maxOutputBytes,
    );

    const exitCode =
      typeof data.exit_code === "number"
        ? data.exit_code
        : statusId === 3
          ? 0
          : timedOut
            ? 124
            : compileError
              ? 1
              : 1;

    const timeMs = data.time
      ? Math.round(parseFloat(data.time) * 1000)
      : elapsedMs;

    return {
      stdout,
      stderr,
      compileOutput,
      exitCode,
      timeMs: Number.isFinite(timeMs) ? timeMs : elapsedMs,
      memoryKb: data.memory ?? 0,
      timedOut,
      provider: this.name,
    };
  }

  async languages(): Promise<ExecutionLanguage[]> {
    const response = await fetch(`${this.baseUrl}/languages`, {
      headers: this.headers(),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      throw new Error(`Judge0 languages failed with HTTP ${response.status}`);
    }
    const langs = (await response.json()) as Judge0Language[];
    return langs.map((item) => ({
      id: String(item.id),
      version: item.name,
    }));
  }

  async health(): Promise<ProviderHealth> {
    const startedAt = Date.now();
    try {
      const langs = await this.languages();
      return {
        ok: true,
        provider: this.name,
        latencyMs: Date.now() - startedAt,
        message: `${langs.length} languages available`,
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.name,
        latencyMs: Date.now() - startedAt,
        message: err instanceof Error ? err.message : "Judge0 unreachable",
      };
    }
  }
}
