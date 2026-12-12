# 11: Platform Strategy

**One web app, designed for a phone, playable on a desktop, wrapped for Android at the end.**

| Target | Realistic? | Approach |
|---|---|---|
| **Mobile browser** | Yes, subject to the latency test | The primary design target |
| **Desktop browser** | Yes, and the easiest of the three | Same app, with extra input methods and more graphics headroom |
| **Android app** | Yes, cheaply | A thin Trusted Web Activity wrapper once the web app is solid |

## The rule: faster on desktop, never more capable

**Every musical result must be reachable by touch.** Desktop can offer speed, precision and comfort, but no exclusive features.

- Every feature ships and gets tested on a phone first.
- Cartridges and Ghosts work on any device.
- Layouts adapt per device, but there's only one instrument, one chip and one set of laws.

## Is a mouse too limiting?

A mouse alone is, because it's one point of contact where touch has ten. But desktop has inputs that touch lacks, and together they more than make up for it.

**On touch, the gesture says both where and what. On desktop, the mouse says where and the keyboard says what.**

*Keys below are physical positions, on any keyboard layout. On a touch device with a keyboard attached, all of this works too.*

| Desktop strength | What it enables |
|---|---|
| **Hover** | A preview that touch can't offer: before committing, see the pitch and beat position under the cursor |
| **Many keys** | Create matter at the cursor without clicking, and play rhythms by typing |
| **Scroll wheel** | Fine adjustment of whatever's under the cursor |
| **Right button** | A second gesture channel |
| **Screen space** | Panels that dock beside the void rather than overlapping it |
| **Plug-in hardware** | MIDI controllers and gamepads |

### Proposed desktop mapping

The mouse works just like a finger for tap, flick, hold, throw, drag and double-tap. These are the additions:

| Input | Action |
|---|---|
| **Right-drag** | From an object: stretch a String from press to release. On empty space: pan the view once it has moved 12 px (Session 8, [26](26-navigable-space.md); it used to make a String anywhere). A plain right-click there opens nothing. W and two fingers still make a String anywhere. |
| **Middle-drag** on empty space | Pan the view, once it has moved 12 px |
| **Trackpad pinch** | Void, the same gesture as touch. In Map mode it zooms instead. |
| **A** | Pulse at the cursor |
| **S** | Spray of Sparks at the cursor, thrown along mouse movement |
| **D** (hold) | Mass that grows; release while moving to throw |
| **F** (hold) | Stream following the cursor, with no button down |
| **G** | Pulsar at the cursor |
| **W** (press, move, release) | String |
| **E** (hold) | Void that grows |
| **Wheel over an object** | Adjust its main value: Pulsar rate, Mass size, String tension |
| **Wheel on empty space** | Zoom the view about the cursor (Session 8). In Map mode the wheel zooms anywhere. |
| **Number row** | Strike objects, as a finger drum |
| **Space** (hold, release) | Big Crunch, then Bang |
| **Shift** (hold) | Ignore Beat Ring snap for precise placement |
| **Backquote** | Toggle the Macro Deck |
| **C** | Capture Past. Hold to arm Capture Next. |
| **H** | Hold. Press twice to stop. |
| **Z** | Dice |
| **R** | Reseat |
| **Q** | Panic |
| **X** | X-Ray view |
| **B** | Bare view |
| **I** | Inspector on the object under the cursor |
| **V** | Next energy for new Streams: Plasma, Fire, Lightning, Acid ([27](27-stream-energies.md)) |
| **P** | Pause: world, clock and sound; P, Enter or a click resumes (owner, Session 7) |
| **M** | Map mode on and off ([26](26-navigable-space.md)); while it's lit, left-drag pans, the wheel zooms anywhere and the matter keys (A S D F G W E) do nothing |
| **Home** | Back to Home: the centre, 1×, over half a second (unless a focused slider used Home itself) |
| **,** and **.** | Reserved for rotation (N2). Unbound. |

This table is the canonical key map.

### Mapping rules

- **Physical key position, not letter.** The left-hand cluster stays in the same place on AZERTY and other layouts.
- **Stay out of the way of Alt, Ctrl/Cmd and function keys.** Window managers and browsers claim many of those combinations. For example, Alt+drag commonly moves windows on Linux.
- **Never require three or more held letter keys at once.** Many keyboards can't reliably report those combinations.
- **Remappable, eventually.** This is a starter layout.

### Desktop-only comforts

- **Workbench layout:** on wide screens, panels dock around the void and stay open.
- **Denser Chip panel:** the same parameters as the phone version, with more visible at once.
- **Hardware:** MIDI and gamepad are optional extras. Web MIDI works in Chrome, Edge and desktop Firefox but not in Safari, so nothing essential can depend on it.
- **Higher visual settings:** more fluid resolution and particles, from the same adaptive quality system phones use.

## Architecture: inputs become Intents

All input gets translated into a device-neutral **Intent**, such as "create a Mass here, at this size". The Audible World and Ghosts only ever see Intents.

| Input | Becomes |
|---|---|
| Finger hold | Create Mass |
| Mouse hold | Create Mass |
| D key at the cursor | Create Mass |
| MIDI note *(later)* | Strike an object |

This keeps desktop additions out of the core, and it's what makes a Ghost recorded with a mouse replay correctly on a phone.

**Detect capabilities, never devices.** Touchscreen laptops, tablets with keyboards and phones with mice all exist, so every input method stays active at once and is handled per input event. Never fork the app into "the mobile version" and "the desktop version".

## Every screen is its own dimension

**Decision: the world always fills the screen, on any device, and it's always adaptive. The sound doesn't have to be identical between devices, and it can adapt too.**

In LSD-23 distance is rhythm, so a portrait phone and an ultrawide monitor will produce different echoes from the same Cartridge. We treat that as a feature. A Cartridge is a **song idea that each screen performs in its own way**, never a fixed recording.

| What adapts | How |
|---|---|
| **World shape** | Always exactly the screen. No letterboxing, ever. |
| **Beat Rings** | Spacing comes from the short side, so at least a full bar always fits. Long screens simply show more rings. |
| **Reopening a Cartridge** | Objects keep their distance in beats from their Pulsar, since that's what holds the groove together. Their angle and position reflow to fit the screen. |
| **Rotating or resizing** | The walls physically move and matter gets pushed along. The reshaping is itself a playable event, with its own sound. |
| **Stereo** | Wide screens get a wider stereo field, and narrow ones a tighter one. |
| **Echoes** | Reflections follow the real distances: longer on large, wide screens. |
| **Pitch range** | Tall screens can span more scale notes. Short ones span fewer, so notes stay easy to hit. |
| **Device power** | Visual detail and effects scale with what the device can sustain. |
| **Physical size** | Touch targets follow real finger size, in CSS pixels. Objects scale with the screen. |

**What stays constant:** tempo, key, Dimension, kit, the 23 operators and the relationships between objects. The Governor keeps everything on the grid, so a Cartridge can sound different on another screen but never out of time.

To be tested as part of experiment B.

**Navigable space (Session 8, [26](26-navigable-space.md)).** Once the player navigates, the world is a 3 × 3 field of home screens and the screen is a camera onto it. The home screen still fills the screen exactly, and every row above holds for it: the field is that home screen tiled, so a different screen shape gives a different field. A screen change moves the walls of the home screen and the field together.

## External controllers

MIDI and gamepad support are confirmed as future features (Phase 4), and both plug into the Intent layer without touching the core.

- **MIDI:** notes strike objects or create matter; knobs map to the Big Five and Laws. Clock sync comes after that.
- **Gamepad:** a natural fit for the theme. The two sticks act as **two fingers**, so a String or a pinch works with one controller. The triggers could drive Crunch and Heat, and the face buttons create matter.

## Phone realities

Details are in [20](20-system-spec.md) and [22](22-input-and-physics-spec.md).

- **Speakers:** most first listens are on a tiny, often mono speaker. See speaker voicing in [23](23-music-and-audio-spec.md).
- **Haptics:** kicks and impacts vibrate the phone, in Chrome on Android. Safari doesn't support it, so it's always a bonus.
- **Heat and battery:** adaptive quality lowers visuals before the phone overheats. Sound and physics never change.
- **Interruptions:** calls, tab switches and locking suspend the app, and it resumes on a downbeat.

## Android: the wrapper options

| Route | What it is | Audio latency | Verdict |
|---|---|---|---|
| **Installed PWA** | Install from the browser; no store. SERVICE MENU, INSTALL THIS UNIT: the browser's prompt where there is one, directions where there isn't. Works offline; updates when opened online | Same as browser | **Do first.** Free, and needed for the next route anyway. |
| **Trusted Web Activity** (via Bubblewrap) | A thin Play Store package that opens the site in the user's Chrome | Same as browser | **Recommended wrapper.** Very little to maintain, since each web update reaches the app. |
| **Capacitor / WebView** | The app in the system WebView, with access to native plugins | No inherent gain | **Avoid unless a native plugin becomes essential.** See below. |
| **Native audio shell** | Rust chip compiled natively, with audio through Oboe | The only route that can actually lower it | **Contingency only.** A sizeable project. |

**A wrapper won't make it more responsive.** The Trusted Web Activity and WebView routes both still use the browser's audio path. Only native audio can change that. A chip written in Rust would keep that door open, since the same code could compile natively. Experiment D decides whether we'd ever need to go through it.

### To verify before relying on these

- **Trusted Web Activity and cross-origin isolation.** It runs in Chrome, so the site's isolation headers should behave as they do in Chrome. That's from general knowledge, and a searched source didn't confirm it. It takes a small test build to check.
- **WebView and SharedArrayBuffer.** Sources from 2020 and 2021 said WebView didn't support the required isolation. Current status is unconfirmed. This is why Capacitor is the riskier option: without SharedArrayBuffer, our audio messaging design would need rework.
- **How much native would actually gain.** We found no published measurement comparing Web Audio with native on Android. Experiment D should measure both with the same method.

### What latency to expect

Google's survey of the 20 most popular Android phones (January 2021) reported round-trip audio latency averaging 39 ms, from 28 to 56 ms. That's audio in to audio out, not touch to sound. Google's rule of thumb for tap-to-tone is to add 15 ms: subtract about 5 ms of audio input and add about 20 ms of touch input.

That gives an **estimated native tap-to-tone of about 43 to 71 ms, averaging about 54 ms**, on 2021 phones. It's an estimate, and newer phones may do better. Browser audio can only add to it.

So a 50 ms touch-to-sound target would be stricter than what native typically achieved. **The feel test matters more than the number**, and the instant-visual response matters a lot.

### Google Play practicalities

- **Testing rule:** personal developer accounts created after November 13, 2023 must run a closed test with at least 12 testers for 14 continuous days before applying for production. Organization accounts are exempt. Allow for this ahead of any launch date.
- **The name:** LSD-23 is the public name by choice. Play review might still object to a drug reference, and the outcome can't be predicted without trying. The web app doesn't depend on Play, so a rejection would cost a store listing and nothing else. If needed, the listing could lead with the full title.

## Build order

1. **Phase 0:** every experiment runs on a real mid-range Android phone in Chrome.
2. **Phase 1:** phone first; desktop works with a mouse alone. The Intent layer exists from the start.
3. **Phase 2:** complete the gesture set and the keyboard mapping, and add a PWA install.
4. **Phase 3:** a Trusted Web Activity test build, to answer the isolation question early, with Workbench layout.
5. **Phase 4:** Play Store release; MIDI and gamepad.

## Sources

- [SharedArrayBuffer updates in Android Chrome 88 and Desktop Chrome 92 (Chrome for Developers)](https://developer.chrome.com/blog/enabling-shared-array-buffer)
- [Intent to Ship: Restriction on SharedArrayBuffers (Blink, 2021; WebView notes)](https://groups.google.com/a/chromium.org/g/blink-dev/c/1NKvbIj3dq4/m/Vgfisu5HAwAJ)
- [App testing requirements for new personal developer accounts (Google Play)](https://support.google.com/googleplay/android-developer/answer/14151465)
- [An update on Android's audio latency (Android Developers Blog, 2021)](https://android-developers.googleblog.com/2021/03/an-update-on-androids-audio-latency.html)
- [Low latency audio with Oboe (Android Developers)](https://developer.android.com/games/sdk/oboe/low-latency-audio)
- [Web MIDI API browser support (Can I use)](https://caniuse.com/midi)
