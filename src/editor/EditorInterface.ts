import type { ThemeId } from '../themes/themes';

export interface EditorDiagnostic {
  line: number;          // 1-based
  col: number;           // 1-based
  endLine?: number;
  endCol?: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
  source?: string;       // 'syntax' | 'compiler' | 'ai-copilot'
}

export interface EditorOptions {
  languageId: string;
  themeId: ThemeId;
  fontSize: number;      // 11..22
  wordWrap: boolean;
  predictionEnabled: boolean;
  readOnly?: boolean;
  isMobile?: boolean;
}

export interface EditorHandle {
  getValue(): string;
  setValue(next: string, preserveSelection?: boolean): void;
  setLanguage(languageId: string): void;
  setTheme(themeId: ThemeId): void;
  updateOptions(partial: Partial<EditorOptions>): void;
  setDiagnostics(items: EditorDiagnostic[]): void;
  jumpToLine(line: number, col?: number): void;
  insertSnippet(text: string, cursorOffsetFromStart?: number): void;
  toggleLineComment(): void;
  undo(): void;
  redo(): void;
  focus(): void;
  dispose(): void;
}
