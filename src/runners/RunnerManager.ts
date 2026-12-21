import type { AiSpottedIssue, ExecutionResult, RuntimeStatus } from '../types';
import { NativeTauriRunner } from './NativeTauriRunner';
import type {
  RunRequest,
  RunnerCapabilities,
  RunnerEvent,
  RunnerSession,
} from './RunnerInterface';
import { supportsSab } from './stdinBridge';
import { WasmWorkerRunner } from './WasmWorkerRunner';

const BROWSER_PREVIEW_LANGS = new Set(['html', 'css', 'markdown', 'svg', 'xml']);
const DATA_FORMAT_LANGS = new Set(['json', 'yaml']);

export class RunnerManager {
  readonly nativeRunner: NativeTauriRunner;
  readonly wasmRunner: WasmWorkerRunner;

  constructor(
    nativeRunner = new NativeTauriRunner(),
    wasmRunner = new WasmWorkerRunner()
  ) {
    this.nativeRunner = nativeRunner;
    this.wasmRunner = wasmRunner;
  }

  isSabSupported(): boolean {
    return supportsSab();
  }

  private async resolveRunner(
    languageId: string
  ): Promise<'native' | 'wasm' | 'preview' | 'data' | 'none'> {
    const lang = languageId.toLowerCase();

    if (BROWSER_PREVIEW_LANGS.has(lang)) {
      return 'preview';
    }

    if (await this.nativeRunner.isDesktopTauri()) {
      const cap = await this.nativeRunner.getCapability(lang);
      if (cap.available) {
        return 'native';
      }
    }

    if (this.wasmRunner.supports(lang)) {
      return 'wasm';
    }

    if (DATA_FORMAT_LANGS.has(lang)) {
      return 'data';
    }

    return 'none';
  }

  async detectAllRuntimes(forceRefresh = false): Promise<Record<string, RuntimeStatus>> {
    const nativeMap = await this.nativeRunner.detectRuntimes(forceRefresh);
    const merged: Record<string, RuntimeStatus> = { ...nativeMap };

    for (const lang of ['c', 'cpp', 'python', 'javascript', 'typescript', 'sql']) {
      if (!merged[lang]?.available) {
        const wasmCap = await this.wasmRunner.getCapability(lang);
        if (wasmCap.available) {
          merged[lang] = {
            available: true,
            version: wasmCap.versionLabel,
          };
        }
      }
    }

    for (const lang of BROWSER_PREVIEW_LANGS) {
      merged[lang] = {
        available: true,
        version: 'Built-in Live Browser',
      };
    }

    for (const lang of DATA_FORMAT_LANGS) {
      merged[lang] = {
        available: true,
        version: 'Offline Validator',
      };
    }

    return merged;
  }

  async refreshRuntimes(): Promise<Record<string, RuntimeStatus>> {
    return this.detectAllRuntimes(true);
  }

  async getCapability(languageId: string): Promise<RunnerCapabilities> {
    const lang = languageId.toLowerCase();
    const target = await this.resolveRunner(lang);

    if (target === 'native') {
      return this.nativeRunner.getCapability(lang);
    }
    if (target === 'wasm') {
      return this.wasmRunner.getCapability(lang);
    }
    if (target === 'preview') {
      return {
        languageId: lang,
        backend: 'browser-preview',
        available: true,
        interactiveStdin: false,
        lazyLoadRequired: false,
        versionLabel: 'Built-in Live Browser',
      };
    }
    if (target === 'data') {
      return {
        languageId: lang,
        backend: 'worker-js',
        available: true,
        interactiveStdin: false,
        lazyLoadRequired: false,
        versionLabel: 'Offline Validator',
      };
    }
    return {
      languageId: lang,
      backend: 'syntax-only',
      available: false,
      interactiveStdin: false,
      lazyLoadRequired: false,
      versionLabel: 'Editor + Predict',
    };
  }

  private runDataValidation(req: RunRequest): ExecutionResult {
    const lang = req.languageId.toLowerCase();
    const startMs = performance.now();
    if (lang === 'json') {
      try {
        const parsed = JSON.parse(req.code);
        const formatted = `${JSON.stringify(parsed, null, 2)}\n`;
        return {
          stdout: formatted,
          stderr: '',
          exitCode: 0,
          durationMs: Math.round(performance.now() - startMs),
          backend: 'worker-js',
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Invalid JSON';
        let errLine = 1;
        const lineColMatch = /line\s+(\d+)/i.exec(msg);
        const posMatch = /position\s+(\d+)/i.exec(msg);
        if (lineColMatch) {
          errLine = Math.max(1, Number(lineColMatch[1]));
        } else if (posMatch) {
          const offset = Math.min(req.code.length, Number(posMatch[1]));
          errLine = req.code.slice(0, offset).split('\n').length;
        } else {
          // Modern V8 omits "at position N"; locate the exact line of the invalid token
          const srcLines = req.code.split('\n');
          const tokenMatch = /Unexpected token\s+['"]?([^\s'",]+)['"]?/i.exec(msg);
          const badTok = tokenMatch?.[1];
          for (let i = 0; i < srcLines.length; i++) {
            const line = srcLines[i];
            if (
              /:\s*[,}\]]/.test(line) ||
              /,\s*[}\]]/.test(line) ||
              (badTok && badTok.length === 1 && /:\s*,/.test(line))
            ) {
              errLine = i + 1;
              break;
            }
          }
          if (errLine === 1) {
            // General fallback: find first line where a colon has no valid JSON value after it
            for (let i = 0; i < srcLines.length; i++) {
              const trimmed = srcLines[i].trim();
              if (!trimmed) continue;
              if (/:\s*$/.test(trimmed) || /^[,}\]]/.test(trimmed)) {
                errLine = i + 1;
                break;
              }
            }
          }
        }
        return {
          stdout: '',
          stderr: `${msg} (line ${errLine})\n`,
          exitCode: 1,
          durationMs: Math.round(performance.now() - startMs),
          errorLines: [errLine],
          backend: 'worker-js',
        };
      }
    }

    const lines = req.code.split('\n');
    const errors: Array<{ line: number; msg: string }> = [];
    const bracketStack: Array<{ ch: string; line: number }> = [];

    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const raw = lines[i];
      if (/^\t+/.test(raw)) {
        errors.push({
          line: lineNum,
          msg: `YAML syntax error on line ${lineNum}: tabs are not valid YAML indentation.`,
        });
      }
      // Strip inline comment outside quotes and check balanced quotes/brackets
      let inSingle = false;
      let inDouble = false;
      for (let j = 0; j < raw.length; j++) {
        const ch = raw[j];
        if (ch === '\\' && inDouble) {
          j++;
          continue;
        }
        if (ch === "'" && !inDouble) {
          inSingle = !inSingle;
          continue;
        }
        if (ch === '"' && !inSingle) {
          inDouble = !inDouble;
          continue;
        }
        if (inSingle || inDouble) continue;
        if (ch === '#' && (j === 0 || /\s/.test(raw[j - 1]))) break;
        if (ch === '[' || ch === '{') {
          bracketStack.push({ ch, line: lineNum });
        } else if (ch === ']' || ch === '}') {
          const expected = ch === ']' ? '[' : '{';
          const top = bracketStack[bracketStack.length - 1];
          if (!top || top.ch !== expected) {
            errors.push({
              line: lineNum,
              msg: `YAML syntax error on line ${lineNum}: unexpected closing '${ch}'.`,
            });
          } else {
            bracketStack.pop();
          }
        }
      }
      if (inSingle || inDouble) {
        errors.push({
          line: lineNum,
          msg: `YAML syntax error on line ${lineNum}: unterminated string literal.`,
        });
      }
    }

    for (const unclosed of bracketStack) {
      errors.push({
        line: unclosed.line,
        msg: `YAML syntax error on line ${unclosed.line}: unclosed '${unclosed.ch}'.`,
      });
    }

    if (errors.length > 0) {
      return {
        stdout: '',
        stderr: `${errors.map((e) => e.msg).join('\n')}\n`,
        exitCode: 1,
        durationMs: Math.round(performance.now() - startMs),
        errorLines: Array.from(new Set(errors.map((e) => e.line))),
        backend: 'worker-js',
      };
    }

    return {
      stdout: `Valid YAML (${lines.length} lines).\n`,
      stderr: '',
      exitCode: 0,
      durationMs: Math.round(performance.now() - startMs),
      backend: 'worker-js',
    };
  }

  async executeBatch(req: RunRequest): Promise<ExecutionResult> {
    const target = await this.resolveRunner(req.languageId);

    if (target === 'native') {
      const res = await this.nativeRunner.executeBatch(req);
      // Fallback to WASM if native unexpectedly reports missing runtime
      if (res.missingRuntime && this.wasmRunner.supports(req.languageId)) {
        return this.wasmRunner.executeBatch(req);
      }
      return res;
    }

    if (target === 'wasm') {
      return this.wasmRunner.executeBatch(req);
    }

    if (target === 'data') {
      return this.runDataValidation(req);
    }

    if (target === 'preview') {
      return {
        stdout: 'Preview languages render in the Built-in Browser panel.\n',
        stderr: '',
        exitCode: 0,
        durationMs: 0,
        backend: 'browser-preview',
      };
    }

    return {
      stdout: '',
      stderr: `No local compiler or offline WASM runtime is available for "${req.languageId}". Syntax highlighting and Offline AI Copilot remain active.`,
      exitCode: 127,
      durationMs: 0,
      missingRuntime: true,
      backend: 'syntax-only',
    };
  }

  async startInteractive(
    req: RunRequest,
    onEvent: (ev: RunnerEvent) => void
  ): Promise<RunnerSession> {
    const target = await this.resolveRunner(req.languageId);

    if (target === 'native') {
      let fallbackSession: RunnerSession | null = null;
      let fallbackPromise: Promise<RunnerSession> | null = null;
      let fellBack = false;

      const nativeSession = await this.nativeRunner.startInteractive(req, (ev) => {
        if (
          ev.type === 'exit' &&
          ev.result.missingRuntime &&
          this.wasmRunner.supports(req.languageId) &&
          !fellBack
        ) {
          fellBack = true;
          fallbackPromise = this.wasmRunner.startInteractive(req, onEvent).then((ws) => {
            fallbackSession = ws;
            return ws;
          });
          fallbackPromise.catch((err) => {
            onEvent({
              type: 'exit',
              result: {
                stdout: '',
                stderr: err instanceof Error ? err.message : String(err),
                exitCode: 1,
                durationMs: 0,
                backend: 'wasm',
              },
            });
          });
          return;
        }
        onEvent(ev);
      });

      if (fellBack && fallbackPromise) {
        return await fallbackPromise;
      }

      return {
        runId: req.runId,
        writeStdin: async (data: string) => {
          if (fallbackSession) return fallbackSession.writeStdin(data);
          if (fallbackPromise) return (await fallbackPromise).writeStdin(data);
          return nativeSession.writeStdin(data);
        },
        stop: async () => {
          if (fallbackSession) return fallbackSession.stop();
          if (fallbackPromise) return (await fallbackPromise).stop();
          return nativeSession.stop();
        },
      };
    }

    if (target === 'wasm') {
      return this.wasmRunner.startInteractive(req, onEvent);
    }

    if (target === 'data') {
      const res = this.runDataValidation(req);
      if (res.stdout) onEvent({ type: 'stdout', text: res.stdout });
      if (res.stderr) onEvent({ type: 'stderr', text: res.stderr });
      onEvent({ type: 'exit', result: res });
      return {
        runId: req.runId,
        writeStdin: async () => {},
        stop: async () => {},
      };
    }

    const msg =
      target === 'preview'
        ? 'Preview languages render in the Built-in Browser panel.\n'
        : `No local compiler or offline WASM runtime is available for "${req.languageId}".\n`;
    const result: ExecutionResult = {
      stdout: target === 'preview' ? msg : '',
      stderr: target === 'preview' ? '' : msg,
      exitCode: target === 'preview' ? 0 : 127,
      durationMs: 0,
      missingRuntime: target !== 'preview',
      backend: target === 'preview' ? 'browser-preview' : 'syntax-only',
    };
    if (result.stdout) onEvent({ type: 'stdout', text: result.stdout });
    if (result.stderr) onEvent({ type: 'stderr', text: result.stderr });
    onEvent({ type: 'exit', result });
    return {
      runId: req.runId,
      writeStdin: async () => {},
      stop: async () => {},
    };
  }

  async checkSyntax(languageId: string, code: string): Promise<AiSpottedIssue[]> {
    if (await this.nativeRunner.isDesktopTauri()) {
      const cap = await this.nativeRunner.getCapability(languageId);
      if (cap.available) {
        return this.nativeRunner.checkSyntax(languageId, code);
      }
    }
    return [];
  }

  cancelBatch(runId: string): void {
    this.wasmRunner.cancelRun(runId);
  }

  async dispose(): Promise<void> {
    await this.wasmRunner.dispose();
  }
}

export const runnerManager = new RunnerManager();
