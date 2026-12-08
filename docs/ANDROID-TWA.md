# Android test build (Trusted Web Activity)

The roadmap's Phase 3 goal is to **answer the isolation question early**: does a Trusted Web Activity keep `crossOriginIsolated === true`, so that shared memory works? (11-platform-strategy.md). This needs a deployed HTTPS host and your Android tooling, so it's prepared here for you to run.

## You'll need

- The site deployed to an HTTPS host that sends the COOP/COEP headers. `public/_headers` already does this on Cloudflare Pages: `npm run build`, then deploy `dist/`. **Deploying is your call; I haven't published anything.**
- Node, a JDK 17 and the Android SDK. Bubblewrap can install the last two for you.
- A 512 px PNG icon at `/icon-512.png`. The SVG icon exists; export a PNG from it.

## Steps

```sh
npm i -g @bubblewrap/cli
cd android
# edit twa-manifest.json: replace REPLACE-WITH-YOUR-HOST
bubblewrap init --manifest https://<your-host>/manifest.webmanifest   # or: bubblewrap update
bubblewrap build
adb install app-release-signed.apk
```

Bubblewrap prints a SHA-256 fingerprint. Put it in `public/.well-known/assetlinks.json`, so Chrome hides the URL bar:

```json
[{ "relation": ["delegate_permission/common.handle_all_urls"],
   "target": { "namespace": "android_app", "package_name": "dev.lsd23.app",
               "sha256_cert_fingerprints": ["<FINGERPRINT>"] } }]
```

## What to check on the phone

1. Open the app and touch the void. Sound and light should start.
2. Open X-Ray (Chip panel). The transport should read **SHARED**. If it reads **POSTMESSAGE**, the TWA lost isolation. The app still works, but tell me.
3. Compare finger-drum feel with Chrome (H2).
