"use client";

import { Check, X } from "lucide-react";
import { motion } from "motion/react";
import { EASE_SILK } from "@/lib/motion";
import type { AiIssue } from "@/lib/ai/schemas";

export function applyLineFix(
  sourceCode: string,
  fix: NonNullable<AiIssue["fix"]>,
): string {
  const lines = sourceCode.split("\n");
  const startIdx = Math.max(0, Math.min(lines.length - 1, fix.startLine - 1));
  const endIdx = Math.max(startIdx, Math.min(lines.length - 1, fix.endLine - 1));
  const replacementLines = fix.replacement.split("\n");

  const updated = [
    ...lines.slice(0, startIdx),
    ...replacementLines,
    ...lines.slice(endIdx + 1),
  ];
  return updated.join("\n");
}

interface DiffPreviewModalProps {
  issue: AiIssue;
  sourceCode: string;
  onAccept: (updatedCode: string) => void;
  onCancel: () => void;
}

export function DiffPreviewModal({
  issue,
  sourceCode,
  onAccept,
  onCancel,
}: DiffPreviewModalProps) {
  if (!issue.fix) return null;

  const lines = sourceCode.split("\n");
  const startIdx = Math.max(0, Math.min(lines.length - 1, issue.fix.startLine - 1));
  const endIdx = Math.max(
    startIdx,
    Math.min(lines.length - 1, issue.fix.endLine - 1),
  );
  const removedLines = lines.slice(startIdx, endIdx + 1);
  const addedLines = issue.fix.replacement.split("\n");

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby="diff-modal-title"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.24, ease: EASE_SILK }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.42, ease: EASE_SILK }}
        className="w-full max-w-2xl rounded-xl border border-border bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <h3 id="diff-modal-title" className="text-sm font-semibold text-text">
              Review AI Fix: {issue.title}
            </h3>
            <p className="text-xs text-text-muted">
              Lines {issue.fix.startLine}–{issue.fix.endLine}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close diff preview"
            className="rounded p-1 text-text-muted transition hover:bg-surface-elevated hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-80 overflow-auto p-4 font-mono text-xs">
          <div className="mb-3 rounded-md border border-border bg-bg p-3">
            {removedLines.map((line, i) => (
              <div
                key={`rem-${i}`}
                className="flex gap-2 bg-error/15 px-2 py-0.5 text-error"
              >
                <span className="w-8 shrink-0 select-none text-right opacity-70">
                  {startIdx + i + 1}
                </span>
                <span className="select-none">-</span>
                <span className="whitespace-pre-wrap break-all">{line}</span>
              </div>
            ))}
            {addedLines.map((line, i) => (
              <div
                key={`add-${i}`}
                className="flex gap-2 bg-success/15 px-2 py-0.5 text-success"
              >
                <span className="w-8 shrink-0 select-none text-right opacity-70">
                  {startIdx + i + 1}
                </span>
                <span className="select-none">+</span>
                <span className="whitespace-pre-wrap break-all">{line}</span>
              </div>
            ))}
          </div>

          <p className="font-sans text-xs text-text-muted">
            {issue.explanation}
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-border bg-surface-elevated px-3 py-1.5 text-xs font-medium text-text transition hover:opacity-90"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onAccept(applyLineFix(sourceCode, issue.fix!))}
            className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-fg transition hover:opacity-90"
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            Accept Fix
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
