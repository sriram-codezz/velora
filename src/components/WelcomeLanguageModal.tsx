import React, { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Code2, Search, Sparkles, X } from 'lucide-react';
import { LANGUAGES, type LanguageConfig } from '../data/languages';
import type { RuntimeStatus } from '../types';

interface WelcomeLanguageModalProps {
  open: boolean;
  runtimes: Record<string, RuntimeStatus>;
  onChooseLanguage: (lang: LanguageConfig) => void;
  onDismiss: () => void;
}

const FEATURED_ORDER = [
  'c',
  'cpp',
  'python',
  'java',
  'javascript',
  'typescript',
  'html',
  'rust',
  'go',
  'sql',
];

export const WelcomeLanguageModal: React.FC<WelcomeLanguageModalProps> = ({
  open,
  runtimes,
  onChooseLanguage,
  onDismiss,
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? LANGUAGES.filter(
          (l) =>
            l.name.toLowerCase().includes(q) ||
            l.id.toLowerCase().includes(q) ||
            l.aliases.some((a) => a.toLowerCase().includes(q)) ||
            l.category.toLowerCase().includes(q)
        )
      : [...LANGUAGES].sort((a, b) => {
          const ia = FEATURED_ORDER.indexOf(a.id);
          const ib = FEATURED_ORDER.indexOf(b.id);
          if (ia !== -1 && ib !== -1) return ia - ib;
          if (ia !== -1) return -1;
          if (ib !== -1) return 1;
          return a.name.localeCompare(b.name);
        });
    return list;
  }, [query]);

  if (!open) return null;

  const cLang = LANGUAGES.find((l) => l.id === 'c') ?? LANGUAGES[0];

  return (
    <div className="modal-backdrop" onClick={onDismiss}>
      <div
        className="modal-card welcome-lang-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Choose your starting language"
      >
        <div className="modal-header">
          <div className="modal-title-group">
            <img
              src="/brand/velora-icon.png"
              alt="Velora"
              width={32}
              height={32}
              className="velora-logo-img"
            />
            <div>
              <h3>Welcome to Velora — Pick Your Language</h3>
              <p>
                Your workspace starts ready in C, or choose any of {LANGUAGES.length} languages to
                begin offline.
              </p>
            </div>
          </div>
          <button className="icon-btn-sm" onClick={onDismiss} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div className="lang-modal-controls">
          <div className="search-input-wrap">
            <Search size={14} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search C, Python, Java, Rust, HTML, SQL..."
              autoFocus
            />
          </div>
        </div>

        <div className="welcome-lang-grid">
          {filtered.map((lang) => {
            const isReady = lang.previewInBrowser || Boolean(runtimes[lang.id]?.available);
            const isDefaultC = lang.id === 'c';
            return (
              <button
                key={lang.id}
                className={`welcome-lang-card ${isDefaultC ? 'is-featured' : ''}`}
                onClick={() => onChooseLanguage(lang)}
              >
                <div className="lang-card-top">
                  <span
                    className="lang-badge"
                    style={{
                      background: `${lang.color}18`,
                      color: lang.color,
                    }}
                  >
                    {lang.shortLabel}
                  </span>
                  {isDefaultC ? (
                    <span className="welcome-default-tag">
                      <Sparkles size={10} />
                      <span>Default</span>
                    </span>
                  ) : isReady ? (
                    <span className="rt-dot ready">
                      <CheckCircle2 size={11} />
                    </span>
                  ) : null}
                </div>
                <div className="lang-card-name">{lang.name}</div>
                <div className="lang-card-foot">
                  <span>{lang.defaultFilename}</span>
                  <span>{lang.category}</span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="welcome-footer">
          <span className="welcome-footer-hint">
            <Code2 size={13} />
            <span>You can add or switch languages anytime from the Workspace menu or ⌘K.</span>
          </span>
          <button
            className="primary-run-cta"
            onClick={() => onChooseLanguage(cLang)}
          >
            <span>Start with C (main.c)</span>
            <ArrowRight size={13} />
          </button>
        </div>
      </div>
    </div>
  );
};
