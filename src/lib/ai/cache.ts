import crypto from "node:crypto";

const CACHE_TTL_SECONDS = 24 * 60 * 60; // 24 hours

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

const memoryCache = new Map<string, MemoryEntry>();

export function buildAiCacheKey(parts: {
  kind: string;
  language: string;
  code: string;
  stderr?: string;
  compileOutput?: string;
}): string {
  const hash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        parts.kind,
        parts.language,
        parts.code,
        parts.stderr ?? "",
        parts.compileOutput ?? "",
      ]),
    )
    .digest("hex");
  return `velora:ai:${parts.kind}:${hash}`;
}

export async function getAiCache<T>(key: string): Promise<T | null> {
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (redisUrl && redisToken) {
    try {
      const response = await fetch(
        `${redisUrl.replace(/\/+$/, "")}/get/${encodeURIComponent(key)}`,
        {
          headers: { Authorization: `Bearer ${redisToken}` },
          signal: AbortSignal.timeout(2_500),
        },
      );
      if (response.ok) {
        const data = (await response.json()) as { result?: string | null };
        if (data.result) {
          return JSON.parse(data.result) as T;
        }
      }
    } catch {
      // Fall back to in-memory cache
    }
  }

  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return JSON.parse(entry.value) as T;
}

export async function setAiCache<T>(key: string, value: T): Promise<void> {
  const serialized = JSON.stringify(value);
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (redisUrl && redisToken) {
    try {
      await fetch(`${redisUrl.replace(/\/+$/, "")}/pipeline`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${redisToken}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(2_500),
        body: JSON.stringify([
          ["SET", key, serialized, "EX", String(CACHE_TTL_SECONDS)],
        ]),
      });
      return;
    } catch {
      // Fall back to in-memory cache
    }
  }

  if (memoryCache.size > 500) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey) memoryCache.delete(firstKey);
  }
  memoryCache.set(key, {
    value: serialized,
    expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000,
  });
}
