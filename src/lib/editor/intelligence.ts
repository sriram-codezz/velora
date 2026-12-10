import { syntaxTree } from "@codemirror/language";
import type { Diagnostic } from "@codemirror/lint";
import type { EditorState } from "@codemirror/state";
import type { EditorView, Tooltip } from "@codemirror/view";

export interface ExtractedSymbol {
  name: string;
  kind: "function" | "class" | "variable" | "import";
  detail: string;
  info: string;
  line: number;
}

/**
 * Extracts user-defined functions (with parameter signatures), classes/structs,
 * variables, and imports from the active buffer for scope-aware IntelliSense.
 */
export function extractSymbolsFromCode(
  languageId: string,
  code: string,
): ExtractedSymbol[] {
  const symbols: ExtractedSymbol[] = [];
  const seen = new Set<string>();
  const lines = code.split("\n");
  const lang = languageId.toLowerCase();

  const add = (sym: ExtractedSymbol) => {
    if (seen.has(sym.name) || sym.name.length < 2) return;
    seen.add(sym.name);
    symbols.push(sym);
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    // Functions with parameters
    const fnPatterns = [
      /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/,
      /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/,
      /^(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/,
      /^func\s+(?:\([^)]+\)\s+)?([A-Za-z_]\w*)\s*\(([^)]*)\)/,
      /^(?:fun|local\s+function)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/,
      /^(?:const|let|var)\s+([A-Za-z_]\w*)\s*=\s*(?:async\s+)?\(([^)]*)\)\s*=>/,
      /^(?:public|private|protected|static|\s)*[\w<>[\]]+\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:\{|throws|$)/,
    ];

    let matchedFn = false;
    for (const pat of fnPatterns) {
      const m = trimmed.match(pat);
      if (m && !["if", "for", "while", "switch", "catch", "return"].includes(m[1])) {
        add({
          name: m[1],
          kind: "function",
          detail: `(${m[2].trim()})`,
          info: `Function defined on line ${lineNum} (${lang})`,
          line: lineNum,
        });
        matchedFn = true;
        break;
      }
    }
    if (matchedFn) continue;

    // Classes / structs / interfaces / enums
    const clsMatch = trimmed.match(
      /^(?:export\s+)?(?:public\s+|abstract\s+|data\s+)?(?:class|struct|interface|enum|trait|type)\s+([A-Za-z_]\w*)/,
    );
    if (clsMatch) {
      add({
        name: clsMatch[1],
        kind: "class",
        detail: "type",
        info: `Defined on line ${lineNum}`,
        line: lineNum,
      });
      continue;
    }

    // Imports
    const importMatch = trimmed.match(/^(?:import|from)\s+([A-Za-z_][\w.]*)/);
    if (importMatch) {
      const modName = importMatch[1].split(".")[0];
      add({
        name: modName,
        kind: "import",
        detail: "module",
        info: `Imported on line ${lineNum}`,
        line: lineNum,
      });
      continue;
    }

    // Variables (JS/TS/Rust/Go/Python/C-like)
    const varMatch =
      trimmed.match(/^(?:const|let|var|val|mut)\s+(?:mut\s+)?([A-Za-z_]\w*)(?:\s*:\s*([^=]+))?\s*=/) ??
      trimmed.match(/^([A-Za-z_]\w*)\s*:=\s*/) ??
      (lang === "python"
        ? trimmed.match(/^([A-Za-z_]\w*)\s*=\s*(?!=)/)
        : trimmed.match(/^(?:int|long|double|float|char|bool|String|string|auto)\s+([A-Za-z_]\w*)\s*(?:=|;|\[)/));

    if (varMatch) {
      add({
        name: varMatch[1],
        kind: "variable",
        detail: varMatch[2]?.trim() || "local",
        info: `Declared on line ${lineNum}`,
        line: lineNum,
      });
    }
  }

  return symbols;
}

/**
 * Live syntax diagnostics using CodeMirror's incremental Lezer parse tree
 * combined with structural bracket & language-specific quick-fix checks.
 */
export function collectLiveSyntaxDiagnostics(
  state: EditorState,
  languageId: string,
  hasStructuredGrammar: boolean,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const doc = state.doc;
  const seenLines = new Set<number>();

  // 1. Lezer AST syntax error nodes (only for full Lezer grammars)
  if (hasStructuredGrammar) {
    syntaxTree(state).iterate({
      enter(node) {
        if (node.type.isError) {
          const line = doc.lineAt(node.from);
          if (!seenLines.has(line.number)) {
            seenLines.add(line.number);
            const from = node.from;
            const to = Math.min(
              line.to,
              Math.max(node.to, node.from + 1),
            );
            diagnostics.push({
              from,
              to: Math.max(from, to),
              severity: "error",
              source: "syntax",
              message: "Syntax error: unexpected or incomplete expression",
            });
          }
        }
      },
    });
  }

  // 2. Unbalanced delimiters check with precise span
  const stack: Array<{ ch: string; pos: number; line: number }> = [];
  const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const closing: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  const text = doc.toString();

  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1] ?? "";
    const prev = text[i - 1] ?? "";

    if (ch === "\n") {
      inLineComment = false;
      inSingle = false;
      inDouble = false;
      continue;
    }
    if (inLineComment) continue;

    if (!inSingle && !inDouble) {
      if ((ch === "/" && next === "/") || (ch === "#" && languageId === "python")) {
        inLineComment = true;
        continue;
      }
    }

    if (ch === "'" && !inDouble && prev !== "\\") {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle && prev !== "\\") {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;

    if (pairs[ch]) {
      const lineNum = doc.lineAt(i).number;
      stack.push({ ch, pos: i, line: lineNum });
    } else if (closing[ch]) {
      const top = stack[stack.length - 1];
      if (!top || top.ch !== closing[ch]) {
        const lineNum = doc.lineAt(i).number;
        if (!seenLines.has(lineNum)) {
          seenLines.add(lineNum);
          diagnostics.push({
            from: i,
            to: Math.min(doc.length, i + 1),
            severity: "error",
            source: "syntax",
            message: `Unmatched closing '${ch}'`,
          });
        }
      } else {
        stack.pop();
      }
    }
  }

  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    if (!seenLines.has(unclosed.line)) {
      seenLines.add(unclosed.line);
      diagnostics.push({
        from: unclosed.pos,
        to: Math.min(doc.length, unclosed.pos + 1),
        severity: "error",
        source: "syntax",
        message: `Unclosed '${unclosed.ch}' — missing '${pairs[unclosed.ch]}'`,
        actions: [
          {
            name: `Insert '${pairs[unclosed.ch]}'`,
            apply(view) {
              const line = view.state.doc.line(unclosed.line);
              view.dispatch({
                changes: { from: line.to, insert: pairs[unclosed.ch] },
              });
            },
          },
        ],
      });
    }
  }

  // 3. Language-specific quick-fix rules
  const lang = languageId.toLowerCase();
  for (let lineNum = 1; lineNum <= doc.lines; lineNum++) {
    if (seenLines.has(lineNum)) continue;
    const line = doc.line(lineNum);
    const trimmed = line.text.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) continue;

    if (
      lang === "python" &&
      /^(def|class|if|elif|else|for|while|try|except|finally|with)\b/.test(
        trimmed,
      ) &&
      !trimmed.endsWith(":") &&
      !trimmed.endsWith("\\") &&
      !trimmed.includes("#")
    ) {
      seenLines.add(lineNum);
      diagnostics.push({
        from: line.from + line.text.search(/\S/),
        to: line.to,
        severity: "error",
        source: "python",
        message: "Expected ':' at end of Python block header",
        actions: [
          {
            name: "Add ':'",
            apply(view) {
              view.dispatch({
                changes: { from: line.to, insert: ":" },
              });
            },
          },
        ],
      });
    } else if (
      ["c", "cpp", "java", "javascript", "typescript", "php"].includes(lang) &&
      /^if\s*\(\s*[A-Za-z_]\w*\s*=\s*[^=]/.test(trimmed)
    ) {
      const eqOffset = line.text.indexOf("=");
      diagnostics.push({
        from: line.from + eqOffset,
        to: line.from + eqOffset + 1,
        severity: "warning",
        source: "lint",
        message: "Assignment '=' inside if() condition — did you mean '=='?",
        actions: [
          {
            name: "Replace with '=='",
            apply(view) {
              view.dispatch({
                changes: {
                  from: line.from + eqOffset,
                  to: line.from + eqOffset + 1,
                  insert: "==",
                },
              });
            },
          },
        ],
      });
    }
  }

  return diagnostics.slice(0, 30);
}

const HOVER_DOCS: Record<string, { sig: string; doc: string }> = {
  print: {
    sig: "print(*objects, sep=' ', end='\\n')",
    doc: "Prints objects to the standard output stream.",
  },
  input: {
    sig: "input(prompt='') -> str",
    doc: "Reads a line from Input (stdin) and returns it as a string.",
  },
  range: {
    sig: "range(start, stop[, step])",
    doc: "Generates an immutable sequence of integers from start to stop - 1.",
  },
  len: {
    sig: "len(obj) -> int",
    doc: "Returns the number of items in a container or sequence.",
  },
  console: {
    sig: "console.{log, warn, error}(...data)",
    doc: "Browser/Node logging interface for stdout and stderr.",
  },
  printf: {
    sig: "int printf(const char *format, ...)",
    doc: "Writes formatted output to stdout (stdio.h).",
  },
  scanf: {
    sig: "int scanf(const char *format, ...)",
    doc: "Reads formatted input from stdin (stdio.h).",
  },
  println: {
    sig: "println!(fmt, ...args)",
    doc: "Prints formatted text to stdout followed by a newline.",
  },
  vector: {
    sig: "std::vector<T>",
    doc: "Dynamic contiguous array container from <vector>.",
  },
  SELECT: {
    sig: "SELECT cols FROM table WHERE cond",
    doc: "Retrieves rows matching the predicate from a SQL table.",
  },
};

/**
 * VS Code-style hover tooltip showing signatures/docs for stdlib identifiers
 * and user-defined functions/classes/variables in the current file.
 */
export function createHoverTooltip(languageId: string) {
  return (view: EditorView, pos: number): Tooltip | null => {
    const line = view.state.doc.lineAt(pos);
    const offset = pos - line.from;
    const text = line.text;

    let start = offset;
    let end = offset;
    while (start > 0 && /[\w$!]/.test(text[start - 1])) start--;
    while (end < text.length && /[\w$!]/.test(text[end])) end++;
    if (start === end) return null;

    const word = text.slice(start, end);
    const cleanWord = word.replace(/!$/, "");

    const symbols = extractSymbolsFromCode(
      languageId,
      view.state.doc.toString(),
    );
    const localSym = symbols.find((s) => s.name === cleanWord);
    const builtinDoc = HOVER_DOCS[cleanWord];

    if (!localSym && !builtinDoc) return null;

    return {
      pos: line.from + start,
      end: line.from + end,
      above: true,
      create() {
        const dom = document.createElement("div");
        dom.className = "cm-velora-hover";

        const sigEl = document.createElement("div");
        sigEl.className = "cm-velora-hover-sig";
        sigEl.textContent = localSym
          ? `${localSym.kind} ${localSym.name}${localSym.detail}`
          : builtinDoc!.sig;

        const descEl = document.createElement("div");
        descEl.className = "cm-velora-hover-doc";
        descEl.textContent = localSym ? localSym.info : builtinDoc!.doc;

        dom.appendChild(sigEl);
        dom.appendChild(descEl);
        return { dom };
      },
    };
  };
}
