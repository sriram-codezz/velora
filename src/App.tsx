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
  Trash2,
  Eraser,
  Download,
  FileCode2,
  FolderOpen,
  Cpu,
  CheckCircle2,
  AlertTriangle,
  WrapText,
  Minus,
  Edit3,
  Bot,
  MousePointerClick,
  Settings,
  X,
} from 'lucide-react';
import { DEFAULT_FILES } from './data/defaultWorkspace';
import {
  detectLanguageFromFilename,
  getBasicSkeleton,
  getLanguageById,
  LANGUAGES,
  type LanguageConfig,
} from './data/languages';
import {
  getThemeById,
  resolveSystemThemeId,
  STUDIO_THEMES,
  type ThemeId,
} from './themes/themes';
import type {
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
import {
  isTauriRuntime,
  openExternalFolderDialog,
  workspaceFs,
  type WorkspaceTarget,
} from './storage/workspaceFs';
import { metadataDb } from './storage/metadataDb';
import { runnerManager } from './runners/RunnerManager';
import type { RunnerCapabilities, RunnerEvent, RunnerSession } from './runners/RunnerInterface';
import { assistOffline, spotCodeErrorsOffline } from './ai/offlineCopilot';
import {
  initAndroidBackButton,
  initAndroidPlatform,
  isLandscapePhoneViewport,
  isMobileOrTouchViewport,
  registerBackHandler,
} from './services/androidPlatform';
import {
  checkForUpdates,
  installUpdateAndRelaunch,
  type UpdateCheckResult,
} from './services/updater';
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
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);

const DEFAULT_WORKSPACE_TARGET: WorkspaceTarget = {
  workspaceId: 'default',
  rootPath: 'workspaces/default',
  isExternal: false,
};

export function App() {
  const [workspaceTarget, setWorkspaceTarget] = useState<WorkspaceTarget>(DEFAULT_WORKSPACE_TARGET);
  const [files, setFiles] = useState<WorkspaceFile[]>(DEFAULT_FILES);
  const [activeFileId, setActiveFileId] = useState<string>(DEFAULT_FILES[0].id);
  const [openTabIds, setOpenTabIds] = useState<string[]>(() => DEFAULT_FILES.map((f) => f.id));

  const [followSystemTheme, setFollowSystemTheme] = useState<boolean>(true);
  const [themeId, setThemeId] = useState<ThemeId>(() => {
    const resolved = resolveSystemThemeId();
    return STUDIO_THEMES.some((t) => t.id === resolved) ? resolved : 'midnight';
  });

  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 768px)').matches : false
  );
  const [isLandscapePhone, setIsLandscapePhone] = useState<boolean>(() =>
    isLandscapePhoneViewport()
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mqPortrait = window.matchMedia('(max-width: 768px)');
    const mqLandscape = window.matchMedia('(max-height: 540px) and (min-aspect-ratio: 4/3)');

    const syncViewport = () => {
      const mobile = mqPortrait.matches;
      setIsMobileViewport(mobile);
      setIsLandscapePhone(mqLandscape.matches);
      if (mobile || mqLandscape.matches) {
        setSidebarOpen(false);
      }
    };

    mqPortrait.addEventListener('change', syncViewport);
    mqLandscape.addEventListener('change', syncViewport);
    return () => {
      mqPortrait.removeEventListener('change', syncViewport);
      mqLandscape.removeEventListener('change', syncViewport);
    };
  }, []);

  const [mode, setMode] = useState<WorkspaceMode>('split-io');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);
  const [splitPercent, setSplitPercent] = useState(52);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  const [stdinMap, setStdinMap] = useState<Record<string, string>>({});
  const [ioMode, setIoMode] = useState<IOLayoutMode>('interactive');
  const [terminalSegments, setTerminalSegments] = useState<TerminalSegment[]>([]);
  const [executionResult, setExecutionResult] = useState<ExecutionResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [runtimes, setRuntimes] = useState<Record<string, RuntimeStatus>>({});
  const [activeCapability, setActiveCapability] = useState<RunnerCapabilities | null>(null);
  const [sabSupported, setSabSupported] = useState<boolean>(() => runnerManager.isSabSupported());
  const [browserRefreshToken, setBrowserRefreshToken] = useState(0);

  const activeSessionRef = useRef<RunnerSession | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const pendingStdinRef = useRef<string[]>([]);
  const storageHydratedRef = useRef(false);

  const [predictionEnabled, setPredictionEnabled] = useState(true);
  const [fontSize, setFontSize] = useState<number>(() =>
    isMobileOrTouchViewport() ? 13 : 14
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [splashOpen, setSplashOpen] = useState(true);
  const [onboarded, setOnboarded] = useState(false);
  const [androidUpdateCheckEnabled, setAndroidUpdateCheckEnabled] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheckResult | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [exitHintVisible, setExitHintVisible] = useState(false);

  const [aiOpen, setAiOpen] = useState(false);
  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);
  const [aiIssues, setAiIssues] = useState<AiSpottedIssue[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [selectedCode, setSelectedCode] = useState('');
  const [fxEnabled, setFxEnabled] = useState<boolean>(true);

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

  // Hydrate workspace files & metadata from SQLite + Tauri FS on startup
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        await metadataDb.init();
        const settings = await metadataDb.getAllSettings();
        if (cancelled) return;

        if (settings.themeMode === 'manual' && settings.themeId) {
          setFollowSystemTheme(false);
          if (STUDIO_THEMES.some((t) => t.id === settings.themeId)) {
            setThemeId(settings.themeId as ThemeId);
          } else {
            setThemeId('midnight');
          }
        } else {
          setFollowSystemTheme(true);
          const resolved = resolveSystemThemeId();
          setThemeId(STUDIO_THEMES.some((t) => t.id === resolved) ? resolved : 'midnight');
        }

        if (settings.fontSize) {
          const parsedFont = Number(settings.fontSize);
          if (Number.isFinite(parsedFont) && parsedFont >= 11 && parsedFont <= 22) {
            setFontSize(parsedFont);
          }
        }
        if (settings.wordWrap !== undefined) {
          setWordWrap(settings.wordWrap === 'true');
        }
        if (settings.predictionEnabled !== undefined) {
          setPredictionEnabled(settings.predictionEnabled !== 'false');
        }
        if (settings.fxEnabled !== undefined) {
          setFxEnabled(settings.fxEnabled !== 'false');
        }
        if (settings.onboarded === '1') {
          setOnboarded(true);
        }
        if (settings.androidUpdateCheckEnabled === 'true') {
          setAndroidUpdateCheckEnabled(true);
        }

        if (isTauriRuntime()) {
          const androidCheckOptIn = settings.androidUpdateCheckEnabled === 'true';
          void checkForUpdates({
            explicit: false,
            androidUpdateCheckEnabled: androidCheckOptIn,
          })
            .then((res) => {
              if (!cancelled && res.available && !res.flatpakManaged) {
                setAvailableUpdate(res);
              }
            })
            .catch(() => {});
        }

        const workspaces = await metadataDb.listWorkspaces();
        let target = DEFAULT_WORKSPACE_TARGET;
        const now = Date.now();
        if (workspaces.length > 0) {
          const latest = workspaces[0];
          target = {
            workspaceId: latest.id,
            rootPath: latest.rootPath,
            isExternal: latest.isExternal,
          };
          await metadataDb.touchWorkspace(latest.id, now);
        } else {
          await metadataDb.upsertWorkspace({
            id: target.workspaceId,
            name: 'Velora Workspace',
            rootPath: target.rootPath,
            isExternal: false,
            createdAt: now,
            lastOpenedAt: now,
          });
        }

        const diskFiles = await workspaceFs.seedFilesIfEmpty(
          target,
          DEFAULT_FILES,
          (fname) => detectLanguageFromFilename(fname).id
        );
        if (cancelled) return;

        setWorkspaceTarget(target);
        if (diskFiles.length > 0) {
          setFiles(diskFiles);

          const savedTabs = await metadataDb.listOpenTabs(target.workspaceId);
          if (cancelled) return;

          if (savedTabs.length > 0) {
            const validTabs = savedTabs
              .map((t) => ({
                tab: t,
                file: diskFiles.find((f) => f.name === t.filePath),
              }))
              .filter((x): x is { tab: (typeof savedTabs)[number]; file: WorkspaceFile } =>
                Boolean(x.file)
              );

            if (validTabs.length > 0) {
              setOpenTabIds(validTabs.map((x) => x.file.id));
              const activeEntry = validTabs.find((x) => x.tab.isActive) ?? validTabs[0];
              setActiveFileId(activeEntry.file.id);

              const nextStdin: Record<string, string> = {};
              for (const entry of validTabs) {
                if (entry.tab.stdinDraft) {
                  nextStdin[entry.file.id] = entry.tab.stdinDraft;
                }
              }
              setStdinMap(nextStdin);
            } else {
              setOpenTabIds(diskFiles.map((f) => f.id));
              setActiveFileId(diskFiles[0].id);
            }
          } else {
            setOpenTabIds(diskFiles.map((f) => f.id));
            setActiveFileId(diskFiles[0].id);
          }
        }
      } catch {
        // Fallback smoothly to in-memory defaults
      } finally {
        if (!cancelled) {
          storageHydratedRef.current = true;
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Sync OS Light/Dark theme changes when Follow System is enabled
  useEffect(() => {
    if (!followSystemTheme) return;
    const syncTheme = () => {
      const resolved = resolveSystemThemeId();
      setThemeId(STUDIO_THEMES.some((t) => t.id === resolved) ? resolved : 'midnight');
    };
    syncTheme();
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', syncTheme);
    return () => mq.removeEventListener('change', syncTheme);
  }, [followSystemTheme]);

  // Apply CSS variables to :root cleanly on theme change & persist theme preference
  useEffect(() => {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(activeTheme.vars)) {
      root.style.setProperty(k, v);
    }
    if (!storageHydratedRef.current) return;
    void metadataDb.setSetting('themeMode', followSystemTheme ? 'system' : 'manual');
    void metadataDb.setSetting('themeId', themeId);
  }, [activeTheme, themeId, followSystemTheme]);

  // Persist user preferences to SQLite metadataDb
  useEffect(() => {
    if (!storageHydratedRef.current) return;
    void metadataDb.setSetting('fontSize', String(fontSize));
  }, [fontSize]);

  useEffect(() => {
    if (!storageHydratedRef.current) return;
    void metadataDb.setSetting('wordWrap', String(wordWrap));
  }, [wordWrap]);

  useEffect(() => {
    if (!storageHydratedRef.current) return;
    void metadataDb.setSetting('predictionEnabled', String(predictionEnabled));
  }, [predictionEnabled]);

  useEffect(() => {
    if (!storageHydratedRef.current) return;
    void metadataDb.setSetting('fxEnabled', String(fxEnabled));
  }, [fxEnabled]);

  useEffect(() => {
    if (!storageHydratedRef.current) return;
    void metadataDb.setSetting('androidUpdateCheckEnabled', String(androidUpdateCheckEnabled));
  }, [androidUpdateCheckEnabled]);

  // Persist open tabs & stdin drafts to SQLite metadataDb (debounced)
  useEffect(() => {
    if (!storageHydratedRef.current) return;
    const timer = setTimeout(() => {
      const now = Date.now();
      const records = openTabIds
        .map((tid, idx) => {
          const f = files.find((item) => item.id === tid);
          if (!f) return null;
          return {
            id: `${workspaceTarget.workspaceId}::${f.name}`,
            workspaceId: workspaceTarget.workspaceId,
            filePath: f.name,
            languageId: f.languageId,
            sortOrder: idx,
            isActive: f.id === activeFile.id,
            stdinDraft: stdinMap[f.id] ?? '',
            updatedAt: now,
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);

      void metadataDb.saveOpenTabs(workspaceTarget.workspaceId, records).catch(() => {});
    }, 450);

    return () => clearTimeout(timer);
  }, [openTabIds, files, activeFile.id, stdinMap, workspaceTarget.workspaceId]);

  // Flush pending workspace writes on window hide / unload
  useEffect(() => {
    const flush = () => {
      void workspaceFs.flushAll();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Global contextmenu suppression on UI chrome (allow editor/inputs copy-paste & theme cycle)
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('.theme-cta-chip, .theme-fab')) return;
      if (
        target.closest(
          '.cm-editor, textarea, input, .programiz-terminal, .io-pre, .ai-assistant-bubble'
        )
      ) {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener('contextmenu', onContextMenu);
    return () => window.removeEventListener('contextmenu', onContextMenu);
  }, []);

  // Detect offline / native runtimes via RunnerManager (no network calls)
  useEffect(() => {
    let cancelled = false;
    setSabSupported(runnerManager.isSabSupported());
    runnerManager
      .detectAllRuntimes()
      .then((detected) => {
        if (!cancelled) setRuntimes(detected);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Refresh active language runner capability whenever language changes
  useEffect(() => {
    let cancelled = false;
    runnerManager
      .getCapability(activeFile.languageId)
      .then((cap) => {
        if (!cancelled) setActiveCapability(cap);
      })
      .catch(() => {
        if (!cancelled) setActiveCapability(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeFile.languageId, runtimes]);

  const handleFinishSplash = useCallback(() => {
    setSplashOpen(false);
    if (!onboarded) {
      setWelcomeModalOpen(true);
    }
  }, [onboarded]);

  const handleSelectFile = useCallback((id: string) => {
    void workspaceFs.flushAll();
    setActiveFileId(id);
    setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setSidebarOpen(false);
  }, []);

  const handleUpdateContent = useCallback(
    (newContent: string) => {
      setFiles((prev) =>
        prev.map((f) => {
          if (f.id !== activeFile.id) return f;
          void workspaceFs.scheduleWrite(workspaceTarget, f.name, newContent).catch(() => {});
          return { ...f, content: newContent, updatedAt: Date.now() };
        })
      );
    },
    [activeFile.id, workspaceTarget]
  );

  const appendSegment = useCallback((kind: TerminalSegment['kind'], text: string) => {
    if (!text) return;
    const MAX_TERMINAL_CHARS = 512 * 1024;
    setTerminalSegments((prev) => {
      let next: TerminalSegment[];
      const last = prev[prev.length - 1];
      if (last && last.kind === kind) {
        next = [...prev.slice(0, -1), { ...last, text: last.text + text }];
      } else {
        next = [
          ...prev,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            kind,
            text,
          },
        ];
      }
      // Keep terminal memory & DOM bounded for very large outputs
      let total = 0;
      for (const s of next) total += s.text.length;
      if (total > MAX_TERMINAL_CHARS) {
        let excess = total - MAX_TERMINAL_CHARS;
        const trimmed: TerminalSegment[] = [];
        for (const s of next) {
          if (excess <= 0) {
            trimmed.push(s);
          } else if (s.text.length <= excess) {
            excess -= s.text.length;
          } else {
            trimmed.push({ ...s, text: `…[earlier output truncated]\n${s.text.slice(excess)}` });
            excess = 0;
          }
        }
        return trimmed;
      }
      return next;
    });
  }, []);

  const closeActiveStream = useCallback(async () => {
    const prevRunId = activeRunIdRef.current;
    activeRunIdRef.current = null;
    pendingStdinRef.current = [];
    if (prevRunId) {
      runnerManager.cancelBatch(prevRunId);
    }
    const session = activeSessionRef.current;
    if (session) {
      activeSessionRef.current = null;
      await session.stop().catch(() => {});
    }
  }, []);

  useEffect(() => () => void closeActiveStream(), [closeActiveStream]);

  const handleStartFreshWorkspace = useCallback(
    async (lang: LanguageConfig) => {
      await closeActiveStream();
      await workspaceFs.flushAll();

      const freshFile: WorkspaceFile = {
        id: `file-${lang.id}-${Date.now()}`,
        name: lang.defaultFilename,
        languageId: lang.id,
        content: lang.starterCode,
        updatedAt: Date.now(),
      };

      await workspaceFs.writeFileNow(workspaceTarget, freshFile.name, freshFile.content).catch(() => {});
      setFiles((prev) => {
        const filtered = prev.filter((f) => f.name !== freshFile.name);
        return [freshFile, ...filtered];
      });
      setOpenTabIds((prev) => (prev.includes(freshFile.id) ? prev : [freshFile.id, ...prev]));
      setActiveFileId(freshFile.id);
      setExecutionResult(null);
      setTerminalSegments([]);
      setAiIssues([]);
      setMode(lang.previewInBrowser ? 'browser' : 'split-io');
      setWelcomeModalOpen(false);
      setOnboarded(true);
      void metadataDb.setSetting('onboarded', '1');
    },
    [closeActiveStream, workspaceTarget]
  );

  const handleDismissWelcome = useCallback(() => {
    setWelcomeModalOpen(false);
    setOnboarded(true);
    void metadataDb.setSetting('onboarded', '1');
  }, []);

  const handleOpenExternalFolder = useCallback(async () => {
    const folderPath = await openExternalFolderDialog();
    if (!folderPath) return;

    await closeActiveStream();
    await workspaceFs.flushAll();

    const wsId = `ext_${Date.now()}`;
    const name = folderPath.split(/[\\/]/).filter(Boolean).pop() || 'External Folder';
    const nextTarget: WorkspaceTarget = {
      workspaceId: wsId,
      rootPath: folderPath,
      isExternal: true,
    };

    const now = Date.now();
    await metadataDb.upsertWorkspace({
      id: wsId,
      name,
      rootPath: folderPath,
      isExternal: true,
      createdAt: now,
      lastOpenedAt: now,
    });

    const loaded = await workspaceFs.listFiles(nextTarget, (fn) => detectLanguageFromFilename(fn).id);
    setWorkspaceTarget(nextTarget);

    if (loaded.length > 0) {
      setFiles(loaded);
      setOpenTabIds(loaded.slice(0, 6).map((f) => f.id));
      setActiveFileId(loaded[0].id);
    } else {
      const seeded = await workspaceFs.seedFilesIfEmpty(
        nextTarget,
        DEFAULT_FILES,
        (fn) => detectLanguageFromFilename(fn).id
      );
      setFiles(seeded);
      setOpenTabIds(seeded.map((f) => f.id));
      setActiveFileId(seeded[0].id);
    }
    setExecutionResult(null);
    setTerminalSegments([]);
    setAiIssues([]);
  }, [closeActiveStream]);

  const handleSendInteractiveInput = useCallback(
    async (data: string) => {
      appendSegment('input', data);
      const session = activeSessionRef.current;
      if (!session) {
        if (activeRunIdRef.current) {
          pendingStdinRef.current.push(data);
        }
        return;
      }
      await session.writeStdin(data).catch(() => {});
    },
    [appendSegment]
  );

  const handleStopExecution = useCallback(() => {
    const runId = activeRunIdRef.current;
    if (runId) {
      runnerManager.cancelBatch(runId);
    }
    const session = activeSessionRef.current;
    if (session) {
      void session.stop().catch(() => {});
    }
  }, []);

  const recordRunHistory = useCallback(
    (res: ExecutionResult) => {
      void metadataDb
        .addRunHistory({
          id: `run-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          workspaceId: workspaceTarget.workspaceId,
          filePath: activeFile.name,
          languageId: activeFile.languageId,
          backend: res.backend ?? activeCapability?.backend ?? 'unknown',
          exitCode: res.exitCode,
          durationMs: res.durationMs,
          stdoutPreview: res.stdout.slice(0, 4096),
          stderrPreview: res.stderr.slice(0, 4096),
          createdAt: Date.now(),
        })
        .catch(() => {});
    },
    [workspaceTarget.workspaceId, activeFile.name, activeFile.languageId, activeCapability?.backend]
  );

  const handleRun = useCallback(async () => {
    await workspaceFs.flushAll();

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

    await closeActiveStream();
    setExecutionResult(null);

    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    activeRunIdRef.current = runId;

    if (ioMode === 'split') {
      setIsRunning(true);
      try {
        const res = await runnerManager.executeBatch({
          runId,
          languageId: activeFile.languageId,
          filename: activeFile.name,
          code: activeFile.content,
          stdin: currentStdin,
          interactive: false,
        });
        if (activeRunIdRef.current !== runId) return;
        setExecutionResult(res);
        recordRunHistory(res);
      } catch (err) {
        if (activeRunIdRef.current !== runId) return;
        setExecutionResult({
          stdout: '',
          stderr: err instanceof Error ? err.message : 'Execution failed.',
          exitCode: 1,
          durationMs: 0,
        });
      } finally {
        if (activeRunIdRef.current === runId) {
          activeRunIdRef.current = null;
          setIsRunning(false);
        }
      }
      return;
    }

    // Interactive terminal execution via RunnerManager (Native Tauri PTY/pipes or WASM Worker SAB/fallback)
    setTerminalSegments([]);
    setIsRunning(true);

    try {
      const session = await runnerManager.startInteractive(
        {
          runId,
          languageId: activeFile.languageId,
          filename: activeFile.name,
          code: activeFile.content,
          stdin: '', // Interactive terminal reads live user input instead of hidden split-mode defaultStdin
          interactive: true,
        },
        (ev: RunnerEvent) => {
          if (activeRunIdRef.current !== runId) return;
          if (ev.type === 'status') {
            appendSegment('status', `${ev.text}\n`);
          } else if (ev.type === 'stdout') {
            appendSegment('output', ev.text);
          } else if (ev.type === 'stderr') {
            appendSegment('error', ev.text);
          } else if (ev.type === 'waiting-stdin') {
            if (ev.promptHint) {
              appendSegment('status', ev.promptHint);
            }
          } else if (ev.type === 'exit') {
            const res = ev.result;
            if (res.compileWarnings) {
              appendSegment('status', `\n${res.compileWarnings}\n`);
            }
            const banner = res.timedOut
              ? '\n=== Execution Timed Out ===\n'
              : res.exitCode === 0
              ? '\n=== Code Execution Successful ===\n'
              : `\n=== Code Exited With Error (code ${res.exitCode}) ===\n`;
            appendSegment('status', banner);
            setExecutionResult(res);
            setIsRunning(false);
            activeSessionRef.current = null;
            activeRunIdRef.current = null;
            recordRunHistory(res);
          }
        }
      );

      if (activeRunIdRef.current === runId) {
        activeSessionRef.current = session;
        if (pendingStdinRef.current.length > 0) {
          const queued = pendingStdinRef.current.splice(0);
          for (const chunk of queued) {
            if (activeRunIdRef.current !== runId) break;
            await session.writeStdin(chunk).catch(() => {});
          }
        }
      } else {
        pendingStdinRef.current = [];
        void session.stop().catch(() => {});
      }
    } catch (err) {
      if (activeRunIdRef.current !== runId) return;
      const msg = err instanceof Error ? err.message : 'Execution failed.';
      appendSegment('error', `${msg}\n`);
      setExecutionResult({
        stdout: '',
        stderr: msg,
        exitCode: 1,
        durationMs: 0,
      });
      activeRunIdRef.current = null;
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
    recordRunHistory,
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
        const lastStderr = executionResult?.stderr || fallbackInteractiveStderr;
        const nativeSyntaxIssues =
          actionMode === 'spot-errors' || actionMode === 'fix-error'
            ? await runnerManager.checkSyntax(activeFile.languageId, activeFile.content).catch(() => [])
            : ([] as AiSpottedIssue[]);

        const aiResponse = await assistOffline({
          mode: actionMode,
          prompt: userText,
          language: activeFile.languageId,
          code: activeFile.content,
          selectedCode,
          lastStderr,
          filename: activeFile.name,
          nativeIssues: nativeSyntaxIssues,
        });

        const extraStatic =
          actionMode === 'spot-errors' && aiResponse.issues.length === 0
            ? (
                await spotCodeErrorsOffline({
                  language: activeFile.languageId,
                  code: activeFile.content,
                  lastStderr,
                  nativeIssues: nativeSyntaxIssues,
                }).catch(() => ({ issues: [] as AiSpottedIssue[] }))
              ).issues
            : [];

        const mergedIssues: AiSpottedIssue[] = [];
        const seenKeys = new Set<string>();
        for (const item of [...nativeSyntaxIssues, ...aiResponse.issues, ...extraStatic]) {
          const key = `${item.line}:${item.title}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            mergedIssues.push(item);
          }
        }

        setAiIssues(mergedIssues);
        setAiMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: aiResponse.replyMarkdown || 'Offline analysis complete.',
            mode: actionMode,
            issues: mergedIssues,
            suggestedCode: aiResponse.suggestedCode,
            suggestedStdin: aiResponse.suggestedStdin,
            provider: aiResponse.provider || 'Velora Offline Copilot',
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
                ? `Offline AI analysis error: ${err.message}`
                : 'Offline AI analysis failed.',
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
      } finally {
        setAiLoading(false);
      }
    },
    [activeFile, executionResult, selectedCode, terminalSegments]
  );

  const handleCloseTab = useCallback(
    (id: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      if (openTabIds.length <= 1) return;
      void workspaceFs.flushAll();
      const nextTabs = openTabIds.filter((tid) => tid !== id);
      setOpenTabIds(nextTabs);
      if (activeFileId === id) {
        setActiveFileId(nextTabs[nextTabs.length - 1]);
      }
    },
    [openTabIds, activeFileId]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (sidebarOpen) {
          setSidebarOpen(false);
        } else if (
          mode === 'editor-only' &&
          !paletteOpen &&
          !themeModalOpen &&
          !langModalOpen &&
          !welcomeModalOpen &&
          !settingsOpen
        ) {
          setMode('split-io');
        }
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.shiftKey && key === 'a') {
        e.preventDefault();
        if (mode !== 'editor-only') {
          setAiOpen((v) => !v);
        }
      } else if (!e.shiftKey && key === 'b') {
        e.preventDefault();
        if (mode !== 'editor-only') {
          setSidebarOpen((v) => !v);
        }
      } else if (e.shiftKey && key === 'b') {
        e.preventDefault();
        setMode((m) => (m === 'browser' ? 'split-io' : 'browser'));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        void handleRun();
      } else if (key === 's') {
        e.preventDefault();
        void workspaceFs.flushAll();
      } else if (key === 'w') {
        e.preventDefault();
        handleCloseTab(activeFileId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleRun,
    handleCloseTab,
    activeFileId,
    langModalOpen,
    mode,
    paletteOpen,
    settingsOpen,
    sidebarOpen,
    themeModalOpen,
    welcomeModalOpen,
  ]);

  // Android Edge-to-Edge Insets + Hardware / Gesture Back Button Handler Stack
  useEffect(() => {
    const cleanupPlatform = initAndroidPlatform();
    let cleanupListener: (() => Promise<void>) | null = null;
    void initAndroidBackButton(() => {
      setExitHintVisible(true);
      setTimeout(() => setExitHintVisible(false), 2000);
    }).then((unreg) => {
      cleanupListener = unreg;
    });

    return () => {
      cleanupPlatform();
      if (cleanupListener) void cleanupListener();
    };
  }, []);

  useEffect(() => {
    const unregModals = registerBackHandler('modals', () => {
      if (paletteOpen) {
        setPaletteOpen(false);
        return true;
      }
      if (settingsOpen) {
        setSettingsOpen(false);
        return true;
      }
      if (themeModalOpen) {
        setThemeModalOpen(false);
        return true;
      }
      if (langModalOpen) {
        setLangModalOpen(false);
        return true;
      }
      if (welcomeModalOpen) {
        setWelcomeModalOpen(false);
        return true;
      }
      return false;
    });

    const unregAi = registerBackHandler('ai-drawer', () => {
      if (aiOpen) {
        setAiOpen(false);
        return true;
      }
      return false;
    });

    const unregSidebar = registerBackHandler('mobile-sidebar', () => {
      if (sidebarOpen) {
        setSidebarOpen(false);
        return true;
      }
      return false;
    });

    const unregRun = registerBackHandler('active-run', () => {
      if (isRunning) {
        handleStopExecution();
        return true;
      }
      return false;
    });

    return () => {
      unregRun();
      unregSidebar();
      unregAi();
      unregModals();
    };
  }, [
    paletteOpen,
    settingsOpen,
    themeModalOpen,
    langModalOpen,
    welcomeModalOpen,
    aiOpen,
    isMobileViewport,
    isLandscapePhone,
    sidebarOpen,
    isRunning,
    handleStopExecution,
  ]);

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

    void workspaceFs.writeFileNow(workspaceTarget, newFile.name, newFile.content).catch(() => {});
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
    const targetFile = files.find((f) => f.id === id);
    if (targetFile) {
      void workspaceFs.deleteFile(workspaceTarget, targetFile.name).catch(() => {});
    }
    const remaining = files.filter((f) => f.id !== id);
    setFiles(remaining);
    setOpenTabIds((prev) => prev.filter((tid) => tid !== id));
    if (activeFileId === id) {
      setActiveFileId(remaining[0].id);
    }
  };

  const handleRenameSubmit = (id: string) => {
    const trimmed = renameDraft.trim();
    const targetFile = files.find((f) => f.id === id);
    if (trimmed && targetFile && trimmed !== targetFile.name) {
      const detected = detectLanguageFromFilename(trimmed);
      void workspaceFs.renameFile(workspaceTarget, targetFile.name, trimmed).catch(() => {});
      setFiles((prev) =>
        prev.map((f) =>
          f.id === id ? { ...f, name: trimmed, languageId: detected.id } : f
        )
      );
    }
    setRenamingFileId(null);
    setRenameDraft('');
  };

  const handleDownloadActive = async () => {
    if (isTauriRuntime()) {
      try {
        const dialog = await import('@tauri-apps/plugin-dialog');
        const fsMod = await import('@tauri-apps/plugin-fs');
        const dest = await dialog.save({
          defaultPath: activeFile.name,
          title: `Export ${activeFile.name}`,
        });
        if (typeof dest === 'string' && dest.trim()) {
          await fsMod.writeTextFile(dest, activeFile.content);
        }
        return;
      } catch {
        // fallback below
      }
    }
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
    const vertical = isMobileViewport && !isLandscapePhone;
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

  const handleManualSelectTheme = useCallback((nextThemeId: ThemeId) => {
    setFollowSystemTheme(false);
    setThemeId(nextThemeId);
  }, []);

  const cycleTheme = () => {
    const idx = STUDIO_THEMES.findIndex((t) => t.id === themeId);
    const next = STUDIO_THEMES[(idx + 1) % STUDIO_THEMES.length];
    setFollowSystemTheme(false);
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
  const isRunnable =
    activeLanguage.previewInBrowser ||
    Boolean(activeCapability?.available) ||
    Boolean(runtimeInfo?.available);
  const backendLabel = activeCapability?.versionLabel || runtimeInfo?.version;
  const hasRuntimeError = Boolean(
    executionResult && (executionResult.exitCode !== 0 || executionResult.stderr)
  );
  const isTouchPane = isMobileViewport || isLandscapePhone;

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
                  title="Velora — Click to replay Founder intro"
                >
                  <span className="brand-badge">
                    <StudioLogo size={30} variant="circle" />
                  </span>
                  <div className="brand-text-col">
                    <div className="brand-name">Velora</div>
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
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  {isTauriRuntime() && (
                    <button
                      className="icon-btn-xs"
                      onClick={() => void handleOpenExternalFolder()}
                      title="Open Folder on Disk"
                    >
                      <FolderOpen size={12} />
                    </button>
                  )}
                  <button
                    className="icon-btn-xs"
                    onClick={() => setCreatingFile(true)}
                    title="New File"
                  >
                    <Plus size={13} />
                  </button>
                </div>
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
                <button
                  className="sidebar-nav-pill"
                  onClick={() => {
                    setSettingsOpen(true);
                    setSidebarOpen(false);
                  }}
                >
                  <Settings size={14} />
                  <span>Settings</span>
                </button>
              </div>

              <div className="sidebar-footer">
                <div className="runtime-card">
                  <div className="runtime-card-row">
                    <span className="runtime-label">Active Runtime</span>
                    <span className={`runtime-pill ${isRunnable ? 'ok' : 'muted'}`}>
                      {activeLanguage.previewInBrowser
                        ? 'Live Browser'
                        : isRunnable
                        ? 'Ready'
                        : 'Syntax'}
                    </span>
                  </div>
                  <div className="runtime-version">
                    {backendLabel || `${activeLanguage.name} Editor`}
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
                  title="Velora — Click to replay Founder intro"
                  onClick={() => setSplashOpen(true)}
                >
                  <StudioLogo size={22} variant="circle" />
                  <span>Velora</span>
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
                  className="icon-btn-sm"
                  onClick={() => setSettingsOpen(true)}
                  title="Settings"
                  aria-label="Settings"
                >
                  <Settings size={15} />
                </button>

                <button
                  className="primary-run-cta"
                  onClick={() => void handleRun()}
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
                      onClick={() => handleSelectFile(f.id)}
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
                  title="New file from 27 languages"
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
            {/* CodeMirror 6 Editor Card */}
            <div
              className="workspace-editor-card"
              style={
                isMobileViewport && !isLandscapePhone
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
                      onClick={() => void handleDownloadActive()}
                      title={`Export ${activeFile.name}`}
                      aria-label={`Export ${activeFile.name}`}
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
                  languageId={activeFile.languageId}
                  themeId={themeId}
                  fontSize={fontSize}
                  wordWrap={wordWrap}
                  predictionEnabled={predictionEnabled}
                  isMobile={isTouchPane}
                  errorLines={executionResult?.errorLines}
                  aiIssues={aiIssues}
                  jumpToLineRequest={jumpToLineRequest}
                  onChange={handleUpdateContent}
                  onRunShortcut={() => void handleRun()}
                  onCursorChange={handleCursorChange}
                  onSelectionChange={setSelectedCode}
                  onDiagnosticsCount={setDiagnosticsCount}
                />
              </Suspense>

              {/* Editor Status Bar (hidden in Focus mode) */}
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
                          <span>
                            {diagnosticsCount} issue{diagnosticsCount > 1 ? 's' : ''}
                          </span>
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

            {/* Smooth Draggable Splitter */}
            <div
              className="workspace-resizer"
              onPointerDown={startWorkspaceResize}
              role="separator"
              aria-orientation={
                isMobileViewport && !isLandscapePhone ? 'horizontal' : 'vertical'
              }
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
                    onRun={() => void handleRun()}
                    onClearOutput={handleClearOutput}
                    onJumpToLine={handleJumpToLine}
                    onExplainErrorWithAi={() => void handleRunAiAction('fix-error')}
                    languageName={activeLanguage.name}
                    runtimeAvailable={isRunnable}
                    backendLabel={backendLabel}
                    sabSupported={sabSupported}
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
                      onRun={() => void handleRun()}
                      onClearOutput={handleClearOutput}
                      onJumpToLine={handleJumpToLine}
                      onExplainErrorWithAi={() => void handleRunAiAction('fix-error')}
                      languageName={activeLanguage.name}
                      runtimeAvailable={isRunnable}
                      backendLabel={backendLabel}
                      sabSupported={sabSupported}
                    />
                  </div>
                </div>
              )}

              {/* Lower-Right Floating Theme & AI Buttons in Output Region (hidden in Focus mode) */}
              {!isFocusMode && (
                <div
                  className="floating-output-dock"
                  role="group"
                  aria-label="Theme and Offline AI Copilot quick actions"
                >
                  <button
                    type="button"
                    className={`floating-fab-btn theme-fab ${activeTheme.animated ? 'is-animated-theme' : ''}`}
                    onClick={() => setThemeModalOpen(true)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      cycleTheme();
                    }}
                    title={`Themes: ${followSystemTheme ? `Auto (${activeTheme.name})` : activeTheme.name} (Right-click to quick cycle)`}
                    aria-label="Workspace Themes"
                  >
                    <Palette size={18} />
                  </button>
                  <button
                    type="button"
                    className={`floating-fab-btn ai-fab ${aiOpen ? 'is-active' : ''}`}
                    onClick={() => setAiOpen((v) => !v)}
                    title="Offline AI Copilot: Spot Errors, Explain Code, Assist (Ctrl+Shift+A)"
                    aria-label="Offline AI Copilot"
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

        {/* Offline AI Copilot Side Drawer (hidden in Focus mode) */}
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
              onRunAction={(actionMode, prompt) => void handleRunAiAction(actionMode, prompt)}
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
            followSystemTheme={followSystemTheme}
            onToggleFollowSystem={setFollowSystemTheme}
            onSelectTheme={handleManualSelectTheme}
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
            onChooseLanguage={(lang) => void handleStartFreshWorkspace(lang)}
            onDismiss={handleDismissWelcome}
          />
        )}

        {paletteOpen && (
          <CommandPalette
            open={paletteOpen}
            files={files}
            onClose={() => setPaletteOpen(false)}
            onSelectFile={handleSelectFile}
            onSelectTheme={handleManualSelectTheme}
            onSelectLanguage={(lang) => handleSelectLanguage(lang, true)}
            onSetMode={setMode}
            onRun={() => void handleRun()}
            onAiAction={(actionMode) => void handleRunAiAction(actionMode)}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}

        {settingsOpen && (
          <SettingsModal
            open={settingsOpen}
            fontSize={fontSize}
            wordWrap={wordWrap}
            fxEnabled={fxEnabled}
            predictionEnabled={predictionEnabled}
            followSystemTheme={followSystemTheme}
            androidUpdateCheckEnabled={androidUpdateCheckEnabled}
            onChangeFontSize={setFontSize}
            onToggleWordWrap={setWordWrap}
            onToggleFx={setFxEnabled}
            onTogglePrediction={setPredictionEnabled}
            onToggleFollowSystemTheme={setFollowSystemTheme}
            onToggleAndroidUpdateCheck={setAndroidUpdateCheckEnabled}
            onCheckUpdates={() =>
              checkForUpdates({
                explicit: true,
                androidUpdateCheckEnabled,
              })
            }
            onInstallUpdate={(onProgress) => installUpdateAndRelaunch(onProgress)}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </Suspense>

      {availableUpdate?.available && (
        <div
          className="velora-exit-toast"
          style={{
            pointerEvents: 'auto',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            borderRadius: 12,
          }}
          role="status"
          aria-live="polite"
        >
          <span>Velora v{availableUpdate.latestVersion} is available</span>
          {availableUpdate.installAvailable ? (
            <button
              type="button"
              className="text-chip-btn"
              disabled={installingUpdate}
              onClick={() => {
                setInstallingUpdate(true);
                void installUpdateAndRelaunch().catch(() => setInstallingUpdate(false));
              }}
            >
              {installingUpdate ? 'Installing...' : 'Install & Relaunch'}
            </button>
          ) : (
            availableUpdate.releaseUrl && (
              <button
                type="button"
                className="text-chip-btn"
                onClick={() => {
                  const url = availableUpdate.releaseUrl!;
                  if (isTauriRuntime()) {
                    void import('@tauri-apps/plugin-opener')
                      .then(({ openUrl }) => openUrl(url))
                      .catch(() => window.open(url, '_blank', 'noopener,noreferrer'));
                  } else {
                    window.open(url, '_blank', 'noopener,noreferrer');
                  }
                }}
              >
                View Release
              </button>
            )
          )}
          <button
            type="button"
            className="text-chip-btn"
            onClick={() => setAvailableUpdate(null)}
            aria-label="Dismiss update notification"
          >
            Dismiss
          </button>
        </div>
      )}

      {exitHintVisible && (
        <div className="velora-exit-toast" role="status" aria-live="polite">
          Press back again to exit Velora
        </div>
      )}

      {/* Velora Founder Startup Animation */}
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
