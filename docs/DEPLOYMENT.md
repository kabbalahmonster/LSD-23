# Deployment Guide

How to put LSD-23 on a public HTTPS host. The Android test build and Play Store testing need this first ([ANDROID-TWA.md](ANDROID-TWA.md)). **Deploying publishes the app. It's the owner's call, and no agent deploys on its own.**

## What the host must do

LSD-23 is a static site: `npm run build` writes everything to `dist/`. There's no server code, database or account system. The host needs three things:

1. **HTTPS.** AudioWorklet and shared memory only work in a secure context.
2. **Cross-origin isolation headers on every response.** Without them, `SharedArrayBuffer` is off and the app falls back to `postMessage`. It still works, but with more latency and with recording cloning on the main thread.
   ```
   Cross-Origin-Opener-Policy: same-origin
   Cross-Origin-Embedder-Policy: require-corp
   Cross-Origin-Resource-Policy: same-origin
   ```
3. **Serve from the root of a domain or subdomain** (for example `https://lsd23.example.com/`), not a subpath like `/lsd23/`. The service worker and asset paths assume `/`.

The app loads nothing from other origins (no CDNs, fonts or analytics), so `require-corp` costs nothing.

## Build

```bash
npm ci
npm test            # optional, about 25 minutes on the dev machine
npm run build       # writes dist/
```

Before the first deploy for Android, export the 512 px icon (Bubblewrap can't use the SVG):

```bash
npx svgexport public/icon.svg public/icon-512.png 512:512
npm run build
```

## Option A: Cloudflare Pages (recommended)

`public/_headers` already holds the isolation headers in Cloudflare's format, and the build copies it into `dist/`.

1. Create a Pages project. Either connect the repository, with build command `npm run build` and output `dist`, or upload `dist/` with `npx wrangler pages deploy dist`.
2. Optional: attach a custom domain in the Pages dashboard.

## Option B: Netlify

Netlify reads the same `_headers` file. Deploy `dist/`, either by drag-and-drop in the dashboard or with `npx netlify deploy --prod --dir dist`. Build command `npm run build`, publish directory `dist`.

## Option C: anything else

Serve `dist/` as static files with the three headers above on every path, and send `index.html` for unknown paths. For nginx:

```nginx
location / {
  root /srv/lsd23/dist;
  try_files $uri /index.html;
  add_header Cross-Origin-Opener-Policy same-origin always;
  add_header Cross-Origin-Embedder-Policy require-corp always;
  add_header Cross-Origin-Resource-Policy same-origin always;
}
```

**GitHub Pages can't set headers**, so the app runs there without isolation (the fallback). Use it only if that's acceptable.

## Check the deployment

1. Open the URL in Chrome and, in DevTools Console, run `crossOriginIsolated`. It should print `true`.
2. In the app, open X-Ray (Chip panel). The **XPORT** row should read **SHARED**, not **POSTMESSAGE**.
3. Tap once: you should hear the Wake Chord, then the heartbeat Pulsar's kick pattern.
4. Turn on airplane mode and reload. It should still open: the service worker caches everything after the first load.
5. Share a Cartridge from Dimensions and open the link on another device. On a public host the link works anywhere, not just on your network.

## Updating

Build and deploy again. The page is fetched network-first, so a returning visitor gets the new version on the next load, and the service worker replaces its old cache. Cartridges and autosaves live in each visitor's browser and survive updates. Chip revisions in `src/storage/chip-versions.ts` decide how older Cartridges load; bump one when a chip's sound changes in a way an old Cartridge should know about.

## Next: Android

Once the site is live, follow [ANDROID-TWA.md](ANDROID-TWA.md): put your host into `android/twa-manifest.json`, build with Bubblewrap, then add `public/.well-known/assetlinks.json` with your signing fingerprint and redeploy, so the app opens without a URL bar.

## Before a public release

The release checklist in [design/09](../design/09-roadmap-and-experiments.md) still applies: run an independent flash analyser such as PEAT on worst-case scenes, check budgets on the baseline phone, review licences ([LICENCES.md](LICENCES.md)), and check the Operator's Guide against the release build. Play Store steps, listing text and the privacy policy draft are in [PLAY-STORE.md](PLAY-STORE.md) and [PRIVACY.md](PRIVACY.md).
