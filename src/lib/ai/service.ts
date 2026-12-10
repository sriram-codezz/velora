import { anthropic } from "@ai-sdk/anthropic";
import { generateObject } from "ai";
import type { z } from "zod";

export type AiProviderKind = "anthropic" | "gemini" | "openai" | "local";

export const ANTHROPIC_FAST_MODELS = [
  process.env.AI_FAST_MODEL,
  "claude-haiku-4-5",
  "claude-3-5-haiku-latest",
  "claude-3-5-haiku-20241022",
].filter((v): v is string => Boolean(v?.trim()));

export const ANTHROPIC_SMART_MODELS = [
  process.env.AI_SMART_MODEL,
  "claude-sonnet-4-5",
  "claude-sonnet-4-20250514",
  "claude-3-7-sonnet-20250219",
  "claude-3-5-sonnet-latest",
].filter((v): v is string => Boolean(v?.trim()));

export const AI_FAST_MODEL = ANTHROPIC_FAST_MODELS[0] ?? "claude-haiku-4-5";
export const AI_SMART_MODEL = ANTHROPIC_SMART_MODELS[0] ?? "claude-sonnet-4-5";

export interface StructuredAiOptions<T extends z.ZodTypeAny> {
  modelId: string;
  fallbackModelIds?: string[];
  system: string;
  prompt: string;
  schema: T;
  timeoutMs?: number;
  generateFn?: typeof generateObject;
}

export function getConfiguredAiProvider(): AiProviderKind {
  if (process.env.ANTHROPIC_API_KEY?.trim()) return "anthropic";
  if (
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()
  ) {
    return "gemini";
  }
  if (process.env.OPENAI_API_KEY?.trim()) return "openai";
  return "local";
}

export function isAiConfigured(): boolean {
  return getConfiguredAiProvider() !== "local";
}

async function generateViaGemini<T extends z.ZodTypeAny>(params: {
  system: string;
  prompt: string;
  schema: T;
  timeoutMs: number;
}): Promise<z.infer<T>> {
  const apiKey =
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey!)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(params.timeoutMs),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: params.system }] },
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `${params.prompt}\n\nReturn ONLY raw JSON matching the requested structure (no markdown fences).`,
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.1,
        },
      }),
    },
  );

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(`Gemini HTTP ${response.status}: ${errText.slice(0, 200)}`);
  }

  const json = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  const parsedJson = JSON.parse(rawText);
  return params.schema.parse(parsedJson);
}

async function generateViaOpenAI<T extends z.ZodTypeAny>(params: {
  system: string;
  prompt: string;
  schema: T;
  timeoutMs: number;
}): Promise<z.infer<T>> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  const model = process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini";

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(params.timeoutMs),
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: params.system },
        {
          role: "user",
          content: `${params.prompt}\n\nReturn valid JSON only.`,
        },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(`OpenAI HTTP ${response.status}: ${errText.slice(0, 200)}`);
  }

  const json = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const rawText = json.choices?.[0]?.message?.content ?? "";
  const parsedJson = JSON.parse(rawText);
  return params.schema.parse(parsedJson);
}

/**
 * Generates a Zod-validated object from the configured cloud AI provider
 * (Anthropic with model fallback, Gemini, or OpenAI), with a 30s timeout and
 * automatic retry on validation failure.
 */
export async function generateStructuredWithRetry<T extends z.ZodTypeAny>({
  modelId,
  fallbackModelIds = [],
  system,
  prompt,
  schema,
  timeoutMs = 30_000,
  generateFn = generateObject,
}: StructuredAiOptions<T>): Promise<z.infer<T>> {
  const provider =
    generateFn !== generateObject ? "anthropic" : getConfiguredAiProvider();

  if (provider === "gemini") {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await generateViaGemini({
          system,
          prompt:
            attempt === 1
              ? `${prompt}\n\nIMPORTANT: Return ONLY valid JSON matching the exact schema.`
              : prompt,
          schema,
          timeoutMs,
        });
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error("Gemini failed.");
  }

  if (provider === "openai") {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await generateViaOpenAI({
          system,
          prompt:
            attempt === 1
              ? `${prompt}\n\nIMPORTANT: Return ONLY valid JSON matching the exact schema.`
              : prompt,
          schema,
          timeoutMs,
        });
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error("OpenAI failed.");
  }

  const candidates = Array.from(new Set([modelId, ...fallbackModelIds]));
  let lastError: unknown;

  for (const candidateModel of candidates) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const retryNote =
          attempt === 1
            ? "\n\nIMPORTANT: Your previous response failed JSON schema validation. Return ONLY valid JSON matching the exact schema."
            : "";

        const result = await generateFn({
          model: anthropic(candidateModel),
          system,
          prompt: `${prompt}${retryNote}`,
          schema,
          abortSignal: AbortSignal.timeout(timeoutMs),
        });

        const parsed = schema.safeParse(result.object);
        if (parsed.success) {
          return parsed.data;
        }
        lastError = parsed.error;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        // If this specific model ID is unknown/deprecated, try next candidate immediately
        if (
          msg.includes("404") ||
          msg.includes("not_found") ||
          msg.includes("model")
        ) {
          break;
        }
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("AI response could not be validated.");
}
