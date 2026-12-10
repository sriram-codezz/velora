"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Sparkles,
  Terminal,
  XCircle,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { ParsedDiagnostic } from "@/lib/execution/error-parser";
import { EASE_SILK } from "@/lib/motion";
import type { RunResultState } from "@/lib/store";

interface OutputPanelProps {
  isRunning: boolean;
  result: RunResultState | null;
  diagnostics: ParsedDiagnostic[];
  onClear: () => void;
  onJumpToLine: (line: number) => void;
  onExplainWithAi: () => void;
}

export function OutputPanel({
  isRunning,
  result,
  diagnostics,
  onClear,
  onJumpToLine,
  onExplainWithAi,
}: OutputPanelProps) {
  const hasFailure =
    result !== null && (result.exitCode !== 0 || Boolean(result.error));

  return (
    <section
      aria-label="Execution output"
      className="flex h-full flex-col bg-transparent"
    >
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-text-muted" aria-hidden="true" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-text-muted">
            Output
          </h2>
          <AnimatePresence mode="wait">
            {isRunning && (
              <motion.span
                key="running"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                className="inline-flex items-center gap-1.5 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent"
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                Running...
              </motion.span>
            )}
            {!isRunning && result && (
              <motion.span
                key="status-badge"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
                  result.timedOut
                    ? "bg-warning/15 text-warning"
                    : result.exitCode === 0 && !result.error
                      ? "bg-success/15 text-success"
                      : "bg-error/15 text-error"
                }`}
              >
                {result.timedOut ? (
                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                ) : result.exitCode === 0 && !result.error ? (
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <XCircle className="h-3 w-3" aria-hidden="true" />
                )}
                {result.timedOut ? "Timed out" : `Exit ${result.exitCode}`}
              </motion.span>
            )}
          </AnimatePresence>
        </div>

        <div className="flex items-center gap-3">
          {!isRunning && result && (
            <div className="hidden items-center gap-3 text-xs text-text-muted sm:flex">
              <span className="inline-flex items-center gap-1" title="Execution time">
                <Clock className="h-3 w-3" aria-hidden="true" />
                {result.timeMs} ms
              </span>
              {result.memoryKb > 0 && (
                <span className="inline-flex items-center gap-1" title="Memory used">
                  <Cpu className="h-3 w-3" aria-hidden="true" />
                  {result.memoryKb} KB
                </span>
              )}
              <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[11px]">
                {result.provider}
              </span>
            </div>
          )}
          {result && (
            <button
              type="button"
              onClick={onClear}
              className="rounded px-2 py-1 text-xs font-medium text-text-muted transition hover:bg-surface-elevated hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <div
        aria-live="polite"
        className="flex-1 overflow-auto p-3 font-mono text-sm leading-relaxed"
      >
        <AnimatePresence mode="wait">
          {!result && !isRunning && (
            <motion.p
              key="idle"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="text-xs text-text-muted"
            >
              Click <strong className="font-semibold text-text">Run</strong> or press{" "}
              <kbd className="rounded border border-border bg-surface-elevated px-1.5 py-0.5 text-[11px] text-text">
                Ctrl/Cmd + Enter
              </kbd>{" "}
              to execute your code.
            </motion.p>
          )}

          {isRunning && (
            <motion.p
              key="loading"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="text-xs text-text-muted"
            >
              Executing in isolated sandbox...
            </motion.p>
          )}

          {!isRunning && result && (
            <motion.div
              key={`${result.provider}-${result.timeMs}-${result.exitCode}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.36, ease: EASE_SILK }}
              className="space-y-3"
            >
              {result.error && (
                <div className="rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
                  {result.error}
                </div>
              )}

              {result.compileOutput && (
                <div>
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-error">
                    Compiler Output
                  </div>
                  <pre className="whitespace-pre-wrap break-words rounded-md border border-error/30 bg-error/5 p-2.5 text-xs text-error">
                    {result.compileOutput}
                  </pre>
                </div>
              )}

              {result.stdout && (
                <pre className="whitespace-pre-wrap break-words text-text">
                  {result.stdout}
                </pre>
              )}

              {result.stderr && (
                <div>
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-error">
                    Standard Error
                  </div>
                  <pre className="whitespace-pre-wrap break-words rounded-md border border-error/30 bg-error/5 p-2.5 text-xs text-error">
                    {result.stderr}
                  </pre>
                </div>
              )}

              {!result.error &&
                !result.compileOutput &&
                !result.stdout &&
                !result.stderr && (
                  <p className="text-xs italic text-text-muted">
                    Program finished with no output.
                  </p>
                )}

              {diagnostics.length > 0 && (
                <div className="border-t border-border pt-2.5">
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                    Parsed Diagnostics
                  </div>
                  <ul className="space-y-1">
                    {diagnostics.map((diag, idx) => (
                      <li key={`${diag.line}-${idx}`}>
                        <button
                          type="button"
                          onClick={() => onJumpToLine(diag.line)}
                          className="flex w-full items-start gap-2 rounded px-2 py-1 text-left text-xs transition hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <span className="shrink-0 rounded bg-error/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-error">
                            L{diag.line}
                          </span>
                          <span className="text-text">{diag.message}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {hasFailure && (
                <div className="flex items-center justify-between rounded-md border border-border bg-surface-elevated/60 px-3 py-2 text-xs">
                  <span className="text-text-muted">
                    Want help diagnosing this failure?
                  </span>
                  <button
                    type="button"
                    onClick={onExplainWithAi}
                    className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-xs font-semibold text-accent-fg transition hover:opacity-90 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    Explain with AI
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
