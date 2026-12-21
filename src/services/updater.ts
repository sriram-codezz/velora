import type { Update } from '@tauri-apps/plugin-updater';
import type { UpdateCheckStatus } from '../components/SettingsModal';
import { isTauriRuntime } from '../storage/workspaceFs';

export const APP_VERSION =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim() ? __APP_VERSION__.trim() : '1.0.0';
export const GITHUB_LATEST_RELEASE_API =
  'https://api.github.com/repos/sriram-codezz/velora/releases/latest';
export const GITHUB_RELEASES_PAGE = 'https://github.com/sriram-codezz/velora/releases/latest';

let cachedRuntimeVersion: string | null = null;

export async function getCurrentAppVersion(): Promise<string> {
  if (cachedRuntimeVersion) return cachedRuntimeVersion;
  if (isTauriRuntime()) {
    try {
      const { getVersion } = await import('@tauri-apps/api/app');
      const v = await getVersion();
      if (v && v.trim()) {
        cachedRuntimeVersion = v.trim();
        return cachedRuntimeVersion;
      }
    } catch {
      // Fallback to build-time APP_VERSION
    }
  }
  return APP_VERSION;
}

export interface UpdateCheckResult extends UpdateCheckStatus {
  flatpakManaged?: boolean;
  installAvailable?: boolean;
  currentVersion?: string;
  date?: string;
  source?: 'tauri-updater' | 'github-releases' | 'flatpak' | 'disabled';
}

export interface UpdateCheckOptions {
  /** True when user explicitly clicked "Check for New Version" in Settings. */
  explicit?: boolean;
  /** True when user opted in to Android / release checks in Settings. */
  androidUpdateCheckEnabled?: boolean;
}

export interface UpdateDownloadProgress {
  event: 'Started' | 'Progress' | 'Finished';
  contentLength?: number;
  chunkLength?: number;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

let pendingDesktopUpdate: Update | null = null;

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const [corePart, prePart] = cleaned.split('-', 2);
  const coreMatch = /^(\d+)\.(\d+)\.(\d+)(?:\+.*)?$/.exec(corePart.split('+')[0]);
  if (!coreMatch) return null;
  return {
    major: Number(coreMatch[1]),
    minor: Number(coreMatch[2]),
    patch: Number(coreMatch[3]),
    prerelease: prePart ? prePart.split('+')[0].split('.') : [],
  };
}

/**
 * Compares two SemVer strings (`a` vs `b`), ignoring a leading `v`.
 * Returns `1` if `a > b`, `-1` if `a < b`, or `0` if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    return a.localeCompare(b);
  }

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  // Release version > prerelease version when major.minor.patch match
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const maxLen = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < maxLen; i++) {
    const segA = pa.prerelease[i];
    const segB = pb.prerelease[i];
    if (segA === undefined) return -1;
    if (segB === undefined) return 1;

    const numA = /^\d+$/.test(segA) ? Number(segA) : null;
    const numB = /^\d+$/.test(segB) ? Number(segB) : null;
    if (numA !== null && numB !== null) {
      if (numA !== numB) return numA > numB ? 1 : -1;
    } else if (numA !== null) {
      return -1;
    } else if (numB !== null) {
      return 1;
    } else if (segA !== segB) {
      return segA > segB ? 1 : -1;
    }
  }
  return 0;
}

export async function isAndroidRuntime(): Promise<boolean> {
  if (isTauriRuntime()) {
    try {
      const osMod = await import('@tauri-apps/plugin-os');
      return osMod.platform() === 'android';
    } catch {
      // Fall back to user-agent detection below
    }
  }
  if (typeof navigator !== 'undefined') {
    return /Android/i.test(navigator.userAgent);
  }
  return false;
}

export async function isFlatpakDesktop(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<boolean>('is_flatpak');
  } catch {
    return false;
  }
}

async function releasePendingDesktopUpdate(): Promise<void> {
  if (pendingDesktopUpdate) {
    try {
      await pendingDesktopUpdate.close();
    } catch {
      // Ignore resource close errors
    }
    pendingDesktopUpdate = null;
  }
}

async function checkDesktopTauriUpdater(explicit: boolean): Promise<UpdateCheckResult> {
  const currentVersion = await getCurrentAppVersion();
  const flatpak = await isFlatpakDesktop();
  if (flatpak) {
    return {
      available: false,
      flatpakManaged: true,
      currentVersion,
      source: 'flatpak',
      notes: 'Updates are managed by Flatpak / Flathub.',
    };
  }

  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check();
    if (!update) {
      await releasePendingDesktopUpdate();
      // On unsigned / package-manager desktop builds where latest.json has no signed entry yet,
      // fall back to GitHub Releases check when the user explicitly clicked "Check for New Version".
      if (explicit) {
        return checkGitHubLatestRelease().catch(() => ({
          available: false,
          currentVersion,
          source: 'tauri-updater' as const,
        }));
      }
      return {
        available: false,
        currentVersion,
        source: 'tauri-updater',
      };
    }

    await releasePendingDesktopUpdate();
    pendingDesktopUpdate = update;

    return {
      available: true,
      latestVersion: update.version.replace(/^v/i, ''),
      currentVersion: update.currentVersion || currentVersion,
      releaseUrl: GITHUB_RELEASES_PAGE,
      notes: update.body,
      date: update.date,
      installAvailable: true,
      source: 'tauri-updater',
    };
  } catch (err) {
    if (explicit) {
      return checkGitHubLatestRelease();
    }
    throw err;
  }
}

interface GitHubReleaseResponse {
  tag_name?: string;
  html_url?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
}

async function checkGitHubLatestRelease(): Promise<UpdateCheckResult> {
  const currentVersion = await getCurrentAppVersion();
  const response = await fetch(GITHUB_LATEST_RELEASE_API, {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
    },
  });

  if (!response.ok) {
    throw new Error(`Release check returned HTTP ${response.status}`);
  }

  const data = (await response.json()) as GitHubReleaseResponse;
  const tag = (data.tag_name ?? '').trim();
  if (!tag) {
    return {
      available: false,
      currentVersion,
      releaseUrl: data.html_url || GITHUB_RELEASES_PAGE,
      source: 'github-releases',
    };
  }

  const latestVersion = tag.replace(/^v/i, '');
  const isNewer = compareSemver(latestVersion, currentVersion) > 0;

  return {
    available: isNewer,
    latestVersion,
    currentVersion,
    releaseUrl: data.html_url || GITHUB_RELEASES_PAGE,
    notes: data.body,
    installAvailable: false,
    source: 'github-releases',
  };
}

/**
 * Checks for Velora updates:
 * - On non-Flatpak desktop Tauri: uses `@tauri-apps/plugin-updater`.
 * - On Flatpak desktop: returns `{ available: false, flatpakManaged: true }`.
 * - On Android / browser fallback: queries GitHub Releases ONLY when `explicit === true`
 *   or `androidUpdateCheckEnabled === true` (off by default to preserve 100% offline behavior).
 */
export async function checkForUpdates(
  options: UpdateCheckOptions = {}
): Promise<UpdateCheckResult> {
  const { explicit = false, androidUpdateCheckEnabled = false } = options;
  const tauri = isTauriRuntime();
  const isAndroid = await isAndroidRuntime();

  if (tauri && !isAndroid) {
    return checkDesktopTauriUpdater(explicit);
  }

  if (!explicit && !androidUpdateCheckEnabled) {
    const currentVersion = await getCurrentAppVersion();
    return {
      available: false,
      currentVersion,
      source: 'disabled',
    };
  }

  return checkGitHubLatestRelease();
}

/**
 * Downloads and installs the pending desktop update via `@tauri-apps/plugin-updater`
 * and relaunches Velora via `@tauri-apps/plugin-process`.
 */
export async function installUpdateAndRelaunch(
  onProgress?: (progress: UpdateDownloadProgress) => void
): Promise<boolean> {
  const tauri = isTauriRuntime();
  const isAndroid = await isAndroidRuntime();
  if (!tauri || isAndroid) {
    return false;
  }
  if (await isFlatpakDesktop()) {
    return false;
  }

  const { check } = await import('@tauri-apps/plugin-updater');
  const update = pendingDesktopUpdate ?? (await check());
  if (!update) {
    return false;
  }

  await update.downloadAndInstall((event) => {
    if (!onProgress) return;
    if (event.event === 'Started') {
      onProgress({ event: 'Started', contentLength: event.data.contentLength });
    } else if (event.event === 'Progress') {
      onProgress({ event: 'Progress', chunkLength: event.data.chunkLength });
    } else if (event.event === 'Finished') {
      onProgress({ event: 'Finished' });
    }
  });

  pendingDesktopUpdate = null;

  const { relaunch } = await import('@tauri-apps/plugin-process');
  await relaunch();
  return true;
}
