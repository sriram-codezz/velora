// @ts-ignore -- node builtins available in Vitest runner without @types/node
import path from 'node:path';
// @ts-ignore -- node builtins available in Vitest runner without @types/node
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-ignore -- sql.js ships JS/WASM without bundled .d.ts
import initSqlJs from 'sql.js';

interface SqlJsExecResult {
  columns: string[];
  values: unknown[][];
}

interface SqlJsStatement {
  bind(values?: unknown[]): boolean;
  step(): boolean;
  getAsObject(): Record<string, unknown>;
  free(): boolean;
}

interface SqlJsDatabase {
  run(sql: string, params?: unknown[]): void;
  exec(sql: string): SqlJsExecResult[];
  prepare(sql: string): SqlJsStatement;
  getRowsModified(): number;
  close(): void;
}
import {
  METADATA_MIGRATIONS,
  MetadataDb,
  type SqlAdapter,
  type SqlExecuteResult,
} from '../storage/metadataDb';
import {
  MemoryFsAdapter,
  PathTraversalError,
  WorkspaceFs,
  sanitizeRelativePath,
  sanitizeWorkspaceId,
  type WorkspaceTarget,
} from '../storage/workspaceFs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SQL_WASM_PATH = path.resolve(__dirname, '../../public/wasm/sql/sql-wasm.wasm');

function wrapSqlJsAsMetadataAdapter(db: SqlJsDatabase): SqlAdapter {
  return {
    async execute(query: string, bindValues: unknown[] = []): Promise<SqlExecuteResult> {
      const normalized = query.trim().toUpperCase();
      if (normalized === 'BEGIN IMMEDIATE') {
        db.run('BEGIN IMMEDIATE');
        return { rowsAffected: 0 };
      }
      if (normalized === 'COMMIT' || normalized === 'ROLLBACK' || normalized === 'BEGIN') {
        db.run(normalized);
        return { rowsAffected: 0 };
      }
      db.run(query, bindValues as (string | number | Uint8Array | null)[]);
      return {
        rowsAffected: db.getRowsModified(),
      };
    },
    async select<T = Record<string, unknown>>(
      query: string,
      bindValues: unknown[] = []
    ): Promise<T[]> {
      const stmt = db.prepare(query);
      try {
        if (bindValues.length > 0) {
          stmt.bind(bindValues as (string | number | Uint8Array | null)[]);
        }
        const rows: T[] = [];
        while (stmt.step()) {
          rows.push(stmt.getAsObject() as T);
        }
        return rows;
      } finally {
        stmt.free();
      }
    },
    async close() {
      db.close();
    },
  };
}

describe('Storage Isolation & Schema Migrations (R1 / AC4)', () => {
  it('applies MetadataDb v1 schema migrations idempotently and performs full CRUD', async () => {
    const SQL = await initSqlJs({ locateFile: () => SQL_WASM_PATH });
    const rawMetaDb = new SQL.Database();
    const metaDb = new MetadataDb(wrapSqlJsAsMetadataAdapter(rawMetaDb));

    await metaDb.init();
    await metaDb.init(); // idempotent re-init

    const migrations = await metaDb.getAppliedMigrations();
    expect(migrations).toHaveLength(METADATA_MIGRATIONS.length);
    expect(migrations[0].version).toBe(1);
    expect(migrations[0].name).toBe('init_velora_metadata_v1');
    expect(migrations[0].appliedAt).toBeGreaterThan(0);

    const now = Date.now();
    await metaDb.upsertWorkspace({
      id: 'ws-alpha',
      name: 'Alpha Project',
      rootPath: 'workspaces/ws-alpha',
      isExternal: false,
      createdAt: now,
      lastOpenedAt: now,
    });
    await metaDb.upsertWorkspace({
      id: 'ws-beta',
      name: 'Beta External',
      rootPath: '/tmp/beta',
      isExternal: true,
      createdAt: now - 1000,
      lastOpenedAt: now - 1000,
    });

    // Update existing workspace via ON CONFLICT DO UPDATE
    await metaDb.upsertWorkspace({
      id: 'ws-alpha',
      name: 'Alpha Renamed',
      rootPath: 'workspaces/ws-alpha',
      isExternal: false,
      createdAt: now,
      lastOpenedAt: now + 500,
    });
    await metaDb.touchWorkspace('ws-beta', now + 1000);

    const workspaces = await metaDb.listWorkspaces();
    expect(workspaces.map((w) => w.id)).toEqual(['ws-beta', 'ws-alpha']);
    expect(workspaces.find((w) => w.id === 'ws-alpha')?.name).toBe('Alpha Renamed');
    expect(workspaces.find((w) => w.id === 'ws-beta')?.isExternal).toBe(true);

    // open_tabs CRUD
    await metaDb.saveOpenTabs('ws-alpha', [
      {
        id: 'tab-2',
        workspaceId: 'ws-alpha',
        filePath: 'util.py',
        languageId: 'python',
        sortOrder: 1,
        isActive: false,
        stdinDraft: '42',
        updatedAt: now,
      },
      {
        id: 'tab-1',
        workspaceId: 'ws-alpha',
        filePath: 'main.c',
        languageId: 'c',
        sortOrder: 0,
        isActive: true,
        stdinDraft: '5\n10 20',
        updatedAt: now,
      },
    ]);
    await metaDb.updateTabStdinDraft('tab-1', 'updated-stdin');
    const tabs = await metaDb.listOpenTabs('ws-alpha');
    expect(tabs.map((t) => t.id)).toEqual(['tab-1', 'tab-2']);
    expect(tabs[0].isActive).toBe(true);
    expect(tabs[0].stdinDraft).toBe('updated-stdin');

    // run_history CRUD
    await metaDb.addRunHistory({
      id: 'run-1',
      workspaceId: 'ws-alpha',
      filePath: 'main.c',
      languageId: 'c',
      backend: 'wasm',
      exitCode: 0,
      durationMs: 120,
      stdoutPreview: 'Sum: 30',
      stderrPreview: '',
      createdAt: now,
    });
    await metaDb.addRunHistory({
      id: 'run-2',
      workspaceId: 'ws-alpha',
      filePath: 'util.py',
      languageId: 'python',
      backend: 'wasm',
      exitCode: 1,
      durationMs: 85,
      stdoutPreview: '',
      stderrPreview: 'ZeroDivisionError',
      createdAt: now + 10,
    });
    const history = await metaDb.listRunHistory('ws-alpha', 10);
    expect(history.map((h) => h.id)).toEqual(['run-2', 'run-1']);
    await metaDb.clearRunHistory('ws-alpha');
    expect(await metaDb.listRunHistory('ws-alpha')).toEqual([]);

    // settings CRUD
    await metaDb.setSetting('themeId', 'midnight');
    await metaDb.setSetting('themeId', 'aurora-borealis');
    await metaDb.setSetting('fontSize', '15');
    expect(await metaDb.getSetting('themeId')).toBe('aurora-borealis');
    expect(await metaDb.getSetting('missing-key')).toBeNull();
    expect(await metaDb.getAllSettings()).toEqual({
      themeId: 'aurora-borealis',
      fontSize: '15',
    });

    // Cascade delete workspace removes tabs
    await metaDb.deleteWorkspace('ws-alpha');
    expect(await metaDb.listOpenTabs('ws-alpha')).toEqual([]);
    expect((await metaDb.listWorkspaces()).map((w) => w.id)).toEqual(['ws-beta']);

    rawMetaDb.close();
  });

  it('supports default MemoryMetadataFallbackAdapter when running outside Tauri', async () => {
    const memMetaDb = new MetadataDb();
    await memMetaDb.init();
    const migrations = await memMetaDb.getAppliedMigrations();
    expect(migrations).toHaveLength(1);

    const now = Date.now();
    await memMetaDb.upsertWorkspace({
      id: 'default',
      name: 'Default',
      rootPath: 'workspaces/default',
      isExternal: false,
      createdAt: now,
      lastOpenedAt: now,
    });
    await memMetaDb.setSetting('androidUpdateCheckEnabled', 'false');
    expect(await memMetaDb.getSetting('androidUpdateCheckEnabled')).toBe('false');
    expect((await memMetaDb.listWorkspaces()).length).toBe(1);
  });

  it('keeps Velora MetadataDb 100% untouched when user SQL executes destructive DROP TABLE statements in sql.js', async () => {
    const SQL = await initSqlJs({ locateFile: () => SQL_WASM_PATH });

    // Dedicated Velora metadata DB
    const veloraRawDb = new SQL.Database();
    const veloraMetaDb = new MetadataDb(wrapSqlJsAsMetadataAdapter(veloraRawDb));
    await veloraMetaDb.init();

    const now = Date.now();
    await veloraMetaDb.upsertWorkspace({
      id: 'default',
      name: 'Velora Workspace',
      rootPath: 'workspaces/default',
      isExternal: false,
      createdAt: now,
      lastOpenedAt: now,
    });
    await veloraMetaDb.saveOpenTabs('default', [
      {
        id: 'tab-main',
        workspaceId: 'default',
        filePath: 'main.c',
        languageId: 'c',
        sortOrder: 0,
        isActive: true,
        stdinDraft: '5\n1 2 3 4 5',
        updatedAt: now,
      },
    ]);
    await veloraMetaDb.setSetting('themeId', 'obsidian-dock');
    await veloraMetaDb.addRunHistory({
      id: 'run-keep',
      workspaceId: 'default',
      filePath: 'main.c',
      languageId: 'c',
      backend: 'wasm',
      exitCode: 0,
      durationMs: 42,
      stdoutPreview: 'ok',
      stderrPreview: '',
      createdAt: now,
    });

    // Separate isolated user SQLite WASM instance (as used by sql.worker.ts)
    const userSqlDb = new SQL.Database();
    userSqlDb.exec(`
      CREATE TABLE workspaces (id TEXT);
      INSERT INTO workspaces VALUES ('decoy');
      DROP TABLE IF EXISTS workspaces;
      DROP TABLE IF EXISTS settings;
      DROP TABLE IF EXISTS open_tabs;
      DROP TABLE IF EXISTS run_history;
      DROP TABLE IF EXISTS _schema_migrations;
      CREATE TABLE pwned(x INT);
      INSERT INTO pwned VALUES (1337);
    `);
    const pwnedRes = userSqlDb.exec('SELECT x FROM pwned;');
    expect(pwnedRes[0].values).toEqual([[1337]]);
    expect(() => userSqlDb.exec('SELECT * FROM workspaces;')).toThrow();
    userSqlDb.close();

    // Verify Velora MetadataDb tables and rows are 100% intact
    expect(await veloraMetaDb.getAppliedMigrations()).toHaveLength(1);
    const ws = await veloraMetaDb.listWorkspaces();
    expect(ws).toHaveLength(1);
    expect(ws[0].name).toBe('Velora Workspace');
    const tabs = await veloraMetaDb.listOpenTabs('default');
    expect(tabs).toHaveLength(1);
    expect(tabs[0].filePath).toBe('main.c');
    expect(await veloraMetaDb.getSetting('themeId')).toBe('obsidian-dock');
    const runs = await veloraMetaDb.listRunHistory('default');
    expect(runs).toHaveLength(1);
    expect(runs[0].id).toBe('run-keep');

    veloraRawDb.close();
  });
});

describe('WorkspaceFs & Path Traversal Guards', () => {
  it('rejects all path traversal and malformed workspace relative paths with PathTraversalError', () => {
    const badPaths = [
      '../secret',
      'a/../../b',
      '/etc/passwd',
      'C:\\win',
      'D:/secret.txt',
      'foo\\bar',
      'bad\0name',
      '',
      '   ',
      './main.c',
      'src/../main.c',
      'foo\nbar.txt',
    ];

    for (const p of badPaths) {
      expect(() => sanitizeRelativePath(p), `Expected rejection for "${p}"`).toThrow(
        PathTraversalError
      );
    }

    expect(sanitizeRelativePath('main.c')).toBe('main.c');
    expect(sanitizeRelativePath('src//nested/util.py')).toBe('src/nested/util.py');
  });

  it('rejects invalid workspace IDs with PathTraversalError', () => {
    expect(() => sanitizeWorkspaceId('../evil')).toThrow(PathTraversalError);
    expect(() => sanitizeWorkspaceId('a/b')).toThrow(PathTraversalError);
    expect(() => sanitizeWorkspaceId('')).toThrow(PathTraversalError);
    expect(() => sanitizeWorkspaceId('x'.repeat(65))).toThrow(PathTraversalError);
    expect(sanitizeWorkspaceId('ws_1-valid')).toBe('ws_1-valid');
  });

  it('performs real round-trip write, read, rename, delete, and seedFilesIfEmpty', async () => {
    const fs = new WorkspaceFs(new MemoryFsAdapter(), 10);
    const target: WorkspaceTarget = {
      workspaceId: 'ws-test',
      rootPath: 'workspaces/ws-test',
      isExternal: false,
    };
    const detectLang = (name: string) => (name.endsWith('.py') ? 'python' : 'c');

    // Seed when empty
    const seeded = await fs.seedFilesIfEmpty(
      target,
      [
        {
          id: '1',
          name: 'main.c',
          languageId: 'c',
          content: 'int main(void){return 0;}',
          updatedAt: 1,
        },
      ],
      detectLang
    );
    expect(seeded).toHaveLength(1);
    expect(await fs.fileExists(target, 'main.c')).toBe(true);
    expect(await fs.readFile(target, 'main.c')).toBe('int main(void){return 0;}');

    // seedFilesIfEmpty does NOT overwrite when workspace already has files
    const secondSeed = await fs.seedFilesIfEmpty(
      target,
      [
        {
          id: '2',
          name: 'other.py',
          languageId: 'python',
          content: 'print("should not seed")',
          updatedAt: 2,
        },
      ],
      detectLang
    );
    expect(secondSeed.map((f) => f.name)).toEqual(['main.c']);

    // Write nested file + debounced scheduleWrite + flushAll
    await fs.writeFileNow(target, 'src/helper.py', 'print(1)');
    const pending = fs.scheduleWrite(target, 'src/helper.py', 'print(2)', 5000);
    await fs.flushAll();
    await pending;
    expect(await fs.readFile(target, 'src/helper.py')).toBe('print(2)');

    // Rename
    await fs.renameFile(target, 'src/helper.py', 'src/utils.py');
    expect(await fs.fileExists(target, 'src/helper.py')).toBe(false);
    expect(await fs.readFile(target, 'src/utils.py')).toBe('print(2)');

    // List files
    const listed = await fs.listFiles(target, detectLang);
    expect(listed.map((f) => f.name)).toEqual(['main.c', 'src/utils.py']);

    // Delete
    await fs.deleteFile(target, 'src/utils.py');
    expect(await fs.fileExists(target, 'src/utils.py')).toBe(false);

    // Traversal rejected even through WorkspaceFs operations
    await expect(fs.writeFileNow(target, '../escape.txt', 'nope')).rejects.toThrow(
      PathTraversalError
    );
    await expect(fs.readFile(target, '/etc/passwd')).rejects.toThrow(PathTraversalError);
  });
});
