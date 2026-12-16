import type { OpenTabRecord, RunHistoryEntry, WorkspaceMeta } from '../types';
import { isTauriRuntime } from './workspaceFs';

export interface SqlExecuteResult {
  rowsAffected: number;
  lastInsertId?: number;
}

export interface SqlAdapter {
  execute(query: string, bindValues?: unknown[]): Promise<SqlExecuteResult>;
  select<T = Record<string, unknown>>(query: string, bindValues?: unknown[]): Promise<T[]>;
  close?(): Promise<void>;
}

export interface SchemaMigration {
  version: number;
  name: string;
  statements: string[];
}

export const META_DB_URL = 'sqlite:velora_meta.db';

export const METADATA_MIGRATIONS: SchemaMigration[] = [
  {
    version: 1,
    name: 'init_velora_metadata_v1',
    statements: [
      `CREATE TABLE IF NOT EXISTS _schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        root_path TEXT NOT NULL,
        is_external INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_opened_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS open_tabs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        language_id TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 0,
        stdin_draft TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      )`,
      `CREATE TABLE IF NOT EXISTS run_history (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        language_id TEXT NOT NULL,
        backend TEXT NOT NULL,
        exit_code INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        stdout_preview TEXT NOT NULL,
        stderr_preview TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      )`,
      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    ],
  },
];

async function createTauriSqlAdapter(): Promise<SqlAdapter> {
  const { default: Database } = await import('@tauri-apps/plugin-sql');
  const db = await Database.load(META_DB_URL);
  return {
    async execute(query: string, bindValues?: unknown[]) {
      const res = await db.execute(query, bindValues);
      return {
        rowsAffected: res.rowsAffected,
        lastInsertId: res.lastInsertId,
      };
    },
    async select<T = Record<string, unknown>>(query: string, bindValues?: unknown[]) {
      return db.select<T>(query, bindValues);
    },
    async close() {
      await db.close();
    },
  };
}

/**
 * In-memory fallback adapter used exclusively when running outside Tauri
 * (e.g., `npm run dev:web` in a browser without native SQLite).
 */
class MemoryMetadataFallbackAdapter implements SqlAdapter {
  private migrations: Array<{ version: number; name: string; applied_at: number }> = [];
  private workspaces = new Map<string, Record<string, unknown>>();
  private openTabs = new Map<string, Record<string, unknown>>();
  private runHistory = new Map<string, Record<string, unknown>>();
  private settings = new Map<string, Record<string, unknown>>();

  async execute(query: string, bindValues: unknown[] = []): Promise<SqlExecuteResult> {
    const q = query.trim().replace(/\s+/g, ' ');
    const upper = q.toUpperCase();

    if (
      upper.startsWith('CREATE TABLE') ||
      upper.startsWith('PRAGMA') ||
      upper === 'BEGIN' ||
      upper === 'BEGIN IMMEDIATE' ||
      upper === 'COMMIT' ||
      upper === 'ROLLBACK'
    ) {
      return { rowsAffected: 0 };
    }

    if (upper.startsWith('INSERT INTO _SCHEMA_MIGRATIONS')) {
      this.migrations.push({
        version: Number(bindValues[0]),
        name: String(bindValues[1]),
        applied_at: Number(bindValues[2]),
      });
      return { rowsAffected: 1 };
    }

    if (upper.startsWith('INSERT INTO WORKSPACES')) {
      const id = String(bindValues[0]);
      const existing = this.workspaces.get(id);
      this.workspaces.set(id, {
        id,
        name: String(bindValues[1]),
        root_path: String(bindValues[2]),
        is_external: Number(bindValues[3]),
        created_at: existing ? existing.created_at : Number(bindValues[4]),
        last_opened_at: Number(bindValues[5]),
      });
      return { rowsAffected: 1 };
    }

    if (upper.startsWith('UPDATE WORKSPACES SET LAST_OPENED_AT')) {
      const ws = this.workspaces.get(String(bindValues[1]));
      if (ws) {
        ws.last_opened_at = Number(bindValues[0]);
        return { rowsAffected: 1 };
      }
      return { rowsAffected: 0 };
    }

    if (upper.startsWith('DELETE FROM WORKSPACES WHERE ID')) {
      const id = String(bindValues[0]);
      const deleted = this.workspaces.delete(id);
      if (deleted) {
        for (const [tabId, tab] of this.openTabs.entries()) {
          if (tab.workspace_id === id) this.openTabs.delete(tabId);
        }
        for (const [runId, run] of this.runHistory.entries()) {
          if (run.workspace_id === id) this.runHistory.delete(runId);
        }
      }
      return { rowsAffected: deleted ? 1 : 0 };
    }

    if (upper.startsWith('DELETE FROM OPEN_TABS WHERE WORKSPACE_ID')) {
      const wsId = String(bindValues[0]);
      let count = 0;
      for (const [id, tab] of this.openTabs.entries()) {
        if (tab.workspace_id === wsId) {
          this.openTabs.delete(id);
          count++;
        }
      }
      return { rowsAffected: count };
    }

    if (upper.startsWith('INSERT INTO OPEN_TABS')) {
      const id = String(bindValues[0]);
      this.openTabs.set(id, {
        id,
        workspace_id: String(bindValues[1]),
        file_path: String(bindValues[2]),
        language_id: String(bindValues[3]),
        sort_order: Number(bindValues[4]),
        is_active: Number(bindValues[5]),
        stdin_draft: String(bindValues[6]),
        updated_at: Number(bindValues[7]),
      });
      return { rowsAffected: 1 };
    }

    if (upper.startsWith('UPDATE OPEN_TABS SET STDIN_DRAFT')) {
      const tab = this.openTabs.get(String(bindValues[2]));
      if (tab) {
        tab.stdin_draft = String(bindValues[0]);
        tab.updated_at = Number(bindValues[1]);
        return { rowsAffected: 1 };
      }
      return { rowsAffected: 0 };
    }

    if (upper.startsWith('INSERT INTO RUN_HISTORY')) {
      const id = String(bindValues[0]);
      this.runHistory.set(id, {
        id,
        workspace_id: String(bindValues[1]),
        file_path: String(bindValues[2]),
        language_id: String(bindValues[3]),
        backend: String(bindValues[4]),
        exit_code: Number(bindValues[5]),
        duration_ms: Number(bindValues[6]),
        stdout_preview: String(bindValues[7]),
        stderr_preview: String(bindValues[8]),
        created_at: Number(bindValues[9]),
      });
      return { rowsAffected: 1 };
    }

    if (upper.startsWith('DELETE FROM RUN_HISTORY WHERE WORKSPACE_ID')) {
      const wsId = String(bindValues[0]);
      let count = 0;
      for (const [id, run] of this.runHistory.entries()) {
        if (run.workspace_id === wsId) {
          this.runHistory.delete(id);
          count++;
        }
      }
      return { rowsAffected: count };
    }

    if (upper.startsWith('INSERT INTO SETTINGS')) {
      const key = String(bindValues[0]);
      this.settings.set(key, {
        key,
        value: String(bindValues[1]),
        updated_at: Number(bindValues[2]),
      });
      return { rowsAffected: 1 };
    }

    return { rowsAffected: 0 };
  }

  async select<T = Record<string, unknown>>(query: string, bindValues: unknown[] = []): Promise<T[]> {
    const upper = query.trim().replace(/\s+/g, ' ').toUpperCase();

    if (upper.includes('FROM _SCHEMA_MIGRATIONS')) {
      return [...this.migrations].sort((a, b) => a.version - b.version) as unknown as T[];
    }
    if (upper.includes('FROM WORKSPACES')) {
      return Array.from(this.workspaces.values()).sort(
        (a, b) => Number(b.last_opened_at) - Number(a.last_opened_at)
      ) as unknown as T[];
    }
    if (upper.includes('FROM OPEN_TABS')) {
      const wsId = String(bindValues[0]);
      return Array.from(this.openTabs.values())
        .filter((t) => t.workspace_id === wsId)
        .sort((a, b) => Number(a.sort_order) - Number(b.sort_order)) as unknown as T[];
    }
    if (upper.includes('FROM RUN_HISTORY')) {
      const wsId = String(bindValues[0]);
      const limit = Number(bindValues[1] ?? 50);
      return Array.from(this.runHistory.values())
        .filter((r) => r.workspace_id === wsId)
        .sort((a, b) => Number(b.created_at) - Number(a.created_at))
        .slice(0, limit) as unknown as T[];
    }
    if (upper.includes('FROM SETTINGS WHERE KEY')) {
      const row = this.settings.get(String(bindValues[0]));
      return (row ? [row] : []) as unknown as T[];
    }
    if (upper.includes('FROM SETTINGS')) {
      return Array.from(this.settings.values()) as unknown as T[];
    }
    return [];
  }
}

export class MetadataDb {
  private adapter: SqlAdapter | null = null;
  private initPromise: Promise<void> | null = null;
  private initialized = false;

  constructor(adapter?: SqlAdapter) {
    if (adapter) {
      this.adapter = adapter;
    }
  }

  private async getAdapter(): Promise<SqlAdapter> {
    if (this.adapter) return this.adapter;
    this.adapter = isTauriRuntime()
      ? await createTauriSqlAdapter()
      : new MemoryMetadataFallbackAdapter();
    return this.adapter;
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    if (!this.initPromise) {
      this.initPromise = this.runMigrations().then(() => {
        this.initialized = true;
      });
    }
    return this.initPromise;
  }

  private async runMigrations(): Promise<void> {
    const db = await this.getAdapter();
    await db.execute('PRAGMA foreign_keys = ON');
    await db.execute(
      `CREATE TABLE IF NOT EXISTS _schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      )`
    );

    const appliedRows = await db.select<{ version: number }>(
      'SELECT version FROM _schema_migrations ORDER BY version ASC'
    );
    const appliedVersions = new Set(appliedRows.map((r) => Number(r.version)));

    const sorted = [...METADATA_MIGRATIONS].sort((a, b) => a.version - b.version);
    for (const migration of sorted) {
      if (appliedVersions.has(migration.version)) {
        continue;
      }
      await db.execute('BEGIN IMMEDIATE');
      try {
        for (const stmt of migration.statements) {
          await db.execute(stmt);
        }
        await db.execute(
          'INSERT INTO _schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
          [migration.version, migration.name, Date.now()]
        );
        await db.execute('COMMIT');
      } catch (err) {
        try {
          await db.execute('ROLLBACK');
        } catch {
          // ignore rollback failure
        }
        throw err;
      }
    }
  }

  async getAppliedMigrations(): Promise<Array<{ version: number; name: string; appliedAt: number }>> {
    await this.init();
    const db = await this.getAdapter();
    const rows = await db.select<{ version: number; name: string; applied_at: number }>(
      'SELECT version, name, applied_at FROM _schema_migrations ORDER BY version ASC'
    );
    return rows.map((r) => ({
      version: Number(r.version),
      name: String(r.name),
      appliedAt: Number(r.applied_at),
    }));
  }

  async listWorkspaces(): Promise<WorkspaceMeta[]> {
    await this.init();
    const db = await this.getAdapter();
    const rows = await db.select<{
      id: string;
      name: string;
      root_path: string;
      is_external: number;
      created_at: number;
      last_opened_at: number;
    }>('SELECT id, name, root_path, is_external, created_at, last_opened_at FROM workspaces ORDER BY last_opened_at DESC');

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      rootPath: r.root_path,
      isExternal: Number(r.is_external) === 1,
      createdAt: Number(r.created_at),
      lastOpenedAt: Number(r.last_opened_at),
    }));
  }

  async upsertWorkspace(ws: WorkspaceMeta): Promise<void> {
    await this.init();
    const db = await this.getAdapter();
    await db.execute(
      `INSERT INTO workspaces (id, name, root_path, is_external, created_at, last_opened_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         root_path = excluded.root_path,
         is_external = excluded.is_external,
         last_opened_at = excluded.last_opened_at`,
      [ws.id, ws.name, ws.rootPath, ws.isExternal ? 1 : 0, ws.createdAt, ws.lastOpenedAt]
    );
  }

  async touchWorkspace(id: string, openedAt = Date.now()): Promise<void> {
    await this.init();
    const db = await this.getAdapter();
    await db.execute('UPDATE workspaces SET last_opened_at = ? WHERE id = ?', [openedAt, id]);
  }

  async deleteWorkspace(id: string): Promise<void> {
    await this.init();
    const db = await this.getAdapter();
    await db.execute('DELETE FROM workspaces WHERE id = ?', [id]);
  }

  async listOpenTabs(workspaceId: string): Promise<OpenTabRecord[]> {
    await this.init();
    const db = await this.getAdapter();
    const rows = await db.select<{
      id: string;
      workspace_id: string;
      file_path: string;
      language_id: string;
      sort_order: number;
      is_active: number;
      stdin_draft: string;
      updated_at: number;
    }>(
      `SELECT id, workspace_id, file_path, language_id, sort_order, is_active, stdin_draft, updated_at
       FROM open_tabs WHERE workspace_id = ? ORDER BY sort_order ASC`,
      [workspaceId]
    );

    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      filePath: r.file_path,
      languageId: r.language_id,
      sortOrder: Number(r.sort_order),
      isActive: Number(r.is_active) === 1,
      stdinDraft: r.stdin_draft,
      updatedAt: Number(r.updated_at),
    }));
  }

  async saveOpenTabs(workspaceId: string, tabs: OpenTabRecord[]): Promise<void> {
    await this.init();
    const db = await this.getAdapter();
    await db.execute('BEGIN IMMEDIATE');
    try {
      await db.execute('DELETE FROM open_tabs WHERE workspace_id = ?', [workspaceId]);
      for (const tab of tabs) {
        await db.execute(
          `INSERT INTO open_tabs (id, workspace_id, file_path, language_id, sort_order, is_active, stdin_draft, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            tab.id,
            workspaceId,
            tab.filePath,
            tab.languageId,
            tab.sortOrder,
            tab.isActive ? 1 : 0,
            tab.stdinDraft,
            tab.updatedAt,
          ]
        );
      }
      await db.execute('COMMIT');
    } catch (err) {
      try {
        await db.execute('ROLLBACK');
      } catch {
        // ignore rollback failure
      }
      throw err;
    }
  }

  async updateTabStdinDraft(tabId: string, stdinDraft: string): Promise<void> {
    await this.init();
    const db = await this.getAdapter();
    await db.execute('UPDATE open_tabs SET stdin_draft = ?, updated_at = ? WHERE id = ?', [
      stdinDraft,
      Date.now(),
      tabId,
    ]);
  }

  async addRunHistory(entry: RunHistoryEntry): Promise<void> {
    await this.init();
    const db = await this.getAdapter();
    await db.execute(
      `INSERT INTO run_history (
         id, workspace_id, file_path, language_id, backend,
         exit_code, duration_ms, stdout_preview, stderr_preview, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.id,
        entry.workspaceId,
        entry.filePath,
        entry.languageId,
        entry.backend,
        entry.exitCode,
        entry.durationMs,
        entry.stdoutPreview.slice(0, 4096),
        entry.stderrPreview.slice(0, 4096),
        entry.createdAt,
      ]
    );
  }

  async listRunHistory(workspaceId: string, limit = 50): Promise<RunHistoryEntry[]> {
    await this.init();
    const db = await this.getAdapter();
    const rows = await db.select<{
      id: string;
      workspace_id: string;
      file_path: string;
      language_id: string;
      backend: string;
      exit_code: number;
      duration_ms: number;
      stdout_preview: string;
      stderr_preview: string;
      created_at: number;
    }>(
      `SELECT id, workspace_id, file_path, language_id, backend, exit_code, duration_ms, stdout_preview, stderr_preview, created_at
       FROM run_history WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?`,
      [workspaceId, limit]
    );

    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      filePath: r.file_path,
      languageId: r.language_id,
      backend: r.backend,
      exitCode: Number(r.exit_code),
      durationMs: Number(r.duration_ms),
      stdoutPreview: r.stdout_preview,
      stderrPreview: r.stderr_preview,
      createdAt: Number(r.created_at),
    }));
  }

  async clearRunHistory(workspaceId: string): Promise<void> {
    await this.init();
    const db = await this.getAdapter();
    await db.execute('DELETE FROM run_history WHERE workspace_id = ?', [workspaceId]);
  }

  async getSetting(key: string): Promise<string | null> {
    await this.init();
    const db = await this.getAdapter();
    const rows = await db.select<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
    return rows.length > 0 ? String(rows[0].value) : null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    await this.init();
    const db = await this.getAdapter();
    await db.execute(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
      [key, value, Date.now()]
    );
  }

  async getAllSettings(): Promise<Record<string, string>> {
    await this.init();
    const db = await this.getAdapter();
    const rows = await db.select<{ key: string; value: string }>('SELECT key, value FROM settings');
    const out: Record<string, string> = {};
    for (const row of rows) {
      out[row.key] = String(row.value);
    }
    return out;
  }
}

export const metadataDb = new MetadataDb();
