import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Use & Sandbox Policy",
  description:
    "Acceptable use policy, sandbox resource limits, and security rules for Velora Online Compiler.",
};

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-bg px-4 py-12 text-text">
      <div className="mx-auto max-w-2xl rounded-xl border border-border bg-surface p-6 shadow-xl sm:p-8">
        <div className="flex items-center justify-between border-b border-border pb-4">
          <h1 className="text-xl font-bold">Terms of Use &amp; Sandbox Policy</h1>
          <Link
            href="/"
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-accent-fg transition hover:opacity-90"
          >
            Back to Compiler
          </Link>
        </div>

        <div className="mt-6 space-y-5 text-sm leading-relaxed text-text-muted">
          <section>
            <h2 className="text-sm font-semibold text-text">
              1. Acceptable Use
            </h2>
            <p className="mt-1">
              Velora provides isolated sandboxes for learning, prototyping, and
              debugging code. Cryptocurrency mining, denial-of-service
              attacks, fork bombs, port scanning, unauthorized network probing,
              or attempts to escape sandbox containers are strictly prohibited.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-text">
              2. Execution Limits
            </h2>
            <p className="mt-1">
              Every remote execution is constrained to 5 seconds CPU time, 10
              seconds wall-clock time, 256 MB memory, 64 KB output, 64 processes,
              10 MB disk writes, and zero outbound network access.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-text">
              3. Rate Limits &amp; AI Usage
            </h2>
            <p className="mt-1">
              API endpoints enforce automated rate limiting (30 code runs/min,
              20 snippet shares/min, and 10 AI analyses/min per IP). AI
              suggestions and fixes are advisory only and are never applied or
              executed automatically.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
