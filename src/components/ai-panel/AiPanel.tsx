"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import {
  Bug,
  GitBranch,
  ListOrdered,
  Sparkles,
  Wrench,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { DiffPreviewModal } from "@/components/ai-panel/DiffPreviewModal";
import type {
  AiExplainResponse,
  AiIssue,
  AiLineByLineResponse,
  FlowchartGraph,
} from "@/lib/ai/schemas";
import type { ParsedDiagnostic } from "@/lib/execution/error-parser";
import { EASE_SILK, TAB_TRANSITION } from "@/lib/motion";
import type { RunResultState } from "@/lib/store";

const FlowchartViewer = dynamic(
  () =>
    import("@/components/flowchart/FlowchartViewer").then(
      (mod) => mod.FlowchartViewer,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-60 items-center justify-center text-xs text-text-muted">
        Loading flowchart renderer...
      </div>
    ),
  },
);

type AiTab = "bugs" | "lines" | "flowchart";

interface AiPanelProps {
  language: string;
  code: string;
  stdin: string;
  runResult: RunResultState | null;
  onApplyCode: (updatedCode: string) => void;
  onJumpToLine: (line: number) => void;
  onAiDiagnostics: (diagnostics: ParsedDiagnostic[]) => void;
}

export function AiPanel({
  language,
  code,
  stdin,
  runResult,
  onApplyCode,
  onJumpToLine,
  onAiDiagnostics,
}: AiPanelProps) {
  const [activeTab, setActiveTab] = useState<AiTab>("bugs");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providerLabel, setProviderLabel] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [explainData, setExplainData] = useState<AiExplainResponse | null>(null);
  const [lineData, setLineData] = useState<AiLineByLineResponse | null>(null);
  const [flowchartData, setFlowchartData] = useState<{
    graph: FlowchartGraph;
    mermaid: string;
  } | null>(null);
  const [pendingFixIssue, setPendingFixIssue] = useState<AiIssue | null>(null);

  const runBugCheck = async (mode: "explain" | "find-bugs") => {
    setActiveTab("bugs");
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/ai/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          language,
          code,
          stdin,
          stderr: runResult?.stderr ?? "",
          compileOutput: runResult?.compileOutput ?? "",
          mode,
        }),
      });
      const data = (await response.json()) as AiExplainResponse & {
        error?: string;
        provider?: string;
        notice?: string;
      };
      if (!response.ok || data.error) {
        setError(data.error || `AI request failed (${response.status}).`);
        return;
      }
      setProviderLabel(data.provider ?? null);
      setNotice(data.notice ?? null);
      setExplainData(data);
      onAiDiagnostics(
        data.issues.map((issue) => ({
          line: issue.line,
          severity: issue.severity === "warning" ? "warning" : "error",
          message: `${issue.title}: ${issue.explanation}`,
        })),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach AI endpoint.");
    } finally {
      setLoading(false);
    }
  };

  const runLineByLine = async () => {
    setActiveTab("lines");
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/ai/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          language,
          code,
          mode: "line-by-line",
        }),
      });
      const data = (await response.json()) as AiLineByLineResponse & {
        error?: string;
        provider?: string;
        notice?: string;
      };
      if (!response.ok || data.error) {
        setError(data.error || `AI request failed (${response.status}).`);
        return;
      }
      setProviderLabel(data.provider ?? null);
      setNotice(data.notice ?? null);
      setLineData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach AI endpoint.");
    } finally {
      setLoading(false);
    }
  };

  const runFlowchart = async () => {
    setActiveTab("flowchart");
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/ai/visualize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language, code }),
      });
      const data = (await response.json()) as {
        graph?: FlowchartGraph;
        mermaid?: string;
        error?: string;
        provider?: string;
        notice?: string;
      };
      if (!response.ok || data.error || !data.graph) {
        setError(data.error || `Flowchart request failed (${response.status}).`);
        return;
      }
      setProviderLabel(data.provider ?? null);
      setNotice(data.notice ?? null);
      setFlowchartData({
        graph: data.graph,
        mermaid: data.mermaid ?? "",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach AI endpoint.");
    } finally {
      setLoading(false);
    }
  };

  const hasRunError =
    runResult !== null && (runResult.exitCode !== 0 || Boolean(runResult.error));

  const tabs: Array<{ id: AiTab; label: string; icon: typeof Bug }> = [
    { id: "bugs", label: "Error Spotter", icon: Bug },
    { id: "flowchart", label: "Flowchart", icon: GitBranch },
    { id: "lines", label: "Line-by-Line", icon: ListOrdered },
  ];

  return (
    <section aria-label="AI Assistant" className="flex h-full flex-col bg-transparent">
      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center gap-1">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setError(null);
                }}
                className={`relative inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors ${
                  active ? "text-accent" : "text-text-muted hover:text-text"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="ai-subtab-pill"
                    transition={TAB_TRANSITION}
                    className="absolute inset-0 rounded bg-accent/15"
                  />
                )}
                <Icon className="relative h-3.5 w-3.5" aria-hidden="true" />
                <span className="relative">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {providerLabel && (
            <span className="hidden rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-text-muted sm:inline">
              {providerLabel}
            </span>
          )}
          {activeTab === "bugs" && (
            <button
              type="button"
              disabled={loading}
              onClick={() => runBugCheck(hasRunError ? "explain" : "find-bugs")}
              className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-xs font-semibold text-accent-fg transition hover:opacity-90 active:scale-95 disabled:opacity-60"
            >
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              {hasRunError ? "Explain Error" : "Find Bugs"}
            </button>
          )}
          {activeTab === "flowchart" && (
            <button
              type="button"
              disabled={loading}
              onClick={runFlowchart}
              className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-xs font-semibold text-accent-fg transition hover:opacity-90 active:scale-95 disabled:opacity-60"
            >
              <GitBranch className="h-3 w-3" aria-hidden="true" />
              Generate Flowchart
            </button>
          )}
          {activeTab === "lines" && (
            <button
              type="button"
              disabled={loading}
              onClick={runLineByLine}
              className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-xs font-semibold text-accent-fg transition hover:opacity-90 active:scale-95 disabled:opacity-60"
            >
              <ListOrdered className="h-3 w-3" aria-hidden="true" />
              Explain Lines
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto p-3">
        {loading && (
          <div className="flex items-center gap-2 text-xs text-text-muted">
            <span className="h-2 w-2 animate-ping rounded-full bg-accent" />
            Analyzing your {language} code...
          </div>
        )}

        {error && !loading && (
          <div className="rounded-md border border-error/40 bg-error/10 p-3 text-xs text-error">
            {error}
          </div>
        )}

        {notice && !loading && !error && (
          <div className="mb-2.5 rounded-md border border-border bg-surface-elevated/60 px-2.5 py-1.5 text-[11px] text-text-muted">
            {notice}
          </div>
        )}

        <AnimatePresence mode="wait">
          {!loading && activeTab === "bugs" && (
            <motion.div
              key="tab-bugs"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.34, ease: EASE_SILK }}
            >
              {!explainData && !error && (
                <p className="text-xs text-text-muted">
                  Click{" "}
                  <strong className="text-text">
                    {hasRunError ? "Explain Error" : "Find Bugs"}
                  </strong>{" "}
                  to inspect your code for compiler, runtime, or logic issues with
                  reviewable diff fixes.
                </p>
              )}
              {explainData && (
                <div className="space-y-3">
                  <div className="rounded-lg border border-border bg-surface-elevated/60 p-3 text-xs text-text">
                    {explainData.summary}
                  </div>
                  {explainData.issues.length === 0 ? (
                    <p className="text-xs text-success">
                      No bugs detected in the current snippet.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {explainData.issues.map((issue, idx) => (
                        <motion.li
                          key={`${issue.line}-${idx}`}
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: idx * 0.04 }}
                          className="rounded-lg border border-border bg-surface-elevated/50 p-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onJumpToLine(issue.line)}
                              className="text-left text-xs font-semibold text-text hover:text-accent"
                            >
                              <span className="mr-1.5 rounded bg-error/15 px-1.5 py-0.5 font-mono text-[11px] text-error">
                                L{issue.line}
                              </span>
                              {issue.title}
                            </button>
                            <span className="rounded border border-border px-1.5 py-0.5 text-[10px] uppercase text-text-muted">
                              {issue.type}
                            </span>
                          </div>
                          <p className="mt-1.5 text-xs text-text-muted">
                            {issue.explanation}
                          </p>
                          {issue.fix && (
                            <div className="mt-2">
                              <button
                                type="button"
                                onClick={() => setPendingFixIssue(issue)}
                                className="inline-flex items-center gap-1 rounded border border-accent/50 bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-accent transition hover:bg-accent/20"
                              >
                                <Wrench className="h-3 w-3" aria-hidden="true" />
                                Apply fix (review diff)
                              </button>
                            </div>
                          )}
                        </motion.li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </motion.div>
          )}

          {!loading && activeTab === "flowchart" && (
            <motion.div
              key="tab-flowchart"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.34, ease: EASE_SILK }}
              className="flex min-h-[340px] flex-1 flex-col"
            >
              {!flowchartData && !error && (
                <p className="text-xs text-text-muted">
                  Click <strong className="text-text">Generate Flowchart</strong> to
                  turn your code into an interactive execution diagram with Big-O
                  complexity, step-by-step Play mode, and Mermaid/SVG/PNG export.
                </p>
              )}
              {flowchartData && (
                <div className="flex min-h-[320px] flex-1 flex-col">
                  <FlowchartViewer
                    graph={flowchartData.graph}
                    mermaid={flowchartData.mermaid}
                    onSelectLines={(startLine) => onJumpToLine(startLine)}
                  />
                </div>
              )}
            </motion.div>
          )}

          {!loading && activeTab === "lines" && (
            <motion.div
              key="tab-lines"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.34, ease: EASE_SILK }}
            >
              {!lineData && !error && (
                <p className="text-xs text-text-muted">
                  Click <strong className="text-text">Explain Lines</strong> for a
                  step-by-step walkthrough mapped to source line ranges.
                </p>
              )}
              {lineData && (
                <div className="space-y-3">
                  <div className="rounded-lg border border-border bg-surface-elevated/60 p-3 text-xs text-text">
                    {lineData.summary}
                  </div>
                  <ul className="space-y-2">
                    {lineData.steps.map((step, idx) => (
                      <motion.li
                        key={`${step.startLine}-${idx}`}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: idx * 0.035 }}
                      >
                        <button
                          type="button"
                          onClick={() => onJumpToLine(step.startLine)}
                          className="flex w-full items-start gap-2.5 rounded-lg border border-border bg-surface-elevated/40 p-2.5 text-left transition hover:border-accent/60"
                        >
                          <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-accent">
                            L{step.startLine}
                            {step.endLine !== step.startLine
                              ? `–${step.endLine}`
                              : ""}
                          </span>
                          <span className="text-xs text-text">
                            {step.explanation}
                          </span>
                        </button>
                      </motion.li>
                    ))}
                  </ul>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {pendingFixIssue && (
        <DiffPreviewModal
          issue={pendingFixIssue}
          sourceCode={code}
          onCancel={() => setPendingFixIssue(null)}
          onAccept={(updated) => {
            onApplyCode(updated);
            setPendingFixIssue(null);
          }}
        />
      )}
    </section>
  );
}
