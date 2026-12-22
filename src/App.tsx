import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Plus,
  Search,
  Sparkles,
  Palette,
  Globe,
  Columns,
  LayoutGrid,
  Maximize2,
  Minimize2,
  FolderOpen,
  Trash2,
  Eraser,
  Download,
  FileCode2,
  Terminal,
  Cpu,
  CheckCircle2,
  AlertTriangle,
  WrapText,
  Minus,
  Edit3,
  Bot,
  MousePointerClick,
  X,
} from 'lucide-react';
import { DEFAULT_FILES } from './data/defaultWorkspace';
import {
  detectLanguageFromFilename,
  getBasicSkeleton,
  getLanguageById,
  LANGUAGES,
  LanguageConfig,
} from './data/languages';
import { getThemeById, STUDIO_THEMES, ThemeId } from './themes/themes';
import {
  AiAssistMode,
  AiChatMessage,
  AiSpottedIssue,
  ExecutionResult,
  IOLayoutMode,
  RuntimeStatus,
  TerminalSegment,
  WorkspaceFile,
  WorkspaceMode,
} from './types';
import { IOPanel } from './components/IOPanel';
import { BuiltInBrowser } from './components/BuiltInBrowser';
import { StudioLogo } from './components/StudioLogo';
import { StartupSplash } from './components/StartupSplash';
import { SocialLinksBar } from './components/SocialLinksBar';
import { MouseCursorOverlay } from './components/MouseCursorOverlay';

const CodeEditorPane = lazy(() =>
  import('./components/CodeEditorPane').then((m) => ({ default: m.CodeEditorPane }))
);

const AIAssistantPanel = lazy(() =>
  import('./components/AIAssistantPanel').then((m) => ({ default: m.AIAssistantPanel }))
);

const ThemeModal = lazy(() =>
  import('./components/ThemeModal').then((m) => ({ default: m.ThemeModal }))
);
const LanguagePickerModal = lazy(() =>
  import('./components/LanguagePickerModal').then((m) => ({ default: m.LanguagePickerModal }))
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const WelcomeLanguageModal = lazy(() =>
  import('./components/WelcomeLanguageModal').then((m) => ({
    default: m.WelcomeLanguageModal,
  }))
);

const STORAGE_FILES_KEY = 'velora.files.v1';
const STORAGE_ACTIVE_KEY = 'velora.activeFileId.v1';
const STORAGE_THEME_KEY = 'velora.themeId.v1';
const STORAGE_STDIN_KEY = 'velora.stdin.v1';
const STORAGE_ONBOARDED_KEY = 'velora.onboarded.v1';
const STORAGE_AI_KEY = 'velora.ai.apiKey.v1';
const STORAGE_FX_KEY = 'velora.fx.enabled.v1';

function loadSavedFiles(): WorkspaceFile[] {
  try {
    const raw = localStorage.getItem(STORAGE_FILES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_FILES;
}

export function App() {
  const [files, setFiles] = useState<WorkspaceFile[]>(loadSavedFiles);
  const [activeFileId, setActiveFileId] = useState<string>(() => {
    const saved = localStorage.getItem(STORAGE_ACTIVE_KEY);
    return saved || DEFAULT_FILES[0].id;
  });
  const [openTabIds, setOpenTabIds] = useState<string[]>(() =>
    loadSavedFiles().map((f) => f.id)
  );
  const [themeId, setThemeId] = useState<ThemeId>(() => {
    const saved = localStorage.getItem(STORAGE_THEME_KEY) as ThemeId | null;
    return saved && STUDIO_THEMES.some((t) => t.id === saved) ? saved : 'midnight';
  });

  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 768px)').matches : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => {
      setIsMobileViewport(e.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const [mode, setMode] = useState<WorkspaceMode>('split-io');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);
  const [splitPercent, setSplitPercent] = useState(52);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  const [stdinMap, setStdinMap] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_STDIN_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const [ioMode, setIoMode] = useState<IOLayoutMode>('interactive');
  const [terminalSegments, setTerminalSegments] = useState<TerminalSegment[]>([]);
  const [executionResult, setExecutionResult] = useState<ExecutionResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [runtimes, setRuntimes] = useState<Record<string, RuntimeStatus>>({});
  const [browserRefreshToken, setBrowserRefreshToken] = useState(0);

  const activeSessionIdRef = useRef<string | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  const [predictionEnabled, setPredictionEnabled] = useState(true);
  const [fontSize, setFontSize] = useState<number>(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches ? 13 : 14
  );
  const [wordWrap, setWordWrap] = useState(false);
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [diagnosticsCount, setDiagnosticsCount] = useState(0);
  const [jumpToLineRequest, setJumpToLineRequest] = useState<{
    line: number;
    token: number;
  } | null>(null);

  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [langModalOpen, setLangModalOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [welcomeModalOpen, setWelcomeModalOpen] = useState(false);
  const [splashOpen, setSplashOpen] = useState(true);
  const handleFinishSplash = useCallback(() => {
    setSplashOpen(false);
    try {
      if (!localStorage.getItem(STORAGE_ONBOARDED_KEY)) {
        setWelcomeModalOpen(true);
      }
    } catch {
      setWelcomeModalOpen(true);
    }
  }, []);

  const [aiOpen, setAiOpen] = useState(false);
  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);
  const [aiIssues, setAiIssues] = useState<AiSpottedIssue[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [selectedCode, setSelectedCode] = useState('');
  const [geminiConfiguredOnServer, setGeminiConfiguredOnServer] = useState(false);
  const [gatewayConfiguredOnServer, setGatewayConfiguredOnServer] = useState(false);
  const [aiApiKey, setAiApiKey] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_AI_KEY) || '';
    } catch {
      return '';
    }
  });
  const [fxEnabled, setFxEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_FX_KEY) !== 'false';
    } catch {
      return true;
    }
  });

  const [creatingFile, setCreatingFile] = useState(false);
  const [newFilename, setNewFilename] = useState('');
  const [renamingFileId, setRenamingFileId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const workspaceRef = useRef<HTMLDivElement | null>(null);

  const activeFile = useMemo(
    () => files.find((f) => f.id === activeFileId) ?? files[0],
    [files, activeFileId]
  );

  const activeLanguage = useMemo(
    () => getLanguageById(activeFile.languageId),
    [activeFile.languageId]
  );

  const activeTheme = useMemo(() => getThemeById(themeId), [themeId]);

  const currentStdin = stdinMap[activeFile.id] ?? activeLanguage.defaultStdin;

  // Apply CSS variables to :root cleanly on theme change
  useEffect(() => {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(activeTheme.vars)) {
      root.style.setProperty(k, v);
    }
    localStorage.setItem(STORAGE_THEME_KEY, themeId);
  }, [activeTheme, themeId]);

  // Debounced persistence of workspace files & active file (never blocks typing)
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_FILES_KEY, JSON.stringify(files));
        localStorage.setItem(STORAGE_ACTIVE_KEY, activeFile.id);
        localStorage.setItem(STORAGE_STDIN_KEY, JSON.stringify(stdinMap));
      } catch {
        // ignore quota errors
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [files, activeFile.id, stdinMap]);

  // Fetch local compiler/runtime capabilities & AI status
  useEffect(() => {
    fetch('/api/runtimes')
      .then((r) => r.json())
      .then((data) => {
        if (data?.runtimes) setRuntimes(data.runtimes);
      })
      .catch(() => {});

    fetch('/api/ai/status')
      .then((r) => r.json())
      .then((data) => {
        if (typeof data?.geminiConfigured === 'boolean') {
          setGeminiConfiguredOnServer(data.geminiConfigured);
        }
        if (typeof data?.vercelAiGatewayConfigured === 'boolean') {
          setGatewayConfiguredOnServer(data.vercelAiGatewayConfigured);
        }
      })
      .catch(() => {});

    // Pre-warm cloud sandbox during startup splash so first Run is instant
    fetch('/api/warmup', { method: 'POST' }).catch(() => {});
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_FX_KEY, String(fxEnabled));
    } catch {
      // ignore storage errors
    }
  }, [fxEnabled]);

  const handleChangeAiApiKey = useCallback((nextKey: string) => {
    setAiApiKey(nextKey);
    try {
      if (nextKey) localStorage.setItem(STORAGE_AI_KEY, nextKey);
      else localStorage.removeItem(STORAGE_AI_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleSelectFile = useCallback((id: string) => {
    setActiveFileId(id);
    setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setSidebarOpen(false);
  }, []);

  const handleUpdateContent = useCallback(
    (newContent: string) => {
      setFiles((prev) =>
        prev.map((f) =>
          f.id === activeFile.id
            ? { ...f, content: newContent, updatedAt: Date.now() }
            : f
        )
      );
    },
    [activeFile.id]
  );

  const appendSegment = useCallback((kind: TerminalSegment['kind'], text: string) => {
    if (!text) return;
    setTerminalSegments((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind,
        text,
      },
    ]);
  }, []);

  const closeActiveStream = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    if (activeSessionIdRef.current) {
      const sid = activeSessionIdRef.current;
      activeSessionIdRef.current = null;
      fetch(`/api/sessions/${sid}/stop`, { method: 'POST' }).catch(() => {});
    }
  }, []);

  useEffect(() => () => closeActiveStream(), [closeActiveStream]);

  const handleStartFreshWorkspace = useCallback(
    (lang: LanguageConfig) => {
      closeActiveStream();
      const freshFile: WorkspaceFile = {
        id: `file-${lang.id}-${Date.now()}`,
        name: lang.defaultFilename,
        languageId: lang.id,
        content: lang.starterCode,
        updatedAt: Date.now(),
      };
      setFiles([freshFile]);
      setOpenTabIds([freshFile.id]);
      setActiveFileId(freshFile.id);
      setExecutionResult(null);
      setTerminalSegments([]);
      setAiIssues([]);
      setMode(lang.previewInBrowser ? 'browser' : 'split-io');
      setWelcomeModalOpen(false);
      try {
        localStorage.setItem(STORAGE_ONBOARDED_KEY, '1');
      } catch {
        // ignore storage errors
      }
    },
    [closeActiveStream]
  );

  const handleDismissWelcome = useCallback(() => {
    setWelcomeModalOpen(false);
    try {
      localStorage.setItem(STORAGE_ONBOARDED_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleSendInteractiveInput = useCallback(
    async (data: string) => {
      appendSegment('input', data);
      const sid = activeSessionIdRef.current;
      if (!sid) return;
      await fetch(`/api/sessions/${sid}/input`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data }),
      }).catch(() => {});
    },
    [appendSegment]
  );

  const handleStopExecution = useCallback(() => {
    const sid = activeSessionIdRef.current;
    if (sid) {
      fetch(`/api/sessions/${sid}/stop`, { method: 'POST' }).catch(() => {});
    }
  }, []);

  const handleRun = useCallback(async () => {
    if (activeLanguage.previewInBrowser) {
      if (mode === 'split-io' || mode === 'editor-only') {
        setMode('browser');
      }
      setBrowserRefreshToken((n) => n + 1);
      return;
    }

    if (mode === 'browser') {
      setMode('split-io');
    }

    closeActiveStream();
    setExecutionResult(null);

    if (ioMode === 'split') {
      setIsRunning(true);
      try {
        const resp = await fetch('/api/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            language: activeFile.languageId,
            code: activeFile.content,
            stdin: currentStdin,
          }),
        });
        if (!resp.ok) {
          const text = await resp.text().catch(() => '');
          throw new Error(text || `Runner returned HTTP ${resp.status}`);
        }
        const data: ExecutionResult = await resp.json();
        setExecutionResult(data);
      } catch (err) {
        setExecutionResult({
          stdout: '',
          stderr:
            err instanceof Error
              ? `Runner connection error: ${err.message}`
              : 'Runner connection failed.',
          exitCode: 1,
          durationMs: 0,
        });
      } finally {
        setIsRunning(false);
      }
      return;
    }

    // Programiz-style interactive PTY terminal execution (or instant cloud fast-path)
    setTerminalSegments([]);
    setIsRunning(true);
    try {
      const resp = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language: activeFile.languageId,
          code: activeFile.content,
          stdin: currentStdin,
        }),
      });
      if (!resp.ok) {
        const errPayload = await resp.json().catch(() => null);
        throw new Error(errPayload?.error || `Runner returned HTTP ${resp.status}`);
      }
      const payload = await resp.json();

      if (payload.immediate) {
        const imm: ExecutionResult = payload.immediate;
        if (imm.compileWarnings) appendSegment('status', `${imm.compileWarnings}\n`);
        if (imm.stdout) appendSegment('output', imm.stdout);
        if (imm.stderr) appendSegment('error', imm.stderr);
        const banner =
          imm.exitCode === 0
            ? '\n=== Code Execution Successful ===\n'
            : `\n=== Code Exited With Error (code ${imm.exitCode}) ===\n`;
        appendSegment('status', banner);
        setExecutionResult(imm);
        setIsRunning(false);
        return;
      }

      if (!payload.sessionId) {
        throw new Error('Execution session did not return a session ID.');
      }

      const sid: string = payload.sessionId;
      activeSessionIdRef.current = sid;
      const es = new EventSource(`/api/sessions/${sid}/stream`);
      eventSourceRef.current = es;
      let finished = false;
      let capturedStreamText = '';

      es.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'data') {
            appendSegment('output', msg.text);
            if (capturedStreamText.length < 32_768) {
              capturedStreamText += msg.text;
            }
          } else if (msg.type === 'exit') {
            finished = true;
            const exitCode = Number(msg.exitCode ?? 0);
            const banner = msg.stopped
              ? '\n=== Execution Stopped ===\n'
              : msg.timedOut
              ? '\n=== Execution Timed Out ===\n'
              : exitCode === 0
              ? '\n=== Code Execution Successful ===\n'
              : `\n=== Code Exited With Error (code ${exitCode}) ===\n`;
            appendSegment('status', banner);
            setExecutionResult({
              stdout: exitCode === 0 ? capturedStreamText : '',
              stderr: exitCode !== 0 ? capturedStreamText : '',
              exitCode,
              durationMs: Number(msg.durationMs ?? 0),
              timedOut: Boolean(msg.timedOut),
              errorLines: msg.errorLines || [],
            });
            setIsRunning(false);
            activeSessionIdRef.current = null;
            es.close();
            eventSourceRef.current = null;
          }
        } catch {
          // ignore malformed SSE packet
        }
      };

      es.onerror = () => {
        if (!finished && activeSessionIdRef.current === sid) {
          appendSegment('error', '\nStream interrupted — please click Run again.\n');
          setExecutionResult({
            stdout: '',
            stderr: capturedStreamText || 'Stream disconnected before program exited.',
            exitCode: 1,
            durationMs: 0,
          });
          activeSessionIdRef.current = null;
          setIsRunning(false);
        }
        es.close();
      };
    } catch (err) {
      const msg =
        err instanceof Error
          ? `Runner connection error: ${err.message}`
          : 'Runner connection failed.';
      appendSegment('error', `${msg}\n`);
      setExecutionResult({
        stdout: '',
        stderr: msg,
        exitCode: 1,
        durationMs: 0,
      });
      setIsRunning(false);
    }
  }, [
    activeFile,
    activeLanguage.previewInBrowser,
    appendSegment,
    closeActiveStream,
    currentStdin,
    ioMode,
    mode,
  ]);

  // Clear AI spotted issues when switching active file
  useEffect(() => {
    setAiIssues([]);
  }, [activeFile.id]);

  const handleRunAiAction = useCallback(
    async (actionMode: AiAssistMode, customPrompt?: string) => {
      setAiOpen(true);
      const defaultPrompt =
        actionMode === 'spot-errors'
          ? `Spot errors in ${activeFile.name}`
          : actionMode === 'explain'
          ? selectedCode.trim()
            ? `Explain selected code in ${activeFile.name}`
            : `Explain ${activeFile.name}`
          : actionMode === 'fix-error'
          ? `Diagnose and fix error in ${activeFile.name}`
          : customPrompt || `Assist with ${activeFile.name}`;

      const userText = (customPrompt || defaultPrompt).trim();
      const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      setAiMessages((prev) => [
        ...prev,
        {
          id: `u-${Date.now()}`,
          role: 'user',
          content: userText,
          mode: actionMode,
          timestamp,
        },
      ]);
      setAiLoading(true);

      const fallbackInteractiveStderr =
        !executionResult?.stderr && executionResult && executionResult.exitCode !== 0
          ? terminalSegments
              .filter((s) => s.kind === 'output' || s.kind === 'error')
              .map((s) => s.text)
              .join('')
          : '';

      try {
        const resp = await fetch('/api/ai/assist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: actionMode,
            prompt: userText,
            language: activeFile.languageId,
            code: activeFile.content,
            selectedCode,
            lastStderr: executionResult?.stderr || fallbackInteractiveStderr,
            filename: activeFile.name,
            history: aiMessages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
            apiKey: aiApiKey,
          }),
        });
        const data = await resp.json();
        const spotted: AiSpottedIssue[] = Array.isArray(data?.issues) ? data.issues : [];
        setAiIssues(spotted);

        setAiMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: data?.replyMarkdown || 'Analysis complete.',
            mode: actionMode,
            issues: spotted,
            suggestedCode: data?.suggestedCode,
            suggestedStdin: data?.suggestedStdin,
            provider: data?.provider,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
      } catch (err) {
        setAiMessages((prev) => [
          ...prev,
          {
            id: `a-err-${Date.now()}`,
            role: 'assistant',
            content:
              err instanceof Error
                ? `Could not reach AI runner endpoint: ${err.message}`
                : 'AI request failed.',
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
      } finally {
        setAiLoading(false);
      }
    },
    [activeFile, aiApiKey, aiMessages, executionResult, selectedCode, terminalSegments]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        if (mode !== 'editor-only') {
          setAiOpen((v) => !v);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b' && !e.shiftKey) {
        e.preventDefault();
        if (mode !== 'editor-only') {
          setSidebarOpen((v) => !v);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setMode((m) => (m === 'browser' ? 'split-io' : 'browser'));
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleRun();
      } else if (e.key === 'Escape') {
        if (sidebarOpen) {
          setSidebarOpen(false);
        } else if (
          mode === 'editor-only' &&
          !paletteOpen &&
          !themeModalOpen &&
          !langModalOpen &&
          !welcomeModalOpen
        ) {
          setMode('split-io');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRun, langModalOpen, mode, paletteOpen, sidebarOpen, themeModalOpen, welcomeModalOpen]);

  const handleCreateFile = (name: string, langOverride?: LanguageConfig) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const detected = langOverride ?? detectLanguageFromFilename(trimmed);
    const uniqueName = files.some((f) => f.name === trimmed)
      ? `${trimmed.replace(/(\.[^.]+)?$/, '')}_${files.length + 1}${
          trimmed.includes('.') ? '.' + trimmed.split('.').pop() : '.' + detected.extension
        }`
      : trimmed;

    const newFile: WorkspaceFile = {
      id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: uniqueName,
      languageId: detected.id,
      content: detected.starterCode,
      updatedAt: Date.now(),
    };

    setFiles((prev) => [...prev, newFile]);
    setOpenTabIds((prev) => [...prev, newFile.id]);
    setActiveFileId(newFile.id);
    if (detected.previewInBrowser) {
      setMode((m) => (m === 'split-io' ? 'browser' : m));
    }
    setCreatingFile(false);
    setNewFilename('');
  };

  const handleSelectLanguage = (lang: LanguageConfig, createNewFile: boolean) => {
    if (createNewFile) {
      handleCreateFile(lang.defaultFilename, lang);
    } else {
      setFiles((prev) =>
        prev.map((f) =>
          f.id === activeFile.id ? { ...f, languageId: lang.id } : f
        )
      );
      if (lang.previewInBrowser && mode === 'editor-only') {
        setMode('browser');
      }
    }
  };

  const handleDeleteFile = (id: string) => {
    if (files.length <= 1) return;
    const remaining = files.filter((f) => f.id !== id);
    setFiles(remaining);
    setOpenTabIds((prev) => prev.filter((tid) => tid !== id));
    if (activeFileId === id) {
      setActiveFileId(remaining[0].id);
    }
  };

  const handleCloseTab = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (openTabIds.length <= 1) return;
    const nextTabs = openTabIds.filter((tid) => tid !== id);
    setOpenTabIds(nextTabs);
    if (activeFileId === id) {
      setActiveFileId(nextTabs[nextTabs.length - 1]);
    }
  };

  const handleRenameSubmit = (id: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      const detected = detectLanguageFromFilename(trimmed);
      setFiles((prev) =>
        prev.map((f) =>
          f.id === id ? { ...f, name: trimmed, languageId: detected.id } : f
        )
      );
    }
    setRenamingFileId(null);
    setRenameDraft('');
  };

  const handleDownloadActive = () => {
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleClearWorkspace = () => {
    const skeleton = getBasicSkeleton(activeFile.languageId, activeFile.name);
    handleUpdateContent(skeleton.code);
    setExecutionResult(null);
    setAiIssues([]);
    setJumpToLineRequest({ line: skeleton.cursorLine, token: Date.now() });
  };

  const startWorkspaceResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = workspaceRef.current;
    if (!el) return;
    setIsDraggingSplit(true);
    const rect = el.getBoundingClientRect();
    const vertical = isMobileViewport;
    let rafId = 0;
    let nextPct = splitPercent;

    const onMove = (ev: PointerEvent) => {
      const pct = vertical
        ? ((ev.clientY - rect.top) / rect.height) * 100
        : ((ev.clientX - rect.left) / rect.width) * 100;
      nextPct = Math.min(76, Math.max(24, pct));
      if (!rafId) {
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          setSplitPercent(nextPct);
        });
      }
    };

    const onUp = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      setSplitPercent(nextPct);
      setIsDraggingSplit(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const cycleTheme = () => {
    const idx = STUDIO_THEMES.findIndex((t) => t.id === themeId);
    const next = STUDIO_THEMES[(idx + 1) % STUDIO_THEMES.length];
    setThemeId(next.id);
  };

  const handleCursorChange = useCallback((line: number, col: number) => {
    setCursorPos({ line, col });
  }, []);

  const handleClearOutput = useCallback(() => {
    setExecutionResult(null);
    setTerminalSegments([]);
  }, []);

  const handleChangeStdin = useCallback(
    (val: string) => {
      setStdinMap((prev) => ({ ...prev, [activeFile.id]: val }));
    },
    [activeFile.id]
  );

  const handleJumpToLine = useCallback((line: number) => {
    setJumpToLineRequest({ line, token: Date.now() });
  }, []);

  const isFocusMode = mode === 'editor-only';
  const runtimeInfo = runtimes[activeFile.languageId];
  const hasRuntimeError = Boolean(
    executionResult && (executionResult.exitCode !== 0 || executionResult.stderr)
  );

  useEffect(() => {
    if (isFocusMode) {
      setSidebarOpen(false);
      setAiOpen(false);
    }
  }, [isFocusMode]);

  return (
    <div
      className={`studio-outer-frame ${activeTheme.animated ? 'is-animated-theme' : ''} ${isFocusMode ? 'is-focus-mode' : ''}`}
      data-theme={themeId}
    >
      <div className="theme-ambient-layer" aria-hidden="true" />
      <div className="studio-window">
        {/* Workspace Popup (replaces docked left sidebar) */}
        {!isFocusMode && sidebarOpen && (
          <div
            className="workspace-popup-backdrop"
            onClick={() => setSidebarOpen(false)}
          >
            <aside
              className="workspace-popup-card"
              role="dialog"
              aria-label="Workspace Explorer"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sidebar-header">
                <div
                  className="brand-lockup clickable-brand"
                  onClick={() => {
                    setSidebarOpen(false);
                    setSplashOpen(true);
                  }}
                  title="velora — Click to replay Founder intro"
                >
                  <span className="brand-badge">
                    <StudioLogo size={30} variant="circle" />
                  </span>
                  <div className="brand-text-col">
                    <div className="brand-name">velora</div>
                    <div className="brand-sub">Run any language. Anywhere.</div>
                  </div>
                </div>
                <button
                  className="icon-btn-sm sidebar-collapse-btn"
                  onClick={() => setSidebarOpen(false)}
                  title="Close Workspace Popup (Esc / Ctrl+B)"
                  aria-label="Close Workspace Popup"
                >
                  <X size={15} />
                </button>
              </div>

              <button
                className="sidebar-search-btn"
                onClick={() => {
                  setSidebarOpen(false);
                  setPaletteOpen(true);
                }}
              >
                <span className="search-left">
                  <Search size={13} />
                  <span>Quick Switch...</span>
                </span>
                <kbd>⌘K</kbd>
              </button>

              <div className="sidebar-section-label">
                <span>Workspace Files</span>
                <button
                  className="icon-btn-xs"
                  onClick={() => setCreatingFile(true)}
                  title="New File"
                >
                  <Plus size={13} />
                </button>
              </div>

              {creatingFile && (
                <form
                  className="new-file-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleCreateFile(newFilename);
                  }}
                >
                  <input
                    type="text"
                    value={newFilename}
                    onChange={(e) => setNewFilename(e.target.value)}
                    placeholder="e.g. app.py, index.html, solve.cpp"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setCreatingFile(false);
                        setNewFilename('');
                      }
                    }}
                  />
                </form>
              )}

              <div className="sidebar-file-list">
                {files.map((file) => {
                  const lang = getLanguageById(file.languageId);
                  const isActive = file.id === activeFile.id;
                  const isRenaming = renamingFileId === file.id;

                  return (
                    <div
                      key={file.id}
                      className={`sidebar-file-item ${isActive ? 'active' : ''}`}
                      onClick={() => handleSelectFile(file.id)}
                    >
                      <span
                        className="file-lang-dot"
                        style={{ background: lang.color }}
                      />
                      {isRenaming ? (
                        <input
                          className="rename-input"
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          autoFocus
                          onClick={(e) => e.stopPropagation()}
                          onBlur={() => handleRenameSubmit(file.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleRenameSubmit(file.id);
                            if (e.key === 'Escape') setRenamingFileId(null);
                          }}
                        />
                      ) : (
                        <span className="file-item-name">{file.name}</span>
                      )}

                      <div className="file-item-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          className="icon-btn-xs"
                          title="Rename"
                          onClick={() => {
                            setRenamingFileId(file.id);
                            setRenameDraft(file.name);
                          }}
                        >
                          <Edit3 size={11} />
                        </button>
                        {files.length > 1 && (
                          <button
                            className="icon-btn-xs"
                            title="Delete"
                            onClick={() => handleDeleteFile(file.id)}
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="sidebar-section-label">
                <span>Studio Controls</span>
              </div>

              <div className="sidebar-menu-group">
                <button
                  className="sidebar-nav-pill"
                  onClick={() => {
                    setWelcomeModalOpen(true);
                    setSidebarOpen(false);
                  }}
                >
                  <Plus size={14} />
                  <span>New Language Workspace</span>
                </button>
                <button
                  className="sidebar-nav-pill"
                  onClick={() => {
                    setLangModalOpen(true);
                    setSidebarOpen(false);
                  }}
                >
                  <Cpu size={14} />
                  <span>All Languages ({LANGUAGES.length})</span>
                </button>
                <button
                  className="sidebar-nav-pill"
                  onClick={() => {
                    setMode('browser');
                    setSidebarOpen(false);
                  }}
                >
                  <Globe size={14} />
                  <span>Built-in HTML Browser</span>
                </button>
              </div>

              <div className="sidebar-footer">
                <div className="runtime-card">
                  <div className="runtime-card-row">
                    <span className="runtime-label">Active Runtime</span>
                    <span
                      className={`runtime-pill ${
                        activeLanguage.previewInBrowser || runtimeInfo?.available
                          ? 'ok'
                          : 'muted'
                      }`}
                    >
                      {activeLanguage.previewInBrowser
                        ? 'Live Browser'
                        : runtimeInfo?.available
                        ? 'Ready'
                        : 'Syntax'}
                    </span>
                  </div>
                  <div className="runtime-version">
                    {runtimeInfo?.version || `${activeLanguage.name} Editor`}
                  </div>
                </div>
                <SocialLinksBar variant="sidebar" />
              </div>
            </aside>
          </div>
        )}

        {/* Main Content Canvas */}
        <div className="studio-main">
          {/* Top Bar (hidden in Focus mode) */}
          {!isFocusMode && (
            <header className="studio-topbar">
              <div className="topbar-left">
                <div className="traffic-lights" aria-hidden="true">
                  <span className="tl red" />
                  <span className="tl yellow" />
                  <span className="tl green" />
                </div>

                <button
                  className={`topbar-chip workspace-popup-trigger ${sidebarOpen ? 'is-on' : ''}`}
                  onClick={() => setSidebarOpen((v) => !v)}
                  title="Open Workspace Files & Controls Popup (Ctrl+B)"
                >
                  <FolderOpen size={14} />
                  <span>Files</span>
                </button>

                <div
                  className="topbar-brand-mini clickable-brand"
                  title="velora — Click to replay Founder intro"
                  onClick={() => setSplashOpen(true)}
                >
                  <StudioLogo size={22} variant="circle" />
                  <span>velora</span>
                </div>

                <div className="breadcrumb">
                  <span className="crumb-root">Workspace</span>
                  <span className="crumb-sep">/</span>
                  <span className="crumb-file">{activeFile.name}</span>
                </div>
                <SocialLinksBar variant="topbar" />
              </div>

              {/* Center Segmented View Switcher */}
              <div className="segmented-switcher" role="tablist" aria-label="Workspace Layout">
                <button
                  className={`seg-btn ${mode === 'split-io' ? 'active' : ''}`}
                  onClick={() => setMode('split-io')}
                  title="Code + Side-by-Side Input/Output"
                >
                  <Columns size={13} />
                  <span>Code + I/O</span>
                </button>
                <button
                  className={`seg-btn ${mode === 'browser' ? 'active' : ''}`}
                  onClick={() => setMode('browser')}
                  title="Code + Built-in HTML Browser"
                >
                  <Globe size={13} />
                  <span>Browser</span>
                </button>
                <button
                  className={`seg-btn ${mode === 'tri-pane' ? 'active' : ''}`}
                  onClick={() => setMode('tri-pane')}
                  title="3-Way View: Editor + I/O + Browser"
                >
                  <LayoutGrid size={13} />
                  <span>3-Way</span>
                </button>
                <button
                  className={`seg-btn ${isFocusMode ? 'active' : ''}`}
                  onClick={() => setMode('editor-only')}
                  title="Focus Mode: Coding & I/O Only"
                >
                  <Maximize2 size={13} />
                  <span>Focus</span>
                </button>
              </div>

              {/* Right Quick Controls */}
              <div className="topbar-right">
                <button
                  className="topbar-chip"
                  onClick={() => setLangModalOpen(true)}
                  title="Choose Programming Language"
                >
                  <span
                    className="chip-dot"
                    style={{ background: activeLanguage.color }}
                  />
                  <span>{activeLanguage.name}</span>
                </button>

                <button
                  className={`topbar-chip ${predictionEnabled ? 'is-on' : ''}`}
                  onClick={() => setPredictionEnabled((v) => !v)}
                  title="Toggle Smart Syntax Prediction & Inline Ghost Completions"
                >
                  <Sparkles size={13} />
                  <span>Predict {predictionEnabled ? 'On' : 'Off'}</span>
                </button>

                <button
                  className="primary-run-cta"
                  onClick={handleRun}
                  disabled={isRunning}
                  title="Run or Preview (Ctrl+Enter)"
                >
                  <Play size={13} fill="currentColor" />
                  <span>
                    {activeLanguage.previewInBrowser
                      ? 'Preview'
                      : isRunning
                      ? 'Running...'
                      : 'Run'}
                  </span>
                </button>
              </div>
            </header>
          )}

          {/* Open File Tabs Strip (hidden in Focus mode) */}
          {!isFocusMode && (
            <div className="editor-tabs-bar">
              <div className="tabs-scroll">
                {openTabIds.map((tid) => {
                  const f = files.find((item) => item.id === tid);
                  if (!f) return null;
                  const lang = getLanguageById(f.languageId);
                  const active = f.id === activeFile.id;
                  return (
                    <div
                      key={f.id}
                      className={`editor-tab ${active ? 'active' : ''}`}
                      onClick={() => setActiveFileId(f.id)}
                    >
                      <span
                        className="tab-lang-tag"
                        style={{ color: lang.color }}
                      >
                        {lang.shortLabel}
                      </span>
                      <span className="tab-title">{f.name}</span>
                      {openTabIds.length > 1 && (
                        <button
                          className="tab-close"
                          onClick={(e) => handleCloseTab(f.id, e)}
                          aria-label={`Close ${f.name}`}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  );
                })}
                <button
                  className="tab-add-btn"
                  onClick={() => setLangModalOpen(true)}
                  title="New file from 25+ languages"
                >
                  <Plus size={14} />
                </button>
              </div>
            </div>
          )}

          {/* Main Split Workspace */}
          <div
            ref={workspaceRef}
            className={`workspace-split ${isDraggingSplit ? 'is-dragging' : ''} ${isFocusMode ? 'is-focus-mode' : ''}`}
          >
            {/* Left / Top (Mobile): Monaco Code Editor Card */}
            <div
              className="workspace-editor-card"
              style={
                isMobileViewport
                  ? { height: `${splitPercent}%` }
                  : { width: `${splitPercent}%` }
              }
            >
              {/* Coding Region Top Header with Clear button */}
              <div className="editor-region-header">
                <div className="editor-region-left">
                  <span
                    className="file-lang-dot"
                    style={{ background: activeLanguage.color }}
                  />
                  <span className="editor-region-filename">{activeFile.name}</span>
                  <span className="editor-region-lang">{activeLanguage.name}</span>
                </div>

                <div className="editor-region-actions">
                  <button
                    className="clear-workspace-btn"
                    onClick={handleClearWorkspace}
                    title={`Clear workspace & insert basic ${activeLanguage.name} syntax`}
                  >
                    <Eraser size={13} />
                    <span>Clear</span>
                  </button>
                  {!isFocusMode && (
                    <button
                      className="icon-btn-sm"
                      onClick={handleDownloadActive}
                      title={`Download ${activeFile.name}`}
                      aria-label={`Download ${activeFile.name}`}
                    >
                      <Download size={13} />
                    </button>
                  )}
                  {isFocusMode && (
                    <button
                      className="focus-exit-btn"
                      onClick={() => setMode('split-io')}
                      title="Exit Focus Mode (Esc)"
                    >
                      <Minimize2 size={12} />
                      <span>Exit Focus</span>
                    </button>
                  )}
                </div>
              </div>

              <Suspense fallback={<div className="editor-loading">Loading editor...</div>}>
                <CodeEditorPane
                  fileId={activeFile.id}
                  filename={activeFile.name}
                  value={activeFile.content}
                  monacoLanguage={activeLanguage.monacoId}
                  themeId={themeId}
                  fontSize={fontSize}
                  wordWrap={wordWrap}
                  predictionEnabled={predictionEnabled}
                  isMobile={isMobileViewport}
                  errorLines={executionResult?.errorLines}
                  aiIssues={aiIssues}
                  jumpToLineRequest={jumpToLineRequest}
                  onChange={handleUpdateContent}
                  onRunShortcut={handleRun}
                  onCursorChange={handleCursorChange}
                  onSelectionChange={setSelectedCode}
                  onDiagnosticsCount={setDiagnosticsCount}
                />
              </Suspense>

              {/* Subtle Editor Status Bar (hidden in Focus mode) */}
              {!isFocusMode && (
                <div className="editor-statusbar">
                  <div className="statusbar-left">
                    <span className="sb-item">
                      <FileCode2 size={12} />
                      <span>{activeLanguage.name}</span>
                    </span>
                    <span className="sb-item">
                      Ln {cursorPos.line}, Col {cursorPos.col}
                    </span>
                    <span className={`sb-item ${diagnosticsCount > 0 ? 'has-warn' : 'is-ok'}`}>
                      {diagnosticsCount > 0 ? (
                        <>
                          <AlertTriangle size={12} />
                          <span>{diagnosticsCount} issue{diagnosticsCount > 1 ? 's' : ''}</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 size={12} />
                          <span>Syntax OK</span>
                        </>
                      )}
                    </span>
                  </div>

                  <div className="statusbar-right">
                    <button
                      className={`sb-btn ${fxEnabled ? 'active' : ''}`}
                      onClick={() => setFxEnabled((v) => !v)}
                      title="Toggle Theme Cursor & Touch EFX"
                    >
                      <MousePointerClick size={12} />
                      <span>FX {fxEnabled ? 'On' : 'Off'}</span>
                    </button>
                    <button
                      className={`sb-btn ${wordWrap ? 'active' : ''}`}
                      onClick={() => setWordWrap((w) => !w)}
                      title="Toggle Word Wrap"
                    >
                      <WrapText size={12} />
                      <span>Wrap</span>
                    </button>
                    <div className="sb-font-ctrl">
                      <button
                        className="sb-btn"
                        onClick={() => setFontSize((s) => Math.max(11, s - 1))}
                        title="Decrease font size"
                      >
                        <Minus size={11} />
                      </button>
                      <span>{fontSize}px</span>
                      <button
                        className="sb-btn"
                        onClick={() => setFontSize((s) => Math.min(22, s + 1))}
                        title="Increase font size"
                      >
                        <Plus size={11} />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Smooth Draggable Splitter (Vertical on desktop, Horizontal up/down on mobile) */}
            <div
              className="workspace-resizer"
              onPointerDown={startWorkspaceResize}
              role="separator"
              aria-orientation={isMobileViewport ? 'horizontal' : 'vertical'}
            />

            {/* Right Pane: Side-by-Side I/O, Built-in Browser, or Both */}
            <div className="workspace-right-pane">
              {(mode === 'split-io' || mode === 'editor-only') && (
                <div className="right-card full">
                  <IOPanel
                    ioMode={ioMode}
                    onChangeIoMode={setIoMode}
                    segments={terminalSegments}
                    isRunning={isRunning}
                    onSendInteractiveInput={handleSendInteractiveInput}
                    onStop={handleStopExecution}
                    stdin={currentStdin}
                    onChangeStdin={handleChangeStdin}
                    sampleStdin={activeLanguage.defaultStdin}
                    result={executionResult}
                    onRun={handleRun}
                    onClearOutput={handleClearOutput}
                    onJumpToLine={handleJumpToLine}
                    onExplainErrorWithAi={() => handleRunAiAction('fix-error')}
                    languageName={activeLanguage.name}
                    runtimeAvailable={
                      activeLanguage.previewInBrowser ||
                      Boolean(runtimeInfo?.available)
                    }
                  />
                </div>
              )}

              {!isFocusMode && mode === 'browser' && (
                <div className="right-card full">
                  <BuiltInBrowser
                    files={files}
                    activeFile={activeFile}
                    refreshToken={browserRefreshToken}
                    onSelectFile={handleSelectFile}
                  />
                </div>
              )}

              {!isFocusMode && mode === 'tri-pane' && (
                <div className="tri-pane-stack">
                  <div className="right-card half">
                    <BuiltInBrowser
                      files={files}
                      activeFile={activeFile}
                      refreshToken={browserRefreshToken}
                      onSelectFile={handleSelectFile}
                    />
                  </div>
                  <div className="right-card half">
                    <IOPanel
                      ioMode={ioMode}
                      onChangeIoMode={setIoMode}
                      segments={terminalSegments}
                      isRunning={isRunning}
                      onSendInteractiveInput={handleSendInteractiveInput}
                      onStop={handleStopExecution}
                      stdin={currentStdin}
                      onChangeStdin={handleChangeStdin}
                      sampleStdin={activeLanguage.defaultStdin}
                      result={executionResult}
                      onRun={handleRun}
                      onClearOutput={handleClearOutput}
                      onJumpToLine={handleJumpToLine}
                      onExplainErrorWithAi={() => handleRunAiAction('fix-error')}
                      languageName={activeLanguage.name}
                      runtimeAvailable={
                        activeLanguage.previewInBrowser ||
                        Boolean(runtimeInfo?.available)
                      }
                    />
                  </div>
                </div>
              )}

              {/* Lower-Right Floating Theme & AI Buttons in Output Region (hidden in Focus mode) */}
              {!isFocusMode && (
                <div
                  className="floating-output-dock"
                  role="group"
                  aria-label="Theme and AI Copilot quick actions"
                >
                  <button
                    type="button"
                    className={`floating-fab-btn theme-fab ${activeTheme.animated ? 'is-animated-theme' : ''}`}
                    onClick={() => setThemeModalOpen(true)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      cycleTheme();
                    }}
                    title={`Themes: ${activeTheme.name} (Right-click to quick cycle)`}
                    aria-label="Workspace Themes"
                  >
                    <Palette size={18} />
                  </button>
                  <button
                    type="button"
                    className={`floating-fab-btn ai-fab ${aiOpen ? 'is-active' : ''}`}
                    onClick={() => setAiOpen((v) => !v)}
                    title="AI Copilot: Spot Errors, Explain Code, Assist (Ctrl+Shift+A)"
                    aria-label="AI Copilot"
                  >
                    <Bot size={18} />
                    {aiIssues.length > 0 ? (
                      <span className="fab-issue-badge">{aiIssues.length}</span>
                    ) : (
                      <span className="fab-ready-dot" aria-hidden="true" />
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* AI Copilot Side Drawer (hidden in Focus mode) */}
        <Suspense fallback={null}>
          {!isFocusMode && aiOpen && (
            <AIAssistantPanel
              open={aiOpen}
              filename={activeFile.name}
              languageName={activeLanguage.name}
              selectedCode={selectedCode}
              issues={aiIssues}
              messages={aiMessages}
              isLoading={aiLoading}
              hasRuntimeError={hasRuntimeError}
              geminiConfiguredOnServer={geminiConfiguredOnServer}
              gatewayConfiguredOnServer={gatewayConfiguredOnServer}
              apiKey={aiApiKey}
              onChangeApiKey={handleChangeAiApiKey}
              onRunAction={handleRunAiAction}
              onClearChat={() => {
                setAiMessages([]);
                setAiIssues([]);
              }}
              onJumpToLine={handleJumpToLine}
              onApplyCode={(code) => handleUpdateContent(code)}
              onApplyStdin={(nextStdin) => {
                handleChangeStdin(nextStdin);
                setIoMode('split');
                setMode((m) => (m === 'editor-only' ? 'split-io' : m));
              }}
              onClose={() => setAiOpen(false)}
            />
          )}
        </Suspense>
      </div>

      {/* Lazy-Loaded Modals */}
      <Suspense fallback={null}>
        {themeModalOpen && (
          <ThemeModal
            open={themeModalOpen}
            activeThemeId={themeId}
            onSelectTheme={setThemeId}
            onClose={() => setThemeModalOpen(false)}
          />
        )}

        {langModalOpen && (
          <LanguagePickerModal
            open={langModalOpen}
            activeLanguageId={activeFile.languageId}
            runtimes={runtimes}
            onSelectLanguage={handleSelectLanguage}
            onClose={() => setLangModalOpen(false)}
          />
        )}

        {welcomeModalOpen && (
          <WelcomeLanguageModal
            open={welcomeModalOpen}
            runtimes={runtimes}
            onChooseLanguage={handleStartFreshWorkspace}
            onDismiss={handleDismissWelcome}
          />
        )}

        {paletteOpen && (
          <CommandPalette
            open={paletteOpen}
            files={files}
            onClose={() => setPaletteOpen(false)}
            onSelectFile={handleSelectFile}
            onSelectTheme={setThemeId}
            onSelectLanguage={(lang) => handleSelectLanguage(lang, true)}
            onSetMode={setMode}
            onRun={handleRun}
            onAiAction={(actionMode) => handleRunAiAction(actionMode)}
          />
        )}
      </Suspense>
      {/* Unique Velora Founder Startup Animation */}
      <StartupSplash open={splashOpen} onFinish={handleFinishSplash} />
      {/* Bespoke Theme Cursor & Touch EFX Overlay */}
      <MouseCursorOverlay
        enabled={fxEnabled}
        cursorVariant={activeTheme.cursorTheme.id}
        themeId={themeId}
      />
    </div>
  );
}

export default App;
