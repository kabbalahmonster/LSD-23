# Android test build (Trusted Web Activity)

The roadmap's Phase 3 goal is to **answer the isolation question early**: does a Trusted Web Activity keep `crossOriginIsolated === true`, so that shared memory works? (11-platform-strategy.md). This needs a deployed HTTPS host and your Android tooling, so it's prepared here for you to run.

## You'll need

- The site deployed to an HTTPS host that sends the COOP/COEP headers. `public/_headers` already does this on Cloudflare Pages: `npm run build`, then deploy `dist/`. **Deploying is your call; I haven't published anything.**
- Node, a JDK 17 and the Android SDK. Bubblewrap can install the last two for you.
- **A 512 px PNG icon at `/icon-512.png`, which doesn't exist yet.** The manifest only has `public/icon.svg`, and Bubblewrap can't use an SVG. Export a PNG from it to `public/icon-512.png` before you build and deploy, for example with `npx svgexport public/icon.svg public/icon-512.png 512:512`. `android/twa-manifest.json` already points at that path.

## Steps

`android/twa-manifest.json` is already filled in, so use `update`, not `init` (`init` would ask every question again and overwrite it).

```sh
npm i -g @bubblewrap/cli
cd android
# Edit twa-manifest.json: replace REPLACE-WITH-YOUR-HOST (three places).
keytool -genkeypair -alias lsd23 -keyalg RSA -keysize 2048 -validity 10000 -keystore android.keystore   # First time only.
bubblewrap update --manifest=./twa-manifest.json
bubblewrap build
adb install app-release-signed.apk
```

**Keep `android.keystore` safe and out of git.** Bubblewrap also generates an Android project in `android/`; don't commit that without deciding to.

Get the signing fingerprint with `keytool -list -v -keystore android.keystore -alias lsd23` (the `SHA256:` line). Put it in `public/.well-known/assetlinks.json`, which doesn't exist yet, and redeploy, so Chrome hides the URL bar. **For the Play Store build, add Play's app signing key fingerprint as a second entry in the list** (Play Console shows it after the first upload; see [PLAY-STORE.md](PLAY-STORE.md)):

```json
[{ "relation": ["delegate_permission/common.handle_all_urls"],
   "target": { "namespace": "android_app", "package_name": "dev.lsd23.app",
               "sha256_cert_fingerprints": ["<FINGERPRINT>"] } }]
```

## What to check on the phone

1. Open the app and touch the void. Sound and light should start.
2. Open X-Ray (Chip panel). The `XPORT` row should read **SHARED**. If it reads **POSTMESSAGE**, the TWA lost isolation. The app still works, but tell me.
3. Compare finger-drum feel with Chrome (H2).
4. Share a Cartridge from Dimensions, then open the link on another phone. On a deployed host the link works anywhere.
