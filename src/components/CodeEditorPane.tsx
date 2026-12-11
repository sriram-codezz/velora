import React, { memo, useEffect, useRef } from 'react';
import Editor, { loader } from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { monaco } from '../editor/monacoSetup';

import { STUDIO_THEMES, ThemeId } from '../themes/themes';
import { registerSmartPrediction, validateSyntaxQuick } from '../editor/syntaxPrediction';
import type { AiSpottedIssue } from '../types';

loader.config({ monaco: monaco as unknown as typeof Monaco });

let themesRegistered = false;
function ensureMonacoThemes() {
  if (themesRegistered) return;
  themesRegistered = true;

  for (const theme of STUDIO_THEMES) {
    monaco.editor.defineTheme(`cstudio-${theme.id}`, {
      base: theme.monacoBase,
      inherit: true,
      rules: theme.monacoRules,
      colors: theme.monacoColors,
    });
  }
}

interface CodeEditorPaneProps {
  fileId: string;
  filename: string;
  value: string;
  monacoLanguage: string;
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

const MOBILE_QUICK_KEYS: Array<{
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
  monacoLanguage,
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
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const predictionRef = useRef(predictionEnabled);
  const runCallbackRef = useRef(onRunShortcut);

  predictionRef.current = predictionEnabled;
  runCallbackRef.current = onRunShortcut;

  useEffect(() => {
    ensureMonacoThemes();
    registerSmartPrediction(monaco as unknown as typeof Monaco, () => predictionRef.current);
  }, []);

  useEffect(() => {
    ensureMonacoThemes();
    monaco.editor.setTheme(`cstudio-${themeId}`);
  }, [themeId]);

  // Run lightweight syntax balance check & apply compiler error markers
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const model = editor.getModel();
    if (!model) return;

    const timer = setTimeout(() => {
      const quickIssues = validateSyntaxQuick(value, monacoLanguage);
      const markers: Monaco.editor.IMarkerData[] = quickIssues.map((issue) => ({
        startLineNumber: issue.line,
        startColumn: issue.col,
        endLineNumber: issue.line,
        endColumn: issue.col + 1,
        message: issue.message,
        severity:
          issue.severity === 'error'
            ? monaco.MarkerSeverity.Error
            : monaco.MarkerSeverity.Warning,
      }));

      for (const ln of errorLines) {
        if (ln > 0 && ln <= model.getLineCount()) {
          markers.push({
            startLineNumber: ln,
            startColumn: 1,
            endLineNumber: ln,
            endColumn: model.getLineMaxColumn(ln),
            message: 'Compiler/Runtime reported an issue on this line',
            severity: monaco.MarkerSeverity.Error,
          });
        }
      }

      for (const issue of aiIssues) {
        if (issue.line > 0 && issue.line <= model.getLineCount()) {
          markers.push({
            startLineNumber: issue.line,
            startColumn: Math.max(1, issue.col),
            endLineNumber: issue.line,
            endColumn: model.getLineMaxColumn(issue.line),
            message: `AI: ${issue.title} — ${issue.fixHint}`,
            severity:
              issue.severity === 'error'
                ? monaco.MarkerSeverity.Error
                : issue.severity === 'warning'
                ? monaco.MarkerSeverity.Warning
                : monaco.MarkerSeverity.Info,
          });
        }
      }

      monaco.editor.setModelMarkers(model, 'c-studio-diagnostics', markers);
      onDiagnosticsCount?.(markers.length);
    }, 180);

    return () => clearTimeout(timer);
  }, [value, monacoLanguage, errorLines, aiIssues, onDiagnosticsCount]);

  // Jump to line when requested from I/O error link
  useEffect(() => {
    if (!jumpToLineRequest || !editorRef.current) return;
    const editor = editorRef.current;
    editor.revealLineInCenter(jumpToLineRequest.line);
    editor.setPosition({ lineNumber: jumpToLineRequest.line, column: 1 });
    editor.focus();
  }, [jumpToLineRequest]);

  const handleMount = (editor: Monaco.editor.IStandaloneCodeEditor) => {
    editorRef.current = editor;
    ensureMonacoThemes();
    monaco.editor.setTheme(`cstudio-${themeId}`);

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      runCallbackRef.current();
    });

    editor.onDidChangeCursorPosition((e) => {
      onCursorChange?.(e.position.lineNumber, e.position.column);
    });

    editor.onDidChangeCursorSelection(() => {
      const sel = editor.getSelection();
      const model = editor.getModel();
      if (sel && model && !sel.isEmpty()) {
        onSelectionChange?.(model.getValueInRange(sel));
      } else {
        onSelectionChange?.('');
      }
    });
  };

  const handleMobileKey = (
    keyDef: (typeof MOBILE_QUICK_KEYS)[number],
    e: React.MouseEvent | React.PointerEvent
  ) => {
    e.preventDefault();
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();

    if (keyDef.action === 'undo') {
      editor.trigger('mobile-bar', 'undo', null);
      return;
    }
    if (keyDef.action === 'comment') {
      editor.getAction('editor.action.commentLine')?.run();
      return;
    }

    const insertText = keyDef.action === 'tab' ? '  ' : keyDef.text || '';
    const selection = editor.getSelection();
    if (!selection) return;

    editor.executeEdits('mobile-bar', [
      {
        range: selection,
        text: insertText,
        forceMoveMarkers: true,
      },
    ]);

    if (keyDef.cursorOffset && keyDef.cursorOffset > 0) {
      const pos = editor.getPosition();
      if (pos) {
        editor.setPosition({
          lineNumber: pos.lineNumber,
          column: Math.max(1, pos.column - (insertText.length - keyDef.cursorOffset)),
        });
      }
    }
  };

  return (
    <div className="editor-pane-container">
      <div className="editor-mount-wrap">
        <Editor
          path={`inmemory://workspace/${fileId}/${filename}`}
          value={value}
          language={monacoLanguage}
          theme={`cstudio-${themeId}`}
          onMount={handleMount}
          onChange={(val) => onChange(val ?? '')}
          loading={<div className="editor-loading">Initializing smooth editor...</div>}
          options={{
            fontSize,
            fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            fontLigatures: true,
            lineHeight: isMobile ? 20 : 22,
            minimap: { enabled: false },
            lineNumbersMinChars: isMobile ? 3 : 5,
            lineDecorationsWidth: isMobile ? 4 : 10,
            glyphMargin: !isMobile,
            folding: !isMobile,
            smoothScrolling: true,
            cursorSmoothCaretAnimation: 'on',
            cursorBlinking: 'smooth',
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 2,
            wordWrap: wordWrap ? 'on' : 'off',
            bracketPairColorization: { enabled: true },
            autoClosingBrackets: 'always',
            autoClosingQuotes: 'always',
            autoClosingOvertype: 'always',
            autoSurround: 'languageDefined',
            formatOnPaste: true,
            formatOnType: true,
            quickSuggestions: {
              other: true,
              comments: false,
              strings: true,
            },
            suggestOnTriggerCharacters: true,
            inlineSuggest: { enabled: predictionEnabled },
            acceptSuggestionOnEnter: 'on',
            snippetSuggestions: 'top',
            padding: { top: isMobile ? 8 : 14, bottom: isMobile ? 8 : 14 },
            renderLineHighlight: 'all',
            overviewRulerBorder: false,
            hideCursorInOverviewRuler: true,
            scrollbar: {
              verticalScrollbarSize: isMobile ? 6 : 10,
              horizontalScrollbarSize: isMobile ? 6 : 10,
            },
          }}
        />
      </div>

      {isMobile && (
        <div className="mobile-code-keys" role="toolbar" aria-label="Quick code symbols">
          {MOBILE_QUICK_KEYS.map((k) => (
            <button
              key={k.label}
              type="button"
              className="mobile-key-btn"
              title={k.title}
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
