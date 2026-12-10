import crypto from "node:crypto";

export interface SharedSnippet {
  id: string;
  language: string;
  code: string;
  stdin: string;
  createdAt: string;
}

const SHARE_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const memoryShares = new Map<string, { data: SharedSnippet; expiresAt: number }>();

function generateShareId(): string {
  return crypto.randomBytes(6).toString("base64url");
}

export async function createShareSnippet(input: {
  language: string;
  code: string;
  stdin?: string;
}): Promise<SharedSnippet> {
  const id = generateShareId();
  const snippet: SharedSnippet = {
    id,
    language: input.language.toLowerCase(),
    code: input.code,
    stdin: input.stdin ?? "",
    createdAt: new Date().toISOString(),
  };

  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const key = `velora:share:${id}`;
  const serialized = JSON.stringify(snippet);

  if (redisUrl && redisToken) {
    try {
      const response = await fetch(`${redisUrl.replace(/\/+$/, "")}/pipeline`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${redisToken}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(2_500),
        body: JSON.stringify([
          ["SET", key, serialized, "EX", String(SHARE_TTL_SECONDS)],
        ]),
      });
      if (response.ok) {
        return snippet;
      }
    } catch {
      // Fall back to in-memory storage in dev
    }
  }

  if (memoryShares.size > 1_000) {
    const first = memoryShares.keys().next().value;
    if (first) memoryShares.delete(first);
  }
  memoryShares.set(id, {
    data: snippet,
    expiresAt: Date.now() + SHARE_TTL_SECONDS * 1000,
  });

  return snippet;
}

export async function getShareSnippet(id: string): Promise<SharedSnippet | null> {
  if (!/^[a-zA-Z0-9_-]{4,24}$/.test(id)) return null;

  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const key = `velora:share:${id}`;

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
        const json = (await response.json()) as { result?: string | null };
        if (json.result) {
          return JSON.parse(json.result) as SharedSnippet;
        }
      }
    } catch {
      // Fall back to in-memory storage
    }
  }

  const local = memoryShares.get(id);
  if (!local) return null;
  if (Date.now() > local.expiresAt) {
    memoryShares.delete(id);
    return null;
  }
  return local.data;
}
