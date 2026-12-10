import React from 'react';
import { Check, MousePointer2, Palette, Sparkles, X } from 'lucide-react';
import { STUDIO_THEMES, ThemeId } from '../themes/themes';

interface ThemeModalProps {
  open: boolean;
  activeThemeId: ThemeId;
  onSelectTheme: (id: ThemeId) => void;
  onClose: () => void;
}

export const ThemeModal: React.FC<ThemeModalProps> = ({
  open,
  activeThemeId,
  onSelectTheme,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card theme-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <Palette size={17} />
            <div>
              <h3>Workspace Themes</h3>
              <p>Classic studio palettes &amp; 5 animated aesthetic themes with bespoke cursor styles</p>
            </div>
          </div>
          <button className="icon-btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div className="theme-grid">
          {STUDIO_THEMES.map((theme) => {
            const active = theme.id === activeThemeId;
            return (
              <button
                key={theme.id}
                className={`theme-option-card ${active ? 'active' : ''} ${theme.animated ? 'is-animated-theme' : ''}`}
                data-preview-theme={theme.id}
                onClick={() => onSelectTheme(theme.id)}
              >
                <div className="theme-preview-box">
                  <div
                    className="theme-preview-sidebar"
                    style={{ background: theme.previewSwatches[0] }}
                  />
                  <div
                    className="theme-preview-canvas"
                    style={{ background: theme.previewSwatches[1] }}
                  >
                    <span
                      className="theme-preview-pill"
                      style={{ background: theme.previewSwatches[2] }}
                    />
                    <span className="theme-preview-line" />
                    <span className="theme-preview-line short" />
                  </div>
                  {theme.animated && (
                    <span className="theme-animated-badge">
                      <Sparkles size={9} />
                      <span>Animated</span>
                    </span>
                  )}
                </div>

                <div className="theme-option-meta">
                  <div className="theme-option-title">
                    <span>{theme.name}</span>
                    {active && (
                      <span className="theme-check">
                        <Check size={12} />
                      </span>
                    )}
                  </div>
                  <span className="theme-option-sub">{theme.subtitle}</span>
                  <div className="theme-cursor-pill">
                    <MousePointer2 size={10} />
                    <span>{theme.cursorTheme.name}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
