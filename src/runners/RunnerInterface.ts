import type { AiSpottedIssue, ExecutionResult } from '../types';

export type RuntimeBackend =
  | 'native'
  | 'wasm'
  | 'worker-js'
  | 'browser-preview'
  | 'syntax-only';

export interface RunnerCapabilities {
  languageId: string;
  backend: RuntimeBackend;
  available: boolean;
  interactiveStdin: boolean;
  lazyLoadRequired: boolean;
  versionLabel: string;
}

export interface RunRequest {
  runId: string;
  languageId: string;
  filename: string;
  code: string;
  stdin: string;        // Used in Split Batch I/O mode (or fallback pre-buffer)
  interactive: boolean; // True in Programiz-style terminal mode
  timeoutMs?: number;   // Default 8000 (batch) / 60000 (interactive)
}

export type RunnerEvent =
  | { type: 'status'; text: string }
  | { type: 'stdout'; text: string }
  | { type: 'stderr'; text: string }
  | { type: 'waiting-stdin'; promptHint?: string } // Emitted in non-SAB fallback mode
  | { type: 'exit'; result: ExecutionResult };

export interface RunnerSession {
  readonly runId: string;
  writeStdin(data: string): Promise<void>;
  stop(): Promise<void>;
}

export interface LanguageRunner {
  readonly id: string;
  supports(languageId: string): boolean;
  getCapability(languageId: string): Promise<RunnerCapabilities>;
  executeBatch(req: RunRequest): Promise<ExecutionResult>;
  startInteractive(req: RunRequest, onEvent: (ev: RunnerEvent) => void): Promise<RunnerSession>;
  checkSyntax?(languageId: string, code: string): Promise<AiSpottedIssue[]>;
  dispose?(): Promise<void>;
}
