import { CompilerWorkspace } from "@/components/editor/CompilerWorkspace";
import { DEFAULT_LANGUAGE_ID } from "@/lib/languages";

export default function HomePage() {
  return <CompilerWorkspace initialLanguage={DEFAULT_LANGUAGE_ID} />;
}
