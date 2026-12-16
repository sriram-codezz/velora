import type { WorkspaceFile } from '../types';

export class PathTraversalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathTraversalError';
  }
}

export interface FsDirEntry {
  name: string;
  isDirectory: boolean;
  isFile: boolean;
}

export interface FsAdapter {
  readTextFile(path: string, useAppLocalData: boolean): Promise<string>;
  writeTextFile(path: string, content: string, useAppLocalData: boolean): Promise<void>;
  mkdir(path: string, useAppLocalData: boolean): Promise<void>;
  remove(path: string, useAppLocalData: boolean, recursive?: boolean): Promise<void>;
  exists(path: string, useAppLocalData: boolean): Promise<boolean>;
  readDir(path: string, useAppLocalData: boolean): Promise<FsDirEntry[]>;
  rename(oldPath: string, newPath: string, useAppLocalData: boolean): Promise<void>;
}

export interface WorkspaceTarget {
  workspaceId: string;
  rootPath: string;
  isExternal: boolean;
}

export function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__)
  );
}

/**
 * Sanitizes a relative file path inside a workspace.
 * Rejects empty paths, NUL bytes, leading `/` or `\`, Windows drive letters,
 * `..` / `.` traversal segments, and backslashes escaping the workspace root.
 */
export function sanitizeRelativePath(rawPath: string): string {
  if (typeof rawPath !== 'string') {
    throw new PathTraversalError('Workspace file path must be a string.');
  }
  if (rawPath.includes('\0')) {
    throw new PathTraversalError('Path contains NUL byte.');
  }

  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new PathTraversalError('Workspace file path cannot be empty.');
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    throw new PathTraversalError(`Absolute path is not allowed: "${rawPath}"`);
  }
  if (/^[A-Za-z]:/.test(trimmed)) {
    throw new PathTraversalError(`Drive-qualified path is not allowed: "${rawPath}"`);
  }
  if (trimmed.includes('\\')) {
    throw new PathTraversalError(`Backslashes are not allowed in workspace relative paths: "${rawPath}"`);
  }

  const segments = trimmed.split('/').filter((seg) => seg.length > 0);
  if (segments.length === 0) {
    throw new PathTraversalError('Workspace file path cannot be empty.');
  }

  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      throw new PathTraversalError(`Path traversal segment "${seg}" is not allowed: "${rawPath}"`);
    }
    if (/[\x00-\x1f]/.test(seg)) {
      throw new PathTraversalError('Path contains control characters.');
    }
  }

  return segments.join('/');
}

export function sanitizeWorkspaceId(workspaceId: string): string {
  const cleaned = workspaceId.trim();
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(cleaned)) {
    throw new PathTraversalError(`Invalid workspace ID: "${workspaceId}"`);
  }
  return cleaned;
}

async function createTauriFsAdapter(): Promise<FsAdapter> {
  const fsMod = await import('@tauri-apps/plugin-fs');
  const { BaseDirectory } = fsMod;

  const opts = (useAppLocalData: boolean, extra?: Record<string, unknown>) =>
    useAppLocalData ? { baseDir: BaseDirectory.AppLocalData, ...extra } : { ...extra };

  return {
    async readTextFile(path, useAppLocalData) {
      return fsMod.readTextFile(path, opts(useAppLocalData));
    },
    async writeTextFile(path, content, useAppLocalData) {
      return fsMod.writeTextFile(path, content, opts(useAppLocalData));
    },
    async mkdir(path, useAppLocalData) {
      await fsMod.mkdir(path, opts(useAppLocalData, { recursive: true }));
    },
    async remove(path, useAppLocalData, recursive = false) {
      await fsMod.remove(path, opts(useAppLocalData, { recursive }));
    },
    async exists(path, useAppLocalData) {
      return fsMod.exists(path, opts(useAppLocalData));
    },
    async readDir(path, useAppLocalData) {
      const entries = await fsMod.readDir(path, opts(useAppLocalData));
      return entries.map((e) => ({
        name: e.name,
        isDirectory: e.isDirectory,
        isFile: e.isFile,
      }));
    },
    async rename(oldPath, newPath, useAppLocalData) {
      if (useAppLocalData) {
        await fsMod.rename(oldPath, newPath, {
          oldPathBaseDir: BaseDirectory.AppLocalData,
          newPathBaseDir: BaseDirectory.AppLocalData,
        });
      } else {
        await fsMod.rename(oldPath, newPath);
      }
    },
  };
}

export class MemoryFsAdapter implements FsAdapter {
  private files = new Map<string, string>();
  private dirs = new Set<string>(['']);

  private key(path: string, useAppLocalData: boolean): string {
    const norm = path.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '');
    return `${useAppLocalData ? 'app:' : 'ext:'}${norm}`;
  }

  async readTextFile(path: string, useAppLocalData: boolean): Promise<string> {
    const k = this.key(path, useAppLocalData);
    const val = this.files.get(k);
    if (val === undefined) {
      throw new Error(`ENOENT: file not found: ${path}`);
    }
    return val;
  }

  async writeTextFile(path: string, content: string, useAppLocalData: boolean): Promise<void> {
    const k = this.key(path, useAppLocalData);
    const parent = k.slice(0, Math.max(0, k.lastIndexOf('/')));
    this.dirs.add(parent);
    this.files.set(k, content);
  }

  async mkdir(path: string, useAppLocalData: boolean): Promise<void> {
    this.dirs.add(this.key(path, useAppLocalData));
  }

  async remove(path: string, useAppLocalData: boolean, recursive = false): Promise<void> {
    const k = this.key(path, useAppLocalData);
    if (this.files.delete(k)) return;
    if (recursive) {
      const prefix = `${k}/`;
      for (const fileKey of Array.from(this.files.keys())) {
        if (fileKey.startsWith(prefix)) this.files.delete(fileKey);
      }
      this.dirs.delete(k);
    }
  }

  async exists(path: string, useAppLocalData: boolean): Promise<boolean> {
    const k = this.key(path, useAppLocalData);
    return this.files.has(k) || this.dirs.has(k);
  }

  async readDir(path: string, useAppLocalData: boolean): Promise<FsDirEntry[]> {
    const base = this.key(path, useAppLocalData);
    const prefix = `${base}/`;
    const seen = new Map<string, FsDirEntry>();
    for (const fileKey of this.files.keys()) {
      if (!fileKey.startsWith(prefix)) continue;
      const rest = fileKey.slice(prefix.length);
      const slashIdx = rest.indexOf('/');
      if (slashIdx === -1) {
        seen.set(rest, { name: rest, isDirectory: false, isFile: true });
      } else {
        const dirName = rest.slice(0, slashIdx);
        if (!seen.has(dirName)) {
          seen.set(dirName, { name: dirName, isDirectory: true, isFile: false });
        }
      }
    }
    return Array.from(seen.values());
  }

  async rename(oldPath: string, newPath: string, useAppLocalData: boolean): Promise<void> {
    const oldK = this.key(oldPath, useAppLocalData);
    const newK = this.key(newPath, useAppLocalData);
    const content = this.files.get(oldK);
    if (content === undefined) {
      throw new Error(`ENOENT: file not found: ${oldPath}`);
    }
    this.files.delete(oldK);
    this.files.set(newK, content);
  }
}

interface PendingWrite {
  target: WorkspaceTarget;
  relativePath: string;
  content: string;
  timer: ReturnType<typeof setTimeout>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

export class WorkspaceFs {
  private adapter: FsAdapter | null = null;
  private adapterPromise: Promise<FsAdapter> | null = null;
  private pendingWrites = new Map<string, PendingWrite>();
  private readonly defaultDebounceMs: number;

  constructor(adapter?: FsAdapter, defaultDebounceMs = 450) {
    if (adapter) {
      this.adapter = adapter;
    }
    this.defaultDebounceMs = defaultDebounceMs;
  }

  private async getAdapter(): Promise<FsAdapter> {
    if (this.adapter) return this.adapter;
    if (!this.adapterPromise) {
      this.adapterPromise = isTauriRuntime()
        ? createTauriFsAdapter()
        : Promise.resolve(new MemoryFsAdapter());
    }
    this.adapter = await this.adapterPromise;
    return this.adapter;
  }

  private resolveTargetPath(target: WorkspaceTarget, relativePath: string): {
    fullPath: string;
    useAppLocalData: boolean;
    cleanRel: string;
  } {
    const cleanRel = sanitizeRelativePath(relativePath);
    if (target.isExternal) {
      const base = target.rootPath.replace(/\/+$/, '');
      if (!base) {
        throw new PathTraversalError('External workspace rootPath cannot be empty.');
      }
      return {
        fullPath: `${base}/${cleanRel}`,
        useAppLocalData: false,
        cleanRel,
      };
    }

    const wsId = sanitizeWorkspaceId(target.workspaceId);
    return {
      fullPath: `workspaces/${wsId}/${cleanRel}`,
      useAppLocalData: true,
      cleanRel,
    };
  }

  private resolveWorkspaceRoot(target: WorkspaceTarget): {
    rootPath: string;
    useAppLocalData: boolean;
  } {
    if (target.isExternal) {
      const base = target.rootPath.replace(/\/+$/, '');
      if (!base) {
        throw new PathTraversalError('External workspace rootPath cannot be empty.');
      }
      return { rootPath: base, useAppLocalData: false };
    }
    const wsId = sanitizeWorkspaceId(target.workspaceId);
    return { rootPath: `workspaces/${wsId}`, useAppLocalData: true };
  }

  private pendingKey(target: WorkspaceTarget, cleanRel: string): string {
    return `${target.isExternal ? target.rootPath : target.workspaceId}::${cleanRel}`;
  }

  async ensureWorkspaceDir(target: WorkspaceTarget): Promise<void> {
    const adapter = await this.getAdapter();
    const { rootPath, useAppLocalData } = this.resolveWorkspaceRoot(target);
    await adapter.mkdir(rootPath, useAppLocalData);
  }

  async writeFileNow(target: WorkspaceTarget, relativePath: string, content: string): Promise<void> {
    const adapter = await this.getAdapter();
    const { fullPath, useAppLocalData, cleanRel } = this.resolveTargetPath(target, relativePath);
    const key = this.pendingKey(target, cleanRel);

    const existing = this.pendingWrites.get(key);
    if (existing) {
      clearTimeout(existing.timer);
      this.pendingWrites.delete(key);
      existing.resolve();
    }

    const lastSlash = fullPath.lastIndexOf('/');
    if (lastSlash > 0) {
      await adapter.mkdir(fullPath.slice(0, lastSlash), useAppLocalData);
    }
    await adapter.writeTextFile(fullPath, content, useAppLocalData);
  }

  scheduleWrite(
    target: WorkspaceTarget,
    relativePath: string,
    content: string,
    delayMs = this.defaultDebounceMs
  ): Promise<void> {
    const { cleanRel } = this.resolveTargetPath(target, relativePath);
    const key = this.pendingKey(target, cleanRel);

    const prev = this.pendingWrites.get(key);
    if (prev) {
      clearTimeout(prev.timer);
      prev.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingWrites.delete(key);
        this.writeFileNow(target, cleanRel, content).then(resolve, reject);
      }, delayMs);

      this.pendingWrites.set(key, {
        target,
        relativePath: cleanRel,
        content,
        timer,
        resolve,
        reject,
      });
    });
  }

  async flushAll(): Promise<void> {
    const pending = Array.from(this.pendingWrites.values());
    this.pendingWrites.clear();
    await Promise.all(
      pending.map(async (item) => {
        clearTimeout(item.timer);
        try {
          await this.writeFileNow(item.target, item.relativePath, item.content);
          item.resolve();
        } catch (err) {
          item.reject(err);
        }
      })
    );
  }

  async readFile(target: WorkspaceTarget, relativePath: string): Promise<string> {
    const adapter = await this.getAdapter();
    const { fullPath, useAppLocalData } = this.resolveTargetPath(target, relativePath);
    return adapter.readTextFile(fullPath, useAppLocalData);
  }

  async deleteFile(target: WorkspaceTarget, relativePath: string): Promise<void> {
    const adapter = await this.getAdapter();
    const { fullPath, useAppLocalData, cleanRel } = this.resolveTargetPath(target, relativePath);
    const key = this.pendingKey(target, cleanRel);
    const prev = this.pendingWrites.get(key);
    if (prev) {
      clearTimeout(prev.timer);
      this.pendingWrites.delete(key);
      prev.resolve();
    }
    await adapter.remove(fullPath, useAppLocalData, false);
  }

  async renameFile(
    target: WorkspaceTarget,
    oldRelativePath: string,
    newRelativePath: string
  ): Promise<void> {
    await this.flushAll();
    const adapter = await this.getAdapter();
    const oldLoc = this.resolveTargetPath(target, oldRelativePath);
    const newLoc = this.resolveTargetPath(target, newRelativePath);
    if (oldLoc.useAppLocalData !== newLoc.useAppLocalData) {
      throw new PathTraversalError('Cannot rename across storage roots.');
    }
    const lastSlash = newLoc.fullPath.lastIndexOf('/');
    if (lastSlash > 0) {
      await adapter.mkdir(newLoc.fullPath.slice(0, lastSlash), newLoc.useAppLocalData);
    }
    await adapter.rename(oldLoc.fullPath, newLoc.fullPath, oldLoc.useAppLocalData);
  }

  async fileExists(target: WorkspaceTarget, relativePath: string): Promise<boolean> {
    const adapter = await this.getAdapter();
    const { fullPath, useAppLocalData } = this.resolveTargetPath(target, relativePath);
    return adapter.exists(fullPath, useAppLocalData);
  }

  async listFiles(
    target: WorkspaceTarget,
    detectLanguage: (filename: string) => string
  ): Promise<WorkspaceFile[]> {
    const adapter = await this.getAdapter();
    const { rootPath, useAppLocalData } = this.resolveWorkspaceRoot(target);
    const rootExists = await adapter.exists(rootPath, useAppLocalData);
    if (!rootExists) {
      return [];
    }

    const collected: WorkspaceFile[] = [];
    const walk = async (dirPath: string, relPrefix: string): Promise<void> => {
      const entries = await adapter.readDir(dirPath, useAppLocalData);
      for (const entry of entries) {
        if (!entry.name || entry.name.startsWith('.git') || entry.name === 'node_modules') {
          continue;
        }
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        const full = `${dirPath}/${entry.name}`;
        if (entry.isDirectory) {
          await walk(full, rel);
        } else if (entry.isFile) {
          const cleanRel = sanitizeRelativePath(rel);
          const content = await adapter.readTextFile(full, useAppLocalData);
          collected.push({
            id: `${target.workspaceId}:${cleanRel}`,
            name: cleanRel,
            languageId: detectLanguage(cleanRel),
            content,
            updatedAt: Date.now(),
          });
        }
      }
    };

    await walk(rootPath, '');
    collected.sort((a, b) => a.name.localeCompare(b.name));
    return collected;
  }

  async seedFilesIfEmpty(
    target: WorkspaceTarget,
    seedFiles: WorkspaceFile[],
    detectLanguage: (filename: string) => string
  ): Promise<WorkspaceFile[]> {
    await this.ensureWorkspaceDir(target);
    const existing = await this.listFiles(target, detectLanguage);
    if (existing.length > 0) {
      return existing;
    }
    for (const file of seedFiles) {
      await this.writeFileNow(target, file.name, file.content);
    }
    return seedFiles.map((f) => ({
      ...f,
      name: sanitizeRelativePath(f.name),
    }));
  }
}

export async function openExternalFolderDialog(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const dialog = await import('@tauri-apps/plugin-dialog');
  const selected = await dialog.open({
    directory: true,
    multiple: false,
    title: 'Open Workspace Folder',
  });
  return typeof selected === 'string' && selected.trim() ? selected : null;
}

export const workspaceFs = new WorkspaceFs();
