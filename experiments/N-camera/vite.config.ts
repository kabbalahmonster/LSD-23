/**
 * Lab N0 on its own (throwaway): the dev server already serves it at /experiments/N-camera/; this builds a static
 * copy for headless checks and runs the lab's unit tests, without touching the app's build.
 *   npx vite build --config experiments/N-camera/vite.config.ts      → experiments/N-camera/out/site (git-ignored)
 *   npx vitest run --config experiments/N-camera/vite.config.ts      → camera / transform tests
 */
import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

const out = resolve(import.meta.dirname, 'out');

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  cacheDir: resolve(out, '.vite-cache'),
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: resolve(out, 'site'),
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: { input: resolve(import.meta.dirname, 'index.html') },
  },
  test: { include: ['*.test.ts'], environment: 'node', pool: 'threads', maxWorkers: 1 },
});
