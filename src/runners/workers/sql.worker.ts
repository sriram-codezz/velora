/// <reference lib="webworker" />
import type { WorkerResponseMessage, WorkerRunRequest } from './workerProtocol';

interface SqlExecResult {
  columns: string[];
  values: unknown[][];
}

interface SqlDatabase {
  exec: (sql: string) => SqlExecResult[];
  getRowsModified: () => number;
  close: () => void;
}

interface SqlJsStatic {
  Database: new () => SqlDatabase;
}

let sqlPromise: Promise<SqlJsStatic> | null = null;

function post(msg: WorkerResponseMessage): void {
  self.postMessage(msg);
}

async function ensureSqlJs(runId: string): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    post({
      type: 'status',
      runId,
      text: 'Loading offline SQLite WASM engine (first SQL run only)...',
    });

    sqlPromise = (async () => {
      const esmUrl = new URL('/wasm/sql/sql-wasm.mjs', self.location.origin).href;
      const wasmUrl = new URL('/wasm/sql/sql-wasm.wasm', self.location.origin).href;
      const mod = (await import(/* @vite-ignore */ esmUrl)) as {
        default: (config: { locateFile: (file: string) => string }) => Promise<SqlJsStatic>;
      };
      return mod.default({
        locateFile: () => wasmUrl,
      });
    })().catch((err) => {
      sqlPromise = null;
      throw err;
    });
  }
  return sqlPromise;
}

function formatCell(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (val instanceof Uint8Array) return `<BLOB ${val.byteLength}B>`;
  return String(val);
}

function formatResultTable(res: SqlExecResult): string {
  const cols = res.columns;
  const rows = res.values.map((row) => row.map(formatCell));
  const widths = cols.map((c, idx) => {
    let max = c.length;
    for (const row of rows) {
      if ((row[idx]?.length ?? 0) > max) max = row[idx].length;
    }
    return Math.min(48, max);
  });

  const pad = (text: string, width: number) => {
    const truncated = text.length > width ? `${text.slice(0, Math.max(0, width - 1))}…` : text;
    return truncated.padEnd(width, ' ');
  };

  const border = `+${widths.map((w) => '-'.repeat(w + 2)).join('+')}+`;
  const header = `| ${cols.map((c, idx) => pad(c, widths[idx])).join(' | ')} |`;
  const body = rows.map(
    (row) => `| ${row.map((cell, idx) => pad(cell, widths[idx])).join(' | ')} |`
  );

  const lines = [border, header, border, ...body, border];
  lines.push(`(${rows.length} row${rows.length === 1 ? '' : 's'})`);
  return lines.join('\n');
}

self.onmessage = async (event: MessageEvent<WorkerRunRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'run') return;

  const startMs = performance.now();
  let db: SqlDatabase | null = null;

  try {
    const SQL = await ensureSqlJs(req.runId);
    // Ephemeral in-memory WASM SQLite DB — completely isolated from velora_meta.db
    db = new SQL.Database();

    const trimmed = req.code.trim();
    if (!trimmed) {
      post({
        type: 'exit',
        runId: req.runId,
        result: {
          stdout: '',
          stderr: '',
          exitCode: 0,
          durationMs: Math.round(performance.now() - startMs),
          backend: 'wasm',
        },
      });
      return;
    }

    const results = db.exec(req.code);
    let stdout = '';

    if (results.length > 0) {
      stdout = `${results.map(formatResultTable).join('\n\n')}\n`;
    } else {
      const modified = db.getRowsModified();
      stdout = `Query executed successfully (${modified} row${modified === 1 ? '' : 's'} affected).\n`;
    }

    post({ type: 'stdout', runId: req.runId, text: stdout });
    post({
      type: 'exit',
      runId: req.runId,
      result: {
        stdout,
        stderr: '',
        exitCode: 0,
        durationMs: Math.round(performance.now() - startMs),
        backend: 'wasm',
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const stderr = msg.endsWith('\n') ? msg : `${msg}\n`;
    post({ type: 'stderr', runId: req.runId, text: stderr });
    post({
      type: 'exit',
      runId: req.runId,
      result: {
        stdout: '',
        stderr,
        exitCode: 1,
        durationMs: Math.round(performance.now() - startMs),
        errorLines: [1],
        backend: 'wasm',
      },
    });
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close error
    }
  }
};
