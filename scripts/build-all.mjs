#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function run(cmd, args) {
  const res = spawnSync(cmd, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function commandExists(cmd) {
  const checker = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(checker, [cmd], { stdio: 'ignore' });
  return res.status === 0;
}

function hasWorkingRustToolchain() {
  const opts = {
    cwd: ROOT_DIR,
    stdio: 'ignore',
    shell: process.platform === 'win32',
  };
  const cargo = spawnSync('cargo', ['--version'], opts);
  if (cargo.status !== 0) {
    return false;
  }
  const rustc = spawnSync('rustc', ['--version'], opts);
  return rustc.status === 0;
}

function hasLinuxWebkitDev() {
  if (!commandExists('pkg-config')) {
    return false;
  }
  const res = spawnSync('pkg-config', ['--exists', 'webkit2gtk-4.1'], {
    stdio: 'ignore',
  });
  return res.status === 0;
}

function main() {
  console.log('[build-all] Preparing offline WASM assets and building web frontend...');
  run('npm', ['run', 'prepare:wasm']);
  run('npm', ['run', 'build:web']);

  if (!hasWorkingRustToolchain()) {
    console.warn(
      '[build-all] No working Rust/Cargo toolchain configured on this host (rustup missing or no default toolchain installed). Skipping native desktop/Android packaging.'
    );
    console.warn(
      '[build-all] Use .github/workflows/release.yml for full Windows + Linux + Android builds.'
    );
    return;
  }

  if (process.platform === 'win32') {
    run('node', ['scripts/build-windows.mjs']);
    console.log('[build-all] Note: Linux and Android CI targets run in .github/workflows/release.yml.');
  } else if (process.platform === 'linux') {
    if (hasLinuxWebkitDev()) {
      run('node', ['scripts/build-linux.mjs']);
    } else {
      console.warn(
        '[build-all] Linux WebKitGTK development libraries (webkit2gtk-4.1 / libwebkit2gtk-4.1-dev on Debian/Ubuntu) were not found via pkg-config. Skipping Linux desktop packaging.'
      );
      console.warn(
        '[build-all] Use .github/workflows/release.yml for full Windows + Linux + Android builds.'
      );
    }
    const androidHome = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
    if (androidHome && existsSync(androidHome)) {
      run('node', ['scripts/build-android.mjs']);
    } else {
      console.log('[build-all] ANDROID_HOME not set; skipping Android build on this host.');
    }
    console.log('[build-all] Note: Windows NSIS/MSI builds run on windows-latest in CI.');
  } else {
    console.log(`[build-all] Host platform ${process.platform} web assets verified. Use CI for Windows/Linux/Android releases.`);
  }
}

main();
