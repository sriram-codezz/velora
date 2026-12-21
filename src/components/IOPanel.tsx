import React, { memo, useEffect, useRef, useState } from 'react';
import {
  Play,
  Square,
  Copy,
  Check,
  Columns2,
  Terminal,
  Clock,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type { ExecutionResult, IOLayoutMode, TerminalSegment } from '../types';

export interface IOPanelProps {
  ioMode: IOLayoutMode;
  onChangeIoMode: (mode: IOLayoutMode) => void;
  segments: TerminalSegment[];
  isRunning: boolean;
  onSendInteractiveInput: (data: string) => void;
  onStop: () => void;
  stdin: string;
  onChangeStdin: (value: string) => void;
  sampleStdin: string;
  result: ExecutionResult | null;
  onRun: () => void;
  onClearOutput: () => void;
  onJumpToLine?: (line: number) => void;
  onExplainErrorWithAi?: () => void;
  languageName: string;
  runtimeAvailable?: boolean;
  backendLabel?: string;
  sabSupported?: boolean;
}

export const IOPanel: React.FC<IOPanelProps> = memo(({
  ioMode,
  onChangeIoMode,
  segments,
  isRunning,
  onSendInteractiveInput,
  onStop,
  stdin,
  onChangeStdin,
  sampleStdin,
  result,
  onRun,
  onClearOutput,
  onJumpToLine,
  onExplainErrorWithAi,
  languageName,
  runtimeAvailable = true,
  backendLabel,
  sabSupported = true,
}) => {
  const [splitRatio, setSplitRatio] = useState(46);
  const [copied, setCopied] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pendingInput, setPendingInput] = useState('');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalScrollRef = useRef<HTMLDivElement | null>(null);
  const hiddenInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (ioMode === 'interactive' && isRunning) {
      setPendingInput('');
      setTimeout(() => hiddenInputRef.current?.focus(), 20);
    } else if (!isRunning) {
      setPendingInput('');
    }
  }, [ioMode, isRunning]);

  useEffect(() => {
    const el = terminalScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
    if (ioMode === 'interactive' && isRunning) {
      hiddenInputRef.current?.focus({ preventScroll: true });
    }
  }, [segments, pendingInput, isRunning, ioMode]);

  const handleCopyOutput = async () => {
    const text =
      ioMode === 'interactive'
        ? segments.map((s) => s.text).join('')
        : [result?.compileWarnings, result?.stdout, result?.stderr].filter(Boolean).join('\n');
    if (!text) return;
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleSendLine = () => {
    if (!isRunning) return;
    const line = `${pendingInput}\n`;
    setPendingInput('');
    onSendInteractiveInput(line);
  };

  const handleTerminalKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>
  ) => {
    if (!isRunning) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendLine();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      onStop();
    }
  };

  const handleTerminalChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    if (val.includes('\n')) {
      const lastNl = val.lastIndexOf('\n');
      const completePart = val.slice(0, lastNl + 1);
      const remainder = val.slice(lastNl + 1);
      setPendingInput(remainder);
      onSendInteractiveInput(completePart);
    } else {
      setPendingInput(val);
    }
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = containerRef.current;
    if (!el) return;
    setDragging(true);
    const rect = el.getBoundingClientRect();

    const onMove = (ev: PointerEvent) => {
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setSplitRatio(Math.min(72, Math.max(24, pct)));
    };

    const onUp = () => {
      setDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const hasError = Boolean(result && (result.exitCode !== 0 || result.stderr));
  const stdinLines = stdin ? stdin.split('\n').length : 0;
  const showReplayBadge =
    ioMode === 'interactive' &&
    !sabSupported &&
    (!backendLabel || !backendLabel.toLowerCase().includes('native'));

  const renderErrorJumpButtons = () =>
    result?.errorLines && result.errorLines.length > 0 && onJumpToLine ? (
      <div className="io-pane-actions">
        {result.errorLines.slice(0, 3).map((ln) => (
          <button
            key={ln}
            className="text-chip-btn error-jump"
            onClick={() => onJumpToLine(ln)}
            title={`Jump to line ${ln}`}
          >
            Line {ln}
          </button>
        ))}
      </div>
    ) : null;

  return (
    <div className="io-panel-root">
      <div className="io-toolbar">
        <div className="io-toolbar-left">
          <Terminal size={14} />
          <span className="io-title">Output</span>
          <span className="io-lang-chip">{languageName}</span>

          {backendLabel && (
            <span className="status-badge neutral" title={`Active runtime: ${backendLabel}`}>
              {backendLabel}
            </span>
          )}

          {showReplayBadge && (
            <span
              className="status-badge info"
              title="SharedArrayBuffer unavailable in this WebView — interactive stdin uses deterministic replay mode (or switch to Split I/O)."
            >
              Replay-stdin mode
            </span>
          )}

          {!runtimeAvailable && (
            <span className="status-badge warn" title="Compiler/runtime not installed on host">
              No local compiler
            </span>
          )}

          {isRunning && (
            <span className="status-badge info">
              {ioMode === 'interactive' ? 'Running • Type input below' : 'Running...'}
            </span>
          )}

          {!isRunning && result && (
            <>
              <span className={`status-badge ${result.exitCode === 0 ? 'success' : 'error'}`}>
                {result.exitCode === 0 ? (
                  <CheckCircle2 size={11} />
                ) : (
                  <AlertCircle size={11} />
                )}
                <span>
                  {result.compileError
                    ? 'Compile Error'
                    : result.timedOut
                    ? 'Timed Out'
                    : `Exit ${result.exitCode}`}
                </span>
              </span>
              <span className="status-badge neutral">
                <Clock size={11} />
                <span>{result.durationMs}ms</span>
              </span>
            </>
          )}
        </div>

        <div className="io-toolbar-right">
          {renderErrorJumpButtons()}

          {!isRunning && hasError && onExplainErrorWithAi && (
            <button
              className="text-chip-btn ai-fix-apply"
              onClick={onExplainErrorWithAi}
              title="Diagnose and fix this error with Offline AI Copilot"
            >
              <Wand2 size={11} />
              <span>AI Fix</span>
            </button>
          )}

          <button
            className="icon-btn-sm"
            onClick={() => onChangeIoMode(ioMode === 'interactive' ? 'split' : 'interactive')}
            title={
              ioMode === 'interactive'
                ? 'Switch to Side-by-Side Batch Input/Output'
                : 'Switch to Interactive Output Terminal (Programiz style)'
            }
          >
            {ioMode === 'interactive' ? <Columns2 size={13} /> : <Terminal size={13} />}
          </button>

          <button
            className="icon-btn-sm"
            onClick={handleCopyOutput}
            title="Copy output"
            disabled={segments.length === 0 && !result?.stdout && !result?.stderr}
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
          </button>

          <button
            className="programiz-clear-btn"
            onClick={onClearOutput}
            title="Clear output"
          >
            Clear
          </button>

          {isRunning ? (
            <button
              className="stop-btn-sm"
              onClick={onStop}
              title="Stop execution (Ctrl+C)"
            >
              <Square size={10} fill="currentColor" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              className="run-btn-sm"
              onClick={onRun}
              title="Run code (Ctrl+Enter)"
            >
              <Play size={12} fill="currentColor" />
              <span>Run</span>
            </button>
          )}
        </div>
      </div>

      {ioMode === 'interactive' ? (
        <div className="programiz-terminal-wrap">
          <div
            ref={terminalScrollRef}
            className="programiz-terminal"
            onClick={() => {
              if (isRunning) hiddenInputRef.current?.focus();
            }}
          >
            {segments.length === 0 && !isRunning ? (
              <div className="io-empty-state">
                <p>
                  Click <strong>Run</strong> or press <kbd>Ctrl</kbd>+<kbd>Enter</kbd> to run your code.
                </p>
                <span>
                  Type input directly inside this Output terminal whenever your program asks for it.
                </span>
              </div>
            ) : (
              <div className="programiz-stream">
                {segments.map((seg) => (
                  <span key={seg.id} className={`term-seg term-${seg.kind}`}>
                    {seg.text}
                  </span>
                ))}

                {isRunning && (
                  <span className="term-inline-input">
                    <span className="term-seg term-input">{pendingInput}</span>
                    <span className="term-cursor" aria-hidden="true" />
                    <textarea
                      ref={hiddenInputRef}
                      className="term-hidden-textarea"
                      value={pendingInput}
                      onChange={handleTerminalChange}
                      onKeyDown={handleTerminalKeyDown}
                      aria-label="Interactive terminal input"
                      spellCheck={false}
                      autoCapitalize="off"
                      autoComplete="off"
                      autoCorrect="off"
                    />
                  </span>
                )}
              </div>
            )}
          </div>

          {isRunning && (
            <form
              className="mobile-term-inputbar"
              onSubmit={(e) => {
                e.preventDefault();
                handleSendLine();
              }}
            >
              <input
                type="text"
                value={pendingInput}
                onChange={(e) => setPendingInput(e.target.value)}
                onKeyDown={handleTerminalKeyDown}
                placeholder="Type input (for scanf / input) & tap Send"
                aria-label="Mobile interactive terminal input"
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                autoCorrect="off"
              />
              <button type="submit" className="mobile-term-send-btn">
                Send ↵
              </button>
            </form>
          )}
        </div>
      ) : (
        <div
          ref={containerRef}
          className={`io-split-body is-side-by-side ${dragging ? 'is-dragging' : ''}`}
        >
          <section className="io-pane io-stdin-pane" style={{ width: `${splitRatio}%` }}>
            <div className="io-pane-header">
              <div className="io-pane-label">
                <span>Input</span>
                <span className="io-sub-tag" title={`${stdinLines} lines`}>
                  stdin
                </span>
              </div>
              <div className="io-pane-actions">
                {sampleStdin && (
                  <button
                    className="text-chip-btn"
                    onClick={() => onChangeStdin(sampleStdin)}
                    title="Load sample input for this language"
                  >
                    <Sparkles size={10} />
                    <span>Sample</span>
                  </button>
                )}
                {stdin && (
                  <button
                    className="text-chip-btn"
                    onClick={() => onChangeStdin('')}
                    title="Clear input"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <textarea
              className="io-textarea"
              value={stdin}
              onChange={(e) => onChangeStdin(e.target.value)}
              placeholder="Enter program input (stdin) here...&#10;Tip: Press Ctrl+Enter anytime to run."
              spellCheck={false}
            />
          </section>

          <div
            className="io-divider vertical"
            onPointerDown={startResize}
            role="separator"
            aria-orientation="vertical"
          />

          <section className="io-pane io-stdout-pane">
            <div className="io-pane-header">
              <div className="io-pane-label">
                <span>Output</span>
                <span className="io-sub-tag">stdout</span>
              </div>
            </div>
            <div className="io-output-scroll">
              {!result && !isRunning && (
                <div className="io-empty-state">
                  <p>
                    Click <strong>Run</strong> or press <kbd>Ctrl</kbd>+<kbd>Enter</kbd> to execute.
                  </p>
                </div>
              )}
              {isRunning && (
                <div className="io-running-state">
                  <span className="pulse-dot" />
                  <span>Compiling &amp; executing {languageName}...</span>
                </div>
              )}
              {!isRunning && result && (
                <div className="io-output-blocks">
                  {result.compileWarnings && (
                    <pre className="io-pre stderr">{result.compileWarnings}</pre>
                  )}
                  {result.stdout && <pre className="io-pre stdout">{result.stdout}</pre>}
                  {result.stderr && (
                    <pre className={`io-pre stderr ${hasError ? 'is-error' : ''}`}>
                      {result.stderr}
                    </pre>
                  )}
                  {!result.stdout && !result.stderr && !result.compileWarnings && (
                    <div className="io-empty-output">
                      Program finished with exit code {result.exitCode} (no output printed).
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
});
