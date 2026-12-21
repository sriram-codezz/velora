#!/usr/bin/env node
/**
 * Synchronizes Velora's SemVer across all platform manifests in one atomic step:
 *   - package.json
 *   - src-tauri/tauri.conf.json
 *   - src-tauri/Cargo.toml
 *   - src-tauri/gen/android/app/build.gradle.kts (versionName)
 *
 * Usage:
 *   npm run bump:version -- 1.0.1
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rawVersion = (process.argv[2] || '').trim().replace(/^v/i, '');

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(rawVersion)) {
  console.error('Usage: npm run bump:version -- <semver>   (e.g. 1.0.1)');
  process.exit(1);
}

// 1. package.json
const pkgPath = path.join(ROOT, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
pkg.version = rawVersion;
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

// 2. src-tauri/tauri.conf.json
const tauriConfPath = path.join(ROOT, 'src-tauri/tauri.conf.json');
const tauriConf = JSON.parse(readFileSync(tauriConfPath, 'utf8'));
tauriConf.version = rawVersion;
writeFileSync(tauriConfPath, `${JSON.stringify(tauriConf, null, 2)}\n`, 'utf8');

// 3. src-tauri/Cargo.toml
const cargoPath = path.join(ROOT, 'src-tauri/Cargo.toml');
const cargoSrc = readFileSync(cargoPath, 'utf8');
const cargoUpdated = cargoSrc.replace(
  /^(\[package\][\s\S]*?^version\s*=\s*")[^"]+(")/m,
  `$1${rawVersion}$2`
);
writeFileSync(cargoPath, cargoUpdated, 'utf8');

// 4. src-tauri/gen/android/app/build.gradle.kts
const gradlePath = path.join(ROOT, 'src-tauri/gen/android/app/build.gradle.kts');
const gradleSrc = readFileSync(gradlePath, 'utf8');
const gradleUpdated = gradleSrc.replace(
  /(versionName\s*=\s*")[^"]+(")/,
  `$1${rawVersion}$2`
);
writeFileSync(gradlePath, gradleUpdated, 'utf8');

console.log(`Updated Velora version to ${rawVersion} across package.json, tauri.conf.json, Cargo.toml, and Android build.gradle.kts.`);
