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

interface PistonStage {
  stdout?: string;
  stderr?: string;
  output?: string;
  code?: number | null;
  signal?: string | null;
  status?: string | null;
  memory?: number;
  cpu_time?: number;
  wall_time?: number;
}

interface PistonExecuteResponse {
  language: string;
  version: string;
  compile?: PistonStage;
  run: PistonStage;
}

interface PistonRuntime {
  language: string;
  version: string;
  aliases?: string[];
}

export class PistonProvider implements ExecutionProvider {
  readonly name = "piston";
  private readonly baseUrl: string;
  private readonly token?: string;

  constructor(
    baseUrl = process.env.PISTON_URL || "http://localhost:2000",
    token = process.env.PISTON_TOKEN,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.token = token || undefined;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.token) {
      h["Authorization"] = `Bearer ${this.token}`;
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

    const response = await fetch(`${this.baseUrl}/api/v2/execute`, {
      method: "POST",
      headers: this.headers(),
      signal: AbortSignal.timeout(limits.wallTimeMs + 5_000),
      body: JSON.stringify({
        language: langConfig.pistonName,
        version: langConfig.pistonVersion,
        files: [{ name: langConfig.fileName, content: request.code }],
        stdin: request.stdin ?? "",
        compile_timeout: limits.wallTimeMs,
        run_timeout: limits.cpuTimeMs,
        compile_memory_limit: limits.memoryBytes,
        run_memory_limit: limits.memoryBytes,
        compile_cpu_time: limits.cpuTimeMs,
        run_cpu_time: limits.cpuTimeMs,
      }),
    });

    const elapsedMs = Date.now() - startedAt;

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(
        `Piston returned HTTP ${response.status}: ${text || response.statusText}`,
      );
    }

    const data = (await response.json()) as PistonExecuteResponse;
    const compileFailed =
      data.compile &&
      typeof data.compile.code === "number" &&
      data.compile.code !== 0;

    const compileOutput = data.compile
      ? truncateOutput(
          data.compile.output ||
            [data.compile.stdout, data.compile.stderr].filter(Boolean).join("\n"),
          limits.maxOutputBytes,
        )
      : "";

    if (compileFailed) {
      return {
        stdout: "",
        stderr: "",
        compileOutput,
        exitCode: data.compile?.code ?? 1,
        timeMs: Math.round(data.compile?.wall_time ?? elapsedMs),
        memoryKb: Math.round((data.compile?.memory ?? 0) / 1024),
        provider: this.name,
      };
    }

    const timedOut =
      data.run?.status === "TO" ||
      data.run?.signal === "SIGKILL" ||
      data.run?.signal === "SIGTERM";

    const exitCode =
      typeof data.run?.code === "number"
        ? data.run.code
        : timedOut
          ? 124
          : 1;

    return {
      stdout: truncateOutput(data.run?.stdout ?? "", limits.maxOutputBytes),
      stderr: truncateOutput(data.run?.stderr ?? "", limits.maxOutputBytes),
      compileOutput,
      exitCode,
      timeMs: Math.round(data.run?.wall_time ?? elapsedMs),
      memoryKb: Math.round((data.run?.memory ?? 0) / 1024),
      timedOut,
      provider: this.name,
    };
  }

  async languages(): Promise<ExecutionLanguage[]> {
    const response = await fetch(`${this.baseUrl}/api/v2/runtimes`, {
      headers: this.headers(),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      throw new Error(`Piston runtimes failed with HTTP ${response.status}`);
    }
    const runtimes = (await response.json()) as PistonRuntime[];
    return runtimes.map((rt) => ({
      id: rt.language,
      version: rt.version,
      aliases: rt.aliases,
    }));
  }

  async health(): Promise<ProviderHealth> {
    const startedAt = Date.now();
    try {
      const runtimes = await this.languages();
      return {
        ok: true,
        provider: this.name,
        latencyMs: Date.now() - startedAt,
        message: `${runtimes.length} runtimes available`,
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.name,
        latencyMs: Date.now() - startedAt,
        message: err instanceof Error ? err.message : "Piston unreachable",
      };
    }
  }
}
