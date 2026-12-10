"use client";

import { useEffect, useRef } from "react";
import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import {
  HighlightStyle,
  StreamLanguage,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import {
  type Diagnostic,
  forceLinting,
  lintGutter,
  linter,
} from "@codemirror/lint";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  hoverTooltip,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { createLanguageCompletionSource } from "@/lib/editor/completions";
import {
  collectLiveSyntaxDiagnostics,
  createHoverTooltip,
} from "@/lib/editor/intelligence";
import type { ParsedDiagnostic } from "@/lib/execution/error-parser";
import type { EditorLanguagePack } from "@/lib/languages";

interface CodeEditorProps {
  languageId: string;
  code: string;
  editorPack: EditorLanguagePack;
  fontSize: number;
  vimMode?: boolean;
  diagnostics: ParsedDiagnostic[];
  focusLineRequest?: { line: number; seq: number } | null;
  onChange: (value: string) => void;
  onRunShortcut: () => void;
}

const STRUCTURED_LEZER_PACKS = new Set<EditorLanguagePack>([
  "cpp",
  "java",
  "python",
  "javascript",
  "typescript",
  "go",
  "rust",
  "php",
  "sql",
]);

const veloraHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword], color: "var(--syntax-keyword)", fontWeight: "600" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--syntax-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "var(--syntax-number)" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "var(--syntax-comment)", fontStyle: "italic" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "var(--syntax-function)" },
  { tag: [tags.typeName, tags.className, tags.namespace], color: "var(--syntax-type)" },
  { tag: [tags.operator, tags.punctuation], color: "var(--syntax-operator)" },
  { tag: [tags.variableName, tags.propertyName], color: "var(--syntax-variable)" },
]);

async function loadLanguageExtension(pack: EditorLanguagePack): Promise<Extension> {
  switch (pack) {
    case "cpp": {
      const { cpp } = await import("@codemirror/lang-cpp");
      return cpp();
    }
    case "java": {
      const { java } = await import("@codemirror/lang-java");
      return java();
    }
    case "python": {
      const { python } = await import("@codemirror/lang-python");
      return python();
    }
    case "javascript": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript();
    }
    case "typescript": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({ typescript: true });
    }
    case "go": {
      const { go } = await import("@codemirror/lang-go");
      return go();
    }
    case "rust": {
      const { rust } = await import("@codemirror/lang-rust");
      return rust();
    }
    case "php": {
      const { php } = await import("@codemirror/lang-php");
      return php();
    }
    case "sql": {
      const { sql } = await import("@codemirror/lang-sql");
      return sql();
    }
    case "csharp": {
      const { csharp } = await import("@codemirror/legacy-modes/mode/clike");
      return StreamLanguage.define(csharp);
    }
    case "kotlin": {
      const { kotlin } = await import("@codemirror/legacy-modes/mode/clike");
      return StreamLanguage.define(kotlin);
    }
    case "scala": {
      const { scala } = await import("@codemirror/legacy-modes/mode/clike");
      return StreamLanguage.define(scala);
    }
    case "dart": {
      const { dart } = await import("@codemirror/legacy-modes/mode/clike");
      return StreamLanguage.define(dart);
    }
    case "ruby": {
      const { ruby } = await import("@codemirror/legacy-modes/mode/ruby");
      return StreamLanguage.define(ruby);
    }
    case "swift": {
      const { swift } = await import("@codemirror/legacy-modes/mode/swift");
      return StreamLanguage.define(swift);
    }
    case "r": {
      const { r } = await import("@codemirror/legacy-modes/mode/r");
      return StreamLanguage.define(r);
    }
    case "bash": {
      const { shell } = await import("@codemirror/legacy-modes/mode/shell");
      return StreamLanguage.define(shell);
    }
    case "lua": {
      const { lua } = await import("@codemirror/legacy-modes/mode/lua");
      return StreamLanguage.define(lua);
    }
    case "haskell": {
      const { haskell } = await import("@codemirror/legacy-modes/mode/haskell");
      return StreamLanguage.define(haskell);
    }
    case "plain":
    default:
      return [];
  }
}

export function CodeEditor({
  languageId,
  code,
  editorPack,
  fontSize,
  vimMode = false,
  diagnostics,
  focusLineRequest,
  onChange,
  onRunShortcut,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageCompartment = useRef(new Compartment());
  const completionCompartment = useRef(new Compartment());
  const hoverCompartment = useRef(new Compartment());
  const fontSizeCompartment = useRef(new Compartment());
  const vimCompartment = useRef(new Compartment());

  const typingTimerRef = useRef<number | null>(null);
  const changeDebounceRef = useRef<number | null>(null);
  const lastEmittedCodeRef = useRef(code);

  const languageIdRef = useRef(languageId);
  languageIdRef.current = languageId;

  const hasStructuredRef = useRef(STRUCTURED_LEZER_PACKS.has(editorPack));
  hasStructuredRef.current = STRUCTURED_LEZER_PACKS.has(editorPack);

  const externalDiagnosticsRef = useRef<ParsedDiagnostic[]>(diagnostics);
  externalDiagnosticsRef.current = diagnostics;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const onRunRef = useRef(onRunShortcut);
  onRunRef.current = onRunShortcut;

  const flushCodeChange = () => {
    if (changeDebounceRef.current) {
      window.clearTimeout(changeDebounceRef.current);
      changeDebounceRef.current = null;
    }
    if (!viewRef.current) return;
    const text = viewRef.current.state.doc.toString();
    if (text !== lastEmittedCodeRef.current) {
      lastEmittedCodeRef.current = text;
      onChangeRef.current(text);
    }
  };

  useEffect(() => {
    if (!containerRef.current) return;

    const runKeymap = keymap.of([
      {
        key: "Mod-Enter",
        run: () => {
          flushCodeChange();
          onRunRef.current();
          return true;
        },
      },
    ]);

    const fontTheme = EditorView.theme({
      "&": { fontSize: `${fontSize}px` },
      ".cm-scroller": { lineHeight: "1.6" },
    });

    const liveSyntaxLinter = linter(
      (view) => {
        const doc = view.state.doc;
        const mappedExternal: Diagnostic[] = externalDiagnosticsRef.current.map(
          (diag) => {
            const safeLine = Math.min(Math.max(1, diag.line), doc.lines);
            const lineInfo = doc.line(safeLine);
            const from = diag.column
              ? Math.min(lineInfo.from + Math.max(0, diag.column - 1), lineInfo.to)
              : lineInfo.from;
            const to = Math.max(from, lineInfo.to);
            return {
              from,
              to: to === from && from < doc.length ? from + 1 : to,
              severity: diag.severity,
              source: "compiler",
              message: diag.message,
            };
          },
        );

        const syntaxDiags = collectLiveSyntaxDiagnostics(
          view.state,
          languageIdRef.current,
          hasStructuredRef.current,
        );

        return [...mappedExternal, ...syntaxDiags];
      },
      { delay: 200 },
    );

    const state = EditorState.create({
      doc: code,
      extensions: [
        vimCompartment.current.of([]),
        runKeymap,
        EditorState.allowMultipleSelections.of(true),
        lineNumbers(),
        highlightActiveLineGutter(),
        foldGutter(),
        history(),
        drawSelection({ cursorBlinkRate: 900 }),
        rectangularSelection(),
        crosshairCursor(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        autocompletion({
          activateOnTyping: true,
          maxRenderedOptions: 14,
          icons: true,
        }),
        highlightActiveLine(),
        lintGutter(),
        liveSyntaxLinter,
        syntaxHighlighting(veloraHighlightStyle),
        languageCompartment.current.of([]),
        completionCompartment.current.of(
          EditorState.languageData.of(() => [
            { autocomplete: createLanguageCompletionSource(languageId) },
          ]),
        ),
        hoverCompartment.current.of(hoverTooltip(createHoverTooltip(languageId))),
        fontSizeCompartment.current.of(fontTheme),
        keymap.of([
          ...closeBracketsKeymap,
          ...completionKeymap,
          ...searchKeymap,
          ...foldKeymap,
          { key: "Tab", run: acceptCompletion },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.domEventHandlers({
          blur: () => {
            flushCodeChange();
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const nextText = update.state.doc.toString();
            if (changeDebounceRef.current) {
              window.clearTimeout(changeDebounceRef.current);
            }
            changeDebounceRef.current = window.setTimeout(() => {
              lastEmittedCodeRef.current = nextText;
              onChangeRef.current(nextText);
            }, 140);

            window.dispatchEvent(
              new CustomEvent("velora:typing", { detail: true }),
            );
            if (typingTimerRef.current) {
              window.clearTimeout(typingTimerRef.current);
            }
            typingTimerRef.current = window.setTimeout(() => {
              window.dispatchEvent(
                new CustomEvent("velora:typing", { detail: false }),
              );
            }, 700);
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: containerRef.current,
    });
    viewRef.current = view;

    return () => {
      if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
      if (changeDebounceRef.current) window.clearTimeout(changeDebounceRef.current);
      view.destroy();
      viewRef.current = null;
    };
    // Mount editor once; updates are dispatched via compartments & transactions
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync external code changes (language switch, format, AI fix, template reset)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (code === lastEmittedCodeRef.current) return;
    const currentDoc = view.state.doc.toString();
    if (currentDoc !== code) {
      lastEmittedCodeRef.current = code;
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: code },
      });
    }
  }, [code]);

  // Update per-language syntax & snippet completions + hover docs
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        completionCompartment.current.reconfigure(
          EditorState.languageData.of(() => [
            { autocomplete: createLanguageCompletionSource(languageId) },
          ]),
        ),
        hoverCompartment.current.reconfigure(
          hoverTooltip(createHoverTooltip(languageId)),
        ),
      ],
    });
    forceLinting(view);
  }, [languageId]);

  // Lazy-load CodeMirror language pack
  useEffect(() => {
    let cancelled = false;
    loadLanguageExtension(editorPack)
      .then((ext) => {
        if (cancelled || !viewRef.current) return;
        viewRef.current.dispatch({
          effects: languageCompartment.current.reconfigure(ext),
        });
        forceLinting(viewRef.current);
      })
      .catch(() => {
        // Gracefully degrade to plain text if chunk fails to load
      });
    return () => {
      cancelled = true;
    };
  }, [editorPack]);

  // Lazy-load Vim mode when toggled on
  useEffect(() => {
    let cancelled = false;
    const view = viewRef.current;
    if (!view) return;

    if (!vimMode) {
      view.dispatch({
        effects: vimCompartment.current.reconfigure([]),
      });
      return;
    }

    import("@replit/codemirror-vim")
      .then(({ vim }) => {
        if (cancelled || !viewRef.current) return;
        viewRef.current.dispatch({
          effects: vimCompartment.current.reconfigure(vim()),
        });
      })
      .catch(() => {
        // Non-fatal if vim chunk fails
      });

    return () => {
      cancelled = true;
    };
  }, [vimMode]);

  // Update font size
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: fontSizeCompartment.current.reconfigure(
        EditorView.theme({
          "&": { fontSize: `${fontSize}px` },
          ".cm-scroller": { lineHeight: "1.6" },
        }),
      ),
    });
  }, [fontSize]);

  // Re-run linter when external compiler/AI diagnostics update
  useEffect(() => {
    if (!viewRef.current) return;
    forceLinting(viewRef.current);
  }, [diagnostics]);

  // Jump to diagnostic line when clicked in output/AI panel
  useEffect(() => {
    if (!focusLineRequest || !viewRef.current) return;
    const view = viewRef.current;
    const safeLine = Math.min(
      Math.max(1, focusLineRequest.line),
      view.state.doc.lines,
    );
    const lineInfo = view.state.doc.line(safeLine);
    view.dispatch({
      selection: { anchor: lineInfo.from },
      effects: EditorView.scrollIntoView(lineInfo.from, { y: "center" }),
    });
    view.focus();
  }, [focusLineRequest]);

  return (
    <div
      ref={containerRef}
      className="h-full w-full overflow-hidden"
      aria-label="Code editor"
    />
  );
}
