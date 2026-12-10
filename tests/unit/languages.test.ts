import { describe, expect, it } from "vitest";
import { LANGUAGES, getLanguage, isSupportedLanguage } from "@/lib/languages";

describe("languages registry", () => {
  it("defines 20 unique supported languages with starter templates", () => {
    expect(LANGUAGES.length).toBe(20);
    const ids = new Set(LANGUAGES.map((l) => l.id));
    expect(ids.size).toBe(20);

    for (const lang of LANGUAGES) {
      expect(lang.template.trim().length).toBeGreaterThan(0);
      expect(lang.fileName.length).toBeGreaterThan(0);
      expect(lang.pistonName.length).toBeGreaterThan(0);
      expect(lang.judge0Id).toBeGreaterThan(0);
    }
  });

  it("resolves languages case-insensitively", () => {
    expect(isSupportedLanguage("Python")).toBe(true);
    expect(getLanguage("RUST")?.fileName).toBe("main.rs");
    expect(isSupportedLanguage("cobol")).toBe(false);
  });
});
