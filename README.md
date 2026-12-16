# Velora (`com.sriram.velora`, v1.0.0)

> **Author / Publisher:** Sriram Kumar (`sriram-codezz`)  
> **Tagline:** *Run any language. Anywhere.*  
> **Architecture:** 100% Offline-First Cross-Platform IDE powered by Tauri 2, CodeMirror 6, Native Desktop Compilers, and Bundled WASM Runtimes

Velora is an offline-first desktop and mobile code studio built for Windows, Linux, and Android. Zero remote CDNs, zero cloud AI calls, and zero telemetry: all editor grammars, fonts, themes, WASM runtimes (Pyodide Python, Clang-WASM C/C++, QuickJS-WASM JS/TS, SQLite `sql.js`), and the Offline AI Copilot ship inside the application bundle.

---

## 1. Host Build Matrix

| Target Platform | Output Formats | Required Build Host | CI Job (`.github/workflows/release.yml`) |
| :--- | :--- | :--- | :--- |
| **Windows x64** | NSIS `.exe` + WiX `.msi` | Windows x64 | `build-windows` (`windows-latest`) |
| **Windows ARM64** | NSIS `.exe` | Windows + VS ARM64 C++ Tools | `build-windows` (`windows-latest`, `--target aarch64-pc-windows-msvc --bundles nsis`) |
| **Linux x86_64** | `.AppImage`, `.deb`, `.rpm`, Arch `.pkg.tar.zst` | Ubuntu 22.04 (`glibc 2.35`) + `archlinux:latest` container | `build-linux-x64` (`ubuntu-22.04`) |
| **Linux aarch64** | `.AppImage`, `.deb`, `.rpm` | Ubuntu 22.04 ARM64 (`glibc 2.35`) | `build-linux-arm64` (`ubuntu-22.04-arm`) |
| **Linux Flatpak** | Flatpak bundle | Linux (`flatpak-builder` + GNOME 47 SDK) | Validated in `build-linux-x64` (`packaging/linux/com.sriram.velora.yml`) |
| **Android** | Universal APK + Split APKs (`arm64-v8a`, `armeabi-v7a`, `x86_64`) + `.aab` | Linux / macOS / Windows with Android SDK 35 & NDK r27 | `build-android` (`ubuntu-latest`) |

> **Note on Linux Baseline:** Official Linux binaries are compiled on **Ubuntu 22.04** (`glibc 2.35`) so they run across Ubuntu 22.04+, Debian 12+, Fedora, Pop!_OS, Linux Mint, and Arch Linux.

---

## 2. Per-OS Prerequisites

### Common (All Hosts)
- **Node.js** `20 LTS` (or `>=18.19` with Vite 6) and `npm`
- **Rust** (`rustup`, stable toolchain)
- **Python 3** (used by CI release manifest helpers)

### Windows
- Visual Studio 2022 Build Tools with **Desktop development with C++** (plus **MSVC v143 - VS 2022 C++ ARM64 build tools** if building `aarch64-pc-windows-msvc`)
- WebView2 Runtime (installed automatically for end users via embedded WebView2 bootstrapper)
- WiX Toolset (auto-fetched by Tauri CLI for `.msi`) and NSIS (auto-fetched by Tauri CLI for `-setup.exe`)

### Linux (Debian / Ubuntu / Mint)
```bash
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev \
  libjavascriptcoregtk-4.1-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  patchelf \
  desktop-file-utils \
  appstream
```

### Android
- **JDK 17** (`temurin-17`)
- **Android SDK** (`platforms;android-35`, `build-tools;35.0.0`) with `ANDROID_HOME` set
- **Android NDK r27** (`ndk;27.2.12479018`) with `NDK_HOME` set
- Rust Android targets:
  ```bash
  rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
  ```
- `scripts/build-android.mjs` automatically wires `CC_<triple>` and `AR_<triple>` from `$NDK_HOME` so `libsqlite3-sys` (`tauri-plugin-sql`) cross-compiles cleanly for all three ABIs.

---

## 3. Development Setup

```bash
# 1. Install JS dependencies and stage verified offline WASM assets into public/wasm/
npm install
npm run prepare:wasm

# 2. Run web-only UI dev server (for rapid UI work)
npm run dev:web

# 3. Run full desktop Tauri 2 dev window
npm run dev

# 4. Run on connected Android device / emulator
npm run dev:android
```

Run frontend typecheck, production web bundle, and automated tests:
```bash
npm run build:web
npm test
```

---

## 4. Build Commands

| Command | Description |
| :--- | :--- |
| `npm run build:web` | Typecheck (`tsc --noEmit`) + Vite production bundle (`dist/`) |
| `npm run build:windows` | Stage WASM assets & build Windows NSIS `.exe` and WiX `.msi` (with optional PFX/Azure signing) |
| `npm run build:linux` | Validate Linux desktop/AppStream assets & build `.AppImage`, `.deb`, `.rpm`, and `pacman` `PKGBUILD` |
| `npm run build:android` | Stage WASM assets & build Universal + ABI-split APKs (`<= 60 MiB`) and Play Store `.aab` |
| `npm run build:all` | Host-aware build orchestrator (runs `build:web`, host native packages, and reports non-host CI targets) |

---

## 5. Signing Setup (Windows, Android & Tauri Updater)

> **Security Rule:** Never commit `.jks`, `.keystore`, `.pfx`, `.p12`, `.key`, `.sig`, or `keystore.properties` files to Git. `.gitignore` blocks all of them.

### 5.1 Windows Code Signing & SmartScreen Notice
`scripts/build-windows.mjs` supports two environment-driven Authenticode signing modes without modifying `tauri.conf.json`:
1. **PFX Certificate:**
   - `WINDOWS_PFX_BASE64`: Base64-encoded `.pfx` code-signing certificate
   - `WINDOWS_PFX_PASSWORD`: Certificate password
   - Optional `WINDOWS_TIMESTAMP_URL` (defaults to `http://timestamp.digicert.com`)
2. **Azure Trusted Signing:**
   - `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`
   - `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE`

If neither credential set is configured, `scripts/build-windows.mjs` skips `signCommand` cleanly and builds **unsigned** installers.

> **SmartScreen Warning on Unsigned Windows Builds:** Users running an unsigned `.exe` or `.msi` will see *"Windows protected your PC"* (Microsoft Defender SmartScreen). Users can click **More info -> Run anyway** for local/community builds, or maintainers should configure Azure Trusted Signing / an OV or EV Authenticode certificate in GitHub Actions Secrets before public distribution.

### 5.2 Android Release Signing (`keytool` + `keystore.properties`)
Generate a PKCS#12 release keystore offline:
```bash
keytool -genkeypair -v -keystore velora-release.jks -alias velora-upload \
  -keyalg RSA -keysize 2048 -validity 10000 -storetype PKCS12 \
  -dname "CN=Sriram Kumar, OU=Velora, O=Sriram Kumar, L=Unknown, S=Unknown, C=IN"
```

**Local builds:** Copy `packaging/android/keystore.properties.example` to `src-tauri/gen/android/keystore.properties` (gitignored) and fill in your paths/passwords.

**CI builds (GitHub Actions Secrets):**
- `ANDROID_KEYSTORE_BASE64`: `base64 -w 0 velora-release.jks`
- `VELORA_KEYSTORE_PASSWORD`
- `VELORA_KEY_ALIAS` (`velora-upload`)
- `VELORA_KEY_PASSWORD`

Keep an encrypted offline backup of `velora-release.jks` and passwords (loss prevents updating existing Play Store or sideloaded installs).

### 5.3 Tauri Desktop Updater Keypair (`minisign`)
Generate your own updater signing keypair offline (outside the repository):
```bash
npx tauri signer generate -w ~/.tauri/velora.key
```
This outputs:
- Private key: `~/.tauri/velora.key`
- Public key: `~/.tauri/velora.key.pub`

Configure for releases:
1. Replace `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` with the contents of `~/.tauri/velora.key.pub` (or set `TAURI_UPDATER_PUBKEY` in CI Secrets so `build-windows.mjs` / `build-linux.mjs` inject it automatically).
2. Set GitHub Actions Secrets:
   - `TAURI_SIGNING_PRIVATE_KEY`: Contents of `~/.tauri/velora.key`
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: Password used during generation
3. **Offline Backup:** Store `~/.tauri/velora.key` and its password in an offline hardware/password-manager vault. Never commit the private key to Git. If the private key is lost, installed clients cannot verify signatures for future in-app updates.

---

## 6. End-User Installation Instructions

### Windows
- **Recommended (`Velora_1.0.0_x64-setup.exe` / `Velora_1.0.0_arm64-setup.exe`):** Double-click to install per-user (no admin UAC prompt needed). Start Menu shortcut is created automatically; choose whether to add a Desktop shortcut on the Components page. Embedded WebView2 bootstrapper installs WebView2 if missing. Upgrades preserve `%LOCALAPPDATA%\com.sriram.velora`.
- **Enterprise / MSI (`Velora_1.0.0_x64_en-US.msi`):** Standard Windows Installer package for scripted or managed deployments.
- **Updates:** Automatic signed in-app updates via Tauri Updater (`latest.json`).

### Linux
- **Debian / Ubuntu / Linux Mint (`.deb`):**
  ```bash
  sudo apt install ./Velora_1.0.0_amd64.deb
  ```
- **Fedora / RHEL / openSUSE (`.rpm`):**
  ```bash
  sudo dnf install ./Velora-1.0.0-1.x86_64.rpm
  ```
- **Arch Linux / AUR (`packaging/linux/PKGBUILD` or `.pkg.tar.zst`):**
  ```bash
  sudo pacman -U ./velora-bin-1.0.0-1-x86_64.pkg.tar.zst
  ```
- **Universal AppImage:**
  ```bash
  chmod +x Velora_1.0.0_amd64.AppImage
  ./Velora_1.0.0_amd64.AppImage
  ```
  *(Requires `libfuse2` on Ubuntu 22.04+. Supports signed in-app auto-updates.)*
- **Flatpak (`packaging/linux/com.sriram.velora.yml`):**
  Flatpak builds run completely offline inside the GNOME 47 sandbox (`--share=network` is omitted, and Velora automatically disables the in-app updater when `FLATPAK_ID` is detected so updates arrive via Flatpak/Flathub). Pre-vendor Cargo and npm dependencies before invoking `flatpak-builder`:
  - **Local offline build (vendored):**
    ```bash
    npm ci
    cargo vendor --manifest-path src-tauri/Cargo.toml src-tauri/vendor
    # Ensure src-tauri/.cargo/config.toml points crates-io to "vendor" (handled automatically by the manifest if src-tauri/vendor exists)
    flatpak-builder --force-clean build-dir packaging/linux/com.sriram.velora.yml
    ```
  - **Flathub submission (`cargo-sources.json` & `node-sources.json`):**
    Generate `cargo-sources.json` with `flatpak-cargo-generator.py src-tauri/Cargo.lock -o cargo-sources.json` and `node-sources.json` with `flatpak-node-generator npm package-lock.json -o node-sources.json`, then uncomment both entries under `sources:` in `packaging/linux/com.sriram.velora.yml`.

### Android
- **Direct APK Sideload:** Install `app-arm64-v8a-release.apk` (modern 64-bit phones/tablets — smallest download), `app-armeabi-v7a-release.apk` (older 32-bit ARM), `app-x86_64-release.apk` (emulators/Chromebooks), or `app-universal-release.apk`.
- **Google Play Store:** Upload `app-release.aab` (`minSdk = 24`, `targetSdk = 35`).
- **Updates:** Off by default to keep Velora 100% offline. Users can optionally enable **Allow Android Release Checks** in **Settings** to check GitHub Releases.

---

## 7. Repository Folder Structure

```text
velora/
├── .github/workflows/release.yml           # Tag v* CI matrix + draft GitHub Release + latest.json + SHA256SUMS
├── packaging/
│   ├── windows/velora-installer.nsi        # Derived NSIS template (Start Menu + MUI_PAGE_COMPONENTS Desktop shortcut)
│   ├── linux/
│   │   ├── com.sriram.velora.desktop       # Freedesktop desktop entry
│   │   ├── com.sriram.velora.metainfo.xml  # AppStream 1.0 metadata
│   │   ├── com.sriram.velora.yml           # Flathub-ready offline Flatpak manifest (GNOME 47)
│   │   ├── PKGBUILD                        # Arch/AUR velora-bin package
│   │   └── icons/<size>/com.sriram.velora.png
│   └── android/keystore.properties.example # Android release signing template (secrets gitignored)
├── scripts/
│   ├── prepare-wasm-assets.mjs             # Copies & SHA-256 verifies offline WASM runtimes into public/wasm/
│   ├── build-windows.mjs                   # Windows NSIS/MSI builder with env-driven Authenticode signing
│   ├── build-linux.mjs                     # Linux AppImage/deb/rpm/pacman builder + asset validation
│   ├── build-android.mjs                   # Android APK (universal + ABI splits) & AAB builder + NDK CC/AR setup
│   └── build-all.mjs                       # Host-aware build orchestrator
├── src/
│   ├── ai/offlineCopilot.ts                # 100% offline diagnostics, explanations & quick fixes
│   ├── components/                         # UI panels, modals, BuiltInBrowser, SettingsModal, StartupSplash
│   ├── editor/                             # CodeMirror 6 unified adapter (27+ languages, 10 themes)
│   ├── runners/                            # Native Tauri + lazy WASM/Worker runners + SAB/replay stdin bridge
│   ├── services/
│   │   ├── androidPlatform.ts              # Back button stack & safe-area inset helpers
│   │   └── updater.ts                      # Desktop Tauri updater (Flatpak-aware) + opt-in Android check
│   └── storage/                            # Real disk workspace files + isolated velora_meta.db SQLite
└── src-tauri/
    ├── Cargo.toml                          # Tauri 2 + plugins (fs, dialog, sql, opener, os, desktop updater/process)
    ├── tauri.conf.json                     # CSP, COOP/COEP headers, bundle config, updater endpoints & pubkey
    ├── capabilities/                       # Minimal default + desktop-only updater/process permissions
    ├── src/                                # Rust backend (preview:// protocol, native runner, path security)
    └── gen/android/                        # Gradle/Kotlin Android project (WindowInsetsCompat, conditional ABI splits)
```

---

## 8. Final Output-File Table

| Platform | Format | Filename | Who It's For |
| :--- | :--- | :--- | :--- |
| **Windows (x64)** | NSIS Installer (`.exe`) | `Velora_1.0.0_x64-setup.exe` | Standard Windows 10/11 64-bit users (per-user install, optional Desktop shortcut, auto-updater) |
| **Windows (x64)** | WiX Installer (`.msi`) | `Velora_1.0.0_x64_en-US.msi` | Enterprise / GPO / silent MSI deployments on Windows x64 |
| **Windows (ARM64)** | NSIS Installer (`.exe`) | `Velora_1.0.0_arm64-setup.exe` | Windows 11 on ARM (Snapdragon X / ARM64) laptops & tablets |
| **Linux (x86_64)** | AppImage | `Velora_1.0.0_amd64.AppImage` | Portable run-anywhere Linux x86_64 binary with in-app auto-updates |
| **Linux (x86_64)** | Debian Package (`.deb`) | `Velora_1.0.0_amd64.deb` | Ubuntu 22.04+, Debian 12+, Linux Mint, Pop!_OS x86_64 |
| **Linux (x86_64)** | RPM Package (`.rpm`) | `Velora-1.0.0-1.x86_64.rpm` | Fedora, RHEL, CentOS Stream, openSUSE x86_64 |
| **Linux (x86_64)** | Arch Package (`.pkg.tar.zst`) | `velora-bin-1.0.0-1-x86_64.pkg.tar.zst` | Arch Linux, EndeavourOS, Manjaro, CachyOS users |
| **Linux (ARM64)** | AppImage / `.deb` / `.rpm` | `Velora_1.0.0_aarch64.AppImage` / `.deb` / `.rpm` | ARM64 Linux desktops, SBCs, and ARM64 VMs |
| **Linux (Sandboxed)** | Flatpak Manifest | `packaging/linux/com.sriram.velora.yml` | Flathub / GNOME Software / KDE Discover offline sandboxed builds |
| **Android (ARM64)** | Split APK | `app-arm64-v8a-release.apk` | Modern 64-bit ARM Android phones & tablets (smallest direct download) |
| **Android (ARMv7)** | Split APK | `app-armeabi-v7a-release.apk` | Older 32-bit ARM Android devices |
| **Android (x86_64)** | Split APK | `app-x86_64-release.apk` | Android emulators & x86_64 Chromebooks |
| **Android (All ABIs)** | Universal APK | `app-universal-release.apk` | Single sideloadable APK supporting all Android ABIs |
| **Android (Play)** | App Bundle (`.aab`) | `app-release.aab` | Google Play Store distribution (`minSdk 24`, `targetSdk 35`) |
| **Updater / Integrity** | Manifest & Checksums | `latest.json`, `SHA256SUMS.txt` | Desktop Tauri Updater clients & release SHA-256 verification |
