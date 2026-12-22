import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Command,
  FileCode2,
  Globe,
  LayoutPanelLeft,
  Maximize2,
  Palette,
  Play,
  Search,
  Settings,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { STUDIO_THEMES, type ThemeId } from '../themes/themes';
import { LANGUAGES, type LanguageConfig } from '../data/languages';
import type { AiAssistMode, WorkspaceFile, WorkspaceMode } from '../types';

interface CommandPaletteProps {
  open: boolean;
  files: WorkspaceFile[];
  onClose: () => void;
  onSelectFile: (id: string) => void;
  onSelectTheme: (id: ThemeId) => void;
  onSelectLanguage: (lang: LanguageConfig) => void;
  onSetMode: (mode: WorkspaceMode) => void;
  onRun: () => void;
  onAiAction?: (mode: AiAssistMode) => void;
  onOpenSettings?: () => void;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint: string;
  icon: React.ReactNode;
  action: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  files,
  onClose,
  onSelectFile,
  onSelectTheme,
  onSelectLanguage,
  onSetMode,
  onRun,
  onAiAction,
  onOpenSettings,
}) => {
  const [query, setQuery] = useState('');

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [
      {
        id: 'act-run',
        group: 'Actions',
        label: 'Run Current Program',
        hint: 'Ctrl+Enter',
        icon: <Play size={14} />,
        action: onRun,
      },
      ...(onOpenSettings
        ? [
            {
              id: 'act-settings',
              group: 'Actions',
              label: 'Open Velora Settings',
              hint: 'Preferences',
              icon: <Settings size={14} />,
              action: onOpenSettings,
            },
          ]
        : []),
      ...(onAiAction
        ? [
            {
              id: 'ai-spot',
              group: 'Offline AI Copilot',
              label: 'AI: Spot Errors in Current File',
              hint: 'Ctrl+Shift+A',
              icon: <Sparkles size={14} />,
              action: () => onAiAction('spot-errors'),
            },
            {
              id: 'ai-explain',
              group: 'Offline AI Copilot',
              label: 'AI: Explain Current Code',
              hint: 'Offline Copilot',
              icon: <BookOpen size={14} />,
              action: () => onAiAction('explain'),
            },
            {
              id: 'ai-fix',
              group: 'Offline AI Copilot',
              label: 'AI: Fix Last Error',
              hint: 'Offline Copilot',
              icon: <Wrench size={14} />,
              action: () => onAiAction('fix-error'),
            },
          ]
        : []),
      {
        id: 'mode-io',
        group: 'Workspace Layout',
        label: 'Code + Side-by-Side I/O',
        hint: 'Layout',
        icon: <LayoutPanelLeft size={14} />,
        action: () => onSetMode('split-io'),
      },
      {
        id: 'mode-browser',
        group: 'Workspace Layout',
        label: 'Code + Built-in HTML Browser',
        hint: 'Ctrl+Shift+B',
        icon: <Globe size={14} />,
        action: () => onSetMode('browser'),
      },
      {
        id: 'mode-tri',
        group: 'Workspace Layout',
        label: '3-Way Studio (Code + I/O + Browser)',
        hint: 'Layout',
        icon: <Command size={14} />,
        action: () => onSetMode('tri-pane'),
      },
      {
        id: 'mode-focus',
        group: 'Workspace Layout',
        label: 'Focus Mode (Coding & I/O Only)',
        hint: 'Esc to exit',
        icon: <Maximize2 size={14} />,
        action: () => onSetMode('editor-only'),
      },
    ];

    for (const f of files) {
      list.push({
        id: `file-${f.id}`,
        group: 'Files',
        label: f.name,
        hint: f.languageId.toUpperCase(),
        icon: <FileCode2 size={14} />,
        action: () => onSelectFile(f.id),
      });
    }

    for (const t of STUDIO_THEMES) {
      list.push({
        id: `theme-${t.id}`,
        group: 'Themes',
        label: `Theme: ${t.name}`,
        hint: t.referenceNote,
        icon: <Palette size={14} />,
        action: () => onSelectTheme(t.id),
      });
    }

    for (const l of LANGUAGES) {
      list.push({
        id: `lang-${l.id}`,
        group: 'New Language Template',
        label: `New ${l.name} (${l.defaultFilename})`,
        hint: l.category,
        icon: <FileCode2 size={14} />,
        action: () => onSelectLanguage(l),
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return list.slice(0, 18);
    return list.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        item.hint.toLowerCase().includes(q)
    );
  }, [
    files,
    query,
    onRun,
    onOpenSettings,
    onAiAction,
    onSelectFile,
    onSelectLanguage,
    onSelectTheme,
    onSetMode,
  ]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card palette-modal" onClick={(e) => e.stopPropagation()}>
        <div className="palette-input-row">
          <Search size={15} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a file, language, theme, or command..."
            autoFocus
          />
          <kbd className="kbd-esc" onClick={onClose}>
            ESC
          </kbd>
        </div>

        <div className="palette-list">
          {items.length === 0 ? (
            <div className="palette-empty">No matching commands found.</div>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                className="palette-item"
                onClick={() => {
                  item.action();
                  onClose();
                  setQuery('');
                }}
              >
                <div className="palette-item-left">
                  <span className="palette-icon">{item.icon}</span>
                  <span className="palette-label">{item.label}</span>
                </div>
                <span className="palette-hint">{item.hint}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
