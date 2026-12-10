"use client";

import { create } from "zustand";
import type { ParsedDiagnostic } from "@/lib/execution/error-parser";
import type { ExecutionResult } from "@/lib/execution/provider";
import { DEFAULT_LANGUAGE_ID, getLanguage } from "@/lib/languages";
import { DEFAULT_THEME_ID, type ThemeId, isValidThemeId } from "@/lib/themes/tokens";

export type MobileTab = "editor" | "input" | "output";

export interface RunResultState extends ExecutionResult {
  diagnostics?: ParsedDiagnostic[];
}

interface HydrateOptions {
  initialLanguage?: string;
  initialCode?: string;
  initialStdin?: string;
}

interface CompilerStore {
  language: string;
  codeByLanguage: Record<string, string>;
  stdin: string;
  theme: ThemeId;
  fontSize: number;
  performanceMode: boolean;
  autoDegraded: boolean;
  vimMode: boolean;
  zenMode: boolean;
  isTyping: boolean;
  isRunning: boolean;
  result: RunResultState | null;
  diagnostics: ParsedDiagnostic[];
  mobileTab: MobileTab;
  hydrated: boolean;

  hydrate: (opts?: HydrateOptions) => void;
  setLanguage: (language: string) => void;
  setCode: (language: string, code: string) => void;
  resetCode: (language: string) => void;
  setStdin: (stdin: string) => void;
  setTheme: (theme: ThemeId) => void;
  setFontSize: (fontSize: number) => void;
  setPerformanceMode: (enabled: boolean) => void;
  setAutoDegraded: (degraded: boolean) => void;
  setVimMode: (enabled: boolean) => void;
  setZenMode: (enabled: boolean) => void;
  setIsTyping: (typing: boolean) => void;
  setIsRunning: (isRunning: boolean) => void;
  setResult: (result: RunResultState | null) => void;
  clearOutput: () => void;
  setMobileTab: (tab: MobileTab) => void;
}

const STORAGE_CODE_KEY = "velora-code-v1";
const STORAGE_STDIN_KEY = "velora-stdin-v1";
const STORAGE_THEME_KEY = "velora-theme";
const STORAGE_FONT_KEY = "velora-font-size";
const STORAGE_PERF_KEY = "velora-perf-mode";
const STORAGE_VIM_KEY = "velora-vim-mode";

let codePersistTimer: number | null = null;

function readStorageJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export const useCompilerStore = create<CompilerStore>((set, get) => ({
  language: DEFAULT_LANGUAGE_ID,
  codeByLanguage: {},
  stdin: "",
  theme: DEFAULT_THEME_ID,
  fontSize: 14,
  performanceMode: false,
  autoDegraded: false,
  vimMode: false,
  zenMode: false,
  isTyping: false,
  isRunning: false,
  result: null,
  diagnostics: [],
  mobileTab: "editor",
  hydrated: false,

  hydrate: (opts = {}) => {
    const savedCode = readStorageJson<Record<string, string>>(STORAGE_CODE_KEY, {});
    const savedStdin =
      typeof window !== "undefined"
        ? window.localStorage.getItem(STORAGE_STDIN_KEY) ?? ""
        : "";
    const savedThemeRaw =
      typeof window !== "undefined"
        ? window.localStorage.getItem(STORAGE_THEME_KEY) ?? ""
        : "";
    const savedTheme = isValidThemeId(savedThemeRaw)
      ? savedThemeRaw
      : DEFAULT_THEME_ID;
    const savedFontRaw =
      typeof window !== "undefined"
        ? Number(window.localStorage.getItem(STORAGE_FONT_KEY))
        : 14;
    const fontSize =
      Number.isFinite(savedFontRaw) && savedFontRaw >= 11 && savedFontRaw <= 22
        ? savedFontRaw
        : 14;
    const performanceMode =
      typeof window !== "undefined"
        ? window.localStorage.getItem(STORAGE_PERF_KEY) === "1"
        : false;
    const vimMode =
      typeof window !== "undefined"
        ? window.localStorage.getItem(STORAGE_VIM_KEY) === "1"
        : false;

    const targetLang =
      opts.initialLanguage && getLanguage(opts.initialLanguage)
        ? opts.initialLanguage.toLowerCase()
        : get().language;

    const mergedCode =
      opts.initialCode !== undefined
        ? { ...savedCode, [targetLang]: opts.initialCode }
        : savedCode;
    const mergedStdin =
      opts.initialStdin !== undefined ? opts.initialStdin : savedStdin;

    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-theme", savedTheme);
    }

    set({
      language: targetLang,
      codeByLanguage: mergedCode,
      stdin: mergedStdin,
      theme: savedTheme,
      fontSize,
      performanceMode,
      vimMode,
      hydrated: true,
    });
  },

  setLanguage: (language) => {
    const normalized = language.toLowerCase();
    if (!getLanguage(normalized)) return;
    set({ language: normalized, diagnostics: [] });
  },

  setCode: (language, code) => {
    const next = { ...get().codeByLanguage, [language]: code };
    set({ codeByLanguage: next });
    if (typeof window !== "undefined") {
      if (codePersistTimer) window.clearTimeout(codePersistTimer);
      codePersistTimer = window.setTimeout(() => {
        try {
          window.localStorage.setItem(STORAGE_CODE_KEY, JSON.stringify(next));
        } catch {
          // Ignore quota errors
        }
      }, 400);
    }
  },

  resetCode: (language) => {
    const config = getLanguage(language);
    if (!config) return;
    const next = { ...get().codeByLanguage, [language]: config.template };
    set({ codeByLanguage: next, diagnostics: [] });
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_CODE_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
    }
  },

  setStdin: (stdin) => {
    set({ stdin });
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_STDIN_KEY, stdin);
      } catch {
        // Ignore quota errors
      }
    }
  },

  setTheme: (theme) => {
    set({ theme, autoDegraded: false });
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-theme", theme);
    }
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_THEME_KEY, theme);
      } catch {
        // Ignore quota errors
      }
    }
  },

  setFontSize: (fontSize) => {
    const clamped = Math.min(22, Math.max(11, fontSize));
    set({ fontSize: clamped });
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_FONT_KEY, String(clamped));
      } catch {
        // Ignore quota errors
      }
    }
  },

  setPerformanceMode: (performanceMode) => {
    set({ performanceMode });
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_PERF_KEY, performanceMode ? "1" : "0");
      } catch {
        // Ignore quota errors
      }
    }
  },

  setAutoDegraded: (autoDegraded) => set({ autoDegraded }),

  setVimMode: (vimMode) => {
    set({ vimMode });
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_VIM_KEY, vimMode ? "1" : "0");
      } catch {
        // Ignore quota errors
      }
    }
  },

  setZenMode: (zenMode) => set({ zenMode }),

  setIsTyping: (isTyping) => set({ isTyping }),

  setIsRunning: (isRunning) => set({ isRunning }),

  setResult: (result) =>
    set({
      result,
      diagnostics: result?.diagnostics ?? [],
    }),

  clearOutput: () => set({ result: null, diagnostics: [] }),

  setMobileTab: (mobileTab) => set({ mobileTab }),
}));
