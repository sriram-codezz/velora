import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  snippetCompletion,
  type Completion,
  type CompletionContext,
} from '@codemirror/autocomplete';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo as cmRedo,
  toggleComment as cmToggleComment,
  undo as cmUndo,
} from '@codemirror/commands';
import { cpp } from '@codemirror/lang-cpp';
import { css } from '@codemirror/lang-css';
import { go } from '@codemirror/lang-go';
import { html } from '@codemirror/lang-html';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { php } from '@codemirror/lang-php';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { sql, SQLite } from '@codemirror/lang-sql';
import { xml } from '@codemirror/lang-xml';
import { yaml } from '@codemirror/lang-yaml';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language';
import { csharp, dart, kotlin, scala } from '@codemirror/legacy-modes/mode/clike';
import { haskell } from '@codemirror/legacy-modes/mode/haskell';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { perl } from '@codemirror/legacy-modes/mode/perl';
import { r as rMode } from '@codemirror/legacy-modes/mode/r';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { swift } from '@codemirror/legacy-modes/mode/swift';
import { lintGutter, linter, setDiagnostics, type Diagnostic as CmDiagnostic } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Compartment, EditorSelection, EditorState, Prec, type Extension } from '@codemirror/state';
import {
  Decoration,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { getThemeById, type StudioTheme, type ThemeId } from '../themes/themes';
import type { EditorDiagnostic, EditorHandle, EditorOptions } from './EditorInterface';
import {
  COMMON_SNIPPETS,
  extractDocumentSymbols,
  getInlinePrediction,
  LANGUAGE_KEYWORDS,
  normalizePredictionLang,
} from './syntaxPrediction';

const COMMENT_TOKEN_BY_LANG: Record<string, { line?: string; block?: { open: string; close: string } }> = {
  c: { line: '//', block: { open: '/*', close: '*/' } },
  cpp: { line: '//', block: { open: '/*', close: '*/' } },
  java: { line: '//', block: { open: '/*', close: '*/' } },
  javascript: { line: '//', block: { open: '/*', close: '*/' } },
  typescript: { line: '//', block: { open: '/*', close: '*/' } },
  go: { line: '//', block: { open: '/*', close: '*/' } },
  rust: { line: '//', block: { open: '/*', close: '*/' } },
  php: { line: '//', block: { open: '/*', close: '*/' } },
  csharp: { line: '//', block: { open: '/*', close: '*/' } },
  kotlin: { line: '//', block: { open: '/*', close: '*/' } },
  swift: { line: '//', block: { open: '/*', close: '*/' } },
  dart: { line: '//', block: { open: '/*', close: '*/' } },
  scala: { line: '//', block: { open: '/*', close: '*/' } },
  python: { line: '#' },
  bash: { line: '#' },
  shell: { line: '#' },
  ruby: { line: '#' },
  r: { line: '#' },
  perl: { line: '#' },
  yaml: { line: '#' },
  sql: { line: '--', block: { open: '/*', close: '*/' } },
  lua: { line: '--', block: { open: '--[[', close: ']]' } },
  haskell: { line: '--', block: { open: '{-', close: '-}' } },
  html: { block: { open: '<!--', close: '-->' } },
  svg: { block: { open: '<!--', close: '-->' } },
  xml: { block: { open: '<!--', close: '-->' } },
  css: { block: { open: '/*', close: '*/' } },
};

function getLanguageExtension(languageId: string): Extension {
  const id = languageId.toLowerCase();
  const commentTokens = COMMENT_TOKEN_BY_LANG[id];
  const commentExt = commentTokens
    ? EditorState.languageData.of(() => [{ commentTokens }])
    : [];

  let langSupport: Extension;
  switch (id) {
    case 'c':
    case 'cpp':
      langSupport = cpp();
      break;
    case 'python':
      langSupport = python();
      break;
    case 'javascript':
      langSupport = javascript({ jsx: true });
      break;
    case 'typescript':
      langSupport = javascript({ jsx: true, typescript: true });
      break;
    case 'html':
      langSupport = html();
      break;
    case 'css':
      langSupport = css();
      break;
    case 'java':
      langSupport = java();
      break;
    case 'sql':
      langSupport = sql({ dialect: SQLite });
      break;
    case 'bash':
    case 'shell':
      langSupport = StreamLanguage.define(shell);
      break;
    case 'go':
      langSupport = go();
      break;
    case 'rust':
      langSupport = rust();
      break;
    case 'php':
      langSupport = php({ plain: false });
      break;
    case 'ruby':
      langSupport = StreamLanguage.define(ruby);
      break;
    case 'csharp':
      langSupport = StreamLanguage.define(csharp);
      break;
    case 'kotlin':
      langSupport = StreamLanguage.define(kotlin);
      break;
    case 'swift':
      langSupport = StreamLanguage.define(swift);
      break;
    case 'dart':
      langSupport = StreamLanguage.define(dart);
      break;
    case 'lua':
      langSupport = StreamLanguage.define(lua);
      break;
    case 'r':
      langSupport = StreamLanguage.define(rMode);
      break;
    case 'perl':
      langSupport = StreamLanguage.define(perl);
      break;
    case 'haskell':
      langSupport = StreamLanguage.define(haskell);
      break;
    case 'scala':
      langSupport = StreamLanguage.define(scala);
      break;
    case 'markdown':
      langSupport = markdown();
      break;
    case 'json':
      langSupport = json();
      break;
    case 'svg':
    case 'xml':
      langSupport = xml();
      break;
    case 'yaml':
      langSupport = yaml();
      break;
    default:
      langSupport = [];
      break;
  }

  return [langSupport, commentExt];
}

function getTokenRule(theme: StudioTheme, tokenName: string): { color: string; fontStyle?: string } {
  const found = theme.monacoRules.find((r) => r.token === tokenName);
  const raw = found?.foreground;
  const color = raw ? (raw.startsWith('#') ? raw : `#${raw}`) : theme.monacoColors['editor.foreground'] ?? '#e2e8f0';
  return { color, fontStyle: found?.fontStyle };
}

function buildThemeExtensions(theme: StudioTheme): Extension[] {
  const c = theme.monacoColors;
  const bg = c['editor.background'] ?? theme.vars['--editor-bg'] ?? '#ffffff';
  const fg = c['editor.foreground'] ?? theme.vars['--text-primary'] ?? '#1e293b';
  const gutterFg = c['editorLineNumber.foreground'] ?? '#94a3b8';
  const gutterActiveFg = c['editorLineNumber.activeForeground'] ?? fg;
  const activeLineBg = c['editor.lineHighlightBackground'] ?? 'rgba(148, 163, 184, 0.08)';
  const selectionBg = c['editor.selectionBackground'] ?? 'rgba(59, 130, 246, 0.25)';
  const cursorColor = c['editorCursor.foreground'] ?? theme.vars['--accent'] ?? '#38bdf8';
  const tooltipBg = c['editorSuggestWidget.background'] ?? theme.vars['--surface-elevated'] ?? bg;
  const tooltipBorder = c['editorSuggestWidget.border'] ?? theme.vars['--border-color'] ?? '#cbd5e1';
  const tooltipSelected = c['editorSuggestWidget.selectedBackground'] ?? theme.vars['--accent-soft'] ?? '#eef2ff';

  const commentRule = getTokenRule(theme, 'comment');
  const keywordRule = getTokenRule(theme, 'keyword');
  const stringRule = getTokenRule(theme, 'string');
  const numberRule = getTokenRule(theme, 'number');
  const typeRule = getTokenRule(theme, 'type');

  const editorTheme = EditorView.theme(
    {
      '&': {
        color: fg,
        backgroundColor: bg,
        height: '100%',
      },
      '.cm-scroller': {
        overflow: 'auto',
        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        lineHeight: '1.58',
        WebkitOverflowScrolling: 'touch',
      },
      '.cm-content': {
        caretColor: cursorColor,
        padding: '10px 0',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: cursorColor,
        borderLeftWidth: '2px',
      },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: selectionBg,
      },
      '.cm-activeLine': {
        backgroundColor: activeLineBg,
      },
      '.cm-gutters': {
        backgroundColor: bg,
        color: gutterFg,
        borderRight: `1px solid ${theme.vars['--border-color'] ?? 'rgba(148, 163, 184, 0.16)'}`,
        userSelect: 'none',
      },
      '.cm-activeLineGutter': {
        backgroundColor: activeLineBg,
        color: gutterActiveFg,
        fontWeight: '600',
      },
      '.cm-tooltip': {
        backgroundColor: tooltipBg,
        border: `1px solid ${tooltipBorder}`,
        borderRadius: '10px',
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.2)',
        color: fg,
        overflow: 'hidden',
      },
      '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: tooltipSelected,
        color: fg,
      },
      '.cm-ghost-prediction': {
        color: gutterFg,
        opacity: '0.68',
        fontStyle: 'italic',
        pointerEvents: 'none',
        userSelect: 'none',
      },
      '.cm-panels': {
        backgroundColor: tooltipBg,
        color: fg,
        borderColor: tooltipBorder,
      },
      '.cm-matchingBracket': {
        backgroundColor: selectionBg,
        outline: `1px solid ${cursorColor}`,
      },
    },
    { dark: theme.isDarkEditor }
  );

  const highlightStyle = HighlightStyle.define([
    {
      tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
      color: commentRule.color,
      fontStyle: commentRule.fontStyle?.includes('italic') ? 'italic' : 'normal',
    },
    {
      tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.definitionKeyword, tags.moduleKeyword],
      color: keywordRule.color,
      fontWeight: keywordRule.fontStyle?.includes('bold') ? '700' : '600',
    },
    {
      tag: [tags.string, tags.special(tags.string), tags.character, tags.regexp],
      color: stringRule.color,
    },
    {
      tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom],
      color: numberRule.color,
    },
    {
      tag: [tags.typeName, tags.className, tags.namespace, tags.tagName, tags.standard(tags.typeName)],
      color: typeRule.color,
    },
    {
      tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
      color: typeRule.color,
    },
    {
      tag: [tags.attributeName, tags.propertyName],
      color: keywordRule.color,
    },
    {
      tag: [tags.heading],
      color: keywordRule.color,
      fontWeight: '700',
    },
    {
      tag: [tags.invalid],
      color: '#ef4444',
      textDecoration: 'underline wavy #ef4444',
    },
  ]);

  return [editorTheme, syntaxHighlighting(highlightStyle)];
}

class GhostTextWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }

  eq(other: GhostTextWidget): boolean {
    return other.text === this.text;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-ghost-prediction';
    span.setAttribute('aria-hidden', 'true');
    const firstLine = this.text.split('\n')[0];
    const hasMore = this.text.includes('\n');
    span.textContent = hasMore ? `${firstLine} ↵` : firstLine;
    return span;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function createPredictionSource(getLanguageId: () => string, isEnabled: () => boolean) {
  return (context: CompletionContext) => {
    if (!isEnabled()) return null;
    const word = context.matchBefore(/[\w#<$.]+/);
    if (!word && !context.explicit) return null;

    const lang = normalizePredictionLang(getLanguageId());
    const options: Completion[] = [];

    const snippets = COMMON_SNIPPETS[lang] ?? [];
    for (const s of snippets) {
      const type =
        s.kind === 'Function'
          ? 'function'
          : s.kind === 'Keyword'
          ? 'keyword'
          : s.kind === 'Type'
          ? 'type'
          : 'text';
      options.push(
        snippetCompletion(s.insertText, {
          label: s.label,
          detail: `Smart • ${s.detail}`,
          type,
          boost: 50,
        })
      );
    }

    const keywords = LANGUAGE_KEYWORDS[lang] ?? [];
    for (const kw of keywords) {
      options.push({
        label: kw,
        type: 'keyword',
        detail: `${lang.toUpperCase()} keyword`,
        boost: 20,
      });
    }

    const docText = context.state.doc.toString();
    const symbols = extractDocumentSymbols(docText);
    const currentWord = word?.text ?? '';
    for (const sym of symbols) {
      if (sym !== currentWord) {
        options.push({
          label: sym,
          type: 'variable',
          detail: 'In-file symbol',
          boost: 5,
        });
      }
    }

    return {
      from: word ? word.from : context.pos,
      options,
      validFor: /^[\w#<$.]*$/,
    };
  };
}

export interface CodeMirrorAdapterCallbacks {
  onChange?: (value: string) => void;
  onCursorChange?: (line: number, col: number) => void;
  onSelectionChange?: (selectedText: string) => void;
  onRunShortcut?: () => void;
}

export class CodeMirrorAdapter implements EditorHandle {
  private view: EditorView;
  private options: EditorOptions;
  private callbacks: CodeMirrorAdapterCallbacks;
  private suppressOnChange = false;
  private activeGhostText: string | null = null;
  private ghostDismissedAtPos: number | null = null;

  private languageCompartment = new Compartment();
  private themeCompartment = new Compartment();
  private wrapCompartment = new Compartment();
  private fontCompartment = new Compartment();
  private readOnlyCompartment = new Compartment();
  private predictionCompartment = new Compartment();

  constructor(
    container: HTMLElement,
    initialValue: string,
    initialOptions: EditorOptions,
    callbacks: CodeMirrorAdapterCallbacks = {}
  ) {
    this.options = { ...initialOptions };
    this.callbacks = callbacks;

    const adapter = this;

    const ghostPlugin = ViewPlugin.fromClass(
      class {
        decorations: DecorationSet = Decoration.none;

        constructor(view: EditorView) {
          this.decorations = this.compute(view);
        }

        update(update: ViewUpdate) {
          if (update.docChanged || update.selectionSet || update.focusChanged) {
            if (update.docChanged) {
              adapter.ghostDismissedAtPos = null;
            }
            this.decorations = this.compute(update.view);
          }
        }

        compute(view: EditorView): DecorationSet {
          if (!adapter.options.predictionEnabled || !view.hasFocus) {
            adapter.activeGhostText = null;
            return Decoration.none;
          }
          const sel = view.state.selection.main;
          if (!sel.empty) {
            adapter.activeGhostText = null;
            return Decoration.none;
          }
          if (adapter.ghostDismissedAtPos === sel.head) {
            adapter.activeGhostText = null;
            return Decoration.none;
          }

          const line = view.state.doc.lineAt(sel.head);
          const before = line.text.slice(0, sel.head - line.from);
          const after = line.text.slice(sel.head - line.from);
          const symbols = extractDocumentSymbols(view.state.doc.toString());
          const prediction = getInlinePrediction(
            adapter.options.languageId,
            before,
            after,
            symbols
          );

          if (!prediction) {
            adapter.activeGhostText = null;
            return Decoration.none;
          }

          adapter.activeGhostText = prediction;
          return Decoration.set([
            Decoration.widget({
              widget: new GhostTextWidget(prediction),
              side: 1,
            }).range(sel.head),
          ]);
        }
      },
      { decorations: (v) => v.decorations }
    );

    const priorityKeys = Prec.high(
      keymap.of([
        {
          key: 'Mod-Enter',
          run: () => {
            adapter.callbacks.onRunShortcut?.();
            return true;
          },
        },
        {
          key: 'Tab',
          run: (view) => {
            if (acceptCompletion(view)) {
              return true;
            }
            if (adapter.activeGhostText && adapter.options.predictionEnabled) {
              const ghost = adapter.activeGhostText;
              const pos = view.state.selection.main.head;
              adapter.activeGhostText = null;
              view.dispatch({
                changes: { from: pos, to: pos, insert: ghost },
                selection: EditorSelection.cursor(pos + ghost.length),
              });
              return true;
            }
            return false;
          },
        },
        {
          key: 'Escape',
          run: (view) => {
            if (adapter.activeGhostText) {
              adapter.ghostDismissedAtPos = view.state.selection.main.head;
              adapter.activeGhostText = null;
              view.dispatch({});
              return true;
            }
            return false;
          },
        },
      ])
    );

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged && !this.suppressOnChange) {
        this.callbacks.onChange?.(update.state.doc.toString());
      }
      if (update.selectionSet || update.docChanged) {
        const sel = update.state.selection.main;
        const line = update.state.doc.lineAt(sel.head);
        this.callbacks.onCursorChange?.(line.number, sel.head - line.from + 1);
        if (!sel.empty) {
          this.callbacks.onSelectionChange?.(update.state.sliceDoc(sel.from, sel.to));
        } else {
          this.callbacks.onSelectionChange?.('');
        }
      }
    });

    const theme = getThemeById(this.options.themeId);

    const state = EditorState.create({
      doc: initialValue,
      extensions: [
        priorityKeys,
        lineNumbers(),
        highlightActiveLineGutter(),
        history(),
        ...(this.options.isMobile ? [] : [foldGutter()]),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        indentUnit.of('  '),
        bracketMatching(),
        closeBrackets(),
        rectangularSelection(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        linter(null, { delay: 180 }),
        lintGutter(),
        this.languageCompartment.of(getLanguageExtension(this.options.languageId)),
        this.themeCompartment.of(buildThemeExtensions(theme)),
        this.wrapCompartment.of(this.options.wordWrap ? EditorView.lineWrapping : []),
        this.fontCompartment.of(this.buildFontTheme(this.options.fontSize)),
        this.readOnlyCompartment.of(EditorState.readOnly.of(Boolean(this.options.readOnly))),
        this.predictionCompartment.of(this.buildPredictionExtensions(this.options.predictionEnabled)),
        ghostPlugin,
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...completionKeymap,
          indentWithTab,
        ]),
        updateListener,
      ],
    });

    this.view = new EditorView({
      state,
      parent: container,
    });
  }

  private buildFontTheme(fontSize: number): Extension {
    return EditorView.theme({
      '.cm-scroller': {
        fontSize: `${fontSize}px`,
      },
    });
  }

  private buildPredictionExtensions(enabled: boolean): Extension {
    if (!enabled) return [];
    return autocompletion({
      override: [
        createPredictionSource(
          () => this.options.languageId,
          () => this.options.predictionEnabled
        ),
      ],
      activateOnTyping: true,
      maxRenderedOptions: 25,
    });
  }

  getValue(): string {
    return this.view.state.doc.toString();
  }

  setValue(next: string, preserveSelection = true): void {
    const current = this.view.state.doc.toString();
    if (current === next) return;

    const currentSel = this.view.state.selection.main;
    const clampedHead = Math.min(currentSel.head, next.length);
    const clampedAnchor = Math.min(currentSel.anchor, next.length);

    this.suppressOnChange = true;
    try {
      this.view.dispatch({
        changes: { from: 0, to: current.length, insert: next },
        selection: preserveSelection
          ? EditorSelection.range(clampedAnchor, clampedHead)
          : EditorSelection.cursor(0),
      });
    } finally {
      this.suppressOnChange = false;
    }
  }

  setLanguage(languageId: string): void {
    if (this.options.languageId === languageId) return;
    this.options.languageId = languageId;
    this.view.dispatch({
      effects: this.languageCompartment.reconfigure(getLanguageExtension(languageId)),
    });
  }

  setTheme(themeId: ThemeId): void {
    this.options.themeId = themeId;
    const theme = getThemeById(themeId);
    this.view.dispatch({
      effects: this.themeCompartment.reconfigure(buildThemeExtensions(theme)),
    });
  }

  updateOptions(partial: Partial<EditorOptions>): void {
    const effects = [];
    if (partial.languageId !== undefined && partial.languageId !== this.options.languageId) {
      this.options.languageId = partial.languageId;
      effects.push(this.languageCompartment.reconfigure(getLanguageExtension(partial.languageId)));
    }
    if (partial.themeId !== undefined && partial.themeId !== this.options.themeId) {
      this.options.themeId = partial.themeId;
      effects.push(this.themeCompartment.reconfigure(buildThemeExtensions(getThemeById(partial.themeId))));
    }
    if (partial.wordWrap !== undefined && partial.wordWrap !== this.options.wordWrap) {
      this.options.wordWrap = partial.wordWrap;
      effects.push(
        this.wrapCompartment.reconfigure(partial.wordWrap ? EditorView.lineWrapping : [])
      );
    }
    if (partial.fontSize !== undefined && partial.fontSize !== this.options.fontSize) {
      this.options.fontSize = partial.fontSize;
      effects.push(this.fontCompartment.reconfigure(this.buildFontTheme(partial.fontSize)));
    }
    if (partial.readOnly !== undefined && partial.readOnly !== this.options.readOnly) {
      this.options.readOnly = partial.readOnly;
      effects.push(this.readOnlyCompartment.reconfigure(EditorState.readOnly.of(partial.readOnly)));
    }
    if (
      partial.predictionEnabled !== undefined &&
      partial.predictionEnabled !== this.options.predictionEnabled
    ) {
      this.options.predictionEnabled = partial.predictionEnabled;
      effects.push(
        this.predictionCompartment.reconfigure(
          this.buildPredictionExtensions(partial.predictionEnabled)
        )
      );
    }
    if (partial.isMobile !== undefined) {
      this.options.isMobile = partial.isMobile;
    }

    if (effects.length > 0) {
      this.view.dispatch({ effects });
    }
  }

  setDiagnostics(items: EditorDiagnostic[]): void {
    const doc = this.view.state.doc;
    const mapped: CmDiagnostic[] = [];

    for (const item of items) {
      const safeLine = Math.max(1, Math.min(doc.lines, item.line));
      const lineInfo = doc.line(safeLine);
      const startCol = Math.max(1, item.col);
      const from = Math.min(lineInfo.to, lineInfo.from + startCol - 1);

      let to: number;
      if (item.endLine && item.endLine >= safeLine && item.endLine <= doc.lines) {
        const endLineInfo = doc.line(item.endLine);
        const endCol = item.endCol ? Math.max(1, item.endCol) : endLineInfo.length + 1;
        to = Math.min(endLineInfo.to, endLineInfo.from + endCol - 1);
      } else if (item.endCol && item.endCol > startCol) {
        to = Math.min(lineInfo.to, lineInfo.from + item.endCol - 1);
      } else {
        to = Math.min(lineInfo.to, from + 1);
      }

      if (to < from) to = from;

      mapped.push({
        from,
        to,
        severity: item.severity,
        message: item.message,
        source: item.source,
      });
    }

    this.view.dispatch(setDiagnostics(this.view.state, mapped));
  }

  jumpToLine(line: number, col = 1): void {
    const doc = this.view.state.doc;
    const safeLine = Math.max(1, Math.min(doc.lines, line));
    const lineInfo = doc.line(safeLine);
    const safeCol = Math.max(1, col);
    const pos = Math.min(lineInfo.to, lineInfo.from + safeCol - 1);

    this.view.dispatch({
      selection: EditorSelection.cursor(pos),
      effects: EditorView.scrollIntoView(pos, { y: 'center' }),
    });
    this.view.focus();
  }

  insertSnippet(text: string, cursorOffsetFromStart?: number): void {
    const sel = this.view.state.selection.main;
    const nextCursor =
      cursorOffsetFromStart !== undefined
        ? sel.from + Math.max(0, Math.min(text.length, cursorOffsetFromStart))
        : sel.from + text.length;

    this.view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: text },
      selection: EditorSelection.cursor(nextCursor),
    });
    this.view.focus();
  }

  toggleLineComment(): void {
    cmToggleComment(this.view);
    this.view.focus();
  }

  undo(): void {
    cmUndo(this.view);
    this.view.focus();
  }

  redo(): void {
    cmRedo(this.view);
    this.view.focus();
  }

  focus(): void {
    this.view.focus();
  }

  dispose(): void {
    this.view.destroy();
  }
}
