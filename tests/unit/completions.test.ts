import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  createLanguageCompletionSource,
  getCompletionItemsForLanguage,
} from "@/lib/editor/completions";
import {
  collectLiveSyntaxDiagnostics,
  extractSymbolsFromCode,
} from "@/lib/editor/intelligence";
import { LANGUAGES } from "@/lib/languages";

describe("VS Code-style syntax intelligence & autocompletion", () => {
  it("provides syntax completions and dedicated editor packs for all 20 languages", () => {
    for (const lang of LANGUAGES) {
      const items = getCompletionItemsForLanguage(lang.id);
      expect(items.length, `${lang.id} completions`).toBeGreaterThan(5);
      expect(lang.editorPack).not.toBe("plain");
    }
  });

  it("extracts function signatures, classes, imports, and variables from buffer", () => {
    const code = [
      "import math",
      "class Calculator:",
      "    pass",
      "def multiply(a, b):",
      "    total = a * b",
      "    return total",
    ].join("\n");

    const symbols = extractSymbolsFromCode("python", code);
    expect(symbols.find((s) => s.name === "multiply")?.detail).toBe("(a, b)");
    expect(symbols.find((s) => s.name === "Calculator")?.kind).toBe("class");
    expect(symbols.find((s) => s.name === "math")?.kind).toBe("import");
    expect(symbols.find((s) => s.name === "total")?.kind).toBe("variable");
  });

  it("suggests scope symbols with signatures, keywords, and dot-member methods", () => {
    const doc = "def calculate_fibonacci(n):\n    pri";
    const state = EditorState.create({ doc });
    const context = new CompletionContext(state, doc.length, false);
    const source = createLanguageCompletionSource("python");
    const result = source(context);

    expect(result).not.toBeNull();
    const labels = result?.options.map((o) => o.label) ?? [];
    expect(labels).toContain("print");
    expect(labels).toContain("def");
    const fnOpt = result?.options.find((o) => o.label === "calculate_fibonacci");
    expect(fnOpt?.detail).toBe("(n)");

    // Dot completion test
    const jsDoc = "console.lo";
    const jsState = EditorState.create({ doc: jsDoc });
    const jsCtx = new CompletionContext(jsState, jsDoc.length, false);
    const jsSource = createLanguageCompletionSource("javascript");
    const jsResult = jsSource(jsCtx);
    expect(jsResult?.options.some((o) => o.label === "log")).toBe(true);
  });

  it("detects live syntax errors and provides one-click quick fixes", () => {
    const pyCode = "for i in range(10)\n    print(i)";
    const pyState = EditorState.create({ doc: pyCode });
    const pyDiags = collectLiveSyntaxDiagnostics(pyState, "python", false);
    expect(pyDiags.some((d) => d.message.includes("Expected ':'"))).toBe(true);
    expect(pyDiags[0]?.actions?.[0]?.name).toBe("Add ':'");

    const cCode = "int main() {\n  if (x = 5) {\n  }\n";
    const cState = EditorState.create({ doc: cCode });
    const cDiags = collectLiveSyntaxDiagnostics(cState, "c", false);
    expect(cDiags.some((d) => d.message.includes("Unclosed '{'"))).toBe(true);
    expect(cDiags.some((d) => d.message.includes("did you mean '=='"))).toBe(true);
  });
});
