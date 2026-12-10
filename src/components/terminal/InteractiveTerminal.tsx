"use client";

import "@xterm/xterm/css/xterm.css";

import { useCallback, useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { Play, PlugZap, Square, Trash2 } from "lucide-react";
import type { LanguageConfig } from "@/lib/languages";

interface InteractiveTerminalProps {
  langConfig: LanguageConfig;
  code: string;
}

export function InteractiveTerminal({
  langConfig,
  code,
}: InteractiveTerminalProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [status, setStatus] = useState<"idle" | "connecting" | "connected" | "error">("idle");
  const [errorNote, setErrorNote] = useState<string | null>(null);

  useEffect(() => {
    if (!hostRef.current) return;

    const styles = getComputedStyle(document.documentElement);
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily:
        styles.getPropertyValue("--font-mono").trim() ||
        "ui-monospace, monospace",
      theme: {
        background: "transparent",
        foreground: styles.getPropertyValue("--color-text").trim() || "#e6edf7",
        cursor: styles.getPropertyValue("--color-accent").trim() || "#38bdf8",
      },
      allowTransparency: true,
      convertEol: true,
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    fit.fit();

    term.writeln(
      "\x1b[90mVelora Interactive Terminal (Piston WebSocket)\x1b[0m",
    );
    term.writeln(
      "\x1b[90mClick 'Start Interactive Run' to stream real-time stdin/stdout.\x1b[0m",
    );

    const dataDisposable = term.onData((data) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "data", stream: "stdin", data }));
      }
    });

    const onResize = () => fit.fit();
    window.addEventListener("resize", onResize, { passive: true });

    termRef.current = term;
    fitRef.current = fit;

    return () => {
      window.removeEventListener("resize", onResize);
      dataDisposable.dispose();
      wsRef.current?.close();
      wsRef.current = null;
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, []);

  const stopSession = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setStatus("idle");
  }, []);

  const startSession = useCallback(() => {
    const term = termRef.current;
    if (!term) return;

    wsRef.current?.close();
    setErrorNote(null);
    setStatus("connecting");
    fitRef.current?.fit();
    term.writeln(`\r\n\x1b[36m▶ Running ${langConfig.fileName}...\x1b[0m`);

    const configuredWsUrl = process.env.NEXT_PUBLIC_PISTON_WS_URL?.trim();
    const isLocalHost =
      typeof window !== "undefined" &&
      (window.location.hostname === "localhost" ||
        window.location.hostname === "127.0.0.1");

    if (!configuredWsUrl && !isLocalHost) {
      setStatus("error");
      setErrorNote(
        "Interactive PTY requires NEXT_PUBLIC_PISTON_WS_URL (wss://...) in your deployment environment. Use Run + Input (stdin) for Python, JavaScript, and TypeScript.",
      );
      term.writeln(
        "\r\n\x1b[33mInteractive PTY is not configured for this deployment. Use Run + Input (stdin).\x1b[0m",
      );
      return;
    }

    const wsUrl = configuredWsUrl || "ws://localhost:2000/api/v2/connect";

    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      setStatus("error");
      setErrorNote(
        err instanceof Error ? err.message : "Failed to open WebSocket.",
      );
      return;
    }

    wsRef.current = ws;

    ws.onopen = () => {
      setStatus("connected");
      ws.send(
        JSON.stringify({
          type: "init",
          language: langConfig.pistonName,
          version: langConfig.pistonVersion,
          files: [{ name: langConfig.fileName, content: code }],
          run_timeout: 10000,
          compile_timeout: 10000,
        }),
      );
      term.focus();
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type?: string;
          stream?: string;
          data?: string;
          stage?: string;
          code?: number;
          message?: string;
        };

        if (msg.type === "data" && typeof msg.data === "string") {
          term.write(msg.data);
        } else if (msg.type === "exit") {
          term.writeln(
            `\r\n\x1b[90m[${msg.stage ?? "run"} exited with code ${msg.code ?? 0}]\x1b[0m`,
          );
          if (msg.stage === "run") {
            ws.close();
          }
        } else if (msg.type === "error" && msg.message) {
          term.writeln(`\r\n\x1b[31mError: ${msg.message}\x1b[0m`);
        }
      } catch {
        term.write(String(event.data));
      }
    };

    ws.onerror = () => {
      setStatus("error");
      setErrorNote(
        `Could not connect to Piston WebSocket (${wsUrl}). Start Piston via \`docker compose up -d\` or use the Console Output + Input (stdin) panel.`,
      );
      term.writeln(
        `\r\n\x1b[33mConnection failed (${wsUrl}). Fallback: use Input (stdin) + Run.\x1b[0m`,
      );
    };

    ws.onclose = () => {
      setStatus((prev) => (prev === "error" ? "error" : "idle"));
      wsRef.current = null;
    };
  }, [code, langConfig.fileName, langConfig.pistonName, langConfig.pistonVersion]);

  return (
    <section aria-label="Interactive terminal" className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center gap-2 text-xs text-text-muted">
          <PlugZap className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          <span className="font-medium text-text">Interactive PTY</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
              status === "connected"
                ? "bg-success/15 text-success"
                : status === "connecting"
                  ? "bg-accent/15 text-accent"
                  : status === "error"
                    ? "bg-warning/15 text-warning"
                    : "bg-surface-elevated text-text-muted"
            }`}
          >
            {status}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => termRef.current?.clear()}
            title="Clear terminal"
            className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] text-text-muted transition hover:text-text"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            Clear
          </button>

          {status === "connected" || status === "connecting" ? (
            <button
              type="button"
              onClick={stopSession}
              className="inline-flex items-center gap-1 rounded bg-error px-2.5 py-1 text-xs font-semibold text-white transition hover:opacity-90"
            >
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              onClick={startSession}
              className="inline-flex items-center gap-1 rounded bg-accent px-2.5 py-1 text-xs font-semibold text-accent-fg transition hover:opacity-90"
            >
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
              Start Interactive Run
            </button>
          )}
        </div>
      </div>

      {errorNote && (
        <div className="border-b border-warning/30 bg-warning/10 px-3 py-2 text-[11px] text-warning">
          {errorNote}
        </div>
      )}

      <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden p-2" />
    </section>
  );
}
