/**
 * Builds the PEAT capture page on its own (record.mjs runs this): a static bundle served with the
 * isolation headers, so captures never depend on, or disturb, a dev server.
 *   npx vite build --config tools/peat/vite.config.ts
 * Output and cache go to PEAT_OUT (default tools/peat/out/, ignored by git via tools/peat/.gitignore).
 */
import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const out = process.env.PEAT_OUT ?? resolve(import.meta.dirname, 'out');

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  cacheDir: resolve(out, '.vite-cache'),
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: resolve(out, 'site'),
    emptyOutDir: true,
    rollupOptions: { input: resolve(import.meta.dirname, 'capture.html') },
  },
});
