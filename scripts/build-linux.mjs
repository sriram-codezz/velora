#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function run(cmd, args, env = process.env) {
  const res = spawnSync(cmd, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env,
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function commandExists(cmd) {
  const res = spawnSync('which', [cmd], { stdio: 'ignore' });
  return res.status === 0;
}

function parseArgs(argv) {
  const out = { target: '', bundles: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--target' && argv[i + 1]) {
      out.target = argv[++i];
    } else if (argv[i] === '--bundles' && argv[i + 1]) {
      out.bundles = argv[++i];
    }
  }
  return out;
}

function verifyLinuxPackagingAssets() {
  const requiredFiles = [
    'packaging/linux/com.sriram.velora.desktop',
    'packaging/linux/com.sriram.velora.metainfo.xml',
    'packaging/linux/com.sriram.velora.yml',
    'packaging/linux/PKGBUILD',
    'packaging/linux/icons/32x32/com.sriram.velora.png',
    'packaging/linux/icons/48x48/com.sriram.velora.png',
    'packaging/linux/icons/64x64/com.sriram.velora.png',
    'packaging/linux/icons/128x128/com.sriram.velora.png',
    'packaging/linux/icons/256x256/com.sriram.velora.png',
    'packaging/linux/icons/512x512/com.sriram.velora.png',
  ];

  for (const rel of requiredFiles) {
    const abs = path.join(ROOT_DIR, rel);
    if (!existsSync(abs)) {
      console.error(`[build-linux] Missing required packaging asset: ${rel}`);
      process.exit(1);
    }
  }

  if (commandExists('desktop-file-validate')) {
    run('desktop-file-validate', ['packaging/linux/com.sriram.velora.desktop']);
  }
  if (commandExists('appstreamcli')) {
    run('appstreamcli', ['validate', '--no-net', 'packaging/linux/com.sriram.velora.metainfo.xml']);
  }
}

function main() {
  if (process.platform !== 'linux') {
    console.error('[build-linux] Linux bundles must be built on a Linux host.');
    process.exit(1);
  }

  verifyLinuxPackagingAssets();

  const { target, bundles } = parseArgs(process.argv.slice(2));
  const defaultBundles =
    target.includes('aarch64') || process.arch === 'arm64'
      ? 'appimage,deb,rpm'
      : 'appimage,deb,rpm,pacman';
  const effectiveBundles = bundles || defaultBundles;

  run('npm', ['run', 'prepare:wasm']);

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'velora-linux-build-'));
  try {
    const tauriArgs = ['tauri', 'build', '--ci', '--bundles', effectiveBundles];
    if (target) {
      tauriArgs.push('--target', target);
    }

    const configOverride = {};
    if (process.env.TAURI_UPDATER_PUBKEY) {
      configOverride.plugins = {
        updater: {
          pubkey: process.env.TAURI_UPDATER_PUBKEY,
        },
      };
    }
    if (!process.env.TAURI_SIGNING_PRIVATE_KEY) {
      console.warn(
        '[build-linux] WARNING: TAURI_SIGNING_PRIVATE_KEY is unset; disabling updater .sig generation.'
      );
      configOverride.bundle = {
        createUpdaterArtifacts: false,
      };
    }

    if (Object.keys(configOverride).length > 0) {
      const overrideFile = path.join(tmpDir, 'tauri.override.json');
      writeFileSync(overrideFile, JSON.stringify(configOverride, null, 2));
      tauriArgs.push('--config', overrideFile);
    }

    run('npx', tauriArgs);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
