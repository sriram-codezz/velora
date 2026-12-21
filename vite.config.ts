import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version?: string;
};

const COOP_COEP_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version || '1.0.0'),
  },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    headers: COOP_COEP_HEADERS,
  },
  preview: {
    port: 4173,
    strictPort: true,
    headers: COOP_COEP_HEADERS,
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['pyodide', '@live-codes/clang-wasm', 'quickjs-emscripten', 'sql.js'],
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2021',
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'vendor-icons';
          }
          if (id.includes('node_modules/@codemirror/') || id.includes('node_modules/codemirror')) {
            return 'vendor-codemirror';
          }
          if (id.includes('node_modules/marked')) {
            return 'vendor-markdown';
          }
        },
      },
    },
  },
});
