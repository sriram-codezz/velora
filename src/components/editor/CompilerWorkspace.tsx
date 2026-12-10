"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Command,
  Download,
  Maximize2,
  Minimize2,
  Minus,
  PlugZap,
  Plus,
  RotateCcw,
  Share2,
  Sparkles,
  Square,
  Terminal,
  Upload,
  Wand2,
  Zap,
} from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { AiPanel } from "@/components/ai-panel/AiPanel";
import { VeloraLogo } from "@/components/brand/VeloraLogo";
import { CodeEditor } from "@/components/editor/CodeEditor";
import {
  CommandPalette,
  type PaletteAction,
} from "@/components/editor/CommandPalette";
import { CursorEffects } from "@/components/effects/CursorEffects";
import { MagneticRunButton } from "@/components/effects/MagneticRunButton";
import { StartupSplash } from "@/components/effects/StartupSplash";
import { OutputPanel } from "@/components/output/OutputPanel";
import { LiquidGlassFilter } from "@/components/theme/LiquidGlassFilter";
import { ThemeBackground } from "@/components/theme/ThemeBackground";
import { ThemePicker } from "@/components/theme/ThemePicker";
import {
  type ParsedDiagnostic,
  parseCompilerDiagnostics,
} from "@/lib/execution/error-parser";
import { runJavaScriptInWorker } from "@/lib/execution/local-runners/javascript";
import { runPythonInWorker } from "@/lib/execution/local-runners/python";
import { runTypeScriptInWorker } from "@/lib/execution/local-runners/typescript";
import { formatSourceCode } from "@/lib/format";
import { DEFAULT_LANGUAGE_ID, LANGUAGES, getLanguage } from "@/lib/languages";
import { EASE_SILK, PANEL_TRANSITION, TAB_TRANSITION } from "@/lib/motion";
import { type RunResultState, useCompilerStore } from "@/lib/store";
import { THEMES, THEME_LIST } from "@/lib/themes/tokens";

const InteractiveTerminal = dynamic(
  () =>
    import("@/components/terminal/InteractiveTerminal").then(
      (mod) => mod.InteractiveTerminal,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-48 items-center justify-center text-xs text-text-muted">
        Loading interactive terminal...
      </div>
    ),
  },
);

interface CompilerWorkspaceProps {
  initialLanguage?: string;
  initialCode?: string;
  initialStdin?: string;
  sharedId?: string;
}

export function CompilerWorkspace({
  initialLanguage = DEFAULT_LANGUAGE_ID,
  initialCode,
  initialStdin,
  sharedId,
}: CompilerWorkspaceProps) {
  const {
    language,
    codeByLanguage,
    stdin,
    theme,
    fontSize,
    performanceMode,
    autoDegraded,
    vimMode,
    zenMode,
    isTyping,
    isRunning,
    result,
    diagnostics,
    mobileTab,
    hydrate,
    setLanguage,
    setCode,
    resetCode,
    setStdin,
    setTheme,
    setFontSize,
    setPerformanceMode,
    setAutoDegraded,
    setVimMode,
    setZenMode,
    setIsRunning,
    setResult,
    clearOutput,
    setMobileTab,
  } = useCompilerStore();

  const [rightPaneTab, setRightPaneTab] = useState<"output" | "terminal" | "ai">(
    "output",
  );
  const [aiDiagnostics, setAiDiagnostics] = useState<ParsedDiagnostic[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shareStatus, setShareStatus] = useState<"idle" | "saving" | "copied">(
    "idle",
  );
  const [shareError, setShareError] = useState<string | null>(null);
  const [focusLineRequest, setFocusLineRequest] = useState<{
    line: number;
    seq: number;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    hydrate({ initialLanguage, initialCode, initialStdin });
  }, [hydrate, initialLanguage, initialCode, initialStdin]);

  const langConfig = getLanguage(language) ?? getLanguage(DEFAULT_LANGUAGE_ID)!;

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.title = `${langConfig.name} Online Compiler | Velora`;
    }
  }, [langConfig.name]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }
      if (e.key === "Escape" && zenMode && !paletteOpen) {
        setZenMode(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paletteOpen, setZenMode, zenMode]);

  const code = codeByLanguage[langConfig.id] ?? langConfig.template;
  const activeTheme = THEMES[theme];
  const enableMotion =
    !performanceMode && !autoDegraded && activeTheme.motionIntensity !== "none";

  const combinedDiagnostics = useMemo(
    () => (diagnostics.length > 0 ? diagnostics : aiDiagnostics),
    [diagnostics, aiDiagnostics],
  );

  const handleLanguageChange = useCallback(
    (nextLang: string) => {
      setLanguage(nextLang);
      setAiDiagnostics([]);
      if (typeof window !== "undefined") {
        window.history.replaceState(null, "", `/${nextLang}`);
      }
    },
    [setLanguage],
  );

  const handleStop = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsRunning(false);
    setResult({
      stdout: "",
      stderr: "Execution cancelled by user.",
      compileOutput: "",
      exitCode: 130,
      timeMs: 0,
      memoryKb: 0,
      provider: "cancelled",
    });
  }, [setIsRunning, setResult]);

  const handleRun = useCallback(async () => {
    if (isRunning) return;

    setIsRunning(true);
    setAiDiagnostics([]);
    setRightPaneTab("output");
    setMobileTab("output");

    if (langConfig.supportsBrowserRunner) {
      try {
        const workerResult =
          langConfig.id === "python"
            ? await runPythonInWorker(code, stdin)
            : langConfig.id === "typescript"
              ? await runTypeScriptInWorker(code, stdin)
              : await runJavaScriptInWorker(code, stdin);
        const diagSource = [workerResult.compileOutput, workerResult.stderr]
          .filter(Boolean)
          .join("\n");
        const parsedDiags =
          workerResult.exitCode !== 0 && diagSource
            ? parseCompilerDiagnostics(langConfig.id, diagSource, code)
            : [];
        setResult({ ...workerResult, diagnostics: parsedDiags });
      } catch (err) {
        setResult({
          stdout: "",
          stderr: "",
          compileOutput: "",
          exitCode: 1,
          timeMs: 0,
          memoryKb: 0,
          provider: "browser-worker",
          error:
            err instanceof Error
              ? err.message
              : "In-browser execution failed unexpectedly.",
        });
      } finally {
        setIsRunning(false);
      }
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch("/api/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          language: langConfig.id,
          code,
          stdin,
        }),
      });

      const data = (await response.json()) as RunResultState;
      if (!response.ok && !data.provider) {
        setResult({
          stdout: "",
          stderr: "",
          compileOutput: "",
          exitCode: 1,
          timeMs: 0,
          memoryKb: 0,
          provider: "api",
          error: data.error || `Request failed with HTTP ${response.status}`,
        });
      } else {
        setResult(data);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      setResult({
        stdout: "",
        stderr: "",
        compileOutput: "",
        exitCode: 1,
        timeMs: 0,
        memoryKb: 0,
        provider: "api",
        error:
          err instanceof Error
            ? `Network error: ${err.message}`
            : "Failed to reach execution service.",
      });
    } finally {
      abortRef.current = null;
      setIsRunning(false);
    }
  }, [
    code,
    isRunning,
    langConfig.id,
    langConfig.supportsBrowserRunner,
    setIsRunning,
    setMobileTab,
    setResult,
    stdin,
  ]);

  const handleFormat = useCallback(() => {
    setCode(langConfig.id, formatSourceCode(langConfig.id, code));
  }, [code, langConfig.id, setCode]);

  const handleDownload = useCallback(() => {
    const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = langConfig.fileName;
    a.click();
    URL.revokeObjectURL(url);
  }, [code, langConfig.fileName]);

  const handleUploadFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;

      const text = await file.text();
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      const matched = LANGUAGES.find((l) => l.extension.toLowerCase() === ext);
      const targetLang = matched ? matched.id : langConfig.id;

      if (matched && matched.id !== langConfig.id) {
        handleLanguageChange(matched.id);
      }
      setCode(targetLang, text);
    },
    [handleLanguageChange, langConfig.id, setCode],
  );

  const handleShare = useCallback(async () => {
    if (shareStatus === "saving") return;
    setShareStatus("saving");
    setShareError(null);
    try {
      const res = await fetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          language: langConfig.id,
          code,
          stdin,
        }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setShareError(data.error || "Failed to create share link.");
        setShareStatus("idle");
        return;
      }

      const fullUrl = `${window.location.origin}${data.url}`;
      await navigator.clipboard.writeText(fullUrl).catch(() => {});
      window.history.replaceState(null, "", data.url);
      setShareStatus("copied");
      window.setTimeout(() => setShareStatus("idle"), 2400);
    } catch {
      setShareError("Network error while sharing snippet.");
      setShareStatus("idle");
    }
  }, [code, langConfig.id, shareStatus, stdin]);

  const handleJumpToLine = useCallback(
    (line: number) => {
      setMobileTab("editor");
      setFocusLineRequest((prev) => ({ line, seq: (prev?.seq ?? 0) + 1 }));
    },
    [setMobileTab],
  );

  const handleOpenAi = useCallback(() => {
    setZenMode(false);
    setRightPaneTab("ai");
    setMobileTab("output");
  }, [setMobileTab, setZenMode]);

  const handleAutoDegrade = useCallback(() => {
    setAutoDegraded(true);
  }, [setAutoDegraded]);

  const paletteActions = useMemo<PaletteAction[]>(() => {
    const base: PaletteAction[] = [
      {
        id: "run",
        label: "Run Code",
        group: "Action",
        shortcut: "Ctrl/Cmd+Enter",
        onSelect: handleRun,
      },
      {
        id: "format",
        label: "Format Current File",
        group: "Action",
        onSelect: handleFormat,
      },
      {
        id: "share",
        label: "Create & Copy Share Link",
        group: "Action",
        onSelect: handleShare,
      },
      {
        id: "download",
        label: `Download ${langConfig.fileName}`,
        group: "File",
        onSelect: handleDownload,
      },
      {
        id: "upload",
        label: "Upload Local Source File",
        group: "File",
        onSelect: () => fileInputRef.current?.click(),
      },
      {
        id: "vim",
        label: vimMode ? "Disable Vim Mode" : "Enable Vim Mode",
        group: "Editor",
        onSelect: () => setVimMode(!vimMode),
      },
      {
        id: "zen",
        label: zenMode ? "Exit Zen Mode" : "Enter Zen Mode",
        group: "View",
        onSelect: () => setZenMode(!zenMode),
      },
      {
        id: "perf",
        label: performanceMode
          ? "Disable Performance Mode"
          : "Enable Performance Mode",
        group: "View",
        onSelect: () => setPerformanceMode(!performanceMode),
      },
      {
        id: "terminal",
        label: "Open Interactive Terminal",
        group: "View",
        onSelect: () => {
          setZenMode(false);
          setRightPaneTab("terminal");
          setMobileTab("output");
        },
      },
      {
        id: "ai",
        label: "Open AI Error Spotter & Flowchart",
        group: "AI",
        onSelect: handleOpenAi,
      },
      {
        id: "reset",
        label: "Reset Starter Template",
        group: "File",
        onSelect: () => {
          resetCode(langConfig.id);
          setAiDiagnostics([]);
        },
      },
    ];

    const langActions: PaletteAction[] = LANGUAGES.map((l) => ({
      id: `lang-${l.id}`,
      label: `Switch Language: ${l.name}`,
      group: "Language",
      onSelect: () => handleLanguageChange(l.id),
    }));

    const themeActions: PaletteAction[] = THEME_LIST.map((t) => ({
      id: `theme-${t.id}`,
      label: `Switch Theme: ${t.name}`,
      group: "Theme",
      onSelect: () => setTheme(t.id),
    }));

    return [...base, ...langActions, ...themeActions];
  }, [
    handleDownload,
    handleFormat,
    handleLanguageChange,
    handleOpenAi,
    handleRun,
    handleShare,
    langConfig.fileName,
    langConfig.id,
    performanceMode,
    resetCode,
    setMobileTab,
    setPerformanceMode,
    setTheme,
    setVimMode,
    setZenMode,
    vimMode,
    zenMode,
  ]);

  const mvpLanguages = LANGUAGES.filter((l) => l.mvp);
  const extraLanguages = LANGUAGES.filter((l) => !l.mvp);

  const rightTabs = [
    { id: "output" as const, label: "Output", icon: Terminal },
    { id: "terminal" as const, label: "Terminal", icon: PlugZap },
    { id: "ai" as const, label: "AI & Flowchart", icon: Sparkles },
  ];

  return (
    <MotionConfig reducedMotion={performanceMode ? "always" : "user"}>
      <div className="velora-spotlight relative flex h-screen flex-col overflow-hidden bg-bg text-text">
        <LiquidGlassFilter enabled={activeTheme.glass.refraction} />
        <ThemeBackground
          themeId={theme}
          performanceMode={performanceMode}
          autoDegraded={autoDegraded}
          onAutoDegrade={handleAutoDegrade}
        />
        <CursorEffects
          themeId={theme}
          performanceMode={performanceMode}
          autoDegraded={autoDegraded}
          isTyping={isTyping}
        />
        <StartupSplash />

        <input
          ref={fileInputRef}
          type="file"
          onChange={handleUploadFile}
          className="hidden"
          aria-hidden="true"
        />

        <CommandPalette
          open={paletteOpen}
          actions={paletteActions}
          onClose={() => setPaletteOpen(false)}
        />

        {/* Zen mode floating exit pill */}
        <AnimatePresence>
          {zenMode && (
            <motion.div
              initial={{ opacity: 0, y: -12, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.94 }}
              transition={{ type: "spring", stiffness: 420, damping: 28 }}
              className="fixed right-4 top-3 z-30 flex items-center gap-2"
            >
              <MagneticRunButton onClick={handleRun} enableMotion={enableMotion} />
              <button
                type="button"
                onClick={() => setZenMode(false)}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text shadow-lg transition hover:-translate-y-0.5 hover:border-accent active:scale-95"
              >
                <Minimize2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                Exit Zen (Esc)
              </button>
            </motion.div>
          )}
        </AnimatePresence>

          {/* Top Toolbar */}
        {!zenMode && (
          <motion.header
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={PANEL_TRANSITION}
            className="velora-panel velora-glass-refract relative z-20 flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-4"
          >
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-2">
                <span className="group inline-flex items-center">
                  <VeloraLogo
                    variant="wordmark"
                    className="h-8 w-auto transition-transform duration-300 group-hover:scale-[1.03] sm:h-9"
                  />
                </span>
                {sharedId && (
                  <span className="hidden rounded bg-accent/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent sm:inline-block">
                    #{sharedId}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="language-select" className="sr-only">
                  Programming language
                </label>
                <select
                  id="language-select"
                  value={langConfig.id}
                  onChange={(e) => handleLanguageChange(e.target.value)}
                  className="rounded-md border border-border bg-surface-elevated px-2.5 py-1.5 text-xs font-medium text-text transition duration-200 hover:border-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:text-sm"
                >
                  <optgroup label="Core MVP">
                    {mvpLanguages.map((lang) => (
                      <option key={lang.id} value={lang.id}>
                        {lang.name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="More Languages">
                    {extraLanguages.map((lang) => (
                      <option key={lang.id} value={lang.id}>
                        {lang.name}
                      </option>
                    ))}
                  </optgroup>
                </select>

                {langConfig.supportsBrowserRunner && (
                  <span
                    title="Runs instantly in your browser via Web Worker"
                    className="hidden items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success xl:inline-flex"
                  >
                    <Zap className="h-3 w-3" aria-hidden="true" />
                    In-browser
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                title="Command Palette (Ctrl/Cmd+K)"
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-elevated px-2.5 py-1.5 text-xs font-medium text-text-muted transition duration-200 hover:-translate-y-0.5 hover:border-accent/50 hover:text-text active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Command className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span className="hidden lg:inline">Commands</span>
                <kbd className="hidden rounded border border-border px-1 text-[10px] xl:inline">
                  ⌘K
                </kbd>
              </button>

              <div
                className="hidden items-center rounded-md border border-border bg-surface-elevated lg:flex"
                role="group"
                aria-label="Editor font size"
              >
                <button
                  type="button"
                  onClick={() => setFontSize(fontSize - 1)}
                  aria-label="Decrease font size"
                  className="px-2 py-1.5 text-text-muted transition hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <span className="px-1 font-mono text-xs text-text-muted">
                  {fontSize}px
                </span>
                <button
                  type="button"
                  onClick={() => setFontSize(fontSize + 1)}
                  aria-label="Increase font size"
                  className="px-2 py-1.5 text-text-muted transition hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleFormat}
                title="Format code"
                aria-label="Format code"
                className="hidden items-center gap-1 rounded-md border border-border bg-surface-elevated px-2 py-1.5 text-xs font-medium text-text-muted transition duration-200 hover:-translate-y-0.5 hover:text-text active:scale-95 sm:inline-flex"
              >
                <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Upload source file"
                aria-label="Upload source file"
                className="hidden items-center gap-1 rounded-md border border-border bg-surface-elevated px-2 py-1.5 text-xs font-medium text-text-muted transition duration-200 hover:-translate-y-0.5 hover:text-text active:scale-95 md:inline-flex"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleDownload}
                title={`Download ${langConfig.fileName}`}
                aria-label={`Download ${langConfig.fileName}`}
                className="hidden items-center gap-1 rounded-md border border-border bg-surface-elevated px-2 py-1.5 text-xs font-medium text-text-muted transition duration-200 hover:-translate-y-0.5 hover:text-text active:scale-95 md:inline-flex"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleShare}
                title="Share snippet link"
                className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-elevated px-2.5 py-1.5 text-xs font-medium text-text transition duration-200 hover:-translate-y-0.5 hover:border-accent/60 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {shareStatus === "copied" ? (
                  <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                ) : (
                  <Share2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">
                  {shareStatus === "copied"
                    ? "Copied link"
                    : shareStatus === "saving"
                      ? "Sharing..."
                      : "Share"}
                </span>
              </button>

              <ThemePicker
                themeId={theme}
                performanceMode={performanceMode}
                autoDegraded={autoDegraded}
                onSelectTheme={setTheme}
                onTogglePerformance={setPerformanceMode}
              />

              <button
                type="button"
                onClick={() => setVimMode(!vimMode)}
                title="Toggle Vim keybindings"
                className={`hidden rounded-md border px-2 py-1.5 font-mono text-[11px] font-semibold transition duration-200 hover:-translate-y-0.5 active:scale-95 sm:inline-flex ${
                  vimMode
                    ? "border-accent bg-accent/15 text-accent"
                    : "border-border bg-surface-elevated text-text-muted hover:text-text"
                }`}
              >
                VIM
              </button>

              <button
                type="button"
                onClick={() => setZenMode(true)}
                title="Enter Zen mode"
                aria-label="Enter Zen mode"
                className="hidden rounded-md border border-border bg-surface-elevated p-1.5 text-text-muted transition duration-200 hover:-translate-y-0.5 hover:text-text active:scale-95 lg:inline-flex"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => {
                  resetCode(langConfig.id);
                  setAiDiagnostics([]);
                }}
                title="Reset to starter template"
                aria-label="Reset to starter template"
                className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-elevated px-2 py-1.5 text-xs font-medium text-text-muted transition duration-200 hover:-translate-y-0.5 hover:text-text active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              {isRunning ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-1.5 rounded-md bg-error px-3.5 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error"
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Stop
                </button>
              ) : (
                <MagneticRunButton
                  onClick={handleRun}
                  enableMotion={enableMotion}
                />
              )}
            </div>
          </motion.header>
        )}

        {shareError && (
          <div className="relative z-20 border-b border-warning/40 bg-warning/10 px-4 py-1.5 text-xs text-warning">
            {shareError}
          </div>
        )}

        {/* Mobile Tab Bar */}
        {!zenMode && (
          <nav
            aria-label="Workspace panels"
            className="velora-panel relative z-10 grid grid-cols-5 border-b border-border md:hidden"
          >
            <button
              type="button"
              onClick={() => setMobileTab("editor")}
              className={`py-2 text-[11px] font-semibold uppercase tracking-wider transition ${
                mobileTab === "editor"
                  ? "border-b-2 border-accent text-accent"
                  : "text-text-muted"
              }`}
            >
              Editor
            </button>
            <button
              type="button"
              onClick={() => setMobileTab("input")}
              className={`py-2 text-[11px] font-semibold uppercase tracking-wider transition ${
                mobileTab === "input"
                  ? "border-b-2 border-accent text-accent"
                  : "text-text-muted"
              }`}
            >
              Input
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileTab("output");
                setRightPaneTab("output");
              }}
              className={`py-2 text-[11px] font-semibold uppercase tracking-wider transition ${
                mobileTab === "output" && rightPaneTab === "output"
                  ? "border-b-2 border-accent text-accent"
                  : "text-text-muted"
              }`}
            >
              Output
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileTab("output");
                setRightPaneTab("terminal");
              }}
              className={`py-2 text-[11px] font-semibold uppercase tracking-wider transition ${
                mobileTab === "output" && rightPaneTab === "terminal"
                  ? "border-b-2 border-accent text-accent"
                  : "text-text-muted"
              }`}
            >
              Shell
            </button>
            <button
              type="button"
              onClick={handleOpenAi}
              className={`py-2 text-[11px] font-semibold uppercase tracking-wider transition ${
                mobileTab === "output" && rightPaneTab === "ai"
                  ? "border-b-2 border-accent text-accent"
                  : "text-text-muted"
              }`}
            >
              AI
            </button>
          </nav>
        )}

        {/* Main Workspace */}
        <main className="relative z-10 grid min-h-0 flex-1 grid-cols-1 md:grid-cols-12">
          {/* Editor Pane */}
          <motion.section
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.58, delay: 0.06, ease: EASE_SILK }}
            aria-label="Source code editor"
            className={`velora-panel velora-glass-refract flex min-h-0 flex-col border-border ${
              zenMode ? "md:col-span-12" : "md:col-span-7 md:border-r"
            } ${zenMode || mobileTab === "editor" ? "flex" : "hidden md:flex"}`}
          >
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <div className="flex items-center gap-2">
                <AnimatePresence mode="wait">
                  <motion.span
                    key={langConfig.id}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.28, ease: EASE_SILK }}
                    className="font-mono text-xs font-medium text-text"
                  >
                    {langConfig.fileName}
                  </motion.span>
                </AnimatePresence>
                {vimMode && (
                  <span className="rounded bg-accent/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent">
                    VIM
                  </span>
                )}
                {combinedDiagnostics.length > 0 && (
                  <span className="rounded-full bg-error/15 px-2 py-0.5 text-[11px] font-medium text-error">
                    {combinedDiagnostics.length}{" "}
                    {combinedDiagnostics.length === 1 ? "issue" : "issues"}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 text-[11px] text-text-muted">
                <span>Autosaved</span>
                <Link
                  href="/terms"
                  className="underline-offset-2 hover:text-text hover:underline"
                >
                  Terms
                </Link>
              </div>
            </div>

            <div className="min-h-0 flex-1">
              <CodeEditor
                languageId={langConfig.id}
                code={code}
                editorPack={langConfig.editorPack}
                fontSize={fontSize}
                vimMode={vimMode}
                diagnostics={combinedDiagnostics}
                focusLineRequest={focusLineRequest}
                onChange={(nextCode) => setCode(langConfig.id, nextCode)}
                onRunShortcut={handleRun}
              />
            </div>
          </motion.section>

          {/* Right Column: Stdin + Output / Interactive / AI */}
          {!zenMode && (
            <motion.div
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.62, delay: 0.1, ease: EASE_SILK }}
              className={`min-h-0 flex-col md:col-span-5 md:flex ${
                mobileTab === "editor" ? "hidden" : "flex"
              }`}
            >
              {/* Stdin Input */}
              <section
                aria-label="Standard input"
                className={`velora-panel velora-glass-refract flex flex-col border-b border-border md:h-36 md:shrink-0 ${
                  mobileTab === "input" ? "flex-1 md:flex-none" : "hidden md:flex"
                }`}
              >
                <div className="flex items-center justify-between border-b border-border px-3 py-2">
                  <label
                    htmlFor="stdin-input"
                    className="text-xs font-semibold uppercase tracking-wider text-text-muted"
                  >
                    Input (stdin)
                  </label>
                  {stdin && (
                    <button
                      type="button"
                      onClick={() => setStdin("")}
                      className="rounded px-2 py-0.5 text-xs text-text-muted transition hover:bg-surface-elevated hover:text-text"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <textarea
                  id="stdin-input"
                  value={stdin}
                  onChange={(e) => setStdin(e.target.value)}
                  placeholder="Optional standard input passed to your program..."
                  spellCheck={false}
                  className="min-h-0 flex-1 resize-none bg-transparent p-3 font-mono text-xs text-text placeholder:text-text-muted/60 focus:outline-none"
                />
              </section>

              {/* Bottom Pane: Switch between Output, Terminal, and AI */}
              <div
                className={`velora-panel velora-glass-refract min-h-0 flex-1 ${
                  mobileTab === "output" ? "flex flex-col" : "hidden md:flex md:flex-col"
                }`}
              >
                <div className="flex items-center gap-1 border-b border-border px-3 py-1.5">
                  {rightTabs.map((tab) => {
                    const Icon = tab.icon;
                    const active = rightPaneTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setRightPaneTab(tab.id)}
                        className={`relative inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                          active
                            ? tab.id === "ai"
                              ? "text-accent"
                              : "text-text"
                            : "text-text-muted hover:text-text"
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="right-pane-tab-pill"
                            transition={TAB_TRANSITION}
                            className="absolute inset-0 rounded bg-surface-elevated"
                          />
                        )}
                        <Icon
                          className={`relative h-3.5 w-3.5 ${
                            tab.id !== "output" ? "text-accent" : ""
                          }`}
                          aria-hidden="true"
                        />
                        <span className="relative">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="min-h-0 flex-1 overflow-hidden">
                  <AnimatePresence mode="wait">
                    {rightPaneTab === "output" ? (
                      <motion.div
                        key="pane-output"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.34, ease: EASE_SILK }}
                        className="h-full"
                      >
                        <OutputPanel
                          isRunning={isRunning}
                          result={result}
                          diagnostics={combinedDiagnostics}
                          onClear={clearOutput}
                          onJumpToLine={handleJumpToLine}
                          onExplainWithAi={handleOpenAi}
                        />
                      </motion.div>
                    ) : rightPaneTab === "terminal" ? (
                      <motion.div
                        key="pane-terminal"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.34, ease: EASE_SILK }}
                        className="h-full"
                      >
                        <InteractiveTerminal
                          langConfig={langConfig}
                          code={code}
                        />
                      </motion.div>
                    ) : (
                      <motion.div
                        key="pane-ai"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.34, ease: EASE_SILK }}
                        className="h-full"
                      >
                        <AiPanel
                          language={langConfig.id}
                          code={code}
                          stdin={stdin}
                          runResult={result}
                          onApplyCode={(updated) => {
                            setCode(langConfig.id, updated);
                            setAiDiagnostics([]);
                          }}
                          onJumpToLine={handleJumpToLine}
                          onAiDiagnostics={setAiDiagnostics}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </motion.div>
          )}
        </main>
      </div>
    </MotionConfig>
  );
}
