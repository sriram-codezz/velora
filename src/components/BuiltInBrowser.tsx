import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  RotateCw,
  Monitor,
  Tablet,
  Smartphone,
  ExternalLink,
  Terminal,
  Trash2,
  Lock,
  Sparkles,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { marked } from 'marked';
import { BrowserConsoleEntry, WorkspaceFile } from '../types';

interface BuiltInBrowserProps {
  files: WorkspaceFile[];
  activeFile: WorkspaceFile;
  refreshToken: number;
  onSelectFile?: (id: string) => void;
}

type ViewportPreset = 'desktop' | 'tablet' | 'mobile';

const CONSOLE_BRIDGE_SCRIPT = `
<script>
(function() {
  const send = (level, args) => {
    try {
      const msg = Array.from(args).map(a => {
        if (typeof a === 'object') {
          try { return JSON.stringify(a, null, 2); } catch { return String(a); }
        }
        return String(a);
      }).join(' ');
      window.parent.postMessage({ source: 'c-studio-browser', level, message: msg }, '*');
    } catch (_) {}
  };
  const origLog = console.log;
  const origWarn = console.warn;
  const origErr = console.error;
  console.log = function() { send('log', arguments); origLog.apply(console, arguments); };
  console.warn = function() { send('warn', arguments); origWarn.apply(console, arguments); };
  console.error = function() { send('error', arguments); origErr.apply(console, arguments); };
  window.addEventListener('error', function(e) {
    send('error', [e.message + (e.lineno ? ' (line ' + e.lineno + ')' : '')]);
  });
})();
</script>
`;

function injectWorkspaceAssets(html: string, files: WorkspaceFile[]): string {
  let result = html;

  // Replace local <link rel="stylesheet" href="..."> with inline <style>
  result = result.replace(
    /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
    (full, href: string) => {
      const cleanName = href.replace(/^\.\//, '');
      const matched = files.find((f) => f.name === cleanName || f.name.endsWith(`/${cleanName}`));
      if (!matched) return full;
      return `<style data-source="${matched.name}">\n${matched.content}\n</style>`;
    }
  );

  // Also handle href before rel
  result = result.replace(
    /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']stylesheet["'][^>]*\/?>/gi,
    (full, href: string) => {
      const cleanName = href.replace(/^\.\//, '');
      const matched = files.find((f) => f.name === cleanName || f.name.endsWith(`/${cleanName}`));
      if (!matched) return full;
      return `<style data-source="${matched.name}">\n${matched.content}\n</style>`;
    }
  );

  // Replace local <script src="..."></script> with inline <script>
  result = result.replace(
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (full, _before, src: string) => {
      if (/^https?:\/\//i.test(src)) return full;
      const cleanName = src.replace(/^\.\//, '');
      const matched = files.find((f) => f.name === cleanName || f.name.endsWith(`/${cleanName}`));
      if (!matched) return full;
      return `<script data-source="${matched.name}">\n${matched.content}\n</script>`;
    }
  );

  if (result.includes('</head>')) {
    return result.replace('</head>', `${CONSOLE_BRIDGE_SCRIPT}\n</head>`);
  }
  if (result.includes('<body')) {
    return `${CONSOLE_BRIDGE_SCRIPT}\n${result}`;
  }
  return `<!DOCTYPE html><html><head><meta charset="UTF-8" />${CONSOLE_BRIDGE_SCRIPT}</head><body>${result}</body></html>`;
}

export const BuiltInBrowser: React.FC<BuiltInBrowserProps> = memo(({
  files,
  activeFile,
  refreshToken,
  onSelectFile,
}) => {
  const previewableFiles = useMemo(
    () => files.filter((f) => ['html', 'css', 'markdown', 'svg'].includes(f.languageId)),
    [files]
  );

  const [selectedPreviewId, setSelectedPreviewId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<ViewportPreset>('desktop');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [showConsole, setShowConsole] = useState(false);
  const [consoleLogs, setConsoleLogs] = useState<BrowserConsoleEntry[]>([]);
  const [manualReloadKey, setManualReloadKey] = useState(0);
  const [debouncedTick, setDebouncedTick] = useState(0);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  // Determine which file to preview
  const targetFile = useMemo(() => {
    if (['html', 'markdown', 'svg'].includes(activeFile.languageId)) {
      return activeFile;
    }
    if (activeFile.languageId === 'css') {
      const htmlSibling = files.find((f) => f.languageId === 'html');
      return htmlSibling ?? activeFile;
    }
    if (selectedPreviewId) {
      const picked = files.find((f) => f.id === selectedPreviewId);
      if (picked) return picked;
    }
    return files.find((f) => f.languageId === 'html') ?? previewableFiles[0] ?? activeFile;
  }, [activeFile, files, previewableFiles, selectedPreviewId]);

  useEffect(() => {
    if (!autoRefresh) return;
    const t = setTimeout(() => setDebouncedTick((n) => n + 1), 75);
    return () => clearTimeout(t);
  }, [targetFile.content, files, autoRefresh, refreshToken]);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.data?.source === 'c-studio-browser') {
        const entry: BrowserConsoleEntry = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          level: event.data.level || 'log',
          message: String(event.data.message ?? ''),
          timestamp: new Date().toLocaleTimeString([], { hour12: false }),
        };
        setConsoleLogs((prev) => [...prev.slice(-99), entry]);
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  const srcDoc = useMemo(() => {
    // Depend on debouncedTick and manualReloadKey to control refresh
    void debouncedTick;
    void manualReloadKey;

    if (targetFile.languageId === 'html') {
      return injectWorkspaceAssets(targetFile.content, files);
    }

    if (targetFile.languageId === 'css') {
      return injectWorkspaceAssets(
        `<!DOCTYPE html>
<html><head><meta charset="UTF-8" /><style>${targetFile.content}</style></head>
<body>
  <div class="card">
    <span class="pill">CSS Preview</span>
    <h1>${targetFile.name}</h1>
    <p>Create or open an index.html file to preview full page layouts with this stylesheet.</p>
    <button>Sample Button</button>
  </div>
</body></html>`,
        files
      );
    }

    if (targetFile.languageId === 'markdown') {
      const rendered = marked.parse(targetFile.content, { async: false }) as string;
      return `<!DOCTYPE html>
<html><head><meta charset="UTF-8" />
<style>
  body { font-family: 'Inter', system-ui, sans-serif; line-height: 1.65; color: #1e293b; max-width: 760px; margin: 0 auto; padding: 32px 24px; background: #ffffff; }
  h1, h2, h3 { color: #0f172a; margin: 1.2em 0 0.5em; line-height: 1.25; }
  h1 { border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; }
  code { background: #f1f5f9; padding: 2px 6px; border-radius: 6px; font-family: 'JetBrains Mono', monospace; font-size: 0.88em; }
  pre { background: #0f172a; color: #e2e8f0; padding: 14px 16px; border-radius: 12px; overflow-x: auto; }
  pre code { background: transparent; padding: 0; color: inherit; }
  ul, ol { padding-left: 22px; margin: 10px 0; }
  blockquote { border-left: 3px solid #7c3aed; padding-left: 12px; color: #475569; margin: 12px 0; }
</style>
${CONSOLE_BRIDGE_SCRIPT}
</head><body>${rendered}</body></html>`;
    }

    if (targetFile.languageId === 'svg') {
      return `<!DOCTYPE html>
<html><head><meta charset="UTF-8" />
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
    background-image: radial-gradient(#cbd5e1 1px, transparent 1px);
    background-size: 16px 16px; background-color: #f8fafc; }
</style></head><body>${targetFile.content}</body></html>`;
    }

    return `<!DOCTYPE html>
<html><head><meta charset="UTF-8" />
<style>body{font-family:Inter,system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;color:#475569;background:#f8fafc;text-align:center;padding:24px;}</style>
</head><body><div><h3 style="color:#0f172a;margin-bottom:6px;">Built-in Browser Ready</h3><p>Open an <b>.html</b>, <b>.css</b>, <b>.md</b>, or <b>.svg</b> file to preview it live here.</p></div></body></html>`;
  }, [targetFile, files, debouncedTick, manualReloadKey]);

  const handleReload = () => {
    setConsoleLogs([]);
    setManualReloadKey((k) => k + 1);
  };

  const handleOpenExternal = () => {
    const blob = new Blob([srcDoc], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const frameWidth =
    viewport === 'mobile' ? '390px' : viewport === 'tablet' ? '768px' : '100%';

  return (
    <div className="browser-shell">
      {/* Browser Top Chrome */}
      <div className="browser-chrome">
        <div className="browser-nav-btns">
          <button
            className="icon-btn-sm"
            title="Back"
            onClick={() => iframeRef.current?.contentWindow?.history.back()}
          >
            <ChevronLeft size={14} />
          </button>
          <button
            className="icon-btn-sm"
            title="Forward"
            onClick={() => iframeRef.current?.contentWindow?.history.forward()}
          >
            <ChevronRight size={14} />
          </button>
          <button className="icon-btn-sm" title="Reload preview" onClick={handleReload}>
            <RotateCw size={13} />
          </button>
        </div>

        {/* Address Bar */}
        <div className="browser-address-bar">
          <Lock size={12} className="addr-lock" />
          <span className="addr-scheme">studio://preview/</span>
          <select
            className="addr-select"
            value={targetFile.id}
            onChange={(e) => {
              setSelectedPreviewId(e.target.value);
              onSelectFile?.(e.target.value);
            }}
            aria-label="Select HTML preview file"
          >
            {previewableFiles.length > 0 ? (
              previewableFiles.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))
            ) : (
              <option value={targetFile.id}>{targetFile.name}</option>
            )}
          </select>
          <button
            className={`live-pill ${autoRefresh ? 'is-live' : ''}`}
            onClick={() => setAutoRefresh((v) => !v)}
            title="Toggle instant auto-refresh on edit"
          >
            <Sparkles size={11} />
            <span>{autoRefresh ? 'Live' : 'Paused'}</span>
          </button>
        </div>

        {/* Viewport & Tools */}
        <div className="browser-tools">
          <div className="viewport-group" role="group" aria-label="Viewport size">
            <button
              className={`vp-btn ${viewport === 'desktop' ? 'active' : ''}`}
              onClick={() => setViewport('desktop')}
              title="Desktop (100%)"
            >
              <Monitor size={13} />
            </button>
            <button
              className={`vp-btn ${viewport === 'tablet' ? 'active' : ''}`}
              onClick={() => setViewport('tablet')}
              title="Tablet (768px)"
            >
              <Tablet size={13} />
            </button>
            <button
              className={`vp-btn ${viewport === 'mobile' ? 'active' : ''}`}
              onClick={() => setViewport('mobile')}
              title="Mobile (390px)"
            >
              <Smartphone size={13} />
            </button>
          </div>

          <button
            className={`icon-btn-sm console-toggle ${showConsole ? 'active' : ''}`}
            onClick={() => setShowConsole((v) => !v)}
            title="Toggle Browser DevTools Console"
          >
            <Terminal size={13} />
            {consoleLogs.length > 0 && <span className="mini-count">{consoleLogs.length}</span>}
          </button>

          <button
            className="icon-btn-sm"
            onClick={handleOpenExternal}
            title="Open preview in new browser tab"
          >
            <ExternalLink size={13} />
          </button>
        </div>
      </div>

      {/* Rendered Viewport Stage */}
      <div className="browser-stage">
        <div
          className={`browser-viewport-frame ${viewport !== 'desktop' ? 'is-constrained' : ''}`}
          style={{ width: frameWidth }}
        >
          <iframe
            ref={iframeRef}
            title={`Preview: ${targetFile.name}`}
            srcDoc={srcDoc}
            sandbox="allow-scripts allow-modals allow-forms allow-popups"
            className="browser-iframe"
          />
        </div>
      </div>

      {/* Collapsible Browser Console */}
      {showConsole && (
        <div className="browser-console">
          <div className="browser-console-hdr">
            <span>Browser Console ({consoleLogs.length})</span>
            <button
              className="icon-btn-sm"
              onClick={() => setConsoleLogs([])}
              title="Clear console"
            >
              <Trash2 size={12} />
            </button>
          </div>
          <div className="browser-console-body">
            {consoleLogs.length === 0 ? (
              <div className="console-empty">No console messages yet. Use console.log() in your HTML/JS.</div>
            ) : (
              consoleLogs.map((entry) => (
                <div key={entry.id} className={`console-row level-${entry.level}`}>
                  <span className="console-time">{entry.timestamp}</span>
                  <span className="console-lvl">{entry.level}</span>
                  <span className="console-msg">{entry.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
});
