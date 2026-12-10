const BRACE_LANGUAGES = new Set([
  "c",
  "cpp",
  "java",
  "javascript",
  "typescript",
  "go",
  "rust",
  "csharp",
  "php",
  "kotlin",
  "swift",
  "dart",
  "scala",
]);

/**
 * Lightweight, deterministic code formatter:
 * - Normalizes CRLF -> LF and trims trailing whitespace per line
 * - Re-indents brace-delimited languages cleanly (2 spaces or 4 spaces for Java/C#)
 * - Ensures a single trailing newline
 */
export function formatSourceCode(language: string, code: string): string {
  const normalized = code.replace(/\r\n/g, "\n");
  const rawLines = normalized.split("\n").map((line) => line.replace(/[ \t]+$/g, ""));

  const lang = language.toLowerCase();
  if (!BRACE_LANGUAGES.has(lang)) {
    return `${rawLines.join("\n").replace(/\n+$/, "")}\n`;
  }

  const indentUnit = lang === "java" || lang === "csharp" ? "    " : "  ";
  let depth = 0;
  const formatted: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      formatted.push("");
      continue;
    }

    const startsWithClosing = /^[}\])]/.test(trimmed);
    if (startsWithClosing) {
      depth = Math.max(0, depth - 1);
    }

    formatted.push(`${indentUnit.repeat(depth)}${trimmed}`);

    // Count net brace balance ignoring strings/comments roughly
    const withoutStrings = trimmed
      .replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "")
      .replace(/\/\/.*$/, "");
    const opens = (withoutStrings.match(/[{]/g) ?? []).length;
    const closes = (withoutStrings.match(/[}]/g) ?? []).length;

    if (startsWithClosing) {
      depth = Math.max(0, depth + opens - Math.max(0, closes - 1));
    } else {
      depth = Math.max(0, depth + opens - closes);
    }
  }

  return `${formatted.join("\n").replace(/\n+$/, "")}\n`;
}
