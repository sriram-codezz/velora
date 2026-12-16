import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assistOffline,
  explainCodeOffline,
  generateSampleStdin,
  parseDiagnosticLines,
  spotCodeErrorsOffline,
} from '../ai/offlineCopilot';

describe('Offline AI Copilot v1 (Zero Network Calls)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn(() => {
      throw new Error('Offline AI Copilot must never invoke fetch()!');
    });
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('spots C/C++ errors and provides 1-click fixedCode for scanf missing &, if(x = y), and gets()', async () => {
    const cCode = [
      '#include <stdio.h>',
      'int main(void) {',
      '    int x = 0;',
      '    char buf[32];',
      '    scanf("%d", x);',
      '    if (x = 5) {',
      '        gets(buf);',
      '    }',
      '    return 0;',
      '}',
    ].join('\n');

    const res = await spotCodeErrorsOffline({ language: 'c', code: cCode, nativeIssues: [] });

    const scanfIssue = res.issues.find((i) => i.id.startsWith('c-scanf-amp-'));
    expect(scanfIssue).toBeDefined();
    expect(scanfIssue?.severity).toBe('error');
    expect(scanfIssue?.fixedCode).toContain('scanf("%d", &x);');

    const assignIssue = res.issues.find((i) => i.id.startsWith('c-if-assign-'));
    expect(assignIssue).toBeDefined();
    expect(assignIssue?.fixedCode).toContain('if (x == 5)');

    const getsIssue = res.issues.find((i) => i.id.startsWith('c-gets-unsafe-'));
    expect(getsIssue).toBeDefined();
    expect(getsIssue?.fixedCode).toContain('fgets(buf, sizeof(buf), stdin)');

    const cppRes = await spotCodeErrorsOffline({
      language: 'cpp',
      code: 'int main() { int a = 1; if (a = 2) return 0; }',
      nativeIssues: [],
    });
    expect(cppRes.issues.some((i) => i.fixedCode?.includes('if (a == 2)'))).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('spots Python issues with 1-click fixes (bare except, mutable default, tab indentation, is literal)', async () => {
    const pyCode = [
      'def add_item(item, bucket=[]):',
      '\tbucket.append(item)',
      'try:',
      '    if 1 is 1:',
      '        print(add_item(1))',
      'except:',
      '    pass',
    ].join('\n');

    const res = await spotCodeErrorsOffline({ language: 'python', code: pyCode, nativeIssues: [] });

    const mutIssue = res.issues.find((i) => i.id.startsWith('py-mut-default-'));
    expect(mutIssue).toBeDefined();
    expect(mutIssue?.fixedCode).toContain('bucket=None');

    const tabIssue = res.issues.find((i) => i.id.startsWith('py-tabs-'));
    expect(tabIssue).toBeDefined();
    expect(tabIssue?.fixedCode).toContain('    bucket.append(item)');

    const exceptIssue = res.issues.find((i) => i.id.startsWith('py-bare-except-'));
    expect(exceptIssue).toBeDefined();
    expect(exceptIssue?.fixedCode).toContain('except Exception as err:');

    const isLitIssue = res.issues.find((i) => i.id.startsWith('py-is-literal-'));
    expect(isLitIssue).toBeDefined();
    expect(isLitIssue?.fixedCode).toContain('1 == 1');

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('spots JS/TS, SQL, and JSON diagnostics with 1-click fixes and exact error lines', async () => {
    const jsCode = 'var count = 5;\nif (count == 5) {\n  console.log(count);\n}\n';
    const jsRes = await spotCodeErrorsOffline({
      language: 'javascript',
      code: jsCode,
      nativeIssues: [],
    });
    const eqIssue = jsRes.issues.find((i) => i.id.startsWith('js-loose-eq-'));
    expect(eqIssue).toBeDefined();
    expect(eqIssue?.fixedCode).toContain('count === 5');
    const varIssue = jsRes.issues.find((i) => i.id.startsWith('js-var-'));
    expect(varIssue).toBeDefined();
    expect(varIssue?.fixedCode).toContain('let count = 5;');

    // TypeScript syntax error caught by Sucrase
    const tsBad = await spotCodeErrorsOffline({
      language: 'typescript',
      code: 'const x: number = ;',
      nativeIssues: [],
    });
    expect(tsBad.issues.length).toBeGreaterThan(0);
    expect(tsBad.issues[0].severity).toBe('error');

    // SQL UPDATE without WHERE & SELECT *
    const sqlRes = await spotCodeErrorsOffline({
      language: 'sql',
      code: "UPDATE users SET active = 0;\nSELECT * FROM users;\n",
      nativeIssues: [],
    });
    expect(sqlRes.issues.some((i) => i.id.startsWith('sql-no-where-'))).toBe(true);
    expect(sqlRes.issues.some((i) => i.id.startsWith('sql-select-star-'))).toBe(true);

    // JSON parse error
    const jsonRes = await spotCodeErrorsOffline({
      language: 'json',
      code: '{\n  "a": 1,\n  "b": \n}',
      nativeIssues: [],
    });
    expect(jsonRes.issues).toHaveLength(1);
    expect(jsonRes.issues[0].id).toBe('json-parse-err');
    expect(jsonRes.issues[0].severity).toBe('error');

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('parses GCC/Clang, Python, and general stderr via parseDiagnosticLines', () => {
    const gccStderr = [
      "main.c:4:12: error: expected ';' before 'return'",
      'main.c:2:9: warning: unused variable x',
      'main.c:4:12: note: expanded from macro',
    ].join('\n');
    const gccIssues = parseDiagnosticLines(gccStderr, 'c');
    expect(gccIssues).toHaveLength(2);
    expect(gccIssues[0].line).toBe(4);
    expect(gccIssues[0].col).toBe(12);
    expect(gccIssues[0].severity).toBe('error');
    expect(gccIssues[0].explanation).toContain('semicolon');
    expect(gccIssues[1].severity).toBe('warning');

    const pyStderr = 'Traceback (most recent call last):\n  File "main.py", line 3, in <module>\nZeroDivisionError: division by zero';
    const pyIssues = parseDiagnosticLines(pyStderr, 'python');
    expect(pyIssues.length).toBeGreaterThanOrEqual(1);
    expect(pyIssues[0].line).toBe(3);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('explains code, generates sample stdin, and runs all assistOffline modes offline', async () => {
    const pyCode = [
      'import math',
      'def fact(n):',
      '    if n <= 1:',
      '        return 1',
      '    return n * fact(n - 1)',
      'val = int(input("n: "))',
      'print(fact(val))',
    ].join('\n');

    const exp = explainCodeOffline({ language: 'python', code: pyCode, filename: 'main.py' });
    expect(exp.replyMarkdown).toContain('main.py');
    expect(exp.replyMarkdown).toContain('fact');
    expect(exp.replyMarkdown).toContain('Recursive flow');
    expect(exp.replyMarkdown).toContain('stdin');

    expect(generateSampleStdin('c', 'scanf("%d", &n); scanf("%d", &m);')).toContain('\n');
    expect(generateSampleStdin('cpp', 'getline(cin, name); cin >> count;')).toBe('Velora\n4');
    expect(generateSampleStdin('sql', 'SELECT 1;')).toBe('');

    const spotMode = await assistOffline({
      mode: 'spot-errors',
      language: 'c',
      code: 'int main() { int x; scanf("%d", x); return 0; }',
      nativeIssues: [],
    });
    expect(spotMode.provider).toBe('offline-copilot-v1');
    expect(spotMode.suggestedCode).toContain('&x');

    const explainMode = await assistOffline({
      mode: 'explain',
      language: 'python',
      code: pyCode,
      filename: 'main.py',
      nativeIssues: [],
    });
    expect(explainMode.provider).toBe('offline-copilot-v1');
    expect(explainMode.replyMarkdown).toContain('Code Explanation');

    const fixMode = await assistOffline({
      mode: 'fix-error',
      language: 'javascript',
      code: 'if (a == b) {}',
      nativeIssues: [],
    });
    expect(fixMode.provider).toBe('offline-copilot-v1');
    expect(fixMode.suggestedCode).toContain('===');

    const stdinMode = await assistOffline({
      mode: 'assist',
      prompt: 'Give me sample test input for stdin',
      language: 'python',
      code: 'x = input("name")',
      nativeIssues: [],
    });
    expect(stdinMode.provider).toBe('offline-copilot-v1');
    expect(stdinMode.suggestedStdin).toBeTruthy();

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
