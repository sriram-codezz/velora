import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { THEMES, THEME_LIST, isValidThemeId } from "@/lib/themes/tokens";

function parseColor(input: string): { r: number; g: number; b: number; a: number } {
  if (input.startsWith("#")) {
    const hex = input.slice(1);
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return { r, g, b, a: 1 };
  }
  const rgba = input.match(
    /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/,
  );
  if (!rgba) {
    throw new Error(`Unsupported color format: ${input}`);
  }
  return {
    r: Number(rgba[1]),
    g: Number(rgba[2]),
    b: Number(rgba[3]),
    a: rgba[4] !== undefined ? Number(rgba[4]) : 1,
  };
}

function compositeOver(
  fg: { r: number; g: number; b: number; a: number },
  bg: { r: number; g: number; b: number },
) {
  return {
    r: Math.round(fg.r * fg.a + bg.r * (1 - fg.a)),
    g: Math.round(fg.g * fg.a + bg.g * (1 - fg.a)),
    b: Math.round(fg.b * fg.a + bg.b * (1 - fg.a)),
  };
}

function relativeLuminance(rgb: { r: number; g: number; b: number }): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

function contrastRatio(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("theme system", () => {
  it("defines 10 themes (5 animated, 5 static) with unique IDs", () => {
    expect(THEME_LIST.length).toBe(10);
    expect(THEME_LIST.filter((t) => t.animated).length).toBe(5);
    expect(THEME_LIST.filter((t) => !t.animated).length).toBe(5);

    const ids = new Set(THEME_LIST.map((t) => t.id));
    expect(ids.size).toBe(10);
    expect(isValidThemeId("liquid-glass")).toBe(true);
    expect(isValidThemeId("unknown-theme")).toBe(false);
  });

  it("includes a 32x32 SVG cursor file in public/cursors for every theme", () => {
    for (const theme of THEME_LIST) {
      const filePath = path.join(
        process.cwd(),
        "public",
        theme.cursor.file.replace(/^\//, ""),
      );
      expect(fs.existsSync(filePath)).toBe(true);
      const svg = fs.readFileSync(filePath, "utf8");
      expect(svg).toContain('width="32"');
      expect(svg).toContain('height="32"');
    }
  });

  it("meets WCAG AA (>= 4.5:1) contrast for primary text on composited surfaces", () => {
    for (const theme of Object.values(THEMES)) {
      const bg = parseColor(theme.colors.bg);
      const surface = compositeOver(parseColor(theme.colors.surface), bg);
      const text = parseColor(theme.colors.text);
      const ratio = contrastRatio(text, surface);
      expect(ratio, `${theme.id} text contrast`).toBeGreaterThanOrEqual(4.5);

      const accent = parseColor(theme.colors.accent);
      const accentFg = parseColor(theme.colors.accentFg);
      const buttonRatio = contrastRatio(accentFg, accent);
      expect(buttonRatio, `${theme.id} button contrast`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
