import { NextResponse } from "next/server";
import { z } from "zod";
import { isSupportedLanguage } from "@/lib/languages";
import { checkRateLimit, getClientIp } from "@/lib/ratelimit";
import { createShareSnippet, getShareSnippet } from "@/lib/share";

const ShareRequestSchema = z.object({
  language: z.string().trim().min(1).max(32),
  code: z.string().min(1, "Cannot share an empty file.").max(100_000),
  stdin: z.string().max(64_000).optional().default(""),
});

export async function POST(request: Request) {
  const ip = getClientIp(request.headers);
  const rate = await checkRateLimit(`share:${ip}`, 20, 60_000);

  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Share rate limit exceeded. Please try again in a minute." },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  const parsed = ShareRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid share payload." },
      { status: 400 },
    );
  }

  const normalizedLang = parsed.data.language.toLowerCase();
  if (!isSupportedLanguage(normalizedLang)) {
    return NextResponse.json(
      { error: `Unsupported language: ${parsed.data.language}` },
      { status: 400 },
    );
  }

  const snippet = await createShareSnippet({
    language: normalizedLang,
    code: parsed.data.code,
    stdin: parsed.data.stdin,
  });

  return NextResponse.json(
    {
      id: snippet.id,
      url: `/s/${snippet.id}`,
      createdAt: snippet.createdAt,
    },
    { status: 201 },
  );
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id") ?? "";
  const snippet = await getShareSnippet(id);

  if (!snippet) {
    return NextResponse.json(
      { error: "Shared snippet not found or expired." },
      { status: 404 },
    );
  }

  return NextResponse.json(snippet, { status: 200 });
}
