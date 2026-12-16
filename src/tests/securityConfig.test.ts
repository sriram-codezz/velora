// @ts-ignore -- node builtins available in Vitest runner without @types/node
import fs from 'node:fs';
// @ts-ignore -- node builtins available in Vitest runner without @types/node
import path from 'node:path';
// @ts-ignore -- node builtins available in Vitest runner without @types/node
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function parseCspDirectives(csp: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of csp.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const tokens = trimmed.split(/\s+/);
    map.set(tokens[0].toLowerCase(), tokens.slice(1));
  }
  return map;
}

function walkRepoFiles(dir: string, out: string[] = []): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.git' ||
      entry.name === 'target' ||
      entry.name === 'build'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkRepoFiles(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

describe('Security, CSP, Capabilities, Packaging & Secret Hygiene', () => {
  it('enforces strict CSP, COOP/COEP headers, window constraints, and Windows packaging rules in tauri.conf.json', () => {
    const conf = JSON.parse(readRepoFile('src-tauri/tauri.conf.json')) as {
      productName: string;
      version: string;
      identifier: string;
      app: {
        windows: Array<{
          minWidth: number;
          minHeight: number;
          resizable: boolean;
        }>;
        security: {
          csp: string;
          headers: Record<string, string>;
        };
      };
      bundle: {
        publisher: string;
        windows: {
          allowDowngrades: boolean;
          webviewInstallMode: { type: string };
          nsis: { installMode: string };
        };
      };
    };

    expect(conf.productName).toBe('Velora');
    expect(conf.identifier).toBe('com.sriram.velora');
    expect(conf.bundle.publisher).toBe('Sriram Kumar');

    // Strict CSP checks
    const csp = conf.app.security.csp;
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toMatch(/(?:^|\s)\*(?:\s|;|$)/);

    const directives = parseCspDirectives(csp);
    expect(directives.get('default-src')).toEqual(["'self'"]);
    expect(directives.get('script-src')).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(directives.get('worker-src')).toEqual(["'self'"]);
    expect(directives.get('connect-src')).toEqual([
      "'self'",
      'https://api.github.com/repos/sriram-codezz/velora/releases/latest',
    ]);

    // COOP / COEP / CORP headers
    const headers = conf.app.security.headers;
    expect(headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
    expect(headers['Cross-Origin-Embedder-Policy']).toBe('require-corp');
    expect(headers['Cross-Origin-Resource-Policy']).toBe('same-origin');

    // Desktop window constraints
    const mainWin = conf.app.windows[0];
    expect(mainWin.minWidth).toBeGreaterThanOrEqual(800);
    expect(mainWin.minHeight).toBeGreaterThanOrEqual(600);
    expect(mainWin.resizable).toBe(true);

    // Windows packaging constraints
    expect(conf.bundle.windows.nsis.installMode).toBe('currentUser');
    expect(conf.bundle.windows.allowDowngrades).toBe(false);
    expect(conf.bundle.windows.webviewInstallMode.type).toBe('embedBootstrapper');
  });

  it('keeps index.html offline with viewport-fit=cover and zero remote CDN links', () => {
    const html = readRepoFile('index.html');
    expect(html).toContain('viewport-fit=cover');
    expect(html).not.toMatch(/https?:\/\//i);
  });

  it('scopes Tauri capabilities minimally to workspaces and required plugins', () => {
    const cap = JSON.parse(readRepoFile('src-tauri/capabilities/default.json')) as {
      permissions: Array<string | { identifier: string; allow?: Array<{ path: string }> }>;
    };

    const stringPerms = cap.permissions.filter((p): p is string => typeof p === 'string');
    expect(stringPerms).toContain('sql:default');
    expect(stringPerms).toContain('dialog:default');
    expect(stringPerms).toContain('opener:default');
    expect(stringPerms).toContain('os:default');
    expect(stringPerms).not.toContain('shell:allow-execute');
    expect(stringPerms).not.toContain('http:default');

    const fsWrite = cap.permissions.find(
      (p): p is { identifier: string; allow?: Array<{ path: string }> } =>
        typeof p === 'object' && p.identifier === 'fs:allow-write-text-file'
    );
    expect(fsWrite?.allow).toEqual([{ path: '$APPLOCALDATA/workspaces/**' }]);
  });

  it('grants only INTERNET permission and declares configChanges on Android MainActivity', () => {
    const manifest = readRepoFile('src-tauri/gen/android/app/src/main/AndroidManifest.xml');
    const perms = Array.from(
      manifest.matchAll(/<uses-permission\s+android:name="([^"]+)"/g),
      (m) => m[1]
    );
    expect(perms).toEqual(['android.permission.INTERNET']);

    expect(manifest).toContain('android:name=".MainActivity"');
    const configMatch = manifest.match(/android:configChanges="([^"]+)"/);
    expect(configMatch).not.toBeNull();
    const cfg = configMatch?.[1] ?? '';
    expect(cfg).toContain('orientation');
    expect(cfg).toContain('screenSize');
    expect(cfg).toContain('keyboardHidden');
  });

  it('configures offline-first Flatpak manifest without --share=network', () => {
    const flatpak = readRepoFile('packaging/linux/com.sriram.velora.yml');
    expect(flatpak).toContain('app-id: com.sriram.velora');
    expect(flatpak).not.toContain('--share=network');
  });

  it('contains zero hardcoded API keys or committed keystores/certificates anywhere in the repo', () => {
    const files = walkRepoFiles(REPO_ROOT);
    const forbiddenExtensions = new Set(['.jks', '.keystore', '.pfx', '.p12']);
    const secretPatterns = [/AIza[0-9A-Za-z_-]{20,}/, /GEMINI_API_KEY/, /ai-gateway\.vercel\.sh/];

    for (const fullPath of files) {
      const rel = path.relative(REPO_ROOT, fullPath);
      if (rel === 'src/tests/securityConfig.test.ts') continue;
      const ext = path.extname(fullPath).toLowerCase();
      expect(forbiddenExtensions.has(ext), `Forbidden keystore/cert file: ${rel}`).toBe(false);
      expect(path.basename(fullPath)).not.toBe('keystore.properties');

      if (/\.(ts|tsx|js|mjs|cjs|json|yml|yaml|rs|kt|xml|html|css|md)$/i.test(fullPath)) {
        const text = fs.readFileSync(fullPath, 'utf8');
        for (const rx of secretPatterns) {
          expect(text, `Secret pattern ${rx} found in ${rel}`).not.toMatch(rx);
        }
      }
    }
  });
});
