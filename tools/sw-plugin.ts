/**
 * Build-time service worker (offline PWA, 11-platform-strategy.md). Precaches every emitted file
 * plus the public files, under a cache named by a hash of the file list. No network after load
 * (20 §10) except fetching updates. Dev mode never registers it.
 */
import type { Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

function listPublic(dir: string, root = dir): string[] {
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...listPublic(p, root));
    else if (!f.startsWith('_')) out.push('/' + relative(root, p).split('\\').join('/'));
  }
  return out;
}

export function serviceWorker(): Plugin {
  return {
    name: 'lsd-service-worker',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => !f.endsWith('.map') && !f.startsWith('experiments/'))
        .map((f) => '/' + f);
      const assets = ['/', ...new Set([...files, ...listPublic('public')])].filter((f) => f !== '/index.html');
      const version = createHash('sha256').update(assets.join('\n')).digest('hex').slice(0, 12);
      const source = `// LSD-23 service worker (generated). Cache ${version}.
const CACHE = 'lsd23-${version}';
const ASSETS = ${JSON.stringify(assets)};
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('lsd23-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    // Network first for pages (fresh deploys), cache when offline. Fragments (#c=…) are client-side. The app is
    // kept under '/'; another page (the Operator's Guide) under its own path, so opening it never replaces the app.
    const path = new URL(req.url).pathname;
    const key = path === '/' || path === '/index.html' ? '/' : path;
    e.respondWith(fetch(req).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); } return r; }).catch(() => caches.match(key).then((hit) => hit || caches.match('/'))));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});
`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}
