import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Bot,
  Check,
  Copy,
  Info,
  KeyRound,
  Send,
  Sparkles,
  Trash2,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import { Marked } from 'marked';
import type { AiAssistMode, AiChatMessage, AiSpottedIssue } from '../types';

interface AIAssistantPanelProps {
  open: boolean;
  filename: string;
  languageName: string;
  selectedCode: string;
  issues: AiSpottedIssue[];
  messages: AiChatMessage[];
  isLoading: boolean;
  hasRuntimeError: boolean;
  geminiConfiguredOnServer: boolean;
  gatewayConfiguredOnServer?: boolean;
  apiKey: string;
  onChangeApiKey: (key: string) => void;
  onRunAction: (mode: AiAssistMode, prompt?: string) => void;
  onClearChat: () => void;
  onJumpToLine: (line: number) => void;
  onApplyCode: (code: string) => void;
  onApplyStdin: (stdin: string) => void;
  onClose: () => void;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createSafeMarkdownParser() {
  const parser = new Marked({ gfm: true, breaks: true });
  parser.use({
    renderer: {
      html({ text }) {
        return escapeHtml(text);
      },
      link({ href, title, text }) {
        const safeHref =
          href && /^(https?:|mailto:|#)/i.test(href.trim()) ? escapeHtml(href) : '#';
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
        return `<a href="${safeHref}"${titleAttr} target="_blank" rel="noopener noreferrer">${text}</a>`;
      },
    },
  });
  return parser;
}

export const AIAssistantPanel: React.FC<AIAssistantPanelProps> = ({
  open,
  filename,
  languageName,
  selectedCode,
  issues,
  messages,
  isLoading,
  hasRuntimeError,
  geminiConfiguredOnServer,
  gatewayConfiguredOnServer = false,
  apiKey,
  onChangeApiKey,
  onRunAction,
  onClearChat,
  onJumpToLine,
  onApplyCode,
  onApplyStdin,
  onClose,
}) => {
  const [draft, setDraft] = useState('');
  const [showKeyConfig, setShowKeyConfig] = useState(false);
  const [keyDraft, setKeyDraft] = useState(apiKey);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const safeMd = useMemo(() => createSafeMarkdownParser(), []);

  useEffect(() => {
    setKeyDraft(apiKey);
  }, [apiKey]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isLoading]);

  if (!open) return null;

  const hasGemini = Boolean(apiKey.trim()) || geminiConfiguredOnServer;
  const hasCloudAi = hasGemini || gatewayConfiguredOnServer;
  const engineLabel = hasGemini
    ? 'Gemini Ready'
    : gatewayConfiguredOnServer
    ? 'AI Gateway'
    : 'Smart Local';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || isLoading) return;
    setDraft('');
    onRunAction('assist', trimmed);
  };

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <aside className="ai-drawer" aria-label="AI Code Assistant">
      <div className="ai-drawer-header">
        <div className="ai-header-left">
          <span className="ai-avatar-badge">
            <Bot size={15} />
          </span>
          <div>
            <div className="ai-title-row">
              <span className="ai-title">nexcode AI</span>
              <span className={`ai-engine-pill ${hasCloudAi ? 'cloud' : 'local'}`}>
                {engineLabel}
              </span>
            </div>
            <div className="ai-subtitle">
              {filename} • {languageName}
              {selectedCode.trim() ? ' • Selection active' : ''}
            </div>
          </div>
        </div>

        <div className="ai-header-actions">
          <button
            className={`icon-btn-sm ${showKeyConfig ? 'is-active' : ''}`}
            onClick={() => setShowKeyConfig((v) => !v)}
            title="Optional Gemini API Key Settings"
          >
            <KeyRound size={13} />
          </button>
          <button
            className="icon-btn-sm"
            onClick={onClearChat}
            title="Clear AI history"
            disabled={messages.length === 0 && issues.length === 0}
          >
            <Trash2 size={13} />
          </button>
          <button className="icon-btn-sm" onClick={onClose} title="Close AI Assistant">
            <X size={14} />
          </button>
        </div>
      </div>

      {showKeyConfig && (
        <div className="ai-key-popover">
          <div className="ai-key-help">
            <strong>Optional Cloud AI:</strong> Built-in error spotting &amp; explanations work
            offline. Add a Gemini API key for full generative refactoring.
          </div>
          <div className="ai-key-row">
            <input
              type="password"
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              placeholder="Paste Gemini API key (optional)..."
            />
            <button
              type="button"
              className="text-chip-btn"
              onClick={() => {
                onChangeApiKey(keyDraft.trim());
                setShowKeyConfig(false);
              }}
            >
              Save
            </button>
            {apiKey && (
              <button
                type="button"
                className="text-chip-btn"
                onClick={() => {
                  setKeyDraft('');
                  onChangeApiKey('');
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {/* One-Click AI Quick Actions */}
      <div className="ai-quick-actions">
        <button
          className="ai-action-pill"
          onClick={() => onRunAction('spot-errors')}
          disabled={isLoading}
          title="Scan code and compiler diagnostics for errors"
        >
          <AlertTriangle size={12} />
          <span>Spot Errors</span>
        </button>

        <button
          className="ai-action-pill"
          onClick={() => onRunAction('explain')}
          disabled={isLoading}
          title={selectedCode.trim() ? 'Explain selected code' : 'Explain full file'}
        >
          <BookOpen size={12} />
          <span>{selectedCode.trim() ? 'Explain Selection' : 'Explain Code'}</span>
        </button>

        <button
          className={`ai-action-pill ${hasRuntimeError ? 'is-urgent' : ''}`}
          onClick={() => onRunAction('fix-error')}
          disabled={isLoading}
          title="Diagnose errors and propose a fix"
        >
          <Wrench size={12} />
          <span>Fix Error</span>
        </button>

        <button
          className="ai-action-pill"
          onClick={() => onRunAction('assist', 'Suggest sample test input (stdin) for this code.')}
          disabled={isLoading}
          title="Generate sample stdin for testing"
        >
          <Sparkles size={12} />
          <span>Test Stdin</span>
        </button>
      </div>

      {/* Spotted Issues Interactive List */}
      {issues.length > 0 && (
        <div className="ai-issues-section">
          <div className="ai-issues-header">
            <span>Spotted Issues ({issues.length})</span>
          </div>
          <div className="ai-issues-list">
            {issues.map((issue) => (
              <div key={issue.id} className={`ai-issue-card sev-${issue.severity}`}>
                <div className="ai-issue-top">
                  <span className={`ai-sev-badge sev-${issue.severity}`}>
                    {issue.severity === 'error' ? (
                      <AlertCircle size={11} />
                    ) : issue.severity === 'warning' ? (
                      <AlertTriangle size={11} />
                    ) : (
                      <Info size={11} />
                    )}
                    <span>Ln {issue.line}</span>
                  </span>
                  <span className="ai-issue-title">{issue.title}</span>
                </div>
                <p className="ai-issue-desc">{issue.explanation}</p>
                <div className="ai-issue-actions">
                  <button
                    className="text-chip-btn"
                    onClick={() => onJumpToLine(issue.line)}
                  >
                    Jump to Ln {issue.line}
                  </button>
                  {issue.fixedCode && (
                    <button
                      className="text-chip-btn ai-fix-apply"
                      onClick={() => onApplyCode(issue.fixedCode!)}
                    >
                      <Wand2 size={10} />
                      <span>Apply Fix</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Chat & Explanations Feed */}
      <div ref={scrollRef} className="ai-chat-scroll">
        {messages.length === 0 ? (
          <div className="ai-empty-state">
            <div className="ai-empty-orb">
              <Sparkles size={20} />
            </div>
            <h4>AI Code Copilot</h4>
            <p>
              Spot compiler &amp; logic bugs, get clear step-by-step code explanations, or ask any
              question about <strong>{filename}</strong>.
            </p>
            <div className="ai-starter-chips">
              <button onClick={() => onRunAction('spot-errors')}>
                Find errors in {filename}
              </button>
              <button onClick={() => onRunAction('explain')}>
                Explain how this code works
              </button>
              <button
                onClick={() =>
                  onRunAction('assist', 'Suggest sample test input (stdin) for this code.')
                }
              >
                Generate sample test input
              </button>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const html =
              msg.role === 'assistant'
                ? (safeMd.parse(msg.content) as string)
                : '';
            return (
              <div key={msg.id} className={`ai-msg ai-msg-${msg.role}`}>
                <div className="ai-msg-meta">
                  <span>{msg.role === 'user' ? 'You' : 'nexcode AI'}</span>
                  <span className="ai-msg-time">{msg.timestamp}</span>
                </div>

                {msg.role === 'user' ? (
                  <div className="ai-user-bubble">{msg.content}</div>
                ) : (
                  <div className="ai-assistant-bubble">
                    <div
                      className="ai-markdown"
                      dangerouslySetInnerHTML={{ __html: html }}
                    />
                    {(msg.suggestedCode || msg.suggestedStdin) && (
                      <div className="ai-msg-actions">
                        {msg.suggestedCode && (
                          <>
                            <button
                              className="text-chip-btn ai-fix-apply"
                              onClick={() => onApplyCode(msg.suggestedCode!)}
                            >
                              <Wand2 size={11} />
                              <span>Apply Code to Editor</span>
                            </button>
                            <button
                              className="text-chip-btn"
                              onClick={() => handleCopy(msg.id, msg.suggestedCode!)}
                            >
                              {copiedId === msg.id ? <Check size={11} /> : <Copy size={11} />}
                              <span>{copiedId === msg.id ? 'Copied' : 'Copy Code'}</span>
                            </button>
                          </>
                        )}
                        {msg.suggestedStdin && (
                          <button
                            className="text-chip-btn ai-fix-apply"
                            onClick={() => onApplyStdin(msg.suggestedStdin!)}
                          >
                            <Sparkles size={11} />
                            <span>Load Sample Stdin</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}

        {isLoading && (
          <div className="ai-loading-pill">
            <span className="pulse-dot" />
            <span>Analyzing {filename}...</span>
          </div>
        )}
      </div>

      {/* Prompt Input */}
      <form className="ai-input-form" onSubmit={handleSubmit}>
        <textarea
          rows={2}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSubmit(e);
            }
          }}
          placeholder="Ask AI to spot bugs, explain logic, or fix an error..."
        />
        <button
          type="submit"
          className="ai-send-btn"
          disabled={!draft.trim() || isLoading}
          title="Send (Enter)"
        >
          <Send size={14} />
        </button>
      </form>
    </aside>
  );
};
