# Play Store Preparation

Everything needed to put LSD-23 on Google Play, drafted for the owner. **Nothing has been submitted, uploaded or published.** Publishing is the owner's call ([Agent Guide](../design/AGENT-GUIDE.md)), and most of the steps below can only be done from the owner's own developer account.

The order is: deploy the site ([DEPLOYMENT.md](DEPLOYMENT.md)), build the Android wrapper ([ANDROID-TWA.md](ANDROID-TWA.md)), then this page.

Contents: [owner-only checklist](#owner-only-checklist) · [store listing](#store-listing-draft) · [graphics and screenshots](#graphics-and-screenshots) · [content rating](#content-rating-questionnaire) · [data safety](#data-safety-form) · [other App content declarations](#other-app-content-declarations) · [one risk to decide on](#a-risk-to-decide-on-the-name)

---

## Owner-only checklist

Tick these off in order. Items marked **(you)** need your account, your identity, your keys or your judgement.

| # | Step | Notes |
|---|---|---|
| 1 | **(you)** Decide on the name risk below | Before you create the listing |
| 2 | **(you)** Deploy the site to a public HTTPS host with the isolation headers | [DEPLOYMENT.md](DEPLOYMENT.md). Check `crossOriginIsolated` is `true`. |
| 3 | **(you)** Host the privacy policy at a public URL | Draft in [PRIVACY.md](PRIVACY.md). Easiest: publish it as a page on the same host, such as `https://<YOUR-PUBLIC-HOST>/privacy.html`. Fill in the placeholders first. |
| 4 | **(you)** Create a Google Play developer account | One-off registration fee and identity verification. Choose personal or organisation; an organisation needs a D-U-N-S number. |
| 5 | **(you)** Note the testing rule for new personal accounts | New personal accounts must run a **closed test with at least 12 testers, opted in for 14 days in a row**, before they can apply for production. Line up 15–20 people now (H16's testers are a good start). Details in [Closed testing](#closed-testing-the-12-testers-rule) below. Check the current rule in the Play Console, as it changes. |
| 6 | **(you)** Export the 512 px icon and build the Android App Bundle | [ANDROID-TWA.md](ANDROID-TWA.md): `svgexport`, `bubblewrap update`, `bubblewrap build`. Play needs the `.aab`, not the `.apk`. |
| 7 | **(you)** Keep the upload key safe | `android/android.keystore` and its passwords. Out of git (already ignored). Back it up somewhere offline. Losing it means a key reset request to Google. |
| 8 | **(you)** Create the app in Play Console | App name, default language English (UK or US), **App**, **Free**. Accept the declarations. |
| 9 | **(you)** Enrol in Play App Signing | The default. After the first upload, Play shows the **app signing key's SHA-256**. |
| 10 | **(you)** Update `assetlinks.json` with **both** fingerprints | Your upload key's and Play's app signing key's, in `public/.well-known/assetlinks.json`. Redeploy. Without Play's fingerprint, the store build shows a URL bar. |
| 11 | Fill in the store listing | Text below |
| 12 | **(you)** Make the graphics | Sizes below. Screenshots need a real phone or a browser at phone size. |
| 13 | Fill in App content: privacy policy URL, app access, ads, content rating, target audience, data safety, government apps, financial features, health | Answers below |
| 14 | **(you)** Contact details | A contact email is required and is shown publicly. Website optional (the public host). |
| 15 | **(you)** Upload the `.aab` to **Closed testing**, add your testers' emails or a Google Group, and send them the opt-in link | Keep it running 14 days. |
| 16 | **(you)** Apply for production access, then roll out | Only after the release checklist in [09](../design/09-roadmap-and-experiments.md) is complete: PEAT, budgets, accessibility, the guide walked on a device, licences, and your sign-off. |

**Every update to the site reaches Play users immediately,** because the app is the website in a Trusted Web Activity. A new `.aab` is only needed when the wrapper changes (name, icon, colours, version code, package settings).

---

## Closed testing: the 12-testers rule

Checked 2026-12-11 against Play Console Help ([App testing requirements for new personal developer accounts](https://support.google.com/googleplay/android-developer/answer/14151465)). The rule changes; check it again before you start.

**Who it applies to:** personal developer accounts created after 13 November 2023. Organisation accounts (D-U-N-S number) and older personal accounts are exempt.

**What it requires:**
- A **closed test** (not internal, not open) with **at least 12 testers opted in continuously for at least 14 days**. A tester who opts out before day 14 doesn't count; opting back in restarts their 14 days.
- Production and Pre-registration stay disabled until then. Each new app on the account needs its own closed test.
- Then **apply for production access** on the Play Console Dashboard. The form asks about the closed test (how it went, feedback, what you changed), the app's audience and value, and readiness. Review usually takes **7 days or less**. Google can ask for more testing if testers were too few or **didn't really use the app**.
- Separately, new personal accounts verify a **physical Android device** (Android 10 or later, not rooted) with the Play Console app, plus a one-off $25 fee and government ID.

**Start the clock early.** Because the app is a Trusted Web Activity, the closed test can begin before v1.0 is signed off: fixes and tuning on the site reach testers without a new upload. Settle `android/twa-manifest.json` (host, name, icon, signing) first, since changing those needs a new `.aab`.

**Making it count:**
- Recruit **15–20** testers so a dropout doesn't reset the count. Use a **Google Group** as the tester list; each tester needs a Google account and an Android phone.
- **Warn every tester about flashing light** before they join, as for H16.
- Ask them to open it **several times over the two weeks** and send a sentence of feedback (Play's private feedback, or to you).
- Keep a short log of what changed because of their feedback, for the production application.

**Timeline:** account and verification, a few days; deploy, build, upload and recruit, 1–3 days; closed test, 14 days; review, up to ~7 days. **About 3–4 weeks in all.**

---

## Store listing draft

Written to Play's limits and its metadata policy: no claims of "best" or "number one", no testimonials, no keyword lists, no other companies' names. Nothing in it reveals the lore, and it names no console, game or company. Edit freely.

**App name** (30 characters max)

> Liminal Sonic Dimension - 23

(28 characters. **Owner decision (2026-12-10):** the store lists the full words; the launcher label and the app itself stay LSD-23. See the name risk below.)

**Short description** (80 characters max)

> Touch the void and throw light around. Every motion plays, in time and in key.

(78 characters.)

**Full description** (4,000 characters max; about 2,100 here)

> Touch the void. Something answers.
>
> LSD-23 is a physics playground and a lo-fi groovebox in one. Tap, flick, hold and pinch to make ripples, sparks, masses, streams, strings and voids. They fall, bounce, orbit and collide, and every one of those motions is both light and sound. A tap is a drum. A thrown mass is a bassline. An orbit is a loop.
>
> You don't need to know any music. A layer of musical rules keeps everything in time and in key, as strictly as you like. Pull the Leash tight and every hit lands on the beat. Let it go and things drift, stretch and get strange.
>
> It all runs on a small, fictional computer with exactly 23 of everything. Swap its chips and the same universe sounds and looks completely different:
>
> • Seven sound chips: metallic FM, bright pulse waves, one desperate wire, chopped memory, a single liquid filter, a chip that almost speaks, and clouds of grains
> • Seven video chips: impossible fluid, typed characters, tiles and sprites, a vector beam, raster bars, flat-shaded depth, and a slow green LCD
> • 23 Dimensions, from house and techno to dub, punk, glitch and ambient, each one a genre rewritten as physics
>
> Then there's the machine itself. Visitors drop in, and some of them play along. Push it hard and its memory starts to corrupt: patterns slip, sounds borrow each other's habits, and it may even pretend to crash. It always heals. Twenty-three is what we have.
>
> • No tutorial, no text before your first touch
> • Save your universes as Cartridges and share them as links
> • Record what you play as a WAV file
> • Works with a keyboard and mouse, a game controller or a MIDI keyboard, but nothing needs them
> • Works offline once it's loaded
> • No ads, no accounts, no tracking. It collects nothing.
>
> Safety: a limiter that can't be turned off protects your ears. Safe Light reduces flashing, but it can't promise there's none. If you're sensitive to flashing light, please take care. Reduced motion, One-Finger Mode and a calm, low-stimulation video chip are all a tap away.
>
> A full Operator's Guide is there for after the first minute, if you want it. You don't need it.

**Category:** Music & Audio. (Alternative: Games › Music. Music & Audio fits better: it's an instrument, with no score or levels.)

**Tags:** pick from Play's list, such as Music creation, Instruments, Relaxing. Play only offers its own tags.

**Contact email:** `<YOUR-CONTACT-EMAIL>` (shown publicly).

**Website:** `https://<YOUR-PUBLIC-HOST>/` (optional).

**Privacy policy:** `https://<YOUR-PUBLIC-HOST>/privacy.html` (required).

### Before submitting, check the copy against the code

- "Seven sound chips", "seven video chips" and "23 Dimensions" are true in this build. **If H15 cuts a chip, change the counts and the descriptions.**
- "Works offline once it's loaded" relies on the service worker, which only runs on the deployed host.
- "It collects nothing" is checked below. Re-check it if anything adds a network call.

---

## Graphics and screenshots

Play's current requirements, as I understand them (check the Console's help text when uploading, as sizes change):

| Asset | Required? | Size and format | What to show |
|---|---|---|---|
| **App icon** | Yes | 512 × 512 px, 32-bit PNG, up to 1 MB. Play adds the rounded mask and shadow, so don't. | Export of `public/icon.svg` (the same `icon-512.png` the wrapper uses) |
| **Feature graphic** | Yes | 1024 × 500 px, JPEG or 24-bit PNG (no transparency) | A busy Nebula scene, cropped wide, with the name. Keep the important part in the middle: Play crops it in places. |
| **Phone screenshots** | Yes, 2 to 8 | JPEG or 24-bit PNG (no transparency). Each side 320 to 3,840 px, the long side no more than twice the short. At least 1,080 px on the short side to be eligible for promotion. **Use 1080 × 1920 portrait, or 1920 × 1080 landscape.** | List below |
| 7-inch tablet screenshots | Optional (recommended if you claim tablet support) | Same rules; for example 1200 × 1920 | Landscape scenes |
| 10-inch tablet screenshots | Optional | Same rules; for example 1600 × 2560 or 2560 × 1600 | Landscape scenes |
| Promo video | Optional | A public or unlisted video URL, no ads on it | 30 to 60 seconds of play, with sound. **Run it through the flash analyser before posting.** |

**Suggested phone screenshots** (portrait 1080 × 1920 unless noted). Take them on the deployed build, with the **interface showing only where it's the point**. No text overlays are needed.

1. **Nursery on Nebula, mid-groove:** a Pulsar's rings, a few parked Masses, sparks in flight. The first impression.
2. **Glyph:** the same kind of scene, typed in characters.
3. **Cathode:** vector beam with the phosphor glow (try 09 Chrome Signal).
4. **Horizon:** the floor running to the horizon (21 Endless Road).
5. **The Hardware Bay** open in the Chip panel, two sound chips seated, SPLIT showing.
6. **Copper raster bars** (03 Row Zero), landscape 1920 × 1080.
7. **A Visitor on screen,** such as the Swarm following a finger.
8. **Corruption in progress,** fault line at the bottom (19 Bad Sector). **Not** the Fake Crash, which would look like a real crash in a still.

**Avoid in any graphic:** the X-Ray view's last pip, the OP 24 boot line, Socket 24, anything from the Service Manual's appendix, and the Fake Crash. Also avoid any frame that's mostly a bright flash, since a store page full of strobing stills reads badly and someone sensitive may scroll past it.

**How to take them:** on the phone, the system screenshot gives the phone's native size; crop or scale to 1080 × 1920. On a desktop browser, use the device toolbar at 1080 × 1920 (or 360 × 640 at 3× scale) and capture full size.

---

## Content rating questionnaire

The IARC questionnaire in Play Console (App content › Content rating). Answers for this build:

| Question area | Answer | Why |
|---|---|---|
| Category | **All other app types** (or "Entertainment"; not a game category if you list it under Music & Audio) | It's an instrument and toy |
| Violence | **No** | Matter collides, splits and is "deleted with a falling farewell". No characters are harmed. Visitors are abstract shapes. |
| Blood, gore | **No** | |
| Sexual content, nudity | **No** | |
| Language (profanity, crude humour) | **No** | No player-facing profanity. The Operator's Guide is a separate document and also has none. |
| Controlled substances (drugs, alcohol, tobacco) | **No** | No references in the app. **But see the name risk below.** |
| Gambling, simulated gambling | **No** | The Dice randomise musical settings. No stakes, no prizes, no currency. |
| Fear, horror | **No** | The Fake Crash is a brief tile mosaic and a "reboot". It isn't horror. |
| User interaction: can users communicate or share content with each other in the app? | **No** | There's no in-app chat, profile or feed. Users can share a Cartridge **link** through the phone's own share sheet, which is outside the app. If the form asks specifically about sharing user-generated content, answer **"Users can share content"? No in-app; links via the system share sheet only** and describe it like that. |
| Shares the user's location | **No** | |
| Digital purchases | **No** | |
| Unrestricted internet access (a web browser) | **No** | It opens only its own site. |

**Expected result:** the lowest age rating in each region (Everyone, PEGI 3 or equivalent). Some regions add a note for interactive elements; there should be none here.

**Photosensitivity isn't on the questionnaire.** The description carries the warning instead, and the app has Safe Light on by default. The independent flash analyser run (PEAT) is on the release checklist and should be done before production.

---

## Data safety form

### Verified: the app collects and shares nothing

Checked on commit `d6de645` by searching `src/`, `public/`, `index.html` and the service worker plugin for `fetch(`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, `EventSource`, any `http://` or `https://` address, analytics, and every device API:

| What | Where | Leaves the device? |
|---|---|---|
| **Network requests** | Only the service worker, which fetches the app's own files from its own host and caches them | No user data is sent. Requests are for the app's files only. |
| `fetch('/__lan')` in `src/ui/cartridges.ts` | Only when the page is opened from `localhost` or a private network address (`reachOf` is `local`), to ask the developer's own server for its network address | **Never runs on the public host.** Sends nothing. |
| Analytics, crash reporting, ads, third-party scripts | None | — |
| **Settings, autosave, saved Cartridges** | `localStorage` (`lsd23.settings.v1`, `lsd23.parked.v1`) and IndexedDB (`lsd23`) | No. On the device only. |
| Visitors met, first-visit flags | `localStorage` (`lsd23.seen.v1`, `lsd23.visitors.v1`) | No |
| Marrow's per-device filter curve ("silicon seed") | `localStorage` (`lsd23.marrow.silicon`), a random number | No, and it's never put in a Cartridge |
| X-Ray layout preference | `localStorage` (`lsd23.xray.mapCollapsed`) | No |
| **Share links** | The Cartridge is encoded in the link's `#c=` fragment | Only where **the user** sends it, through the system share sheet or clipboard. The fragment isn't sent to the server when the link is opened. |
| Exported WAV and `.lsd23` files | Saved by the browser's download, on the user's action | Only if the user sends the file |
| **Device orientation (tilt)** | Only when the user turns on Tilt in the Laws panel | No. Used for gravity, on the device. |
| **MIDI** | Only when the user turns on MIDI in, in the SERVICE MENU. `sysex: false`. | No |
| Gamepad, vibration | Read and used locally | No |
| Microphone, camera, location, contacts, accounts | Never used | — |

**Hosting:** the web host (for example Cloudflare Pages or Netlify) receives ordinary web requests for the app's files, and like any web server may keep standard logs such as IP address and browser type. That's the host's processing, not data the app collects. The privacy policy says so. If you want to be extra careful, check your host's log settings and its own privacy terms.

### Form answers

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | **No** |
| (If asked) Is all user data encrypted in transit? | Not applicable, nothing collected. (The app is served only over HTTPS anyway.) |
| (If asked) Do you provide a way for users to request that their data is deleted? | Not applicable, nothing collected. On-device data can be cleared from the phone's settings (clear the app's storage, or Chrome's site data for the host). |

The resulting store label should read **"No data collected"** and **"No data shared with third parties"**.

---

## Other App content declarations

| Declaration | Answer |
|---|---|
| **Privacy policy** | URL of the hosted [PRIVACY.md](PRIVACY.md) |
| **App access** | **All functionality is available without special access.** No login, no account, no region lock. |
| **Ads** | **No, my app doesn't contain ads** |
| **Target audience and content** | **13 and over** (13–15, 16–17, 18+). Not designed for children. Choosing an under-13 age group brings in the Families policy and its extra requirements, which aren't worth it for a music toy with flashing light. Answer **No** to "could your store listing unintentionally appeal to children?" only if you agree. |
| **News app** | No |
| **COVID-19 / health apps** | No |
| **Government app** | No |
| **Financial features** | None |
| **Data safety** | As above |
| **Advertising ID** | Not used. Bubblewrap's wrapper doesn't add advertising libraries. **Check the generated `AndroidManifest.xml`** for `com.google.android.gms.permission.AD_ID`; if it's there, remove it and answer "No". |
| **Permissions** | Expect only `INTERNET` (and possibly `POST_NOTIFICATIONS` if notifications were on; `enableNotifications` is `false` in `android/twa-manifest.json`, so it shouldn't be). Nothing that needs a declaration form. |

---

## A risk to decide on: the name

**"LSD" is also the common name of a controlled drug.** The project's LSD stands for Liminal Sonic Dimension (and, in the fiction, Liminal Sonic Devices), and there's no drug reference anywhere in the app. Even so:

- Play's review may flag the name under its restricted content policy on drug references, or a reviewer may question the content rating answer.
- Some regions' rating bodies may react to the name alone.
- It may affect search and family filtering.

Options, for you to choose:

1. **Keep "LSD-23" and lead with the full name**, as in the draft title, so the meaning is in the first words. If a reviewer asks, reply that it's an acronym for Liminal Sonic Dimension.
2. **List it as `Liminal Sonic Dimension - 23`** on Play and keep LSD-23 as the launcher label (`launcherName` in `android/twa-manifest.json`) and in the app.
3. Rename for the store entirely.

**Owner decision (2026-12-10): option 2.** The Play listing is `Liminal Sonic Dimension - 23`; `launcherName` and the app stay LSD-23.
