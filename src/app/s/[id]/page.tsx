import type { Metadata } from "next";
import Link from "next/link";
import { CompilerWorkspace } from "@/components/editor/CompilerWorkspace";
import { getLanguage } from "@/lib/languages";
import { getShareSnippet } from "@/lib/share";

interface SharePageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({
  params,
}: SharePageProps): Promise<Metadata> {
  const { id } = await params;
  const snippet = await getShareSnippet(id);
  const langName = snippet ? getLanguage(snippet.language)?.name : undefined;

  return {
    title: langName ? `Shared ${langName} Snippet` : "Shared Snippet",
    description: "View, edit, and run a shared code snippet in Velora.",
  };
}

export default async function SharedSnippetPage({ params }: SharePageProps) {
  const { id } = await params;
  const snippet = await getShareSnippet(id);

  if (!snippet) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-bg p-6 text-center text-text">
        <div className="max-w-md rounded-xl border border-border bg-surface p-6 shadow-xl">
          <h1 className="text-lg font-bold">Snippet Not Found</h1>
          <p className="mt-2 text-sm text-text-muted">
            This shared link may have expired or does not exist.
          </p>
          <Link
            href="/"
            className="mt-4 inline-flex items-center rounded-md bg-accent px-4 py-2 text-xs font-semibold text-accent-fg transition hover:opacity-90"
          >
            Open New Editor
          </Link>
        </div>
      </main>
    );
  }

  return (
    <CompilerWorkspace
      initialLanguage={snippet.language}
      initialCode={snippet.code}
      initialStdin={snippet.stdin}
      sharedId={snippet.id}
    />
  );
}
