<div align="center">
  <img src="public/logo.svg" alt="nexcode logo" width="64" height="64" />
  <h1>nexcode</h1>
  <p><strong>Run any language. Anywhere.</strong></p>
  <p>A fast, multi-language web IDE featuring Monaco Editor, smart syntax prediction, a live interactive PTY Output terminal, a built-in HTML/CSS/JS browser, and 5 curated themes.</p>
</div>

---

## Features

### 1. Smooth Multi-Language Workspace
- **Instant File & Tab Switching**: Uses Monaco Editor's `ITextModel` caching so switching files preserves cursor position, scroll state, and undo/redo history with zero editor remounting.
- **Flexible Split Layouts**: Switch between **Code + I/O**, **Browser**, **3-Way** (Editor + Built-in Browser + Output), and **Focus** modes with smooth draggable splitters.
- **27 Supported Languages**:
  - **Systems**: C, C++, Go, Rust, Haskell
  - **Web & Browser**: HTML5, CSS3, JavaScript, TypeScript, SVG
  - **Scripting**: Python, Bash/Shell, PHP, Ruby, Lua, Perl
  - **JVM & Mobile**: Java, C#, Kotlin, Swift, Dart, Scala
  - **Data & Markup**: SQL (SQLite3), Markdown, JSON, YAML
- **Command Palette (`Ctrl/Cmd + K`)**: Jump between files, switch themes, create language starter templates, or trigger runs from anywhere.

### 2. Smart Auto-Completion & Syntax Prediction
- **Context-Aware Autocomplete**: Built-in Monaco IntelliSense (TS/JS/HTML/CSS/JSON) plus custom completion providers for keywords, standard library patterns, and parameterized Tab-stop snippets across supported languages.
- **Inline Ghost-Text Predictions**: Predicts common structures (`#include`, `int main`, `for` loops, `def`, `try/except`, HTML tag auto-closing, and in-file symbol completions) inline as you type—toggleable via **Predict On/Off**.
- **Live Syntax Diagnostics**: Real-time bracket/quote balance validation alongside compiler error line markers and one-click line jumps.

### 3. Interactive PTY Terminal & Batch Split I/O
- **Interactive Output Terminal (Default)**: Executes programs inside a real Linux pseudo-terminal (`pty`) over Server-Sent Events (`/api/sessions`). Prompts such as `printf("Enter count: ");` flush immediately before `scanf`, allowing you to type input directly inline inside the **Output** pane.
- **Side-by-Side Batch I/O Toggle**: Switch anytime between the unified interactive terminal and dedicated side-by-side **Input (`stdin`)** / **Output (`stdout/stderr`)** panes with sample input presets.
- **Fast Compiled Binary Cache**: C, C++, and Java compilations are cached by `sha256` content hash in `/tmp/c-studio-bin-cache` so repeated runs with new inputs skip recompilation.

### 4. Built-in Live HTML Browser
- Real-time sandboxed preview for **HTML**, **CSS**, **Markdown**, and **SVG** files.
- Automatically resolves relative `<link rel="stylesheet" href="...">` and `<script src="...">` references against files in your workspace.
- Includes **Back / Forward / Reload** controls, file-picker address bar, **Desktop / Tablet / Mobile** viewport presets, **Live / Paused** auto-refresh toggle, **Open in New Tab**, and a collapsible **Browser DevTools Console**.

### 5. Curated Themes & Custom Halftone Cursor
- **5 Built-in Themes**:
  - **Frost Glass** — Soft mint-slate sidebar with crisp white workspace and obsidian pills
  - **Warm Silk** — Alabaster sidebar with warm peach ambient gradient glow
  - **Obsidian Dock** — Dual-rail icon dock and midnight-violet sidebar with electric violet highlights
  - **Midnight Studio** — Carbon dark mode with sky-cyan accents
  - **Emerald Slate** — Nordic dark pine and mint contrast
- **Theme-Synced Halftone Cursor & Micro-Interactions**: Rotating SVG halftone dot-matrix crescent cursor with a precision centre dot, ambient glow aura, click ripple bursts, and smooth spring hover scale-up animations on buttons and controls.

---

## Tech Stack

- **Frontend**: React 18, TypeScript, Vite, Monaco Editor (`edcore.main` + selective language bundles), `lucide-react`, `marked`
- **Backend**: Node.js, Express, `esbuild` (TypeScript transpilation), Python `pty` interactive runner + local compilers/runtimes (`gcc`, `g++`, `python3`, `node`, `javac`/`java`, `bash`, `sqlite3`, and any additional installed toolchains)

---

## Getting Started

### Prerequisites
- **Node.js** `>= 18` and **npm**
- **Python 3** (used for Python execution, in-memory SQLite3 SQL execution, and the interactive PTY bridge)
- Optional local compilers/interpreters for native execution (`gcc`, `g++`, `javac`/`java`, `go`, `rustc`, `php`, `ruby`, `lua`, etc.)

### Installation & Running

```bash
# 1. Install dependencies
npm install

# 2. Start development mode (Express runner API + Vite HMR)
npm run dev
```

For a production build and unified server:

```bash
npm run build
npm run preview
```

By default, the production server listens on `http://localhost:3001` (configurable via `PORT`).

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + Enter` | Run code / Refresh browser preview |
| `Ctrl/Cmd + K` | Open Command Palette |
| `Ctrl/Cmd + B` | Toggle Workspace Sidebar |
| `Ctrl/Cmd + Shift + B` | Toggle Built-in Browser |
| `Ctrl + C` *(in terminal)* | Stop active execution |

---

## Project Structure

```text
├── public/
│   └── logo.svg                 # nexcode vector favicon
├── server/
│   └── index.js                 # Express API, PTY session streaming, binary cache, static dist server
├── src/
│   ├── components/
│   │   ├── BuiltInBrowser.tsx   # Live HTML/CSS/MD/SVG browser & DevTools console
│   │   ├── CodeEditorPane.tsx   # Offline Monaco Editor wrapper & diagnostics
│   │   ├── CommandPalette.tsx   # Quick switcher modal (Ctrl/Cmd+K)
│   │   ├── IOPanel.tsx          # Interactive Output terminal & Split Batch I/O
│   │   ├── LanguagePickerModal.tsx
│   │   ├── MouseCursorOverlay.tsx # Halftone crescent cursor & 2x overlay animations
│   │   ├── StudioLogo.tsx       # Theme-aware circle & app-icon brand marks
│   │   └── ThemeModal.tsx       # Visual theme selector gallery
│   ├── data/
│   │   ├── defaultWorkspace.ts
│   │   └── languages.ts         # 27-language registry & starter templates
│   ├── editor/
│   │   ├── monacoSetup.ts       # Selective Monaco core, workers & languages
│   │   └── syntaxPrediction.ts  # Snippets, symbol cache & inline ghost predictions
│   ├── styles/
│   │   └── app.css              # Responsive layout, theme tokens & animations
│   ├── themes/
│   │   └── themes.ts            # 5 themes + Monaco & cursor color tokens
│   ├── App.tsx                  # Workspace shell & state orchestration
│   └── types.ts                 # Shared TypeScript interfaces
├── index.html
├── package.json
└── vite.config.ts
```
