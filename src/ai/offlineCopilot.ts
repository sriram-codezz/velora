import { cppLanguage } from '@codemirror/lang-cpp';
import { cssLanguage } from '@codemirror/lang-css';
import { goLanguage } from '@codemirror/lang-go';
import { htmlLanguage } from '@codemirror/lang-html';
import { javaLanguage } from '@codemirror/lang-java';
import { javascriptLanguage, typescriptLanguage } from '@codemirror/lang-javascript';
import { phpLanguage } from '@codemirror/lang-php';
import { pythonLanguage } from '@codemirror/lang-python';
import { rustLanguage } from '@codemirror/lang-rust';
import { SQLite } from '@codemirror/lang-sql';
import { xmlLanguage } from '@codemirror/lang-xml';
import { yamlLanguage } from '@codemirror/lang-yaml';
import type { LRLanguage } from '@codemirror/language';
import { transform } from 'sucrase';
import { runnerManager } from '../runners/RunnerManager';
import type { AiAssistMode, AiIssueSeverity, AiSpottedIssue } from '../types';

export interface SpotErrorsInput {
  language: string;
  code: string;
  lastStderr?: string;
  nativeIssues?: AiSpottedIssue[];
}

export interface SpotErrorsResult {
  issues: AiSpottedIssue[];
  replyMarkdown: string;
}

export interface ExplainCodeInput {
  language: string;
  code: string;
  selectedCode?: string;
  filename?: string;
}

export interface ExplainCodeResult {
  replyMarkdown: string;
}

export interface AssistOfflineInput {
  mode: AiAssistMode;
  prompt?: string;
  language: string;
  code: string;
  selectedCode?: string;
  lastStderr?: string;
  filename?: string;
  nativeIssues?: AiSpottedIssue[];
}

export interface AssistOfflineResult {
  issues: AiSpottedIssue[];
  replyMarkdown: string;
  suggestedCode?: string;
  suggestedStdin?: string;
  provider: 'offline-copilot-v1';
}

const LEZER_LANGUAGES: Record<string, LRLanguage> = {
  c: cppLanguage,
  cpp: cppLanguage,
  python: pythonLanguage,
  javascript: javascriptLanguage,
  typescript: typescriptLanguage,
  html: htmlLanguage,
  css: cssLanguage,
  sql: SQLite.language,
  java: javaLanguage,
  go: goLanguage,
  rust: rustLanguage,
  php: phpLanguage,
  svg: xmlLanguage,
  xml: xmlLanguage,
  yaml: yamlLanguage,
};

function offsetToLineCol(code: string, offset: number): { line: number; col: number } {
  const clamped = Math.max(0, Math.min(offset, code.length));
  const slice = code.slice(0, clamped);
  const parts = slice.split('\n');
  return {
    line: parts.length,
    col: (parts[parts.length - 1]?.length ?? 0) + 1,
  };
}

function explainCompilerMessage(rawMsg: string, language: string): string {
  const lower = rawMsg.toLowerCase();
  if (lower.includes("expected ';'") || lower.includes('expected `;`')) {
    return 'A semicolon `;` is missing at the end of the previous statement.';
  }
  if (lower.includes('undeclared') || lower.includes('is not defined') || lower.includes('not declared')) {
    return 'A variable, function, or identifier is used before being declared or imported.';
  }
  if (lower.includes('indentationerror') || lower.includes('unexpected indent')) {
    return 'Python indentation is inconsistent. Use consistent 4-space indentation for blocks.';
  }
  if (lower.includes('syntaxerror') || lower.includes('expected')) {
    return `Syntax mismatch detected in ${language.toUpperCase()} — check parentheses, colons, quotes, or missing tokens near this line.`;
  }
  if (lower.includes('unused variable') || lower.includes('unused parameter')) {
    return 'This variable is declared but never read; remove it or use it to keep code clean.';
  }
  if (
    lower.includes('type') &&
    (lower.includes('mismatch') || lower.includes('cannot convert') || lower.includes('incompatible'))
  ) {
    return 'Type mismatch: the value type does not match what the variable or function expects.';
  }
  if (lower.includes('division by zero') || lower.includes('zerodivisionerror')) {
    return 'Possible division by zero at runtime. Guard the denominator with a non-zero check.';
  }
  if (lower.includes('no such table') || lower.includes('no such column')) {
    return 'Referenced SQLite table or column does not exist yet — verify CREATE TABLE / column spelling.';
  }
  if (lower.includes('segmentation fault') || lower.includes('out of bounds')) {
    return 'Memory access out of bounds or null pointer dereference detected.';
  }
  return rawMsg;
}

export function parseDiagnosticLines(stderr: string, language: string): AiSpottedIssue[] {
  if (!stderr || !stderr.trim()) return [];
  const issues: AiSpottedIssue[] = [];
  const seen = new Set<string>();
  const lines = stderr.split('\n');

  for (const rawLine of lines) {
    const lineText = rawLine.trim();
    if (!lineText) continue;

    // GCC / Clang / Rust / Go: file:line:col: error|warning: msg
    let m = lineText.match(/^[^:\s]+:(\d+):(\d+):\s*(error|warning|fatal error|note):\s*(.+)$/i);
    if (m) {
      const ln = Number(m[1]);
      const col = Number(m[2]);
      const sevRaw = m[3].toLowerCase();
      if (sevRaw === 'note') continue;
      const sev: AiIssueSeverity = sevRaw.includes('warn') ? 'warning' : 'error';
      const msg = m[4].trim();
      const key = `${ln}:${sev}:${msg}`;
      if (!seen.has(key)) {
        seen.add(key);
        const explained = explainCompilerMessage(msg, language);
        issues.push({
          id: `diag-${ln}-${col}-${issues.length}`,
          line: ln,
          col,
          severity: sev,
          title: msg.slice(0, 90),
          explanation: explained,
          fixHint: `Inspect line ${ln}, column ${col}: ${explained}`,
        });
      }
      continue;
    }

    // GCC / Python / Node simple: line 12  OR  file:line: msg
    m = lineText.match(/line\s+(\d+)/i) || lineText.match(/^[^:\s]+:(\d+):?\s*(.+)$/);
    if (m) {
      const ln = Number(m[1]);
      const msg = (m[2] || lineText).trim();
      if (ln > 0 && msg) {
        const sev: AiIssueSeverity = /warn/i.test(lineText) ? 'warning' : 'error';
        const key = `${ln}:${msg.slice(0, 40)}`;
        if (!seen.has(key)) {
          seen.add(key);
          const explained = explainCompilerMessage(msg, language);
          issues.push({
            id: `diag-${ln}-${issues.length}`,
            line: ln,
            col: 1,
            severity: sev,
            title: msg.slice(0, 90),
            explanation: explained,
            fixHint: `Check line ${ln}: ${explained}`,
          });
        }
      }
    }
  }

  if (issues.length === 0 && /error|exception|traceback|failed/i.test(stderr)) {
    const firstErr = lines.find((l) => /error|exception|fatal/i.test(l)) || lines[0];
    const explained = explainCompilerMessage(firstErr, language);
    issues.push({
      id: 'diag-general-0',
      line: 1,
      col: 1,
      severity: 'error',
      title: firstErr.trim().slice(0, 95),
      explanation: explained,
      fixHint: 'Review the error message and input assumptions.',
    });
  }

  return issues.slice(0, 12);
}

function runInBrowserSyntaxChecks(language: string, code: string): AiSpottedIssue[] {
  if (!code.trim()) return [];
  const lang = language.toLowerCase();

  // 1. JSON exact parser
  if (lang === 'json') {
    try {
      JSON.parse(code);
      return [];
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON';
      let line = 1;
      let col = 1;
      const posMatch = msg.match(/position\s+(\d+)/i);
      const lineColMatch = msg.match(/line\s+(\d+)\s+column\s+(\d+)/i);
      if (lineColMatch) {
        line = Number(lineColMatch[1]) || 1;
        col = Number(lineColMatch[2]) || 1;
      } else if (posMatch) {
        const lc = offsetToLineCol(code, Number(posMatch[1]));
        line = lc.line;
        col = lc.col;
      }
      return [
        {
          id: 'json-parse-err',
          line,
          col,
          severity: 'error',
          title: 'Invalid JSON syntax',
          explanation: msg,
          fixHint: `Check commas, quotes, or brackets near line ${line}, column ${col}.`,
        },
      ];
    }
  }

  // 2. Sucrase JS / TS parser
  if (lang === 'typescript' || lang === 'javascript') {
    try {
      transform(code, {
        transforms: lang === 'typescript' ? ['typescript'] : [],
        filePath: lang === 'typescript' ? 'check.ts' : 'check.js',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const locMatch = msg.match(/\((\d+):(\d+)\)/);
      const line = locMatch ? Number(locMatch[1]) : 1;
      const col = locMatch ? Number(locMatch[2]) : 1;
      const cleanTitle = msg.replace(/\s*\(\d+:\d+\)\s*$/, '').slice(0, 95);
      return [
        {
          id: `sucrase-${line}-${col}`,
          line,
          col,
          severity: 'error',
          title: cleanTitle || `${lang.toUpperCase()} syntax error`,
          explanation: explainCompilerMessage(msg, lang),
          fixHint: `Fix syntax near line ${line}, column ${col}.`,
        },
      ];
    }
  }

  // 3. Lezer AST syntax tree error node walker
  const lrLang = LEZER_LANGUAGES[lang];
  if (lrLang) {
    try {
      const tree = lrLang.parser.parse(code);
      const astIssues: AiSpottedIssue[] = [];
      const seenLines = new Set<number>();

      tree.iterate({
        enter(node) {
          if (astIssues.length >= 6) return false;
          if (node.type.isError) {
            const { line, col } = offsetToLineCol(code, node.from);
            if (!seenLines.has(line)) {
              seenLines.add(line);
              const lineText = (code.split('\n')[line - 1] ?? '').trim();
              astIssues.push({
                id: `lezer-err-${line}-${col}`,
                line,
                col,
                severity: 'error',
                title: `Syntax error near line ${line}`,
                explanation: lineText
                  ? `Unexpected or incomplete syntax near \`${lineText.slice(0, 48)}\`.`
                  : `Unexpected syntax token at line ${line}, column ${col}.`,
                fixHint: `Check punctuation, missing semicolons/colons, or unclosed tokens on line ${line}.`,
              });
            }
          }
          return true;
        },
      });
      return astIssues;
    } catch {
      // Ignore parser failure
    }
  }

  return [];
}

function runStaticHeuristics(language: string, code: string): AiSpottedIssue[] {
  const issues: AiSpottedIssue[] = [];
  const lines = code.split('\n');
  const lang = language.toLowerCase();

  // 1. Bracket / quote balance check (skip markup/data formats)
  if (!['html', 'markdown', 'svg', 'xml', 'yaml', 'json'].includes(lang)) {
    const stack: Array<{ ch: string; line: number; col: number }> = [];
    const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
    const closing: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
    let inSingle = false;
    let inDouble = false;
    let inBacktick = false;
    let inBlockComment = false;

    for (let l = 0; l < lines.length; l++) {
      const line = lines[l];
      let inLineComment = false;
      for (let c = 0; c < line.length; c++) {
        const ch = line[c];
        const next = line[c + 1];
        const prev = c > 0 ? line[c - 1] : '';
        if (inLineComment) break;
        if (inBlockComment) {
          if (ch === '*' && next === '/') {
            inBlockComment = false;
            c++;
          }
          continue;
        }
        if (!inSingle && !inDouble && !inBacktick) {
          if (
            (ch === '/' && next === '/') ||
            ((lang === 'python' || lang === 'bash' || lang === 'ruby' || lang === 'r' || lang === 'perl') &&
              ch === '#') ||
            ((lang === 'sql' || lang === 'lua' || lang === 'haskell') && ch === '-' && next === '-')
          ) {
            inLineComment = true;
            continue;
          }
          if (ch === '/' && next === '*') {
            inBlockComment = true;
            c++;
            continue;
          }
        }
        if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') {
          inSingle = !inSingle;
          continue;
        }
        if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') {
          inDouble = !inDouble;
          continue;
        }
        if (ch === '`' && !inSingle && !inDouble && prev !== '\\') {
          inBacktick = !inBacktick;
          continue;
        }
        if (inSingle || inDouble || inBacktick) continue;

        if (pairs[ch]) {
          stack.push({ ch, line: l + 1, col: c + 1 });
        } else if (closing[ch]) {
          const top = stack.pop();
          if (!top || top.ch !== closing[ch]) {
            issues.push({
              id: `brace-unmatched-${l + 1}-${c + 1}`,
              line: l + 1,
              col: c + 1,
              severity: 'error',
              title: `Unmatched closing '${ch}'`,
              explanation: `Found '${ch}' at line ${l + 1} without a matching '${closing[ch]}'.`,
              fixHint: `Remove the extra '${ch}' or add the matching '${closing[ch]}'.`,
            });
          }
        }
      }
      // Single-line strings reset on newline for non-multiline languages
      if (lang === 'c' || lang === 'cpp' || lang === 'java') {
        inSingle = false;
        inDouble = false;
      }
    }

    for (const unclosed of stack) {
      issues.push({
        id: `brace-unclosed-${unclosed.line}-${unclosed.col}`,
        line: unclosed.line,
        col: unclosed.col,
        severity: 'error',
        title: `Unclosed '${unclosed.ch}'`,
        explanation: `'${unclosed.ch}' opened at line ${unclosed.line} is never closed with '${pairs[unclosed.ch]}'.`,
        fixHint: `Add '${pairs[unclosed.ch]}' at the end of the block.`,
      });
    }
  }

  // 2. Language-specific semantic heuristics with 1-click fixedCode patches
  for (let i = 0; i < lines.length; i++) {
    const ln = i + 1;
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('--')) {
      continue;
    }

    // Division by literal 0 (strip string/char/template literals and inline comments first)
    const lineWithoutLiterals = line
      .replace(/`(?:\\[\s\S]|[^`\\])*`/g, '""')
      .replace(/"(?:\\.|[^"\\])*"/g, '""')
      .replace(/'(?:\\.|[^'\\])*'/g, "''")
      .replace(/\/\/.*$/, '');
    if (/[^/!=<>]\/\s*0(?:\.0+)?(?![0-9.])/.test(lineWithoutLiterals)) {
      issues.push({
        id: `div-zero-${ln}`,
        line: ln,
        col: line.indexOf('/') + 1,
        severity: 'warning',
        title: 'Potential division by zero',
        explanation: `Line ${ln} divides by literal 0, which causes undefined behavior or runtime exception.`,
        fixHint: 'Replace 0 with a non-zero divisor or guard with an if-check.',
      });
    }

    if (lang === 'c' || lang === 'cpp') {
      // Assignment inside if(...)
      const assignInIf = line.match(/\bif\s*\(\s*([A-Za-z_]\w*)\s*=\s*([^=][^)]*)\)/);
      if (assignInIf) {
        const fixedLines = [...lines];
        fixedLines[i] = line.replace(
          assignInIf[0],
          `if (${assignInIf[1]} == ${assignInIf[2].trim()})`
        );
        issues.push({
          id: `c-if-assign-${ln}`,
          line: ln,
          col: line.indexOf('if') + 1,
          severity: 'warning',
          title: 'Assignment (=) inside if condition',
          explanation: `Using '=' assigns '${assignInIf[2].trim()}' to '${assignInIf[1]}' instead of comparing with '=='.`,
          fixHint: "Change '=' to '==' inside the if condition.",
          fixedCode: fixedLines.join('\n'),
        });
      }

      // scanf missing &
      const scanfMissingAmp = line.match(
        /scanf\s*\(\s*"[^"]*%[diufc][^"]*"\s*,\s*([A-Za-z_]\w*)\s*\)/
      );
      if (scanfMissingAmp) {
        const varName = scanfMissingAmp[1];
        const fixedLines = [...lines];
        fixedLines[i] = line
          .replace(`, ${varName})`, `, &${varName})`)
          .replace(`,${varName})`, `, &${varName})`);
        issues.push({
          id: `c-scanf-amp-${ln}`,
          line: ln,
          col: line.indexOf(varName) + 1,
          severity: 'error',
          title: `scanf missing '&' before '${varName}'`,
          explanation: `scanf expects a pointer address. Passing '${varName}' by value causes undefined behavior or a crash.`,
          fixHint: `Pass '&${varName}' to scanf (unless '${varName}' is already a pointer/array).`,
          fixedCode: fixedLines.join('\n'),
        });
      }

      // Unsafe gets()
      const getsCall = line.match(/\bgets\s*\(\s*([A-Za-z_]\w*)\s*\)/);
      if (getsCall) {
        const bufName = getsCall[1];
        const fixedLines = [...lines];
        fixedLines[i] = line.replace(getsCall[0], `fgets(${bufName}, sizeof(${bufName}), stdin)`);
        issues.push({
          id: `c-gets-unsafe-${ln}`,
          line: ln,
          col: line.indexOf('gets') + 1,
          severity: 'warning',
          title: `Unsafe 'gets(${bufName})' call`,
          explanation: 'gets() is removed in C11+ because it cannot prevent buffer overflows.',
          fixHint: `Replace gets(${bufName}) with fgets(${bufName}, sizeof(${bufName}), stdin).`,
          fixedCode: fixedLines.join('\n'),
        });
      }
    }

    if (lang === 'python') {
      // Tab indentation check
      if (/^\t+/.test(line)) {
        const fixedLines = lines.map((l) => l.replace(/^\t+/, (m) => '    '.repeat(m.length)));
        issues.push({
          id: `py-tabs-${ln}`,
          line: ln,
          col: 1,
          severity: 'warning',
          title: 'Tab indentation detected in Python',
          explanation: 'Mixing tabs and spaces in Python causes TabError / IndentationError.',
          fixHint: 'Convert leading tabs to 4 spaces.',
          fixedCode: fixedLines.join('\n'),
        });
      }

      const mutDefault = line.match(/def\s+([A-Za-z_]\w*)\s*\(([^)]*?)([A-Za-z_]\w*)\s*=\s*(\[\]|\{\})/);
      if (mutDefault) {
        const param = mutDefault[3];
        const fixedLines = [...lines];
        fixedLines[i] = line.replace(`${param}=${mutDefault[4]}`, `${param}=None`).replace(`${param} = ${mutDefault[4]}`, `${param}=None`);
        issues.push({
          id: `py-mut-default-${ln}`,
          line: ln,
          col: 1,
          severity: 'warning',
          title: `Mutable default argument in '${mutDefault[1]}'`,
          explanation: 'Mutable defaults like [] or {} are shared across all function calls in Python.',
          fixHint: `Use \`${param}=None\` and initialize \`${param} = ${mutDefault[4]}\` inside the function body.`,
          fixedCode: fixedLines.join('\n'),
        });
      }

      if (/^except\s*:\s*$/.test(trimmed)) {
        const indent = line.match(/^(\s*)/)?.[1] || '';
        const fixedLines = [...lines];
        fixedLines[i] = `${indent}except Exception as err:`;
        issues.push({
          id: `py-bare-except-${ln}`,
          line: ln,
          col: 1,
          severity: 'warning',
          title: 'Bare except clause',
          explanation: 'A bare `except:` catches SystemExit and KeyboardInterrupt, hiding real bugs.',
          fixHint: 'Use `except Exception as err:` instead.',
          fixedCode: fixedLines.join('\n'),
        });
      }

      const isLiteral = line.match(/\bis\s+(not\s+)?(\d+|"[^"]*"|'[^']*')/);
      if (isLiteral) {
        const fixedLines = [...lines];
        const replacement = isLiteral[1] ? '!= ' : '== ';
        fixedLines[i] = line.replace(isLiteral[0], `${replacement}${isLiteral[2]}`);
        issues.push({
          id: `py-is-literal-${ln}`,
          line: ln,
          col: line.indexOf('is ') + 1,
          severity: 'warning',
          title: 'Identity check (`is`) with literal',
          explanation: 'Using `is` compares object identity instead of value equality for numbers/strings.',
          fixHint: `Use '${isLiteral[1] ? '!=' : '=='}' instead of 'is'.`,
          fixedCode: fixedLines.join('\n'),
        });
      }
    }

    if (lang === 'javascript' || lang === 'typescript') {
      const looseEq = line.match(/([^=!<>])(==|!=)([^=])/);
      if (looseEq && !/\bnull\b/.test(line)) {
        const strictOp = looseEq[2] === '==' ? '===' : '!==';
        const fixedLines = [...lines];
        fixedLines[i] = line.replace(looseEq[0], `${looseEq[1]}${strictOp}${looseEq[3]}`);
        issues.push({
          id: `js-loose-eq-${ln}`,
          line: ln,
          col: line.indexOf(looseEq[2]) + 1,
          severity: 'info',
          title: `Use strict '${strictOp}' instead of '${looseEq[2]}'`,
          explanation: `Loose equality ('${looseEq[2]}') performs implicit type coercion that can lead to subtle bugs.`,
          fixHint: `Replace '${looseEq[2]}' with '${strictOp}'.`,
          fixedCode: fixedLines.join('\n'),
        });
      }

      if (/^(?:export\s+)?var\s+([A-Za-z_$]\w*)/.test(trimmed)) {
        const fixedLines = [...lines];
        fixedLines[i] = line.replace(/\bvar\b/, 'let');
        issues.push({
          id: `js-var-${ln}`,
          line: ln,
          col: line.indexOf('var') + 1,
          severity: 'info',
          title: "Prefer 'let'/'const' over 'var'",
          explanation: "'var' is function-scoped and hoisted, which can cause unexpected shadowing bugs.",
          fixHint: "Replace 'var' with 'let' or 'const'.",
          fixedCode: fixedLines.join('\n'),
        });
      }
    }

    if (lang === 'sql') {
      if (/^(DELETE\s+FROM|UPDATE)\b/i.test(trimmed) && !/\bWHERE\b/i.test(trimmed)) {
        issues.push({
          id: `sql-no-where-${ln}`,
          line: ln,
          col: 1,
          severity: 'warning',
          title: 'UPDATE/DELETE without WHERE clause',
          explanation: 'This statement will modify or delete every row in the table.',
          fixHint: 'Add a `WHERE` filter unless modifying all rows is intentional.',
        });
      }
      if (/^SELECT\s+\*\s+FROM\b/i.test(trimmed)) {
        issues.push({
          id: `sql-select-star-${ln}`,
          line: ln,
          col: 1,
          severity: 'info',
          title: 'SELECT * queries all columns',
          explanation: 'Selecting explicit column names improves readability and query performance.',
          fixHint: 'List specific columns instead of `*` for production queries.',
        });
      }
    }

    if (lang === 'java') {
      const strEq = line.match(/([A-Za-z_]\w*)\s*==\s*("[^"]*")/);
      if (strEq) {
        const fixedLines = [...lines];
        fixedLines[i] = line.replace(strEq[0], `${strEq[1]}.equals(${strEq[2]})`);
        issues.push({
          id: `java-str-eq-${ln}`,
          line: ln,
          col: line.indexOf('==') + 1,
          severity: 'warning',
          title: "String comparison using '==' in Java",
          explanation: "'==' compares object references in Java rather than string content.",
          fixHint: `Use \`${strEq[1]}.equals(${strEq[2]})\` instead.`,
          fixedCode: fixedLines.join('\n'),
        });
      }
    }

    if (lang === 'rust' && /\.unwrap\(\)/.test(line)) {
      issues.push({
        id: `rust-unwrap-${ln}`,
        line: ln,
        col: line.indexOf('.unwrap()') + 1,
        severity: 'info',
        title: 'Unchecked `.unwrap()` call',
        explanation: '`.unwrap()` will panic if the Result/Option is Err or None.',
        fixHint: 'Prefer `?`, `unwrap_or_default()`, or pattern matching with `match`.',
      });
    }
  }

  return issues;
}

export async function spotCodeErrorsOffline({
  language,
  code,
  lastStderr = '',
  nativeIssues,
}: SpotErrorsInput): Promise<SpotErrorsResult> {
  const resolvedNative =
    nativeIssues !== undefined
      ? nativeIssues
      : await runnerManager.checkSyntax(language, code).catch(() => []);
  const browserSyntaxIssues = runInBrowserSyntaxChecks(language, code);
  const stderrIssues = lastStderr ? parseDiagnosticLines(lastStderr, language) : [];
  const heuristicIssues = runStaticHeuristics(language, code);

  const combined = [
    ...resolvedNative,
    ...stderrIssues,
    ...browserSyntaxIssues,
    ...heuristicIssues,
  ];
  const deduped: AiSpottedIssue[] = [];
  const seen = new Set<string>();

  for (const item of combined) {
    const key = `${item.line}:${item.severity}:${item.title.slice(0, 32)}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(item);
    }
  }

  const issues = deduped.slice(0, 14);
  if (issues.length === 0) {
    return {
      issues: [],
      replyMarkdown:
        `### Offline Error Scan Complete — Looking Clean\n\n` +
        `No syntax, compiler, or common logic pitfalls were detected in this **${language.toUpperCase()}** file.\n\n` +
        `- Tip: Run the code with **Ctrl+Enter** or ask me to generate edge-case test inputs!`,
    };
  }

  const errCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  const summaryParts: string[] = [];
  if (errCount) summaryParts.push(`**${errCount} error${errCount > 1 ? 's' : ''}**`);
  if (warnCount) summaryParts.push(`**${warnCount} warning${warnCount > 1 ? 's' : ''}**`);
  if (infoCount) summaryParts.push(`**${infoCount} tip${infoCount > 1 ? 's' : ''}**`);

  const linesMd = issues
    .map(
      (it) =>
        `- **Line ${it.line}** (${it.severity.toUpperCase()}): **${it.title}** — ${it.explanation}`
    )
    .join('\n');

  return {
    issues,
    replyMarkdown: `### Spotted ${summaryParts.join(', ')}\n\n${linesMd}\n\nClick any issue card below to jump directly to that line or apply an automatic fix.`,
  };
}

export function explainCodeOffline({
  language,
  code,
  selectedCode = '',
  filename = 'code',
}: ExplainCodeInput): ExplainCodeResult {
  const target = selectedCode.trim() ? selectedCode : code;
  const isSelection = Boolean(selectedCode.trim());
  const lines = target.split('\n');
  const nonEmptyLines = lines.filter((l) => l.trim().length > 0).length;

  const imports: string[] = [];
  const symbols: Array<{ name: string; line: number }> = [];
  let loopCount = 0;
  let branchCount = 0;
  let ioOps = 0;
  let nestedLoops = false;
  let loopDepth = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const trimmed = lines[idx].trim();
    const ln = idx + 1;

    if (
      /^(#include|import\s|from\s+\S+\s+import|using\s+namespace|require\(|package\s|use\s+)/.test(
        trimmed
      )
    ) {
      imports.push(`\`${trimmed}\``);
    }

    const fnMatch =
      trimmed.match(/^(?:def|async\s+def)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/) ||
      trimmed.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/) ||
      trimmed.match(/^(?:const|let|var)\s+([A-Za-z_]\w*)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>/) ||
      trimmed.match(/^fn\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/) ||
      trimmed.match(/^func\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/) ||
      trimmed.match(
        /^(?:public|private|protected|static|\s)*([A-Za-z_][\w<>*&\s]*)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{?/
      );

    if (fnMatch && !/^(if|for|while|switch|catch)\b/.test(trimmed)) {
      const name = fnMatch[2] && fnMatch[3] !== undefined ? fnMatch[2] : fnMatch[1];
      if (name && !['if', 'for', 'while', 'switch', 'return'].includes(name)) {
        symbols.push({ name, line: ln });
      }
    }

    const classMatch = trimmed.match(
      /^(?:export\s+)?(?:class|struct|interface|enum|trait)\s+([A-Za-z_]\w*)/
    );
    if (classMatch) {
      symbols.push({ name: `${classMatch[1]} (type)`, line: ln });
    }

    if (
      /^(for|while|do|loop)\b/.test(trimmed) ||
      /\.(forEach|map|filter|reduce)\s*\(/.test(trimmed)
    ) {
      loopCount++;
      loopDepth++;
      if (loopDepth >= 2) nestedLoops = true;
    }
    if (trimmed === '}' || trimmed === 'end') {
      loopDepth = Math.max(0, loopDepth - 1);
    }
    if (/^(if|else\s+if|elif|switch|match|case)\b/.test(trimmed)) {
      branchCount++;
    }
    if (
      /\b(printf|scanf|fgets|cout|cin|print|input|console\.log|readline|prompt|System\.out|Scanner|fmt\.Print|println!|SELECT|INSERT|UPDATE|DELETE)\b/i.test(
        trimmed
      )
    ) {
      ioOps++;
    }
  }

  const recursiveFns = symbols
    .filter((s) => !s.name.includes('('))
    .filter((s) => {
      const escaped = s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const callRx = new RegExp(`\\b${escaped}\\s*\\(`, 'g');
      const matches = target.match(callRx);
      return matches && matches.length >= 2;
    })
    .map((s) => s.name);

  let complexityHint = 'O(1) constant-time flow';
  if (nestedLoops) complexityHint = 'O(n²) (nested iteration detected)';
  else if (recursiveFns.length > 0)
    complexityHint = `Recursive flow (${recursiveFns.join(', ')}) — verify base cases`;
  else if (loopCount > 0) complexityHint = 'O(n) linear iteration';

  const sections: string[] = [];
  sections.push(
    `### ${isSelection ? 'Selection' : 'Code'} Explanation — \`${filename}\` (${language.toUpperCase()})`
  );
  sections.push(
    `This ${isSelection ? 'selected snippet' : 'file'} contains **${nonEmptyLines} non-empty lines** across **${lines.length} total lines**, with **${symbols.length}** defined symbol(s), **${loopCount}** loop construct(s), and **${branchCount}** conditional branch(es).`
  );

  if (imports.length > 0) {
    sections.push(
      `**Dependencies / Headers:**\n${imports
        .slice(0, 6)
        .map((i) => `- ${i}`)
        .join('\n')}`
    );
  }

  if (symbols.length > 0) {
    sections.push(
      `**Key Functions & Types:**\n${symbols
        .slice(0, 8)
        .map((s) => `- \`${s.name}\` *(line ${s.line})*`)
        .join('\n')}`
    );
  }

  sections.push(
    `**Execution & Complexity Profile:**\n` +
      `- Estimated time profile: **${complexityHint}**\n` +
      `- I/O & side-effect calls: **${ioOps}** detected\n` +
      (ioOps > 0 && /\b(scanf|cin|input|Scanner|readline|prompt)\b/.test(target)
        ? `- Reads interactive input from \`stdin\` — make sure sample/interactive inputs match the expected format.`
        : `- Produces output or transforms data directly without blocking stdin prompts.`)
  );

  if (language === 'html' || language === 'css' || language === 'svg' || language === 'markdown') {
    sections.push(
      `**Live Browser Tip:**\nSwitch to **Browser** or **3-Way** view in the topbar to inspect live rendering and captured console logs.`
    );
  }

  return {
    replyMarkdown: sections.join('\n\n'),
  };
}

export function generateSampleStdin(language: string, code: string): string {
  if (/\bscanf\b|\bcin\b|\binput\s*\(|\breadline\s*\(|\bprompt\s*\(|\bScanner\b/.test(code)) {
    const intPrompts = (code.match(/(?:%d|%lld|cin\s*>>|int\s*\(\s*input|nextInt)/g) || []).length;
    const strPrompts = (code.match(/(?:getline|input\s*\(|%s|nextLine|readline)/g) || []).length;
    if (intPrompts >= 2) return '3\n10 20 30';
    if (strPrompts >= 1 && intPrompts >= 1) return 'Velora\n4';
    if (intPrompts >= 1) return '5\n1 2 3 4 5';
    return 'Velora\n3';
  }
  if (language.toLowerCase() === 'sql') return '';
  return 'velora\n5';
}

export async function assistOffline(payload: AssistOfflineInput): Promise<AssistOfflineResult> {
  const {
    mode = 'assist',
    prompt = '',
    language = 'javascript',
    code = '',
    selectedCode = '',
    lastStderr = '',
    filename = 'main',
    nativeIssues,
  } = payload;

  const scan = await spotCodeErrorsOffline({
    language,
    code,
    lastStderr,
    nativeIssues,
  });

  const effectivePrompt =
    prompt.trim() ||
    (mode === 'spot-errors'
      ? 'Spot all syntax, logic, and runtime errors in this code.'
      : mode === 'explain'
      ? 'Explain what this code does step by step.'
      : mode === 'fix-error'
      ? 'Diagnose the recent error and propose a fix.'
      : 'Analyze this code.');

  if (mode === 'spot-errors') {
    const firstFix = scan.issues.find((i) => i.fixedCode)?.fixedCode;
    return {
      issues: scan.issues,
      replyMarkdown: scan.replyMarkdown,
      suggestedCode: firstFix,
      provider: 'offline-copilot-v1',
    };
  }

  if (mode === 'explain') {
    const exp = explainCodeOffline({ language, code, selectedCode, filename });
    return {
      issues: scan.issues,
      replyMarkdown: exp.replyMarkdown,
      provider: 'offline-copilot-v1',
    };
  }

  if (mode === 'fix-error') {
    const firstFix = scan.issues.find((i) => i.fixedCode)?.fixedCode;
    if (scan.issues.length === 0) {
      return {
        issues: [],
        replyMarkdown:
          `### No Failing Diagnostics Found\n\n` +
          `Your **${language.toUpperCase()}** file passed local syntax & heuristic checks${
            lastStderr ? ' (check stdin values or runtime edge cases).' : '.'
          }`,
        provider: 'offline-copilot-v1',
      };
    }

    const fixMd = scan.issues
      .slice(0, 6)
      .map(
        (it) =>
          `- **Line ${it.line}** — **${it.title}**\n  - *Why:* ${it.explanation}\n  - *Fix:* ${it.fixHint}`
      )
      .join('\n');

    return {
      issues: scan.issues,
      replyMarkdown: `### Offline Diagnosis & Fix Guide\n\n${fixMd}`,
      suggestedCode: firstFix,
      provider: 'offline-copilot-v1',
    };
  }

  // Freeform 'assist' mode handled 100% offline
  if (/stdin|input|test\s*case|sample/i.test(effectivePrompt)) {
    const sample = generateSampleStdin(language, code);
    return {
      issues: scan.issues,
      suggestedStdin: sample,
      replyMarkdown: sample
        ? `### Suggested Test Input (\`stdin\`)\n\n\`\`\`text\n${sample}\n\`\`\`\n\nClick **Load Sample Stdin** below to test it right away.`
        : `### Sample Input\n\nThis **${language.toUpperCase()}** program does not read from \`stdin\`.`,
      provider: 'offline-copilot-v1',
    };
  }

  const exp = explainCodeOffline({ language, code, selectedCode, filename });
  const firstFix = scan.issues.find((i) => i.fixedCode)?.fixedCode;
  const combinedMd =
    scan.issues.length > 0
      ? `${scan.replyMarkdown}\n\n---\n\n${exp.replyMarkdown}`
      : `${exp.replyMarkdown}\n\n> *100% Offline AI Copilot v1 — compiler diagnostics, Lezer AST checks, and static heuristics.*`;

  return {
    issues: scan.issues,
    replyMarkdown: combinedMd,
    suggestedCode: firstFix,
    provider: 'offline-copilot-v1',
  };
}
