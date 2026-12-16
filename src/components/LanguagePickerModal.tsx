import React, { useMemo, useState } from 'react';
import { Check, Code2, Search, X } from 'lucide-react';
import { LANGUAGES, type LanguageCategory, type LanguageConfig } from '../data/languages';
import type { RuntimeStatus } from '../types';

interface LanguagePickerModalProps {
  open: boolean;
  activeLanguageId: string;
  runtimes: Record<string, RuntimeStatus>;
  onSelectLanguage: (lang: LanguageConfig, createNewFile: boolean) => void;
  onClose: () => void;
}

const CATEGORIES: Array<LanguageCategory | 'All'> = [
  'All',
  'Systems',
  'Web & Browser',
  'Scripting',
  'JVM & Mobile',
  'Data & Markup',
];

export const LanguagePickerModal: React.FC<LanguagePickerModalProps> = ({
  open,
  activeLanguageId,
  runtimes,
  onSelectLanguage,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<LanguageCategory | 'All'>('All');
  const [createNewTab, setCreateNewTab] = useState(true);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return LANGUAGES.filter((lang) => {
      if (category !== 'All' && lang.category !== category) return false;
      if (!q) return true;
      return (
        lang.name.toLowerCase().includes(q) ||
        lang.id.toLowerCase().includes(q) ||
        lang.extension.toLowerCase().includes(q) ||
        lang.aliases.some((a) => a.includes(q))
      );
    });
  }, [query, category]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card lang-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <Code2 size={17} />
            <div>
              <h3>All Programming Languages ({LANGUAGES.length})</h3>
              <p>Offline CodeMirror 6 highlighting, smart prediction, and runtime execution</p>
            </div>
          </div>
          <button className="icon-btn-sm" onClick={onClose} aria-label="Close">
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
              placeholder="Search Python, C++, Rust, TypeScript, HTML, SQL..."
              autoFocus
            />
          </div>

          <label className="checkbox-pill">
            <input
              type="checkbox"
              checked={createNewTab}
              onChange={(e) => setCreateNewTab(e.target.checked)}
            />
            <span>Open with starter template</span>
          </label>
        </div>

        <div className="category-pills">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              className={`cat-pill ${category === cat ? 'active' : ''}`}
              onClick={() => setCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="lang-grid">
          {filtered.map((lang) => {
            const rt = runtimes[lang.id];
            const isSelected = lang.id === activeLanguageId;
            return (
              <button
                key={lang.id}
                className={`lang-card ${isSelected ? 'active' : ''}`}
                onClick={() => {
                  onSelectLanguage(lang, createNewTab);
                  onClose();
                }}
              >
                <div className="lang-card-top">
                  <span
                    className="lang-badge"
                    style={{ background: `${lang.color}1a`, color: lang.color }}
                  >
                    {lang.shortLabel}
                  </span>
                  {isSelected && <Check size={14} />}
                </div>
                <div className="lang-card-name">{lang.name}</div>
                <div className="lang-card-foot">
                  <span className="lang-ext">.{lang.extension}</span>
                  <span
                    className={`rt-dot ${
                      lang.previewInBrowser || rt?.available ? 'ready' : 'syntax-only'
                    }`}
                  >
                    {lang.previewInBrowser
                      ? 'Live Browser'
                      : rt?.available
                      ? 'Runnable'
                      : 'Editor + Predict'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
