import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-bg p-6 text-center text-text">
      <div className="max-w-md rounded-xl border border-border bg-surface p-6 shadow-xl">
        <p className="font-mono text-xs font-semibold uppercase tracking-widest text-accent">
          404
        </p>
        <h1 className="mt-2 text-xl font-bold">Page Not Found</h1>
        <p className="mt-2 text-sm text-text-muted">
          The workspace or language route you requested does not exist.
        </p>
        <Link
          href="/"
          className="mt-5 inline-flex items-center rounded-md bg-accent px-4 py-2 text-xs font-semibold text-accent-fg transition hover:opacity-90"
        >
          Back to Velora Compiler
        </Link>
      </div>
    </main>
  );
}
