import { NextResponse } from "next/server";
import { buildAiCacheKey, getAiCache, setAiCache } from "@/lib/ai/cache";
import {
  analyzeCodeLocally,
  explainLinesLocally,
} from "@/lib/ai/local-analyzer";
import {
  ERROR_SPOTTER_SYSTEM_PROMPT,
  LINE_BY_LINE_SYSTEM_PROMPT,
  buildCodeAnalysisPrompt,
  buildErrorSpotterPrompt,
} from "@/lib/ai/prompts";
import {
  AiExplainRequestSchema,
  AiExplainResponseSchema,
  AiLineByLineResponseSchema,
} from "@/lib/ai/schemas";
import {
  AI_FAST_MODEL,
  AI_SMART_MODEL,
  ANTHROPIC_FAST_MODELS,
  ANTHROPIC_SMART_MODELS,
  generateStructuredWithRetry,
  getConfiguredAiProvider,
  isAiConfigured,
} from "@/lib/ai/service";
import { isSupportedLanguage } from "@/lib/languages";
import { checkRateLimit, getClientIp } from "@/lib/ratelimit";

export const maxDuration = 30;

export async function POST(request: Request) {
  const ip = getClientIp(request.headers);
  const rate = await checkRateLimit(`ai:${ip}`, 10, 60_000);

  const rateHeaders = {
    "X-RateLimit-Limit": String(rate.limit),
    "X-RateLimit-Remaining": String(rate.remaining),
    "X-RateLimit-Reset": String(Math.ceil(rate.resetAt / 1000)),
  };

  if (!rate.allowed) {
    return NextResponse.json(
      {
        error:
          "AI rate limit exceeded (10 requests per minute). Please wait a moment and try again.",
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

  const parsed = AiExplainRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid AI request." },
      { status: 400, headers: rateHeaders },
    );
  }

  const { language, code, stdin, stderr, compileOutput, mode } = parsed.data;
  const normalizedLang = language.toLowerCase();
  if (!isSupportedLanguage(normalizedLang)) {
    return NextResponse.json(
      { error: `Unsupported language: ${language}` },
      { status: 400, headers: rateHeaders },
    );
  }

  const provider = getConfiguredAiProvider();
  const cacheKey = buildAiCacheKey({
    kind: `${provider}:${mode}`,
    language: normalizedLang,
    code,
    stderr,
    compileOutput,
  });

  if (isAiConfigured()) {
    const cached = await getAiCache<Record<string, unknown>>(cacheKey);
    if (cached) {
      return NextResponse.json(
        { ...cached, mode, provider, cached: true },
        { status: 200, headers: rateHeaders },
      );
    }

    try {
      if (mode === "line-by-line") {
        const data = await generateStructuredWithRetry({
          modelId: AI_SMART_MODEL,
          fallbackModelIds: ANTHROPIC_SMART_MODELS,
          system: LINE_BY_LINE_SYSTEM_PROMPT,
          prompt: buildCodeAnalysisPrompt(normalizedLang, code),
          schema: AiLineByLineResponseSchema,
        });

        await setAiCache(cacheKey, data);
        return NextResponse.json(
          { ...data, mode, provider, cached: false },
          { status: 200, headers: rateHeaders },
        );
      }

      const data = await generateStructuredWithRetry({
        modelId: AI_FAST_MODEL,
        fallbackModelIds: ANTHROPIC_FAST_MODELS,
        system: ERROR_SPOTTER_SYSTEM_PROMPT,
        prompt: buildErrorSpotterPrompt({
          language: normalizedLang,
          code,
          stdin,
          compileOutput,
          stderr,
          mode,
        }),
        schema: AiExplainResponseSchema,
      });

      await setAiCache(cacheKey, data);
      return NextResponse.json(
        { ...data, mode, provider, cached: false },
        { status: 200, headers: rateHeaders },
      );
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : "Cloud AI unavailable";
      const localFallback =
        mode === "line-by-line"
          ? explainLinesLocally(normalizedLang, code)
          : analyzeCodeLocally({
              language: normalizedLang,
              code,
              stderr,
              compileOutput,
              mode,
            });

      return NextResponse.json(
        {
          ...localFallback,
          mode,
          provider: "local-analyzer",
          cached: false,
          notice: `Cloud AI (${provider}) failed (${reason}). Showing built-in static analysis instead.`,
        },
        { status: 200, headers: rateHeaders },
      );
    }
  }

  const localResult =
    mode === "line-by-line"
      ? explainLinesLocally(normalizedLang, code)
      : analyzeCodeLocally({
          language: normalizedLang,
          code,
          stderr,
          compileOutput,
          mode,
        });

  return NextResponse.json(
    {
      ...localResult,
      mode,
      provider: "local-analyzer",
      cached: false,
      notice:
        "Using built-in local analyzer. Add ANTHROPIC_API_KEY, GEMINI_API_KEY, or OPENAI_API_KEY in .env.local for cloud LLM reasoning.",
    },
    { status: 200, headers: rateHeaders },
  );
}
