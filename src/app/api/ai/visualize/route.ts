import { NextResponse } from "next/server";
import { buildAiCacheKey, getAiCache, setAiCache } from "@/lib/ai/cache";
import { buildFlowchartLocally } from "@/lib/ai/local-analyzer";
import { flowchartToMermaid } from "@/lib/ai/mermaid";
import { FLOWCHART_SYSTEM_PROMPT, buildCodeAnalysisPrompt } from "@/lib/ai/prompts";
import {
  AiVisualizeRequestSchema,
  type FlowchartGraph,
  FlowchartGraphSchema,
} from "@/lib/ai/schemas";
import {
  AI_SMART_MODEL,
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

  const parsed = AiVisualizeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid visualize request." },
      { status: 400, headers: rateHeaders },
    );
  }

  const { language, code } = parsed.data;
  const normalizedLang = language.toLowerCase();
  if (!isSupportedLanguage(normalizedLang)) {
    return NextResponse.json(
      { error: `Unsupported language: ${language}` },
      { status: 400, headers: rateHeaders },
    );
  }

  const provider = getConfiguredAiProvider();
  const cacheKey = buildAiCacheKey({
    kind: `${provider}:visualize`,
    language: normalizedLang,
    code,
  });

  if (isAiConfigured()) {
    const cached = await getAiCache<{ graph: FlowchartGraph; mermaid: string }>(
      cacheKey,
    );
    if (cached) {
      return NextResponse.json(
        { ...cached, provider, cached: true },
        { status: 200, headers: rateHeaders },
      );
    }

    try {
      const graph = await generateStructuredWithRetry({
        modelId: AI_SMART_MODEL,
        fallbackModelIds: ANTHROPIC_SMART_MODELS,
        system: FLOWCHART_SYSTEM_PROMPT,
        prompt: buildCodeAnalysisPrompt(normalizedLang, code),
        schema: FlowchartGraphSchema,
      });

      const mermaid = flowchartToMermaid(graph);
      const payload = { graph, mermaid };
      await setAiCache(cacheKey, payload);

      return NextResponse.json(
        { ...payload, provider, cached: false },
        { status: 200, headers: rateHeaders },
      );
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : "Cloud AI unavailable";
      const graph = buildFlowchartLocally(normalizedLang, code);
      const mermaid = flowchartToMermaid(graph);

      return NextResponse.json(
        {
          graph,
          mermaid,
          provider: "local-analyzer",
          cached: false,
          notice: `Cloud AI (${provider}) failed (${reason}). Generated flowchart using built-in control-flow analyzer.`,
        },
        { status: 200, headers: rateHeaders },
      );
    }
  }

  const graph = buildFlowchartLocally(normalizedLang, code);
  const mermaid = flowchartToMermaid(graph);

  return NextResponse.json(
    {
      graph,
      mermaid,
      provider: "local-analyzer",
      cached: false,
      notice:
        "Using built-in control-flow analyzer. Add ANTHROPIC_API_KEY, GEMINI_API_KEY, or OPENAI_API_KEY in .env.local for cloud LLM flowcharts.",
    },
    { status: 200, headers: rateHeaders },
  );
}
