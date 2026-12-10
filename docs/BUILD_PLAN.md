# Velora — AI-Powered Online Compiler: Build Plan

> Note: No web app ships with zero bugs or limits, and Vercel's normal serverless functions cannot run compilers. Every failure gets caught and explained to the user, the app is tested on a defined list of browsers, and there is a fallback for anything a browser cannot do.

---

## 1. Goals

- Run about 20 languages at launch: **C, C++, Java, Python, JavaScript, TypeScript, Go, Rust, C#, Kotlin, PHP, Ruby, Swift, Dart, R, Bash, SQL, Scala, Lua, and Haskell**. Add more later.
- Match Programiz's basics (editor, run, input, output) with a custom layout and brand. Use their site only as a reference.
- Add an AI layer that spots errors and turns code into a flowchart of its concept.
- Ship 10 themes (5 with animated backgrounds), including Liquid Glass, plus a custom cursor per theme, a startup animation, and cursor effects.
- Keep it smooth at 60fps on mid-range laptops and phones, on every current major browser.

---

## 2. Architecture

**Core Rule:** Vercel hosts the UI and thin API routes, and user code always runs in an isolated sandbox — never inside a Vercel serverless function.

### Run Flow

1. The editor sends `POST /api/run` with `{ language, code, stdin }`.
2. The route checks the rate limit in Redis.
3. It calls the configured `ExecutionProvider`.
4. The provider returns `{ stdout, stderr, compileOutput, exitCode, timeMs, memoryKb }` to the output panel.
5. If the run fails, an **"Explain with AI"** button appears (or runs automatically).

### In-Browser Execution (Zero-Latency Fallback)

Some languages can run directly in the browser:
- **JavaScript** via a Web Worker
- **Python** via Pyodide (WebAssembly)
- **SQL** via `sql.js`

These runs are instant and free, and they keep working even if the remote sandbox is down.

---

## 3. Code Execution Engine

### Options Evaluated

1. **Vercel Sandbox**
   - Firecracker microVMs with isolated filesystem & network; supports Vercel Container Registry OCI images.
   - Catch: Hobby includes 5 hours of Active CPU/month (pauses until next cycle once exceeded); Pro is billed at $0.128/hr; cold microVM startup adds latency.
2. **Piston (self-hosted)** *(Recommended primary for interactive terminal)*
   - Docker-based sandboxing with WebSocket support for real-time interactive stdin/stdout.
   - Must be self-hosted (the public Piston API stopped being freely available on Feb 15, 2026).
3. **Judge0 CE** *(Recommended backup)*
   - Mature, 90+ languages, multi-file & custom compiler options, GPL v3.
   - Input must be supplied upfront (no interactive terminal); check host OS cgroup requirements before provisioning.

### Recommendation

- Define an `ExecutionProvider` interface (`run()`, `languages()`, `health()`) so engines are swappable and can fail over automatically.
- **Production:** Run Piston on a 4 vCPU / 8 GB VPS for the interactive terminal, with Judge0 as the backup engine.
- **Vercel-only alternative:** Vercel Sandbox with a custom toolchain image, pre-warmed snapshot, and short timeouts.
- **Development:** Run Piston or Judge0 locally with Docker Compose.
- **Sandbox Resource Limits (every run):** 5s CPU, 10s wall clock, 256 MB RAM, 64 KB output, no network, max 64 processes, max 10 MB disk writes.

---

## 4. Tech Stack

- **Framework:** Next.js (App Router) with TypeScript and React
- **Editor:** CodeMirror 6 (lighter than Monaco, stronger on mobile/Safari, lazy-loaded per language pack)
- **Terminal:** `xterm.js` for interactive output with ANSI colors
- **Styling:** Tailwind CSS + CSS custom properties for theme tokens
- **Animation:**
  - Motion (Framer Motion) for UI transitions
  - GSAP for startup sequence
  - OGL (tiny WebGL library) for shader backgrounds
  - Canvas 2D for particle effects
- **Flowcharts:** React Flow with `dagre` or `elkjs` auto-layout
- **AI:** Vercel AI SDK with Anthropic provider (`claude-haiku-5-5` for fast error checks, `claude-sonnet-5-5` for flowcharts and explanations)
- **State:** Zustand
- **Data:** Upstash Redis (rate limits, share links, AI cache); Postgres (Neon) + Auth.js later for accounts
- **Quality:** Vitest (unit), Playwright (E2E), Sentry (errors), Vercel Speed Insights (perf)

### Target Project Structure

```text
/app
  /(editor)/[lang]/page.tsx       # /c, /python, /java ... (SEO-friendly)
  /api/run/route.ts
  /api/ai/explain/route.ts
  /api/ai/visualize/route.ts
  /api/share/route.ts
  /api/health/route.ts
/components
  editor/
  terminal/
  output/
  ai-panel/
  flowchart/
  theme/
  effects/
/lib
  execution/
    provider.ts
    piston.ts
    judge0.ts
    vercel-sandbox.ts
    local-runners/
  ai/
    prompts.ts
    schemas.ts                    # Zod schemas
  themes/
    tokens.ts
    themes/*.ts
    cursors/
  ratelimit.ts
  languages.ts                    # templates, ids, file names
/public
  /cursors
  /fonts
/tests
  unit/
  e2e/
  golden/<language>/
```

---

## 5. Core Compiler Features

### MVP
- Language picker with starter template for each language
- Run (`Ctrl/Cmd+Enter`), Stop, and Clear
- `stdin` input panel
- Output panel showing:
  - `stdout` and `stderr` in separate colors
  - exit code, execution time, and memory
  - compiler errors parsed into editor diagnostics (red squiggles)
- Autosave to `localStorage`

### Next
- Interactive terminal input (Piston WebSocket)
- Share links (`/s/abc123`) and file upload/download
- Code formatting
- Command palette (`Ctrl/Cmd+K`), font size controls, optional Vim mode, Zen mode
- Mobile layout with Editor / Input / Output tabs
- PWA install for offline editing

### Later
- Multi-file projects, user accounts with saved snippets, collaborative editing

---

## 6. AI Add-On

### A. Error Spotter
- Runs automatically after a failed run or on **"Find bugs"** click.
- Receives `{ code, language, stdin, compilerOrRuntimeOutput }`.
- Returns Zod-validated JSON with `summary` and `issues[]` (`line`, `severity`, `type`, `title`, `explanation`, `fix: { startLine, endLine, replacement }`).
- Displayed as editor squiggles + side card; **"Apply fix"** opens a diff for explicit user acceptance (never applied silently).

### B. Concept Visualizer (Flowchart)
- Returns validated JSON graph: `nodes` (`start`, `process`, `decision`, `loop`, `io`, `call`, `end` + source lines), `edges`, `detectedConcepts`, and Big-O time/space complexity.
- Rendered with React Flow + theme styling; clicking a node highlights code lines; **Play** steps through the execution path; export PNG/SVG or deterministic Mermaid code generated from JSON.

### C. Extras
- "Explain line by line", "Convert to another language", and "Generate test inputs".

### AI Guardrails
- Keep API key server-side only; cap input at ~20k chars; rate-limit to ~10 AI calls/min/IP.
- Cache results by `hash(lang + code + stderr)` for 24 hours.
- Stream responses with 30s timeout; retry once on invalid JSON, then show a friendly fallback.
- Treat user code strictly as data in prompts to prevent prompt injection via comments.

---

## 7. Theme System

- Themes define tokens: colors, editor syntax palette, glass settings, cursor set, background component, and motion intensity.
- Applied via `data-theme` on `<html>` with a pre-paint `<head>` script to prevent FOUC.
- The editor always sits on a solid or frosted surface for readability.

| # | Theme | Background | Cursor |
|---|-------|-----------|--------|
| 1 | Liquid Glass | Animated: slow colour blobs refracted through glass panels | Glass bead with refraction ring |
| 2 | Aurora | Animated: shader ribbons of green and violet light | Soft glowing orb with fading trail |
| 3 | Synthwave Grid | Animated: neon perspective grid scrolling to a sunset | Neon crosshair |
| 4 | Nebula Drift | Animated: particle starfield with mouse parallax | Comet with sparkle tail |
| 5 | Code Rain | Animated: falling glyph columns, dimmed behind panels | Blinking block caret |
| 6 | Midnight Pro *(default)* | Static: deep navy, IDE-like | Arrow with accent dot |
| 7 | Paper Light | Static: warm off-white, ink accents | Pen nib |
| 8 | Retro CRT | Static: amber phosphor with scanline overlay | Pixel arrow |
| 9 | Sakura Pastel | Static: soft pink and lilac | Petal |
| 10 | High Contrast | Static: black, white and yellow (accessibility) | Large high-visibility arrow |

### Liquid Glass & Cursor Notes
- Base layer: `backdrop-filter: blur() saturate()` (with `-webkit-` prefix for Safari).
- Enable SVG `backdrop-filter: url()` refraction layer only via JS when both Chromium and the SVG `<filter color-interpolation-filters="sRGB">` are present in DOM (do not rely on `@supports`).
- Watch `position: fixed` descendants inside `backdrop-filter` elements.
- Custom cursors: 32×32 SVG via `cursor: url(cursor.svg) x y, auto`; standard I-beam inside editor; disabled on `pointer: coarse` touch devices.

---

## 8. Motion, Performance, Accessibility & Security

- **Startup animation:** ~1.2s, once per session, skippable, CSS-driven so first paint isn't blocked.
- **60fps budget:** Animate `transform`/`opacity` only, single shared `rAF` loop, passive listeners, 0.5–0.75× resolution shaders/OffscreenCanvas, auto-degrade if <45fps in first 2s, plus a Performance mode toggle.
- **Accessibility:** `prefers-reduced-motion` support, WCAG AA contrast across all themes, full keyboard navigation, visible focus rings, `aria-live` region for run results.
- **Security:** Isolated sandbox with strict limits, shared-secret HTTPS to execution engine, Upstash Ratelimit (30 runs / 10 AI calls per min per IP), Vercel WAF + Turnstile on spikes, escaped output / safe ANSI rendering, strict CSP, no auto-execution of AI output.

---

## 9. Testing, Deployment & Roadmap

- **Testing:** Golden tests per language (hello world, stdin echo, compile error, runtime error, infinite loop timeout, memory blow-up, huge output), Vitest unit tests, Playwright E2E + visual snapshots, Lighthouse CI budgets (`LCP < 2.5s`, `INP < 200ms`, `CLS < 0.1`, initial JS `< 250 KB` gz excl. editor), k6 load test, Sentry, `/api/health`.
- **Roadmap (10 weeks):**
  - **Phase 0 (Wk 1):** Repo, design tokens, engine trial (Piston vs Judge0 vs Sandbox), CI
  - **Phase 1 (Wks 2–3):** MVP compiler (editor, 10 languages, run/stdin/output, error squiggles, 2 themes, Vercel deploy)
  - **Phase 2 (Wks 4–5):** All 10 themes, animated backgrounds, Liquid Glass, cursors, startup animation, mouse effects
  - **Phase 3 (Wks 6–7):** AI error spotter with diff fixes, flowchart visualizer, caching & rate limits
  - **Phase 4 (Wk 8):** Interactive terminal, share links, mobile layout, PWA, 20+ languages
  - **Phase 5 (Wks 9–10):** Security review, cross-browser & device QA, perf budgets, load test, monitoring
