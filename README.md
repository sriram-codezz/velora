<div align="center">
  <img src="public/brand/velora-icon.png" alt="velora logo" width="72" height="72" />
  <h1>velora</h1>
  <p><strong>Run any language. Anywhere.</strong></p>
  <p>A fast, multi-language cloud web IDE powered by Monaco Editor, `@vercel/sandbox`, an interactive Programiz-style PTY terminal, built-in AI Copilot, live HTML/CSS/JS browser, 10 curated & animated cursor themes, and Touch EFX.</p>
  <p><a href="https://velora-ide.vercel.app"><strong>Live App: velora-ide.vercel.app</strong></a></p>
</div>

---

## Features

### 1. Guided Startup & Multi-Language Workspace
- **Founder Startup Splash (`StartupSplash`)**: Animated boot sequence introducing the IDE, toolchain warm-up, interactive PTY mount, and theme sync.
- **C Default & First-Visit Language Prompt**: Opens with a clean C workspace (`main.c`) and prompts first-time users (`WelcomeLanguageModal`) to pick their starting language—or start right away with C—plus a **New Language Workspace** switcher in the sidebar.
- **Instant File & Tab Switching**: Uses Monaco Editor's `ITextModel` caching so switching files preserves cursor position, scroll state, and undo/redo history without remounting the editor.
- **Flexible Split Layouts**: Switch between **Code + I/O**, **Browser**, **3-Way** (Editor + Built-in Browser + Output), and **Focus** modes with draggable splitters.
- **27 Supported Languages**:
  - **Systems**: C, C++, Go, Rust, Haskell
  - **Scripting**: Python, Bash / Shell, PHP, Ruby, Lua, Perl
  - **Web & Browser**: JavaScript, TypeScript, HTML5, CSS3, SVG
  - **JVM & Mobile**: Java, C#, Kotlin, Swift, Dart, Scala
  - **Data & Markup**: SQL (SQLite), R, Markdown, JSON, YAML
- **Command Palette (`Ctrl/Cmd + K`)**: Jump between files, switch themes, create language starter files, toggle AI Copilot, or run code from anywhere.

### 2. Built-in AI Copilot (Zero-Key Local Engine + Vercel AI Gateway / Gemini)
- **4 Copilot Actions (`Ctrl/Cmd + Shift + A`)**: **Spot Errors**, **Explain Code**, **Fix Error**, and **Assist**.
- **Flexible AI Backends (`server/ai.js`)**:
  - **Vercel AI Gateway**: Automatically uses `VERCEL_OIDC_TOKEN` on Vercel deployments (or `AI_GATEWAY_API_KEY`, defaulting to `google/gemini-2.5-flash`).
  - **Google Gemini API**: Optional user-supplied or server-configured `GEMINI_API_KEY`.
  - **Built-in Local Diagnostic Engine**: Works offline / without any API key using local compiler checks (`gcc`, `g++`, `python3`, `node`, `esbuild`, etc.) and diagnostic explanations.
- **One-Click Actions**: Jump straight to flagged error lines or apply AI-suggested code/stdin directly into your editor.

### 3. Programiz-Style Interactive PTY Terminal & Cloud Sandbox
- **Interactive Inline Input (`scanf`, `input()`, etc.)**: Programs run inside a real Linux pseudo-terminal (`pty`) streamed over Server-Sent Events (`/api/sessions`), so prompts flush immediately and accept inline user input right inside the **Output** pane—just like Programiz.
- **Side-by-Side Batch I/O Toggle**: Switch anytime between the unified interactive terminal and split **Input (`stdin`)** / **Output (`stdout/stderr`)** panes.
- **Fast Execution with Warm Sandboxes & Binary Cache**:
  - On Vercel, executes 21 compiled/interpreted runtimes inside reusable `@vercel/sandbox` instances (`server/sandbox.js`) with warm instance caching.
  - Locally, compiles directly against installed toolchains with `sha256`-keyed binary caching in `/tmp/c-studio-bin-cache` to skip redundant recompiles.

### 4. Smart Auto-Completion & Syntax Prediction
- **Context-Aware Autocomplete**: Built-in Monaco IntelliSense (TS/JS/HTML/CSS/JSON) plus custom completion providers for keywords, standard library snippets, and Tab-stop templates.
- **Inline Ghost-Text Predictions**: Predicts common structures (`#include`, `int main`, loops, `def`, `try/except`, HTML tag closing, and file symbols) inline as you type—toggleable via **Predict On/Off**.
- **Live Syntax Diagnostics**: Real-time bracket/quote balance validation alongside compiler error markers and one-click line navigation.

### 5. Built-in Live HTML Browser
- Live sandboxed preview for **HTML5**, **CSS3**, **Markdown**, and **SVG** files.
- Resolves relative `<link rel="stylesheet" href="...">` and `<script src="...">` references from workspace files.
- Includes **Back / Forward / Reload**, address bar file picker, **Desktop / Tablet / Mobile** viewport presets, **Live / Paused** auto-refresh toggle, **Open in New Tab**, and a **Browser DevTools Console**.

### 6. 10 Themes, Custom Cursors & Touch EFX
- **5 Classic Themes**:
  - **Frost Glass** *(Halftone Crescent)* — Mint-slate sidebar & crisp white canvas
  - **Warm Silk** *(Warm Halftone)* — Alabaster & warm peach ambient glow
  - **Obsidian Dock** *(Violet Halftone)* — Midnight violet dock & luminous canvas
  - **Midnight Studio** *(Cyan Halftone)* — Deep carbon dark mode with cyan glow
  - **Emerald Slate** *(Mint Halftone)* — Nordic dark pine & crisp mint contrast
- **5 Animated Aesthetic Themes** *(each paired with its own custom animated cursor)*:
  - **Aurora Borealis** *(Aurora Prism Orbit)* — Drifting northern lights & iridescent glass
  - **Sakura Bloom** *(Sakura Petal Halo)* — Floating blossom silk & rose-gold light
  - **Synthwave Neon** *(Cyber Targeting Reticle)* — Pulsing outrun grid with magenta & hyper-cyan
  - **Solar Flare** *(Solar Corona Eclipse)* — Molten gold ember waves on smoked obsidian
  - **Bioluminescent Abyss** *(Bioluminescent Sonar)* — Deep sapphire ocean & living aqua caustics
- **Touch EFX for Non-Mouse Users**: Capture-phase pointer handling in `MouseCursorOverlay` triggers expanding touch/stylus ripples, radial bursts, multi-touch halos, and swipe trails across the entire IDE—including inside Monaco Editor.

---

## Tech Stack

- **Frontend**: React 18, TypeScript, Vite, Monaco Editor (`edcore.main` + selective language bundles), `lucide-react`, `marked`
- **Backend & Cloud Runtime**: Node.js, Express, `esbuild`, `@vercel/sandbox`, Vercel AI Gateway (`VERCEL_OIDC_TOKEN` / `AI_GATEWAY_API_KEY`), Python `pty` interactive bridge, and local native toolchains

---

## Getting Started

### Prerequisites
- **Node.js** `>= 18` for local development (`22+` / Vercel Node runtime for `@vercel/sandbox`) and **npm**
- **Python 3** (used for Python execution, SQLite3 SQL execution, and the interactive PTY bridge)
- Optional local compilers/interpreters for local native runs (`gcc`, `g++`, `javac`/`java`, `go`, `rustc`, `php`, `ruby`, `lua`, etc.)

### Local Development & Production Preview

```bash
# 1. Install dependencies
npm install

# 2. Start development mode (Express API server + Vite HMR)
npm run dev
```

For a production build and local preview server:

```bash
npm run build
npm run preview
```

By default, the Express server listens on `http://localhost:3001` (configurable via `PORT`).

### Optional Environment Variables

| Variable | Purpose |
| --- | --- |
| `PORT` | Local Express server port (default `3001`) |
| `VERCEL_OIDC_TOKEN` / `AI_GATEWAY_API_KEY` | Enables Vercel AI Gateway (`google/gemini-2.5-flash` by default, customizable via `AI_GATEWAY_MODEL`) |
| `GEMINI_API_KEY` | Optional direct Google Gemini API key fallback |

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + Enter` | Run code / Refresh browser preview |
| `Ctrl/Cmd + K` | Open Command Palette |
| `Ctrl/Cmd + Shift + A` | Toggle AI Copilot panel |
| `Ctrl/Cmd + B` | Toggle Workspace Sidebar |
| `Ctrl/Cmd + Shift + B` | Toggle Built-in Browser |
| `Ctrl + C` *(in terminal)* | Stop active execution |

---

## Project Structure

```text
├── api/
│   └── index.js                 # Vercel serverless entrypoint wrapping Express app
├── public/
│   ├── brand/
│   │   ├── velora-founder.png   # Startup splash founder artwork
│   │   ├── velora-icon.png      # velora app icon & favicon
│   │   └── ...
│   └── logo.svg                 # Vector mark
├── server/
│   ├── ai.js                    # Local diagnostic engine, Vercel AI Gateway & Gemini integration
│   ├── index.js                 # Express API, SSE PTY sessions, binary cache, dist server
│   ├── sandbox.js               # Warm @vercel/sandbox runner & interactive PTY bridge
│   └── vercel-sandbox-sdk.mjs   # @vercel/sandbox dynamic loader
├── src/
│   ├── components/
│   │   ├── AIAssistantPanel.tsx # Spot Errors, Explain Code, Fix Error & Assist drawer
│   │   ├── BuiltInBrowser.tsx   # Live HTML/CSS/MD/SVG browser & DevTools console
│   │   ├── CodeEditorPane.tsx   # Monaco Editor wrapper & live diagnostics
│   │   ├── CommandPalette.tsx   # Quick switcher modal (Ctrl/Cmd+K)
│   │   ├── IOPanel.tsx          # Programiz-style interactive PTY terminal & Split Batch I/O
│   │   ├── LanguagePickerModal.tsx
│   │   ├── MouseCursorOverlay.tsx # 6 theme cursor variants & capture-phase Touch EFX
│   │   ├── StartupSplash.tsx    # Animated founder startup screen
│   │   ├── StudioLogo.tsx       # velora brand logo component
│   │   ├── ThemeModal.tsx       # 10-theme selector (classic + animated)
│   │   └── WelcomeLanguageModal.tsx # First-visit & new-workspace language chooser
│   ├── data/
│   │   ├── defaultWorkspace.ts  # Default C workspace (main.c)
│   │   └── languages.ts         # 27-language registry & starter templates
│   ├── editor/
│   │   ├── monacoSetup.ts       # Selective Monaco core, workers & languages
│   │   └── syntaxPrediction.ts  # Snippets, symbol cache & inline ghost predictions
│   ├── styles/
│   │   └── app.css              # Layout, theme tokens, splash & cursor/touch animations
│   ├── themes/
│   │   └── themes.ts            # 10 themes + Monaco & cursor color tokens
│   ├── App.tsx                  # Workspace shell & state orchestration
│   ├── main.tsx
│   └── types.ts                 # Shared TypeScript interfaces
├── index.html
├── package.json
├── vercel.json                  # Vite build & /api/* rewrite configuration
└── vite.config.ts
```
