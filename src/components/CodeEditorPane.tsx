import React, { memo, useEffect, useRef } from 'react';
import { CodeMirrorAdapter } from '../editor/CodeMirrorAdapter';
import type { EditorDiagnostic, EditorHandle } from '../editor/EditorInterface';
import { validateSyntaxQuick } from '../editor/syntaxPrediction';
import type { ThemeId } from '../themes/themes';
import type { AiSpottedIssue } from '../types';

export interface CodeEditorPaneProps {
  fileId: string;
  filename: string;
  value: string;
  languageId: string;
  themeId: ThemeId;
  fontSize: number;
  wordWrap: boolean;
  predictionEnabled: boolean;
  isMobile?: boolean;
  errorLines?: number[];
  aiIssues?: AiSpottedIssue[];
  jumpToLineRequest?: { line: number; token: number } | null;
  onChange: (value: string) => void;
  onRunShortcut: () => void;
  onCursorChange?: (line: number, col: number) => void;
  onSelectionChange?: (selectedText: string) => void;
  onDiagnosticsCount?: (count: number) => void;
}

export const MOBILE_QUICK_KEYS: Array<{
  label: string;
  title: string;
  action: 'tab' | 'undo' | 'comment' | 'insert';
  text?: string;
  cursorOffset?: number;
}> = [
  { label: 'Tab', title: 'Insert 2 spaces', action: 'tab' },
  { label: '{ }', title: 'Insert braces', action: 'insert', text: '{}', cursorOffset: 1 },
  { label: '( )', title: 'Insert parentheses', action: 'insert', text: '()', cursorOffset: 1 },
  { label: ';', title: 'Semicolon', action: 'insert', text: ';' },
  { label: '" "', title: 'Double quotes', action: 'insert', text: '""', cursorOffset: 1 },
  { label: "' '", title: 'Single quotes', action: 'insert', text: "''", cursorOffset: 1 },
  { label: '< >', title: 'Angle brackets', action: 'insert', text: '<>', cursorOffset: 1 },
  { label: '#', title: 'Preprocessor hash', action: 'insert', text: '#' },
  { label: '&', title: 'Ampersand', action: 'insert', text: '&' },
  { label: '=', title: 'Equals', action: 'insert', text: ' = ' },
  { label: '[ ]', title: 'Square brackets', action: 'insert', text: '[]', cursorOffset: 1 },
  { label: '//', title: 'Toggle line comment', action: 'comment' },
  { label: 'Undo', title: 'Undo last edit', action: 'undo' },
];

export const CodeEditorPane: React.FC<CodeEditorPaneProps> = memo(({
  fileId,
  filename,
  value,
  languageId,
  themeId,
  fontSize,
  wordWrap,
  predictionEnabled,
  isMobile = false,
  errorLines = [],
  aiIssues = [],
  jumpToLineRequest,
  onChange,
  onRunShortcut,
  onCursorChange,
  onSelectionChange,
  onDiagnosticsCount,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<EditorHandle | null>(null);
  const prevFileIdRef = useRef<string>(fileId);

  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRunShortcut);
  const onCursorRef = useRef(onCursorChange);
  const onSelectionRef = useRef(onSelectionChange);

  onChangeRef.current = onChange;
  onRunRef.current = onRunShortcut;
  onCursorRef.current = onCursorChange;
  onSelectionRef.current = onSelectionChange;

  // Mount unified CodeMirror 6 adapter once
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const adapter = new CodeMirrorAdapter(
      el,
      value,
      {
        languageId,
        themeId,
        fontSize,
        wordWrap,
        predictionEnabled,
        isMobile,
      },
      {
        onChange: (nextVal) => onChangeRef.current(nextVal),
        onCursorChange: (line, col) => onCursorRef.current?.(line, col),
        onSelectionChange: (sel) => onSelectionRef.current?.(sel),
        onRunShortcut: () => onRunRef.current(),
      }
    );

    handleRef.current = adapter;
    return () => {
      handleRef.current = null;
      adapter.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync file content (when switching tabs or external AI fix applied)
  useEffect(() => {
    const editor = handleRef.current;
    if (!editor) return;
    const isFileSwitch = prevFileIdRef.current !== fileId;
    prevFileIdRef.current = fileId;
    if (editor.getValue() !== value) {
      editor.setValue(value, !isFileSwitch);
    }
  }, [fileId, value, filename]);

  // Sync editor options & theme
  useEffect(() => {
    const editor = handleRef.current;
    if (!editor) return;
    editor.updateOptions({
      languageId,
      themeId,
      fontSize,
      wordWrap,
      predictionEnabled,
      isMobile,
    });
  }, [languageId, themeId, fontSize, wordWrap, predictionEnabled, isMobile]);

  // Merge syntax balance check + compiler errorLines + Offline AI Copilot issues
  useEffect(() => {
    const editor = handleRef.current;
    if (!editor) return;

    const timer = setTimeout(() => {
      const lineCount = Math.max(1, value.split('\n').length);
      const quickIssues = validateSyntaxQuick(value, languageId);
      const diagnostics: EditorDiagnostic[] = quickIssues.map((issue) => ({
        line: issue.line,
        col: issue.col,
        endLine: issue.line,
        endCol: issue.col + 1,
        message: issue.message,
        severity: issue.severity,
        source: 'syntax',
      }));

      for (const ln of errorLines) {
        if (ln > 0 && ln <= lineCount) {
          diagnostics.push({
            line: ln,
            col: 1,
            endLine: ln,
            endCol: 999,
            message: 'Compiler/Runtime reported an issue on this line',
            severity: 'error',
            source: 'compiler',
          });
        }
      }

      for (const issue of aiIssues) {
        if (issue.line > 0 && issue.line <= lineCount) {
          diagnostics.push({
            line: issue.line,
            col: Math.max(1, issue.col),
            endLine: issue.line,
            endCol: 999,
            message: `AI: ${issue.title} — ${issue.fixHint}`,
            severity: issue.severity,
            source: 'ai-copilot',
          });
        }
      }

      editor.setDiagnostics(diagnostics);
      onDiagnosticsCount?.(diagnostics.length);
    }, 180);

    return () => clearTimeout(timer);
  }, [value, languageId, errorLines, aiIssues, onDiagnosticsCount]);

  // Jump to line when requested from I/O or AI error link
  useEffect(() => {
    if (!jumpToLineRequest || !handleRef.current) return;
    handleRef.current.jumpToLine(jumpToLineRequest.line, 1);
  }, [jumpToLineRequest]);

  const handleMobileKey = (
    keyDef: (typeof MOBILE_QUICK_KEYS)[number],
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    e.preventDefault();
    const editor = handleRef.current;
    if (!editor) return;

    if (keyDef.action === 'undo') {
      editor.undo();
      return;
    }
    if (keyDef.action === 'comment') {
      editor.toggleLineComment();
      return;
    }

    const insertText = keyDef.action === 'tab' ? '  ' : keyDef.text || '';
    editor.insertSnippet(insertText, keyDef.cursorOffset);
  };

  return (
    <div className="editor-pane-container">
      <div className="editor-mount-wrap" ref={mountRef} data-file-id={fileId} />

      {isMobile && (
        <div className="mobile-code-keys" role="toolbar" aria-label="Quick code symbols">
          {MOBILE_QUICK_KEYS.map((k) => (
            <button
              key={k.label}
              type="button"
              className="mobile-key-btn"
              title={k.title}
              style={{ minWidth: 48, minHeight: 48 }}
              onPointerDown={(e) => handleMobileKey(k, e)}
            >
              {k.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
