# Velora — AI-Powered Online Compiler

Velora is an AI-powered online compiler and sandboxed code runner built with Next.js (App Router), TypeScript, CodeMirror 6, React Flow, `xterm.js`, and a swappable `ExecutionProvider` architecture.

See [docs/BUILD_PLAN.md](./docs/BUILD_PLAN.md) for the full architecture and roadmap.

## Implemented Features (Phases 1–5)

- **20 Languages & SEO Routes:** `/python`, `/javascript`, `/typescript`, `/c`, `/cpp`, `/java`, `/go`, `/rust`, `/csharp`, `/php`, `/kotlin`, `/ruby`, `/swift`, `/dart`, `/r`, `/bash`, `/sql`, `/scala`, `/lua`, `/haskell` with starter templates and `localStorage` autosave.
- **Swappable Execution Engine:** `ExecutionProvider` interface (`src/lib/execution/provider.ts`) with `PistonProvider`, `Judge0Provider`, `MockProvider`, automatic failover (`runWithFailover`), and strict sandbox limits (5s CPU, 10s wall clock, 256 MB RAM, 64 KB output cap).
- **In-Browser JavaScript Runner:** Isolated Web Worker execution with a 5s infinite-loop timeout.
- **10 Themes & Motion Layer:**
  - 5 animated themes (`Liquid Glass` with Chromium-gated SVG refraction, `Aurora`, `Synthwave Grid`, `Nebula Drift`, `Code Rain`) using `ogl` WebGL / Canvas 2D at reduced DPR with tab/idle pausing and <45fps auto-degradation.
  - 5 static themes (`Midnight Pro`, `Paper Light`, `Retro CRT`, `Sakura Pastel`, `High Contrast`) meeting WCAG AA contrast.
  - 10 custom 32×32 SVG cursors (`pointer: fine` only), cursor trails (paused while typing), spotlight glow, magnetic Run button, skippable startup sequence, Performance mode toggle, and `prefers-reduced-motion` support.
- **AI Error Spotter & Flowchart Visualizer:**
  - `/api/ai/explain` (`find-bugs`, `explain`, `line-by-line`) with CodeMirror squiggles and an explicit diff-review modal before applying any fix.
  - `/api/ai/visualize` generating Zod-validated flowcharts laid out with React Flow + Dagre, step-by-step Play mode, click-to-jump lines, and Mermaid / SVG / PNG export.
  - 20k char cap, 10 req/min/IP rate limits, 24h SHA-256 caching, 30s timeout with single retry, and XML-isolated untrusted user code prompts.
- **Power Features & Hardening:**
  - Interactive `xterm.js` PTY terminal over Piston WebSocket, `/s/[id]` share links (`/api/share`), `Ctrl/Cmd+K` Command Palette, lazy-loaded Vim mode, Zen mode, code formatter, file upload/download, PWA manifest + service worker, `/terms`, `/api/health?deep=1` canary probes, CSP headers, Golden tests, Playwright E2E, k6 load script, and GitHub Actions CI.

## Getting Started

1. Copy environment defaults:

```bash
cp .env.example .env.local
```

2. Install dependencies:

```bash
pnpm install
```

3. Start a local execution engine (optional — JavaScript runs in-browser without Docker, or set `EXECUTION_PROVIDER=mock` in `.env.local` for UI testing):

```bash
docker compose up -d
```

4. Run the development server:

```bash
pnpm dev
```

## Verification & Quality Checks

```bash
pnpm test          # Unit tests + golden matrix schema checks
pnpm typecheck     # TypeScript check
pnpm lint          # ESLint / Next lint
pnpm build         # Production Next.js build
pnpm test:golden   # Live golden suite (set RUN_GOLDEN=1 against Piston/Judge0)
pnpm test:e2e      # Playwright cross-browser & mobile E2E tests
```

Load testing with k6 (`tests/load/k6-run.js`):

```bash
k6 run tests/load/k6-run.js
```
