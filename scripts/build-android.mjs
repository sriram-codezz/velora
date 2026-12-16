#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const GEN_ANDROID_DIR = path.join(ROOT_DIR, 'src-tauri', 'gen', 'android');

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd || ROOT_DIR,
    stdio: 'inherit',
    env: opts.env || process.env,
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function resolveNdkDir(androidHome) {
  if (process.env.NDK_HOME && existsSync(process.env.NDK_HOME)) {
    return process.env.NDK_HOME;
  }
  if (process.env.ANDROID_NDK_HOME && existsSync(process.env.ANDROID_NDK_HOME)) {
    return process.env.ANDROID_NDK_HOME;
  }
  const ndkRoot = path.join(androidHome, 'ndk');
  if (existsSync(ndkRoot)) {
    const versions = readdirSync(ndkRoot).sort().reverse();
    for (const v of versions) {
      const candidate = path.join(ndkRoot, v);
      if (statSync(candidate).isDirectory()) return candidate;
    }
  }
  return '';
}

function configureNdkCrossEnv(ndkDir) {
  const hostTag =
    process.platform === 'linux'
      ? 'linux-x86_64'
      : process.platform === 'darwin'
      ? 'darwin-x86_64'
      : 'windows-x86_64';
  const binDir = path.join(ndkDir, 'toolchains', 'llvm', 'prebuilt', hostTag, 'bin');
  const ext = process.platform === 'win32' ? '.cmd' : '';
  const arExt = process.platform === 'win32' ? '.exe' : '';

  const env = { ...process.env, NDK_HOME: ndkDir, ANDROID_NDK_HOME: ndkDir };
  env.CC_aarch64_linux_android =
    env.CC_aarch64_linux_android || path.join(binDir, `aarch64-linux-android24-clang${ext}`);
  env.AR_aarch64_linux_android =
    env.AR_aarch64_linux_android || path.join(binDir, `llvm-ar${arExt}`);

  env.CC_armv7_linux_androideabi =
    env.CC_armv7_linux_androideabi || path.join(binDir, `armv7a-linux-androideabi24-clang${ext}`);
  env.AR_armv7_linux_androideabi =
    env.AR_armv7_linux_androideabi || path.join(binDir, `llvm-ar${arExt}`);

  env.CC_x86_64_linux_android =
    env.CC_x86_64_linux_android || path.join(binDir, `x86_64-linux-android24-clang${ext}`);
  env.AR_x86_64_linux_android =
    env.AR_x86_64_linux_android || path.join(binDir, `llvm-ar${arExt}`);

  return env;
}

function collectFiles(dir, suffix) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, suffix));
    } else if (entry.isFile() && entry.name.endsWith(suffix)) {
      out.push(full);
    }
  }
  return out;
}

function main() {
  const androidHome = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
  if (!androidHome || !existsSync(androidHome)) {
    console.error('[build-android] ANDROID_HOME / ANDROID_SDK_ROOT is not configured.');
    process.exit(1);
  }

  const ndkDir = resolveNdkDir(androidHome);
  if (!ndkDir) {
    console.error('[build-android] Android NDK not found (set NDK_HOME or install via sdkmanager).');
    process.exit(1);
  }

  const hasEnvSigning = Boolean(
    process.env.VELORA_KEYSTORE_PATH &&
      process.env.VELORA_KEYSTORE_PASSWORD &&
      (process.env.VELORA_KEY_ALIAS || process.env.VELORA_KEYSTORE_ALIAS) &&
      process.env.VELORA_KEY_PASSWORD
  );
  const hasPropsSigning = existsSync(path.join(GEN_ANDROID_DIR, 'keystore.properties'));
  if (!hasEnvSigning && !hasPropsSigning) {
    console.warn(
      '[build-android] WARNING: No release keystore configured (VELORA_KEYSTORE_* or keystore.properties).'
    );
    console.warn('[build-android] Release APKs/AAB will be built unsigned.');
  }

  const gradlewPath = path.join(
    GEN_ANDROID_DIR,
    process.platform === 'win32' ? 'gradlew.bat' : 'gradlew'
  );
  if (!existsSync(gradlewPath)) {
    console.log('[build-android] Generating Gradle wrapper in src-tauri/gen/android...');
    run('gradle', ['wrapper', '--gradle-version', '8.11.1'], { cwd: GEN_ANDROID_DIR });
  }

  const buildEnv = configureNdkCrossEnv(ndkDir);
  run('npm', ['run', 'prepare:wasm'], { env: buildEnv });

  const skipAab = process.argv.includes('--apk-only');
  const skipApk = process.argv.includes('--aab-only');

  if (!skipApk) {
    console.log('[build-android] Building Universal APK...');
    run('npx', ['tauri', 'android', 'build', '--ci', '--apk', '--target', 'aarch64', 'armv7', 'x86_64'], { env: buildEnv });

    console.log('[build-android] Building Split APKs (arm64-v8a, armeabi-v7a, x86_64)...');
    run('npx', ['tauri', 'android', 'build', '--ci', '--apk', '--split-per-abi', '--target', 'aarch64', 'armv7', 'x86_64'], { env: buildEnv });

    const apkOutDir = path.join(GEN_ANDROID_DIR, 'app', 'build', 'outputs', 'apk');
    const apks = collectFiles(apkOutDir, '.apk');
    if (apks.length === 0) {
      console.error('[build-android] No APK files were produced.');
      process.exit(1);
    }
    for (const apk of apks) {
      const sizeMb = statSync(apk).size / (1024 * 1024);
      const isUniversal = path.basename(apk).includes('universal');
      const budgetMb = isUniversal ? 150 : 60;
      console.log(`  - ${path.relative(ROOT_DIR, apk)}: ${sizeMb.toFixed(2)} MiB (budget <= ${budgetMb} MiB)`);
      if (sizeMb > budgetMb) {
        console.error(`[build-android] APK exceeds ${budgetMb} MiB budget: ${apk} (${sizeMb.toFixed(2)} MiB)`);
        process.exit(1);
      }
    }
  }

  if (!skipAab) {
    console.log('[build-android] Building Android App Bundle (.aab)...');
    run('npx', ['tauri', 'android', 'build', '--ci', '--aab', '--target', 'aarch64', 'armv7', 'x86_64'], { env: buildEnv });
  }
}

main();
