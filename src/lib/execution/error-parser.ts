export interface ParsedDiagnostic {
  line: number;
  column?: number;
  severity: "error" | "warning";
  message: string;
}

function clampLine(line: number, maxLines: number): number {
  if (!Number.isFinite(line) || line < 1) return 1;
  if (maxLines > 0 && line > maxLines) return maxLines;
  return line;
}

/**
 * Parses compiler and runtime error text into editor line diagnostics.
 * Supports GCC/Clang (C/C++), javac (Java), Python, TypeScript, Node/JS, Go, Rust, and PHP.
 */
export function parseCompilerDiagnostics(
  language: string,
  output: string,
  sourceCode: string,
): ParsedDiagnostic[] {
  if (!output.trim()) return [];

  const totalLines = sourceCode.split("\n").length;
  const lines = output.split(/\r?\n/);
  const diagnostics: ParsedDiagnostic[] = [];
  const seen = new Set<string>();

  const pushDiagnostic = (diag: ParsedDiagnostic) => {
    const normalized: ParsedDiagnostic = {
      ...diag,
      line: clampLine(diag.line, totalLines),
    };
    const key = `${normalized.line}:${normalized.severity}:${normalized.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      diagnostics.push(normalized);
    }
  };

  if (language === "python") {
    const fileLineRegex = /^\s*File\s+"[^"]+",\s+line\s+(\d+)/;
    let lastLineNumber: number | null = null;
    let errorMessage = "";

    for (const row of lines) {
      const match = row.match(fileLineRegex);
      if (match) {
        lastLineNumber = Number(match[1]);
      } else if (row.trim() && /^[A-Za-z_][\w.]*Error:|SyntaxError:|IndentationError:/.test(row.trim())) {
        errorMessage = row.trim();
      }
    }

    if (lastLineNumber !== null) {
      pushDiagnostic({
        line: lastLineNumber,
        severity: "error",
        message: errorMessage || "Python runtime or syntax error",
      });
    }
    return diagnostics;
  }

  if (language === "rust") {
    let pendingSeverity: "error" | "warning" = "error";
    let pendingMessage = "";

    for (const row of lines) {
      const header = row.match(/^(error|warning)(?:\[[^\]]+\])?:\s*(.+)$/);
      if (header) {
        pendingSeverity = header[1] === "warning" ? "warning" : "error";
        pendingMessage = header[2].trim();
        continue;
      }

      const loc = row.match(/^\s*-->\s*[^:]+:(\d+):(\d+)/);
      if (loc && pendingMessage) {
        pushDiagnostic({
          line: Number(loc[1]),
          column: Number(loc[2]),
          severity: pendingSeverity,
          message: pendingMessage,
        });
        pendingMessage = "";
      }
    }
    return diagnostics;
  }

  for (let i = 0; i < lines.length; i++) {
    const row = lines[i];

    // TypeScript: index.ts(4,7): error TS2322: ...
    const tscParen = row.match(
      /^[^(]+\((\d+),(\d+)\):\s*(error|warning)\s+TS\d+:\s*(.+)$/,
    );
    if (tscParen) {
      pushDiagnostic({
        line: Number(tscParen[1]),
        column: Number(tscParen[2]),
        severity: tscParen[3] === "warning" ? "warning" : "error",
        message: tscParen[4].trim(),
      });
      continue;
    }

    // GCC / Clang / Java / TypeScript colon format / Go:
    // file.ext:line:col: error: msg  OR  file.ext:line: error: msg  OR  ./main.go:6:2: msg
    const colonMatch = row.match(
      /^(?:\.?\/)?[^\s:()]+\.(?:c|cpp|cc|cxx|h|hpp|java|ts|tsx|js|mjs|go|cs|kt|swift|dart|scala):(\d+)(?::(\d+))?:\s*(?:(fatal error|error|warning|note)\s*:)?\s*(.+)$/i,
    );
    if (colonMatch) {
      const level = (colonMatch[3] || "error").toLowerCase();
      if (level === "note") continue;
      pushDiagnostic({
        line: Number(colonMatch[1]),
        column: colonMatch[2] ? Number(colonMatch[2]) : undefined,
        severity: level === "warning" ? "warning" : "error",
        message: colonMatch[4].trim(),
      });
      continue;
    }

    // PHP: Parse error: ... in /path/main.php on line 4
    const phpMatch = row.match(
      /(Parse error|Fatal error|Warning):\s*(.+?)\s+in\s+.+?\s+on\s+line\s+(\d+)/i,
    );
    if (phpMatch) {
      pushDiagnostic({
        line: Number(phpMatch[3]),
        severity: phpMatch[1].toLowerCase().includes("warning")
          ? "warning"
          : "error",
        message: phpMatch[2].trim(),
      });
      continue;
    }

    // Node.js / V8 stack or syntax error: /piston/.../index.js:4
    const nodeFileLine = row.match(/^[^\s()]+\.(?:js|mjs|cjs):(\d+)(?::(\d+))?$/);
    if (nodeFileLine) {
      const errLine = lines
        .slice(i + 1, i + 6)
        .find((l) => /(?:SyntaxError|ReferenceError|TypeError|RangeError|Error):/.test(l));
      pushDiagnostic({
        line: Number(nodeFileLine[1]),
        column: nodeFileLine[2] ? Number(nodeFileLine[2]) : undefined,
        severity: "error",
        message: errLine ? errLine.trim() : "JavaScript error",
      });
    }
  }

  return diagnostics;
}
