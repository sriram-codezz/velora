#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const NODE_MODULES = path.join(ROOT_DIR, 'node_modules');
const PUBLIC_WASM_DIR = path.join(ROOT_DIR, 'public', 'wasm');

async function sha256File(filePath) {
  const bytes = await readFile(filePath);
  return {
    bytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

async function copyCheckedFile(src, dest) {
  await mkdir(path.dirname(dest), { recursive: true });
  await copyFile(src, dest);
  const info = await sha256File(dest);
  return info;
}

async function copyDirRecursive(srcDir, destDir, manifestFiles, relPrefix, excludeDirs = new Set()) {
  await mkdir(destDir, { recursive: true });
  const entries = await readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory() && excludeDirs.has(entry.name)) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    const relPath = `${relPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await copyDirRecursive(srcPath, destPath, manifestFiles, relPath, excludeDirs);
    } else if (entry.isFile()) {
      manifestFiles[relPath] = await copyCheckedFile(srcPath, destPath);
    }
  }
}

async function ensureExists(targetPath) {
  try {
    await stat(targetPath);
  } catch {
    throw new Error(`Required source asset missing: ${targetPath}`);
  }
}

async function main() {
  const manifestFiles = {};

  // Clean previous public/wasm output so stale files cannot linger
  await rm(PUBLIC_WASM_DIR, { recursive: true, force: true });
  await mkdir(PUBLIC_WASM_DIR, { recursive: true });

  // 1. Pyodide local runtime assets (prune unused pyodide.js wrapper)
  const pyodideSrc = path.join(NODE_MODULES, 'pyodide');
  const pyodideDest = path.join(PUBLIC_WASM_DIR, 'pyodide');
  const pyodideFiles = [
    'pyodide.asm.wasm',
    'pyodide.asm.js',
    'python_stdlib.zip',
    'pyodide.mjs',
    'pyodide-lock.json',
  ];
  for (const file of pyodideFiles) {
    const src = path.join(pyodideSrc, file);
    await ensureExists(src);
    manifestFiles[`pyodide/${file}`] = await copyCheckedFile(src, path.join(pyodideDest, file));
  }

  // 2. C/C++ Clang-WASM assets (@live-codes/clang-wasm/assets — prune unused objective-c/)
  const clangAssetsSrc = path.join(NODE_MODULES, '@live-codes', 'clang-wasm', 'assets');
  const clangDest = path.join(PUBLIC_WASM_DIR, 'c');
  await ensureExists(path.join(clangAssetsSrc, 'runtime-manifest.v1.json'));
  await copyDirRecursive(clangAssetsSrc, clangDest, manifestFiles, 'c', new Set(['objective-c']));

  // Verify against @live-codes/clang-wasm pinned ASSET_RECEIPTS (excluding pruned objective-c/)
  const receiptsModPath = path.join(NODE_MODULES, '@live-codes', 'clang-wasm', 'src', 'asset-receipts.js');
  try {
    const { ASSET_RECEIPTS } = await import(pathToFileURL(receiptsModPath).href);
    const filteredReceipts = {};
    for (const [assetRel, expected] of Object.entries(ASSET_RECEIPTS)) {
      if (assetRel.startsWith('objective-c/')) continue;
      const copied = manifestFiles[`c/${assetRel}`];
      if (!copied) {
        throw new Error(`Missing expected clang-wasm asset: c/${assetRel}`);
      }
      if (copied.bytes !== expected.bytes || copied.sha256 !== expected.sha256) {
        throw new Error(
          `SHA-256 mismatch for c/${assetRel}: expected ${expected.sha256} (${expected.bytes} B), got ${copied.sha256} (${copied.bytes} B)`
        );
      }
      filteredReceipts[assetRel] = expected;
    }
    const receiptsOut = path.join(clangDest, 'asset-receipts.json');
    await writeFile(receiptsOut, `${JSON.stringify(filteredReceipts, null, 2)}\n`, 'utf8');
    manifestFiles['c/asset-receipts.json'] = await sha256File(receiptsOut);
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ERR_MODULE_NOT_FOUND') {
      // Optional receipts file not present
    } else {
      throw err;
    }
  }

  // 3. QuickJS WASM assets (@jitl/quickjs-wasmfile-release-sync)
  const quickjsSrc = path.join(NODE_MODULES, '@jitl', 'quickjs-wasmfile-release-sync', 'dist');
  const quickjsDest = path.join(PUBLIC_WASM_DIR, 'quickjs');
  const quickjsFiles = ['emscripten-module.wasm', 'emscripten-module.browser.mjs'];
  for (const file of quickjsFiles) {
    const src = path.join(quickjsSrc, file);
    await ensureExists(src);
    manifestFiles[`quickjs/${file}`] = await copyCheckedFile(src, path.join(quickjsDest, file));
  }

  // 4. SQL.js WASM assets (only sql-wasm.wasm + ESM sql-wasm.mjs wrapper)
  const sqlSrc = path.join(NODE_MODULES, 'sql.js', 'dist');
  const sqlDest = path.join(PUBLIC_WASM_DIR, 'sql');
  await ensureExists(path.join(sqlSrc, 'sql-wasm.wasm'));
  manifestFiles['sql/sql-wasm.wasm'] = await copyCheckedFile(
    path.join(sqlSrc, 'sql-wasm.wasm'),
    path.join(sqlDest, 'sql-wasm.wasm')
  );
  const rawSqlBrowserCode = await readFile(path.join(sqlSrc, 'sql-wasm-browser.js'), 'utf8');
  const bareModuleAssignRe = /^(\s*)module\s*=\s*undefined;/m;
  if (!bareModuleAssignRe.test(rawSqlBrowserCode)) {
    throw new Error(
      'Expected bare `module = undefined;` statement in sql-wasm-browser.js was not found'
    );
  }
  const sqlBrowserCode = rawSqlBrowserCode.replace(bareModuleAssignRe, '$1var module = undefined;');
  if (/^\s*module\s*=/m.test(sqlBrowserCode)) {
    throw new Error(
      'Unexpected unguarded bare `module =` assignment remains in sql-wasm.mjs'
    );
  }
  const sqlEsmPath = path.join(sqlDest, 'sql-wasm.mjs');
  await writeFile(sqlEsmPath, `${sqlBrowserCode}\nexport default initSqlJs;\n`, 'utf8');
  manifestFiles['sql/sql-wasm.mjs'] = await sha256File(sqlEsmPath);

  // Write top-level SHA-256 verification manifest
  const totalBytes = Object.values(manifestFiles).reduce((acc, item) => acc + item.bytes, 0);
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    totalBytes,
    fileCount: Object.keys(manifestFiles).length,
    files: manifestFiles,
  };

  await writeFile(
    path.join(PUBLIC_WASM_DIR, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8'
  );

  console.log(
    `Prepared ${manifest.fileCount} offline WASM assets (${(totalBytes / (1024 * 1024)).toFixed(2)} MiB) in public/wasm/manifest.json`
  );
  for (const [rel, info] of Object.entries(manifestFiles)) {
    console.log(`  - ${rel}: ${info.bytes} bytes (${info.sha256.slice(0, 12)}...)`);
  }
}

main().catch((err) => {
  console.error('[prepare-wasm-assets] Failed:', err);
  process.exit(1);
});
