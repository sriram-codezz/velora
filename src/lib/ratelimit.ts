export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
}

const memoryBuckets = new Map<string, number[]>();

/**
 * Sliding-window rate limiter.
 * Uses Upstash Redis REST pipeline when configured, falling back to an in-memory
 * sliding window for local development.
 */
export async function checkRateLimit(
  key: string,
  limit = 30,
  windowMs = 60_000,
): Promise<RateLimitResult> {
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const now = Date.now();

  if (redisUrl && redisToken) {
    try {
      const windowStart = now - windowMs;
      const redisKey = `velora:rl:${key}`;
      const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;

      const response = await fetch(`${redisUrl.replace(/\/+$/, "")}/pipeline`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${redisToken}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(2_500),
        body: JSON.stringify([
          ["ZREMRANGEBYSCORE", redisKey, "0", String(windowStart)],
          ["ZADD", redisKey, String(now), member],
          ["ZCARD", redisKey],
          ["PEXPIRE", redisKey, String(windowMs)],
        ]),
      });

      if (response.ok) {
        const results = (await response.json()) as Array<{ result?: number }>;
        const count = Number(results?.[2]?.result ?? 1);
        return {
          allowed: count <= limit,
          limit,
          remaining: Math.max(0, limit - count),
          resetAt: now + windowMs,
        };
      }
    } catch {
      // Fail open to in-memory limiter if Upstash is temporarily unreachable
    }
  }

  const timestamps = (memoryBuckets.get(key) ?? []).filter(
    (ts) => ts > now - windowMs,
  );
  timestamps.push(now);
  memoryBuckets.set(key, timestamps);

  // Prevent unbounded map growth in long-lived dev processes
  if (memoryBuckets.size > 5_000) {
    for (const [k, entries] of memoryBuckets.entries()) {
      if (entries.every((ts) => ts <= now - windowMs)) {
        memoryBuckets.delete(k);
      }
    }
  }

  return {
    allowed: timestamps.length <= limit,
    limit,
    remaining: Math.max(0, limit - timestamps.length),
    resetAt: now + windowMs,
  };
}

export function getClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return headers.get("x-real-ip") || "127.0.0.1";
}
