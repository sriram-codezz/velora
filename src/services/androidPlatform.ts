import { isTauriRuntime } from '../storage/workspaceFs';

export type BackHandler = () => boolean | Promise<boolean>;

interface RegisteredBackEntry {
  id: string;
  handler: BackHandler;
}

interface RawAndroidInsets {
  top?: number | string;
  bottom?: number | string;
  left?: number | string;
  right?: number | string;
  sat?: number | string;
  sab?: number | string;
  sal?: number | string;
  sar?: number | string;
}

interface VeloraWindowBridge extends Window {
  __VELORA_ANDROID_INSETS__?: RawAndroidInsets;
  VeloraInsets?: {
    getInsetsJson?: () => string;
  };
}

const backStack: RegisteredBackEntry[] = [];
let listenerInitialized = false;
let unregisterListener: (() => Promise<void>) | null = null;
let lastBackExitPromptAt = 0;
let platformInitialized = false;

export function registerBackHandler(id: string, handler: BackHandler): () => void {
  const existingIdx = backStack.findIndex((item) => item.id === id);
  if (existingIdx !== -1) {
    backStack.splice(existingIdx, 1);
  }
  backStack.push({ id, handler });

  return () => {
    const idx = backStack.findIndex((item) => item.id === id);
    if (idx !== -1) {
      backStack.splice(idx, 1);
    }
  };
}

export async function dispatchBackPress(): Promise<boolean> {
  for (let i = backStack.length - 1; i >= 0; i--) {
    const handled = await backStack[i].handler();
    if (handled) {
      return true;
    }
  }
  return false;
}

export async function initAndroidBackButton(onExitHint?: () => void): Promise<() => Promise<void>> {
  if (!isTauriRuntime()) {
    return async () => {};
  }
  if (listenerInitialized && unregisterListener) {
    return unregisterListener;
  }

  try {
    const appApi = await import('@tauri-apps/api/app');
    if (typeof appApi.onBackButtonPress !== 'function') {
      return async () => {};
    }

    listenerInitialized = true;
    const listener = await appApi.onBackButtonPress(async () => {
      const handled = await dispatchBackPress();
      if (handled) return;

      const now = Date.now();
      if (now - lastBackExitPromptAt < 2000) {
        await appApi.exit(0).catch(() => {});
      } else {
        lastBackExitPromptAt = now;
        onExitHint?.();
      }
    });

    unregisterListener = async () => {
      listenerInitialized = false;
      unregisterListener = null;
      await listener.unregister().catch(() => {});
    };
    return unregisterListener;
  } catch {
    return async () => {};
  }
}

export interface SafeAreaInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

function parseInsetValue(val: number | string | undefined): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  if (typeof val === 'string') {
    const n = parseFloat(val);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

export function syncAndroidInsets(): SafeAreaInsets | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  const win = window as VeloraWindowBridge;
  let raw: RawAndroidInsets | null = null;

  try {
    const jsonStr = win.VeloraInsets?.getInsetsJson?.();
    if (typeof jsonStr === 'string' && jsonStr.trim()) {
      raw = JSON.parse(jsonStr) as RawAndroidInsets;
    }
  } catch {
    // ignore malformed bridge JSON
  }

  if (!raw && win.__VELORA_ANDROID_INSETS__) {
    raw = win.__VELORA_ANDROID_INSETS__;
  }

  if (!raw) {
    return null;
  }

  const resolved: SafeAreaInsets = {
    top: parseInsetValue(raw.top ?? raw.sat),
    bottom: parseInsetValue(raw.bottom ?? raw.sab),
    left: parseInsetValue(raw.left ?? raw.sal),
    right: parseInsetValue(raw.right ?? raw.sar),
  };

  const style = document.documentElement?.style;
  if (style) {
    style.setProperty('--sat', `${resolved.top.toFixed(2)}px`);
    style.setProperty('--sab', `${resolved.bottom.toFixed(2)}px`);
    style.setProperty('--sal', `${resolved.left.toFixed(2)}px`);
    style.setProperty('--sar', `${resolved.right.toFixed(2)}px`);
  }

  return resolved;
}

export function initAndroidPlatform(): () => void {
  syncAndroidInsets();

  if (typeof window === 'undefined' || typeof document === 'undefined' || platformInitialized) {
    return () => {};
  }

  platformInitialized = true;
  const onReadyOrResize = () => {
    syncAndroidInsets();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onReadyOrResize, { once: true });
  }
  window.addEventListener('resize', onReadyOrResize, { passive: true });
  window.addEventListener('orientationchange', onReadyOrResize, { passive: true });

  return () => {
    platformInitialized = false;
    document.removeEventListener('DOMContentLoaded', onReadyOrResize);
    window.removeEventListener('resize', onReadyOrResize);
    window.removeEventListener('orientationchange', onReadyOrResize);
  };
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      syncAndroidInsets();
    }, { once: true });
  } else {
    syncAndroidInsets();
  }
}

export function readSafeAreaInsets(): SafeAreaInsets {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') {
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }
  const style = getComputedStyle(document.documentElement);
  const parsePx = (prop: string) => {
    const raw = style.getPropertyValue(prop).trim();
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : 0;
  };
  return {
    top: parsePx('--sat'),
    bottom: parsePx('--sab'),
    left: parsePx('--sal'),
    right: parsePx('--sar'),
  };
}

export function isLandscapePhoneViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(max-height: 540px) and (min-aspect-ratio: 4/3)').matches;
}

export function isMobileOrTouchViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return (
    window.matchMedia('(max-width: 768px)').matches ||
    window.matchMedia('(max-height: 540px) and (min-aspect-ratio: 4/3)').matches
  );
}
