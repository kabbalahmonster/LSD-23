import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { existsSync, readFileSync } from 'node:fs';
import { serviceWorker } from './tools/sw-plugin';
import { operatorsGuide } from './tools/guide-plugin';
import { ensureLanCert, lanServer } from './tools/lan-plugin';

// Cross-origin isolation is required for SharedArrayBuffer (20-system-spec §2).
const isolation: Record<string, string> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

// Local HTTPS for phone testing over the LAN (mkcert certs in .certs/, see docs/PHONE-TESTING.md).
ensureLanCert();
const https =
  existsSync('.certs/dev.pem') && existsSync('.certs/dev-key.pem')
    ? { cert: readFileSync('.certs/dev.pem'), key: readFileSync('.certs/dev-key.pem') }
    : undefined;

export default defineConfig({
  // The guide is emitted before the service worker lists the bundle, so it's precached for offline reading.
  plugins: [svelte(), operatorsGuide(), serviceWorker(), lanServer()],
  server: { headers: isolation, https, port: 5223, strictPort: true },
  preview: { headers: isolation, https, port: 5223, strictPort: true },
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true },
});
