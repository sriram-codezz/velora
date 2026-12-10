import { NextResponse } from "next/server";
import { getConfiguredProviders, runWithFailover } from "@/lib/execution";
import { LANGUAGES } from "@/lib/languages";

const CANARY_PROGRAMS: Record<string, { code: string; expected: string }> = {
  python: { code: 'print("ok")', expected: "ok" },
  javascript: { code: 'console.log("ok");', expected: "ok" },
  typescript: { code: 'const s: string = "ok"; console.log(s);', expected: "ok" },
  c: {
    code: '#include <stdio.h>\nint main(){printf("ok\\n");return 0;}',
    expected: "ok",
  },
  cpp: {
    code: '#include <iostream>\nint main(){std::cout<<"ok\\n";return 0;}',
    expected: "ok",
  },
  java: {
    code: 'public class Main{public static void main(String[] a){System.out.println("ok");}}',
    expected: "ok",
  },
  go: {
    code: 'package main\nimport "fmt"\nfunc main(){fmt.Println("ok")}',
    expected: "ok",
  },
  rust: {
    code: 'fn main(){println!("ok");}',
    expected: "ok",
  },
  csharp: {
    code: 'using System;public class Program{public static void Main(){Console.WriteLine("ok");}}',
    expected: "ok",
  },
  php: {
    code: '<?php echo "ok\\n";',
    expected: "ok",
  },
};

export async function GET(request: Request) {
  const providers = getConfiguredProviders();
  const { searchParams } = new URL(request.url);
  const deep = searchParams.get("deep") === "1";

  if (providers.length === 0 && !deep) {
    return NextResponse.json(
      {
        status: "browser-only",
        message:
          "In-browser execution is active for Python, JavaScript, and TypeScript. Set PISTON_URL or JUDGE0_URL to enable remote compiled languages.",
        providers: [],
        timestamp: new Date().toISOString(),
      },
      { status: 200 },
    );
  }

  const checks = await Promise.all(providers.map((p) => p.health()));
  const anyHealthy = checks.some((c) => c.ok);

  if (!deep) {
    return NextResponse.json(
      {
        status: anyHealthy ? "ok" : "degraded",
        providers: checks,
        timestamp: new Date().toISOString(),
      },
      { status: anyHealthy ? 200 : 503 },
    );
  }

  const targetLangs = LANGUAGES.filter((l) => Boolean(CANARY_PROGRAMS[l.id]));
  const canaries = await Promise.all(
    targetLangs.map(async (lang) => {
      const spec = CANARY_PROGRAMS[lang.id];
      const result = await runWithFailover(
        {
          language: lang.id,
          code: spec.code,
          limits: { cpuTimeMs: 3_000, wallTimeMs: 5_000 },
        },
        providers,
      );
      const passed =
        !result.error &&
        result.exitCode === 0 &&
        result.stdout.trim().includes(spec.expected);
      return {
        language: lang.id,
        ok: passed,
        timeMs: result.timeMs,
        provider: result.provider,
        error: result.error,
      };
    }),
  );

  const allCanariesOk = anyHealthy && canaries.every((c) => c.ok);

  return NextResponse.json(
    {
      status: allCanariesOk ? "ok" : "degraded",
      providers: checks,
      canaries,
      timestamp: new Date().toISOString(),
    },
    { status: allCanariesOk ? 200 : 503 },
  );
}
