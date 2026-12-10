import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';

function execFileAsync(bin, args, cwd) {
  return new Promise((resolve) => {
    execFile(bin, args, { cwd, timeout: 4000, maxBuffer: 256 * 1024 }, (err, stdout, stderr) => {
      resolve({
        exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        notFound: err?.code === 'ENOENT',
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
      });
    });
  });
}

function explainCompilerMessage(rawMsg, language) {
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
  if (lower.includes('type') && (lower.includes('mismatch') || lower.includes('cannot convert') || lower.includes('incompatible'))) {
    return 'Type mismatch: the value type does not match what the variable or function expects.';
  }
  if (lower.includes('division by zero') || lower.includes('zerodivisionerror')) {
    return 'Possible division by zero at runtime. Guard the denominator with a non-zero check.';
  }
  return rawMsg;
}

export function parseDiagnosticLines(stderr, language) {
  if (!stderr || !stderr.trim()) return [];
  const issues = [];
  const seen = new Set();
  const lines = stderr.split('\n');

  for (const rawLine of lines) {
    const lineText = rawLine.trim();
    if (!lineText) continue;

    // GCC / G++ / Clang / Rust / Go: file:line:col: error|warning: msg
    let m = lineText.match(/^[^:\s]+:(\d+):(\d+):\s*(error|warning|fatal error|note):\s*(.+)$/i);
    if (m) {
      const ln = Number(m[1]);
      const col = Number(m[2]);
      const sev = m[3].toLowerCase().includes('warn') ? 'warning' : m[3].toLowerCase() === 'note' ? 'info' : 'error';
      if (sev === 'info') continue;
      const msg = m[4].trim();
      const key = `${ln}:${sev}:${msg}`;
      if (!seen.has(key)) {
        seen.add(key);
        issues.push({
          id: `diag-${ln}-${col}-${issues.length}`,
          line: ln,
          col,
          severity: sev,
          title: msg.slice(0, 90),
          explanation: explainCompilerMessage(msg, language),
          fixHint: `Inspect line ${ln}, column ${col}: ${explainCompilerMessage(msg, language)}`,
        });
      }
      continue;
    }

    // GCC/Python/Node simple: file:line: msg  OR  line 12
    m = lineText.match(/line\s+(\d+)/i) || lineText.match(/^[^:\s]+:(\d+):?\s*(.+)$/);
    if (m) {
      const ln = Number(m[1]);
      const msg = (m[2] || lineText).trim();
      if (ln > 0 && msg) {
        const sev = /warn/i.test(lineText) ? 'warning' : 'error';
        const key = `${ln}:${msg.slice(0, 40)}`;
        if (!seen.has(key)) {
          seen.add(key);
          issues.push({
            id: `diag-${ln}-${issues.length}`,
            line: ln,
            col: 1,
            severity: sev,
            title: msg.slice(0, 90),
            explanation: explainCompilerMessage(msg, language),
            fixHint: `Check line ${ln}: ${explainCompilerMessage(msg, language)}`,
          });
        }
      }
    }
  }

  // Catch-all if stderr exists but no line number matched
  if (issues.length === 0 && /error|exception|traceback|failed/i.test(stderr)) {
    const firstErr = lines.find((l) => /error|exception|fatal/i.test(l)) || lines[0];
    issues.push({
      id: 'diag-general-0',
      line: 1,
      col: 1,
      severity: 'error',
      title: firstErr.trim().slice(0, 95),
      explanation: explainCompilerMessage(firstErr, language),
      fixHint: 'Review the error message and input assumptions.',
    });
  }

  return issues.slice(0, 12);
}

async function runCompilerSyntaxCheck(language, code) {
  if (!code.trim()) return [];
  if (language === 'json') {
    try {
      JSON.parse(code);
      return [];
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON';
      const posMatch = msg.match(/position\s+(\d+)/i);
      let line = 1;
      let col = 1;
      if (posMatch) {
        const pos = Number(posMatch[1]);
        const slice = code.slice(0, pos);
        const split = slice.split('\n');
        line = split.length;
        col = split[split.length - 1].length + 1;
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

  if (language === 'typescript') {
    try {
      await esbuild.transform(code, { loader: 'ts' });
      return [];
    } catch (err) {
      const errors = err?.errors || [];
      return errors.slice(0, 8).map((e, i) => ({
        id: `ts-esbuild-${i}`,
        line: e.location?.line || 1,
        col: (e.location?.column || 0) + 1,
        severity: 'error',
        title: e.text || 'TypeScript syntax error',
        explanation: explainCompilerMessage(e.text || '', 'typescript'),
        fixHint: `Fix syntax near line ${e.location?.line || 1}.`,
      }));
    }
  }

  let wd = null;
  try {
    wd = await mkdtemp(path.join(tmpdir(), 'nexcode-ai-'));
    if (language === 'c') {
      await writeFile(path.join(wd, 'main.c'), code, 'utf8');
      const r = await execFileAsync('gcc', ['-fsyntax-only', '-Wall', 'main.c'], wd);
      return r.notFound ? [] : parseDiagnosticLines(r.stderr, 'c');
    }
    if (language === 'cpp') {
      await writeFile(path.join(wd, 'main.cpp'), code, 'utf8');
      const r = await execFileAsync('g++', ['-fsyntax-only', '-Wall', 'main.cpp'], wd);
      return r.notFound ? [] : parseDiagnosticLines(r.stderr, 'cpp');
    }
    if (language === 'python') {
      await writeFile(path.join(wd, 'main.py'), code, 'utf8');
      const pyCheck = [
        'import ast, json, sys',
        'src = open("main.py", encoding="utf-8").read()',
        'try:',
        '    ast.parse(src)',
        'except SyntaxError as e:',
        '    print(json.dumps({"line": e.lineno or 1, "col": e.offset or 1, "msg": e.msg, "text": (e.text or "").strip()}))',
        '    sys.exit(1)',
      ].join('\n');
      const r = await execFileAsync('python3', ['-c', pyCheck], wd);
      if (r.notFound || r.exitCode === 0) return [];
      try {
        const info = JSON.parse(r.stdout.trim());
        return [
          {
            id: 'py-ast-err',
            line: info.line || 1,
            col: info.col || 1,
            severity: 'error',
            title: `Python SyntaxError: ${info.msg}`,
            explanation: explainCompilerMessage(info.msg || '', 'python'),
            fixHint: `Check line ${info.line || 1}: "${info.text || ''}"`,
          },
        ];
      } catch {
        return parseDiagnosticLines(r.stderr || r.stdout, 'python');
      }
    }
    if (language === 'javascript') {
      await writeFile(path.join(wd, 'main.js'), code, 'utf8');
      const r = await execFileAsync('node', ['--check', 'main.js'], wd);
      if (r.notFound || r.exitCode === 0) return [];
      return parseDiagnosticLines(r.stderr, 'javascript');
    }
    if (language === 'bash') {
      await writeFile(path.join(wd, 'main.sh'), code, 'utf8');
      const r = await execFileAsync('bash', ['-n', 'main.sh'], wd);
      return r.notFound ? [] : parseDiagnosticLines(r.stderr, 'bash');
    }
    if (language === 'perl') {
      await writeFile(path.join(wd, 'main.pl'), code, 'utf8');
      const r = await execFileAsync('perl', ['-c', 'main.pl'], wd);
      if (r.notFound || r.exitCode === 0) return [];
      return parseDiagnosticLines(r.stderr, 'perl');
    }
  } finally {
    if (wd) await rm(wd, { recursive: true, force: true }).catch(() => {});
  }
  return [];
}

function runStaticHeuristics(language, code) {
  const issues = [];
  const lines = code.split('\n');

  // 1. Bracket / quote balance check (skip markup/data formats)
  if (!['html', 'markdown', 'svg', 'yaml', 'json'].includes(language)) {
    const stack = [];
    const pairs = { '(': ')', '[': ']', '{': '}' };
    const closing = { ')': '(', ']': '[', '}': '{' };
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
          if ((ch === '/' && next === '/') || (language === 'python' && ch === '#')) {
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

  // 2. Language-specific semantic heuristics with optional 1-click fixedCode
  for (let i = 0; i < lines.length; i++) {
    const ln = i + 1;
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) continue;

    // Division by literal 0
    if (/[^/!=<>]\/\s*0(?:\.0+)?(?![0-9.])/.test(line)) {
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

    if (language === 'c' || language === 'cpp') {
      // Assignment inside if(...)
      const assignInIf = line.match(/\bif\s*\(\s*([A-Za-z_]\w*)\s*=\s*([^=][^)]*)\)/);
      if (assignInIf) {
        const fixedLines = [...lines];
        fixedLines[i] = line.replace(assignInIf[0], `if (${assignInIf[1]} == ${assignInIf[2].trim()})`);
        issues.push({
          id: `c-if-assign-${ln}`,
          line: ln,
          col: line.indexOf('if') + 1,
          severity: 'warning',
          title: 'Assignment (=) inside if condition',
          explanation: `Using '=' assigns '${assignInIf[2].trim()}' to '${assignInIf[1]}' instead of comparing with '=='.`,
          fixHint: `Change '=' to '==' inside the if condition.`,
          fixedCode: fixedLines.join('\n'),
        });
      }

      // scanf missing &
      const scanfMissingAmp = line.match(/scanf\s*\(\s*"[^"]*%[diufc][^"]*"\s*,\s*([A-Za-z_]\w*)\s*\)/);
      if (scanfMissingAmp) {
        const varName = scanfMissingAmp[1];
        const fixedLines = [...lines];
        fixedLines[i] = line.replace(`, ${varName})`, `, &${varName})`).replace(`,${varName})`, `, &${varName})`);
        issues.push({
          id: `c-scanf-amp-${ln}`,
          line: ln,
          col: line.indexOf(varName) + 1,
          severity: 'error',
          title: `scanf missing '&' before '${varName}'`,
          explanation: `scanf expects a pointer address. Passing '${varName}' by value causes a segmentation fault.`,
          fixHint: `Pass '&${varName}' to scanf (unless '${varName}' is already a pointer/array).`,
          fixedCode: fixedLines.join('\n'),
        });
      }
    }

    if (language === 'python') {
      const mutDefault = line.match(/def\s+([A-Za-z_]\w*)\s*\([^)]*=\s*(\[\]|\{\})/);
      if (mutDefault) {
        issues.push({
          id: `py-mut-default-${ln}`,
          line: ln,
          col: 1,
          severity: 'warning',
          title: `Mutable default argument in '${mutDefault[1]}'`,
          explanation: 'Mutable defaults like [] or {} are shared across all function calls in Python.',
          fixHint: 'Use `param=None` and initialize `param = []` inside the function body.',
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
    }

    if (language === 'javascript' || language === 'typescript') {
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
    }

    if (language === 'sql') {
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
    }
  }

  return issues;
}

export async function spotCodeErrors({ language, code, lastStderr = '' }) {
  const compilerIssues = await runCompilerSyntaxCheck(language, code);
  const heuristicIssues = runStaticHeuristics(language, code);
  const stderrIssues = lastStderr ? parseDiagnosticLines(lastStderr, language) : [];

  // Deduplicate by line + severity
  const combined = [...compilerIssues, ...stderrIssues, ...heuristicIssues];
  const deduped = [];
  const seen = new Set();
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
        `### Error Scan Complete — Looking Clean\n\n` +
        `No syntax, compiler, or common logic pitfalls were detected in this **${language.toUpperCase()}** file.\n\n` +
        `- Tip: Run the code with **Ctrl+Enter** or ask me to generate edge-case test inputs!`,
    };
  }

  const errCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  const summaryParts = [];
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

export function explainCode({ language, code, selectedCode = '', filename = 'code' }) {
  const target = selectedCode.trim() ? selectedCode : code;
  const isSelection = Boolean(selectedCode.trim());
  const lines = target.split('\n');
  const nonEmptyLines = lines.filter((l) => l.trim().length > 0).length;

  const imports = [];
  const symbols = [];
  let loopCount = 0;
  let branchCount = 0;
  let ioOps = 0;
  let nestedLoops = false;
  let loopDepth = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const trimmed = raw.trim();
    const ln = idx + 1;

    if (/^(#include|import\s|from\s+\S+\s+import|using\s+namespace|require\(|package\s)/.test(trimmed)) {
      imports.push(`\`${trimmed}\``);
    }

    const fnMatch =
      trimmed.match(/^(?:def|async\s+def)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/) ||
      trimmed.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/) ||
      trimmed.match(/^(?:const|let|var)\s+([A-Za-z_]\w*)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>/) ||
      trimmed.match(/^(?:public|private|protected|static|\s)*([A-Za-z_][\w<>*&\s]*)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{?/);

    if (fnMatch && !/^(if|for|while|switch|catch)\b/.test(trimmed)) {
      const name = fnMatch[2] && fnMatch[3] !== undefined ? fnMatch[2] : fnMatch[1];
      if (name && !['if', 'for', 'while', 'switch', 'return'].includes(name)) {
        symbols.push({ name, line: ln });
      }
    }

    const classMatch = trimmed.match(/^(?:export\s+)?(?:class|struct|interface|enum)\s+([A-Za-z_]\w*)/);
    if (classMatch) {
      symbols.push({ name: `${classMatch[1]} (type)`, line: ln });
    }

    if (/^(for|while|do)\b/.test(trimmed) || /\.(forEach|map|filter|reduce)\s*\(/.test(trimmed)) {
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
    if (/\b(printf|scanf|cout|cin|print|input|console\.log|System\.out|Scanner|SELECT|INSERT|UPDATE)\b/.test(trimmed)) {
      ioOps++;
    }
  }

  // Detect recursion
  const recursiveFns = symbols
    .filter((s) => !s.name.includes('('))
    .filter((s) => {
      const callRx = new RegExp(`\\b${s.name}\\s*\\(`, 'g');
      const matches = target.match(callRx);
      return matches && matches.length >= 2;
    })
    .map((s) => s.name);

  let complexityHint = 'O(1) constant-time flow';
  if (nestedLoops) complexityHint = 'O(n²) (nested iteration detected)';
  else if (recursiveFns.length > 0) complexityHint = `Recursive flow (${recursiveFns.join(', ')}) — verify base cases`;
  else if (loopCount > 0) complexityHint = 'O(n) linear iteration';

  const sections = [];
  sections.push(
    `### ${isSelection ? 'Selection' : 'Code'} Explanation — \`${filename}\` (${language.toUpperCase()})`
  );
  sections.push(
    `This ${isSelection ? 'selected snippet' : 'file'} contains **${nonEmptyLines} non-empty lines** across **${lines.length} total lines**, with **${symbols.length}** defined symbol(s), **${loopCount}** loop construct(s), and **${branchCount}** conditional branch(es).`
  );

  if (imports.length > 0) {
    sections.push(`**Dependencies / Headers:**\n${imports.slice(0, 6).map((i) => `- ${i}`).join('\n')}`);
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
      (ioOps > 0 && /\b(scanf|cin|input|Scanner)\b/.test(target)
        ? `- Reads interactive input from \`stdin\` — make sure sample/interactive inputs match the expected format.`
        : `- Produces output or transforms data directly without blocking stdin prompts.`)
  );

  if (language === 'html' || language === 'css') {
    sections.push(
      `**Live Browser Tip:**\nSwitch to **Browser** or **3-Way** view in the topbar to inspect live rendering and captured console logs.`
    );
  }

  return {
    replyMarkdown: sections.join('\n\n'),
  };
}

function generateSampleStdin(language, code) {
  if (/\bscanf\b|\bcin\b|\binput\s*\(/.test(code)) {
    const intPrompts = (code.match(/(?:%d|cin\s*>>|int\(input)/g) || []).length;
    if (intPrompts >= 2) return '3\n10 20 30';
    return '5\n1 2 3 4 5';
  }
  if (language === 'sql') return '';
  return 'nexcode\n5';
}

async function callGeminiApi({ apiKey, mode, prompt, language, code, selectedCode, lastStderr, filename, history = [] }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
    apiKey
  )}`;

  const systemText = [
    'You are nexcode AI Copilot, a concise, accurate coding assistant inside a multi-language IDE.',
    'Keep explanations crisp, actionable, and reference exact 1-based line numbers from the provided file.',
    'When fixing or rewriting code, provide a single clean fenced code block in the target language containing the complete updated file so the user can apply it with one click.',
  ].join(' ');

  const contextBlock = [
    `File: ${filename} (${language})`,
    `Task mode: ${mode}`,
    lastStderr ? `Recent compiler/runtime stderr:\n\`\`\`\n${lastStderr.slice(0, 2000)}\n\`\`\`` : '',
    selectedCode?.trim() ? `Selected snippet:\n\`\`\`${language}\n${selectedCode}\n\`\`\`` : '',
    `Full file code (with line numbers):\n\`\`\`${language}\n${code
      .split('\n')
      .map((l, idx) => `${idx + 1}: ${l}`)
      .join('\n')
      .slice(0, 9000)}\n\`\`\``,
  ]
    .filter(Boolean)
    .join('\n\n');

  const contents = [];
  for (const h of history.slice(-4)) {
    contents.push({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.content.slice(0, 1500) }],
    });
  }
  contents.push({
    role: 'user',
    parts: [{ text: `${contextBlock}\n\nUser request: ${prompt}` }],
  });

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemText }] },
      contents,
      generationConfig: { temperature: 0.25, maxOutputTokens: 1600 },
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Gemini API ${resp.status}: ${errText.slice(0, 160)}`);
  }

  const data = await resp.json();
  const replyMarkdown =
    data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!replyMarkdown) throw new Error('Empty Gemini response');

  const codeMatch = replyMarkdown.match(/```[a-zA-Z0-9_+-]*\n([\s\S]*?)```/);
  return {
    replyMarkdown,
    suggestedCode: codeMatch ? codeMatch[1].trimEnd() : undefined,
    provider: 'gemini',
  };
}

async function callVercelAiGateway({
  token,
  mode,
  prompt,
  language,
  code,
  selectedCode,
  lastStderr,
  filename,
  history = [],
}) {
  const model = (process.env.AI_GATEWAY_MODEL || 'google/gemini-2.5-flash').trim();
  const systemText = [
    'You are nexcode AI Copilot, a concise, accurate coding assistant inside a multi-language IDE.',
    'Keep explanations crisp, actionable, and reference exact 1-based line numbers from the provided file.',
    'When fixing or rewriting code, provide a single clean fenced code block in the target language containing the complete updated file so the user can apply it with one click.',
  ].join(' ');

  const contextBlock = [
    `File: ${filename} (${language})`,
    `Task mode: ${mode}`,
    lastStderr ? `Recent compiler/runtime stderr:\n\`\`\`\n${lastStderr.slice(0, 2000)}\n\`\`\`` : '',
    selectedCode?.trim() ? `Selected snippet:\n\`\`\`${language}\n${selectedCode}\n\`\`\`` : '',
    `Full file code (with line numbers):\n\`\`\`${language}\n${code
      .split('\n')
      .map((l, idx) => `${idx + 1}: ${l}`)
      .join('\n')
      .slice(0, 9000)}\n\`\`\``,
  ]
    .filter(Boolean)
    .join('\n\n');

  const messages = [{ role: 'system', content: systemText }];
  for (const h of history.slice(-4)) {
    messages.push({
      role: h.role === 'assistant' ? 'assistant' : 'user',
      content: h.content.slice(0, 1500),
    });
  }
  messages.push({
    role: 'user',
    content: `${contextBlock}\n\nUser request: ${prompt}`,
  });

  const resp = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.25,
      max_tokens: 1600,
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Vercel AI Gateway ${resp.status}: ${errText.slice(0, 160)}`);
  }

  const data = await resp.json();
  const replyMarkdown = data?.choices?.[0]?.message?.content || '';
  if (!replyMarkdown) throw new Error('Empty AI Gateway response');

  const codeMatch = replyMarkdown.match(/```[a-zA-Z0-9_+-]*\n([\s\S]*?)```/);
  return {
    replyMarkdown,
    suggestedCode: codeMatch ? codeMatch[1].trimEnd() : undefined,
    provider: 'vercel-ai-gateway',
  };
}

export async function assistWithCode(payload) {
  const {
    mode = 'assist',
    prompt = '',
    language = 'javascript',
    code = '',
    selectedCode = '',
    lastStderr = '',
    filename = 'main',
    history = [],
    apiKey = '',
    oidcToken = '',
  } = payload;

  // Always run local static/compiler scan so editor markers & jump-to-line work immediately
  const scan = await spotCodeErrors({ language, code, lastStderr });

  const effectivePrompt =
    prompt.trim() ||
    (mode === 'spot-errors'
      ? 'Spot all syntax, logic, and runtime errors in this code, explain why they happen, and show how to fix them.'
      : mode === 'explain'
      ? 'Explain what this code does step by step, including complexity and edge cases.'
      : mode === 'fix-error'
      ? 'Diagnose the recent error and return a corrected version of the code.'
      : 'Help me improve this code.');

  const resolvedKey = (apiKey || process.env.GEMINI_API_KEY || '').trim();
  if (resolvedKey) {
    try {
      const llmResult = await callGeminiApi({
        apiKey: resolvedKey,
        mode,
        prompt: effectivePrompt,
        language,
        code,
        selectedCode,
        lastStderr,
        filename,
        history,
      });

      return {
        ...llmResult,
        issues: scan.issues,
      };
    } catch {
      // Fall through cleanly to Vercel AI Gateway or local AI engine
    }
  }

  const gatewayToken = (
    process.env.AI_GATEWAY_API_KEY ||
    oidcToken ||
    process.env.VERCEL_OIDC_TOKEN ||
    ''
  ).trim();
  if (gatewayToken) {
    try {
      const gwResult = await callVercelAiGateway({
        token: gatewayToken,
        mode,
        prompt: effectivePrompt,
        language,
        code,
        selectedCode,
        lastStderr,
        filename,
        history,
      });

      return {
        ...gwResult,
        issues: scan.issues,
      };
    } catch {
      // Fall through cleanly to built-in local AI engine
    }
  }

  // Built-in offline nexcode AI assistant
  const q = prompt.toLowerCase();

  if (mode === 'spot-errors' || (mode === 'assist' && /\b(error|bug|issue|spot|check|lint|wrong|broken)\b/.test(q))) {
    const firstFix = scan.issues.find((i) => i.fixedCode)?.fixedCode;
    return {
      replyMarkdown: scan.replyMarkdown,
      issues: scan.issues,
      suggestedCode: firstFix,
      provider: 'nexcode-local',
    };
  }

  if (mode === 'fix-error' || (mode === 'assist' && /\b(fix|debug|solve|crash|fail|stderr)\b/.test(q))) {
    const firstFix = scan.issues.find((i) => i.fixedCode)?.fixedCode;
    if (scan.issues.length > 0) {
      return {
        replyMarkdown:
          `### Error Diagnosis & Fix Plan\n\n` +
          scan.issues
            .slice(0, 5)
            .map((it) => `- **Line ${it.line} — ${it.title}**\n  - *Why:* ${it.explanation}\n  - *Fix:* ${it.fixHint}`)
            .join('\n') +
          (firstFix ? '\n\nI prepared an automatic fix — click **Apply Quick Fix** to update your editor.' : ''),
        issues: scan.issues,
        suggestedCode: firstFix,
        provider: 'nexcode-local',
      };
    }
    return {
      replyMarkdown:
        `### No Errors Found in Current Buffer\n\n` +
        (lastStderr
          ? `Last stderr:\n\`\`\`\n${lastStderr.trim()}\n\`\`\`\nCheck your program's **stdin** input format or runtime edge cases (null values, array bounds, division by zero).`
          : `Your syntax and compiler check passed cleanly. Run the program (**Ctrl+Enter**) if you want me to inspect a runtime output or error!`),
      issues: [],
      provider: 'nexcode-local',
    };
  }

  if (mode === 'explain' || (mode === 'assist' && /\b(explain|what does|how does|walkthrough|understand|complexity)\b/.test(q))) {
    const exp = explainCode({ language, code, selectedCode, filename });
    return {
      replyMarkdown: exp.replyMarkdown,
      issues: scan.issues,
      provider: 'nexcode-local',
    };
  }

  if (/\b(stdin|input|test case|sample|test data)\b/.test(q)) {
    const sample = generateSampleStdin(language, code);
    return {
      replyMarkdown:
        `### Suggested Test Input (\`stdin\`)\n\n` +
        `\`\`\`text\n${sample}\n\`\`\`\n\n` +
        `Click **Load Sample Stdin** below (or switch to Side-by-Side I/O) to test this input right away.`,
      issues: scan.issues,
      suggestedStdin: sample,
      provider: 'nexcode-local',
    };
  }

  // General intelligent assist summary combining scan + explanation + tips
  const exp = explainCode({ language, code, selectedCode, filename });
  return {
    replyMarkdown:
      `${exp.replyMarkdown}\n\n---\n\n` +
      (scan.issues.length > 0
        ? `**Quick Error Check:** Found **${scan.issues.length}** issue(s) (starting at line ${scan.issues[0].line}: *${scan.issues[0].title}*).`
        : `**Quick Error Check:** Syntax & static checks passed with 0 issues.`) +
      `\n\n*Tip: Try asking me to **"spot errors"**, **"explain this code"**, **"fix the last error"**, or **"suggest test input"**, or add a Gemini API key in AI Settings for full generative refactoring.*`,
    issues: scan.issues,
    suggestedCode: scan.issues.find((i) => i.fixedCode)?.fixedCode,
    provider: 'nexcode-local',
  };
}
