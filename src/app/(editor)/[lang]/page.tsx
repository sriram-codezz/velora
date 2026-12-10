import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CompilerWorkspace } from "@/components/editor/CompilerWorkspace";
import { LANGUAGES, getLanguage } from "@/lib/languages";

interface LanguagePageProps {
  params: Promise<{ lang: string }>;
}

export function generateStaticParams() {
  return LANGUAGES.map((lang) => ({ lang: lang.id }));
}

export async function generateMetadata({
  params,
}: LanguagePageProps): Promise<Metadata> {
  const { lang } = await params;
  const config = getLanguage(lang);
  if (!config) {
    return { title: "Compiler Not Found" };
  }
  return {
    title: `${config.name} Online Compiler`,
    description: `Write, compile, and run ${config.name} code online in Velora with instant diagnostics and sandboxed execution.`,
  };
}

export default async function LanguagePage({ params }: LanguagePageProps) {
  const { lang } = await params;
  const config = getLanguage(lang);

  if (!config) {
    notFound();
  }

  return <CompilerWorkspace initialLanguage={config.id} />;
}
