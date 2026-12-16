import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauriRuntime } from '../storage/workspaceFs';
import type { AiIssueSeverity, AiSpottedIssue, ExecutionResult, RuntimeStatus } from '../types';
import type {
  LanguageRunner,
  RunRequest,
  RunnerCapabilities,
  RunnerEvent,
  RunnerSession,
} from './RunnerInterface';

interface NativeDiagnostic {
  line: number;
  col: number;
  severity: string;
  message: string;
}

interface RunnerOutputPayload {
  runId: string;
  stream: 'stdout' | 'stderr' | string;
  text: string;
}

interface RunnerExitPayload {
  runId: string;
  result: ExecutionResult;
}

const NATIVE_SUPPORTED_LANGUAGES = new Set([
  'c',
  'cpp',
  'python',
  'javascript',
  'typescript',
  'java',
  'go',
  'rust',
  'bash',
  'php',
  'ruby',
  'perl',
  'lua',
  'r',
  'csharp',
  'kotlin',
  'swift',
  'dart',
  'haskell',
  'scala',
]);

export class NativeTauriRunner implements LanguageRunner {
  readonly id = 'native-tauri';
  private runtimeCache: Record<string, RuntimeStatus> | null = null;
  private isDesktopCache: boolean | null = null;

  async isDesktopTauri(): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    if (this.isDesktopCache !== null) return this.isDesktopCache;
    try {
      const osMod = await import('@tauri-apps/plugin-os');
      const plat = osMod.platform();
      this.isDesktopCache = plat !== 'android' && plat !== 'ios';
    } catch {
      this.isDesktopCache = true;
    }
    return this.isDesktopCache;
  }

  supports(languageId: string): boolean {
    return NATIVE_SUPPORTED_LANGUAGES.has(languageId.toLowerCase());
  }

  async detectRuntimes(forceRefresh = false): Promise<Record<string, RuntimeStatus>> {
    if (!(await this.isDesktopTauri())) {
      return {};
    }
    if (!forceRefresh && this.runtimeCache) {
      return this.runtimeCache;
    }
    try {
      const cmd = forceRefresh ? 'refresh_runtimes' : 'detect_runtimes';
      const result = await invoke<Record<string, RuntimeStatus>>(cmd);
      this.runtimeCache = result ?? {};
      return this.runtimeCache;
    } catch {
      return {};
    }
  }

  async getCapability(languageId: string): Promise<RunnerCapabilities> {
    const lang = languageId.toLowerCase();
    const runtimes = await this.detectRuntimes(false);
    const status = runtimes[lang];
    const available = Boolean(status?.available);
    return {
      languageId: lang,
      backend: 'native',
      available,
      interactiveStdin: available,
      lazyLoadRequired: false,
      versionLabel: status?.version ?? (available ? 'Native' : 'Not installed'),
    };
  }

  async executeBatch(req: RunRequest): Promise<ExecutionResult> {
    if (!(await this.isDesktopTauri())) {
      return {
        stdout: '',
        stderr: 'Native Tauri runner is unavailable outside desktop Tauri.',
        exitCode: 127,
        durationMs: 0,
        missingRuntime: true,
        backend: 'native',
      };
    }

    const result = await invoke<ExecutionResult>('run_native_batch', {
      req: {
        runId: req.runId,
        languageId: req.languageId,
        filename: req.filename,
        code: req.code,
        stdin: req.stdin ?? '',
        timeoutMs: req.timeoutMs ?? 8000,
      },
    });
    return {
      ...result,
      backend: result.backend ?? 'native',
    };
  }

  async startInteractive(
    req: RunRequest,
    onEvent: (ev: RunnerEvent) => void
  ): Promise<RunnerSession> {
    if (!(await this.isDesktopTauri())) {
      const result: ExecutionResult = {
        stdout: '',
        stderr: 'Native Tauri runner is unavailable outside desktop Tauri.',
        exitCode: 127,
        durationMs: 0,
        missingRuntime: true,
        backend: 'native',
      };
      onEvent({ type: 'exit', result });
      return {
        runId: req.runId,
        writeStdin: async () => {},
        stop: async () => {},
      };
    }

    let settled = false;
    let unlistenOut: UnlistenFn | null = null;
    let unlistenExit: UnlistenFn | null = null;

    const cleanupListeners = () => {
      if (unlistenOut) {
        unlistenOut();
        unlistenOut = null;
      }
      if (unlistenExit) {
        unlistenExit();
        unlistenExit = null;
      }
    };

    unlistenOut = await listen<RunnerOutputPayload>('runner://output', (event) => {
      const payload = event.payload;
      if (!payload || payload.runId !== req.runId) return;
      if (payload.stream === 'stderr') {
        onEvent({ type: 'stderr', text: payload.text });
      } else {
        onEvent({ type: 'stdout', text: payload.text });
      }
    });

    unlistenExit = await listen<RunnerExitPayload>('runner://exit', (event) => {
      const payload = event.payload;
      if (!payload || payload.runId !== req.runId || settled) return;
      settled = true;
      cleanupListeners();
      onEvent({
        type: 'exit',
        result: {
          ...payload.result,
          backend: payload.result.backend ?? 'native',
        },
      });
    });

    try {
      await invoke<string>('spawn_interactive', {
        req: {
          runId: req.runId,
          languageId: req.languageId,
          filename: req.filename,
          code: req.code,
          stdin: req.stdin ?? '',
          timeoutMs: req.timeoutMs ?? 60000,
        },
      });
    } catch (err) {
      if (!settled) {
        settled = true;
        cleanupListeners();
        const msg = err instanceof Error ? err.message : String(err);
        onEvent({ type: 'stderr', text: `${msg}\n` });
        onEvent({
          type: 'exit',
          result: {
            stdout: '',
            stderr: msg,
            exitCode: 1,
            durationMs: 0,
            backend: 'native',
          },
        });
      }
    }

    return {
      runId: req.runId,
      writeStdin: async (data: string) => {
        if (settled) return;
        await invoke('write_native_stdin', {
          runId: req.runId,
          data,
        });
      },
      stop: async () => {
        if (settled) return;
        await invoke('stop_native_run', { runId: req.runId }).catch(() => {});
      },
    };
  }

  async checkSyntax(languageId: string, code: string): Promise<AiSpottedIssue[]> {
    if (!(await this.isDesktopTauri())) return [];
    try {
      const items = await invoke<NativeDiagnostic[]>('check_native_syntax', {
        languageId,
        code,
      });
      return (items ?? []).map((item, idx) => {
        const sev: AiIssueSeverity =
          item.severity === 'warning'
            ? 'warning'
            : item.severity === 'info'
            ? 'info'
            : 'error';
        return {
          id: `native-${item.line}-${item.col}-${idx}`,
          line: item.line || 1,
          col: item.col || 1,
          severity: sev,
          title: item.message.slice(0, 95),
          explanation: item.message,
          fixHint: `Inspect line ${item.line || 1}, column ${item.col || 1}.`,
        };
      });
    } catch {
      return [];
    }
  }
}
