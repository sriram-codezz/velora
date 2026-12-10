import { NextResponse } from "next/server";
import { z } from "zod";
import { parseCompilerDiagnostics } from "@/lib/execution/error-parser";
import { runWithFailover } from "@/lib/execution";
import { isSupportedLanguage } from "@/lib/languages";
import { checkRateLimit, getClientIp } from "@/lib/ratelimit";

export const maxDuration = 30;

const RunRequestSchema = z.object({
  language: z.string().trim().min(1).max(32),
  code: z.string().max(100_000, "Code exceeds 100 KB limit"),
  stdin: z.string().max(64_000, "Stdin exceeds 64 KB limit").optional().default(""),
});

export async function POST(request: Request) {
  const ip = getClientIp(request.headers);
  const rate = await checkRateLimit(`run:${ip}`, 30, 60_000);

  const rateHeaders = {
    "X-RateLimit-Limit": String(rate.limit),
    "X-RateLimit-Remaining": String(rate.remaining),
    "X-RateLimit-Reset": String(Math.ceil(rate.resetAt / 1000)),
  };

  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: "Rate limit exceeded (30 runs per minute). Please wait a moment and try again.",
      },
      {
        status: 429,
        headers: {
          ...rateHeaders,
          "Retry-After": "60",
        },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400, headers: rateHeaders },
    );
  }

  const parsed = RunRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid request payload.",
      },
      { status: 400, headers: rateHeaders },
    );
  }

  const { language, code, stdin } = parsed.data;
  const normalizedLang = language.toLowerCase();

  if (!isSupportedLanguage(normalizedLang)) {
    return NextResponse.json(
      { error: `Unsupported language: ${language}` },
      { status: 400, headers: rateHeaders },
    );
  }

  const result = await runWithFailover({
    language: normalizedLang,
    code,
    stdin,
  });

  const diagnosticSource = [result.compileOutput, result.stderr]
    .filter(Boolean)
    .join("\n");
  const diagnostics =
    result.exitCode !== 0 && diagnosticSource
      ? parseCompilerDiagnostics(normalizedLang, diagnosticSource, code)
      : [];

  return NextResponse.json(
    {
      ...result,
      diagnostics,
    },
    {
      status: result.error ? 503 : 200,
      headers: rateHeaders,
    },
  );
}
