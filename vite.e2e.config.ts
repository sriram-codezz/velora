import { defineConfig } from 'vite';

/**
 * Production-style bundle of the runner harness used by `npm run e2e`.
 * It exercises the exact same RunnerManager + WASM workers that ship in the app,
 * served with the same COOP/COEP headers as the Tauri webviews.
 */
const COOP_COEP_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

export default defineConfig({
  root: 'e2e',
  publicDir: '../public',
  clearScreen: false,
  worker: { format: 'es' },
  optimizeDeps: {
    exclude: ['pyodide', '@live-codes/clang-wasm', 'quickjs-emscripten', 'sql.js'],
  },
  build: {
    outDir: '../dist-e2e',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2021',
  },
  preview: {
    port: 4199,
    strictPort: true,
    headers: COOP_COEP_HEADERS,
  },
});
