export interface WorkspaceFile {
  id: string;
  name: string;
  languageId: string;
  content: string;
  updatedAt: number;
}

export interface WorkspaceMeta {
  id: string;
  name: string;
  rootPath: string;
  isExternal: boolean;
  createdAt: number;
  lastOpenedAt: number;
}

export interface OpenTabRecord {
  id: string;
  workspaceId: string;
  filePath: string;
  languageId: string;
  sortOrder: number;
  isActive: boolean;
  stdinDraft: string;
  updatedAt: number;
}

export interface RunHistoryEntry {
  id: string;
  workspaceId: string;
  filePath: string;
  languageId: string;
  backend: string;
  exitCode: number;
  durationMs: number;
  stdoutPreview: string;
  stderrPreview: string;
  createdAt: number;
}

export type WorkspaceMode = 'split-io' | 'browser' | 'tri-pane' | 'editor-only';

export type IOLayoutMode = 'interactive' | 'split';

export interface TerminalSegment {
  id: string;
  kind: 'output' | 'input' | 'error' | 'status';
  text: string;
}

export interface ExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  compileTimeMs?: number;
  compileWarnings?: string;
  compileError?: boolean;
  timedOut?: boolean;
  missingRuntime?: boolean;
  errorLines?: number[];
  backend?: string;
}

export interface RuntimeStatus {
  available: boolean;
  version?: string;
}

export interface BrowserConsoleEntry {
  id: string;
  level: 'log' | 'warn' | 'error' | 'info';
  message: string;
  timestamp: string;
}

export type AiIssueSeverity = 'error' | 'warning' | 'info';

export interface AiSpottedIssue {
  id: string;
  line: number;
  col: number;
  severity: AiIssueSeverity;
  title: string;
  explanation: string;
  fixHint: string;
  fixedCode?: string;
}

export type AiAssistMode = 'spot-errors' | 'explain' | 'fix-error' | 'assist';

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  mode?: AiAssistMode;
  issues?: AiSpottedIssue[];
  suggestedCode?: string;
  suggestedStdin?: string;
  provider?: string;
  timestamp: string;
}

export interface ThemePreference {
  mode: 'system' | 'manual';
  themeId: string;
}
