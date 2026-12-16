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
    shell: process.platform === 'win32',
    env,
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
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

function main() {
  if (process.platform !== 'win32') {
    console.error(
      '[build-windows] Windows NSIS/MSI builds require a Windows host (windows-latest in CI).'
    );
    process.exit(1);
  }

  const { target, bundles } = parseArgs(process.argv.slice(2));
  const effectiveBundles =
    bundles || (target.includes('aarch64') ? 'nsis' : 'nsis,msi');

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'velora-win-build-'));
  try {
    const configOverride = {};
    const hasPfx = Boolean(process.env.WINDOWS_PFX_BASE64 && process.env.WINDOWS_PFX_PASSWORD);
    const hasAzure = Boolean(
      process.env.AZURE_TENANT_ID &&
        process.env.AZURE_CLIENT_ID &&
        process.env.AZURE_CLIENT_SECRET &&
        process.env.AZURE_SIGNING_ENDPOINT &&
        process.env.AZURE_SIGNING_ACCOUNT &&
        process.env.AZURE_SIGNING_PROFILE
    );

    if (hasPfx) {
      const pfxPath = path.join(tmpDir, 'velora-signing.pfx');
      writeFileSync(pfxPath, Buffer.from(process.env.WINDOWS_PFX_BASE64, 'base64'));
      const signtoolArgs = [
        'sign',
        '/f',
        pfxPath,
        '/p',
        process.env.WINDOWS_PFX_PASSWORD,
        '/fd',
        'sha256',
        '/tr',
        process.env.WINDOWS_TIMESTAMP_URL || 'http://timestamp.digicert.com',
        '/td',
        'sha256',
        '%1',
      ];
      configOverride.bundle = {
        windows: {
          signCommand: {
            cmd: 'signtool.exe',
            args: signtoolArgs,
          },
        },
      };
      console.log('[build-windows] Authenticode PFX signing enabled via WINDOWS_PFX_BASE64.');
    } else if (hasAzure) {
      const metadataPath = path.join(tmpDir, 'azure-trusted-signing.json');
      writeFileSync(
        metadataPath,
        JSON.stringify(
          {
            Endpoint: process.env.AZURE_SIGNING_ENDPOINT,
            CodeSigningAccountName: process.env.AZURE_SIGNING_ACCOUNT,
            CertificateProfileName: process.env.AZURE_SIGNING_PROFILE,
          },
          null,
          2
        )
      );
      const dlibPath =
        process.env.AZURE_CODE_SIGNING_DLIB ||
        'C:\\Program Files (x86)\\Windows Kits\\10\\bin\\10.0.22621.0\\x64\\Azure.CodeSigning.Dlib.dll';
      configOverride.bundle = {
        windows: {
          signCommand: {
            cmd: 'signtool.exe',
            args: [
              'sign',
              '/v',
              '/fd',
              'SHA256',
              '/tr',
              'http://timestamp.acs.microsoft.com',
              '/td',
              'SHA256',
              '/dlib',
              dlibPath,
              '/dmdf',
              metadataPath,
              '%1',
            ],
          },
        },
      };
      console.log('[build-windows] Azure Trusted Signing enabled.');
    } else {
      console.warn(
        '[build-windows] WARNING: Neither WINDOWS_PFX_BASE64 nor Azure Trusted Signing env vars are set.'
      );
      console.warn(
        '[build-windows] Building UNSIGNED installers (end users will see Windows SmartScreen warning).'
      );
    }

    if (process.env.TAURI_UPDATER_PUBKEY) {
      configOverride.plugins = {
        updater: {
          pubkey: process.env.TAURI_UPDATER_PUBKEY,
        },
      };
    }

    if (!process.env.TAURI_SIGNING_PRIVATE_KEY) {
      console.warn(
        '[build-windows] WARNING: TAURI_SIGNING_PRIVATE_KEY is unset; disabling updater .sig generation.'
      );
      configOverride.bundle = {
        ...(configOverride.bundle || {}),
        createUpdaterArtifacts: false,
      };
    }

    run('npm', ['run', 'prepare:wasm']);

    const tauriArgs = ['tauri', 'build', '--ci', '--bundles', effectiveBundles];
    if (target) {
      tauriArgs.push('--target', target);
    }

    if (Object.keys(configOverride).length > 0) {
      const overrideFile = path.join(tmpDir, 'tauri.override.json');
      writeFileSync(overrideFile, JSON.stringify(configOverride, null, 2));
      if (existsSync(overrideFile)) {
        tauriArgs.push('--config', overrideFile);
      }
    }

    run('npx', tauriArgs);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
