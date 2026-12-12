# 20: System Spec

**Normative.** This page defines units, clocks, threads, stack and budgets. When it disagrees with a concept document (00 to 18), this page wins. See [the Agent Guide](AGENT-GUIDE.md) for the full authority order.

Every default number in the specs (20 to 24) is a **starting value**. Tune by ear, eye and finger, then update the spec so it stays true. The behaviour rules around the numbers are not optional.

![System architecture](images/11-architecture.svg)

## 1. Units

### Space

| Term | Definition |
|---|---|
| **Short side (su)** | The world's unit of length. The screen's shorter side is always exactly **1.0 su**. |
| **Aspect (a)** | Long side divided by short side, always 1 or greater |
| **World size** | 1 × a su, in whichever orientation the screen has |
| **Origin** | Screen centre. x increases to the right, y increases **upward**. |
| **Finger distance** | Input thresholds use CSS pixels, because fingers don't scale with screens |

![The same geometry on three screens](images/16-screen-geometry.svg)

**Navigable space (Session 8, N1 of [26](26-navigable-space.md)).** The table above defines the **home screen**. Once the player navigates, the world is a **field** of 3 × 3 home screens centred on it, and the screen is a **camera** onto the field (`src/core/camera.ts`). The su doesn't change: 1 su is the home screen's short side at 1×. Spaces: CSS px; **screen su** (what the recogniser speaks); **world su** (the field, centre origin, what the Sim speaks); **view su** (world su relative to the camera, the short way round). Screen su = view su × zoom. Zoom runs 1/3× to 3×. While the field is closed (one tile, camera fixed at Home), every conversion is an exact identity.

### Time

| Term | Default | Definition |
|---|---|---|
| **Master clock** | Audio sample counter | The only source of time. Everything else follows it. |
| **Sample rate** | Whatever the AudioContext provides | Usually 48 kHz. Never assume it. |
| **Sim step** | 60 Hz, fixed | One physics step. Doesn't change with display rate. |
| **Chip tick** | Per chip ([16](16-sound-chips.md)) | Counted in samples inside the audio thread |
| **Beat, bar** | From the Style | BPM and meter. A bar is `beatsPerBar` beats. |
| **Grid** | 1/16 note | The default quantize step. Styles can override. |

### The speed of light

**A wavefront travels 0.5 su per bar.** A Pulse born at screen centre reaches the nearest edge in exactly one bar, on any screen.

- **Beat Ring spacing** is `0.5 / beatsPerBar` su (0.125 su in 4/4).
- Raising the tempo makes the light faster in su per second and leaves ring geometry unchanged.
- The Time law multiplies this: Half 0.5×, Normal 1×, Double 2× ([22](22-input-and-physics-spec.md)).

### Pitch, register and pan

| Axis | Rule |
|---|---|
| **Height to scale degree** | `degree = round(y / 0.1)`. Centre is the root, and each 0.1 su is one scale degree. A taller screen therefore spans more notes. |
| **Size to octave** | Set by radius ([23](23-music-and-audio-spec.md)) |
| **x to pan** | `pan = (2x / width) × stereoWidth`. `stereoWidth` depends on width ÷ height: it's 0.6 at 1 or below, rising linearly to 1.0 at 1.8. |
| **The listener is the camera** (Session 8) | With the field open, pan uses the sound's x in view su over the visible width, the same formula (identical at Home, 1×), narrowed when zoomed out (to 75% at 1/3×). A distance gain is added: 1 inside the view, falling linearly in dB to −18 dB at 2 home-screen **long sides** (max of width and height, so it's the same however the screen is held) beyond the view, then to silence over a tenth of that again (`placeSound`, `distanceGain`). Applied in the Sim Worker after the Governor (`src/governor/camera-requests.ts`): a Strike's strength, a Sustain's level; a Strike at gain 0 is dropped but its unit stays claimed. Bodiless voices (UI blips, Wake Chord, Bang hits) keep the Governor's pan and level. Height to degree uses **world** height; outside the home tile's height a note is folded into E1–C8 ([22](22-input-and-physics-spec.md) "The field"). |

## 2. Threads

Four parts run independently. **None may block another, and the audio thread never waits for anything.**

| Part | Runs in | Owns | Must never |
|---|---|---|---|
| **Input & UI** | Main thread | Pointer and key handling, gesture recognition, Svelte panels | Touch audio or physics directly, except by sending Contact Ticks |
| **Audible World** | Sim Worker | Matter, Laws, Visitors, Governor, Ghost replay, Corruption | Depend on a rendered frame |
| **Sound Socket** | AudioWorklet | Installed sound chip(s), master bus, limiter | Allocate memory, lock or wait while running |
| **Video Socket** | Render Worker (OffscreenCanvas), else main thread | Installed video chip, Safe Light, GPU decoration | Send anything back to the Audible World |

**Data direction rule:** the Visible World only receives. Nothing rendered can affect sound or physics.

### Channels

Shared memory wherever possible. All are lock-free.

| Channel | From → to | Form | Carries |
|---|---|---|---|
| **Intent ring** | Main → Sim | Single-producer, single-consumer ring buffer | Intents ([21](21-data-model.md)) |
| **Touch ring** | Main → Audio | Ring buffer | Contact Ticks: strength and pan only |
| **Touch state** | Main → Render | Triple buffer, latest wins | Current finger positions, for instant glow |
| **Note ring** | Sim → Audio | Ring buffer | Socket requests with sample-accurate timestamps |
| **Report buffer** | Audio → Sim, Main and Render | Triple buffer, latest wins | Chip Report, per tick. Physics never reads it: the Sim only mirrors it for unit ownership. |
| **World snapshot** | Sim → Render | Triple buffer, latest wins | Object positions and events |
| **UI state** | Sim → Main | Triple buffer, latest wins | Operator Strip, Leash, Ghost state |
| **camRender** | Main → Render | Triple buffer, latest wins | The CAM record (camera centre, zoom, rotation, tiles, home and field size, visible size, fall-off), written only on frames the camera changed. Optional: missing means Home. Session 8. |
| **camSim** | Main → Sim | Triple buffer, latest wins | The same CAM record, for the audio listener. Physics never reads it (rule 5). Session 8. |
| **Working Memory** | Shared by all | One shared byte array, with a **Clean Image** the Sim Worker keeps for healing | Tables ([13](13-corruption.md)). The Sim Worker writes. The audio thread may also write `$4000–$5FFF` (`POKE`) and `$C000–$D6FF` (capture), one byte at a time, without blocking. On a sound chip swap it also writes the incoming chip's tables, and the player's edits to them, on the swap's own sample; the Sim Worker updates the Clean Image. Races here are acceptable: they're fiction. |
| **Poked bitmap** | Audio → Sim | Shared bitmap | Marks bytes a Tick Program has changed on purpose, so that healing leaves them until that voice ends |
| **Commands** | Main → all | `postMessage` | Rare, non-real-time setup, such as loading a chip's module after an `installChip` Intent |

**Without shared memory:** if the page isn't cross-origin isolated, the same channels must fall back to `postMessage` transport, with the audio thread keeping a local copy of Working Memory and receiving changes as they happen. This is slower, but the app has to run. Which transport is live gets reported in X-Ray view.

**The camera in the render host** (Session 8, `src/render/camera-host.ts`). While the field is open, the host reads the CAM record each frame and moves the interpolated snapshot, the fired events and the fingers into the view, then fills `ScreenInfo` (visible world size, px per su × zoom, `zoom`, `camX/camY`, `fieldW/fieldH`). Each video chip declares `descriptor.camera` (`zoomSteps`, `rotate`); the main thread's camera settles on the installed chip's zoom steps. A chip that ignores the camera still draws the view. Interpolation goes the short way round the seam. **Off-screen glints** (`src/render/glints.ts`) are drawn into the chip's target right after the chip (and Threshold / Déjà vu compose), **before** the Fake Crash and **Safe Light**, so Safe Light judges them with everything else; on the Canvas 2D fallback into the work canvas before its Safe Light. While the field is closed the host touches nothing and frames are pixel-identical. Without shared memory, main drains `camRender` / `camSim` in its pump (the Sim takes a `{ type: 'camera', data }` message).

**`Intent.setField`** (Main → Sim, Session 8): tiles per side, 1 or 3. Written by the Navigator before the camera first moves, so it leaves ahead of any Intent in the new field's world coordinates ([21](21-data-model.md) Intents, [22](22-input-and-physics-spec.md) "The field").

### Timing

1. The Sim Worker steps physics until `simTime ≥ audioTime + lookahead`. Default lookahead is **30 ms**, tuned in experiment D.
2. Every sound request carries the sample number it should play at.
3. The audio thread plays requests on that exact sample. Late requests play immediately.
4. The renderer draws the latest two snapshots, interpolated, at display rate, then applies the audio output latency offset so that sight and sound line up.
5. If audio is suspended, time stops, and so does physics.

**Direct touch path.** The Contact Tick and first visual response bypass the Sim Worker and lookahead: the audio thread plays the tick on the next render quantum, using the Touch ring, and the renderer draws the glow from Touch state.

## 3. Startup

1. Load the page: a black void and one breathing point of light. No chrome and no text.
2. Load modules, Master ROM, Style data and default chips in the background.
3. **First touch:** create and resume the AudioContext, request fullscreen and a screen wake lock where available, play the Wake Chord, and fire a Pulse at the touch point.
4. Continue according to startup state ([22](22-input-and-physics-spec.md)).

If the first touch arrives before loading finishes, show the ripple immediately, and start audio as soon as it's ready.

### Unsupported or failing browsers

| Condition | Response |
|---|---|
| No AudioWorklet | Hardware fault message in the fiction: `FAULT 0x05: NO AUDIO BUS` |
| No WebGL2 | Fall back to a Canvas 2D version of Glyph |
| WebGL context lost | Restore, keep sound playing, show a short boot screen |
| Not cross-origin isolated | Fall back to `postMessage`. No message shown. |

## 4. Interruptions

| Event | Response |
|---|---|
| Tab hidden or phone locked | Suspend audio and physics, save the session |
| Returned to the tab | Resume audio, restart the groove at the next downbeat |
| Phone call or audio focus lost | Same as tab hidden |
| **Pause** (Action Row, P; owner, Session 7) | Same suspend as tab hidden, held until the player resumes; returning to the tab doesn't resume it. Resumes exactly where it stopped |
| Headphones or Bluetooth change | Re-read output latency and update the visual offset |
| Rotation or resize | World boundaries move and shove matter ([22](22-input-and-physics-spec.md)). Sound never stops. |

## 5. Adaptive quality

The renderer tracks average frame time over 2 seconds.

| Level | Trigger | Change |
|---|---|---|
| **0: Full** | Start here on capable devices | Native resolution (up to a 2× device-pixel ratio) |
| **1** | Over 18 ms | Render at 75% |
| **2** | Over 18 ms again | Fluid grid halved; particles halved |
| **3** | Over 18 ms again | Render at 50%; bloom simplified |
| **4** | Over 18 ms again | Lowest fluid grid; decorative particles off |

Wait 10 seconds between changes, except on very slow frames: a window averaging over 50 ms steps down one level every 2 seconds, and one over 150 ms goes straight to level 4, so a very slow GPU can't hold up touch. Step back up after 60 seconds at under 12 ms. **Resolution floor (Session 6):** the render scale never goes below 0.75 canvas pixels per CSS pixel (`MIN_CSS_DENSITY`), so a 1× desktop is never drawn at half resolution; phones at 2–3× still take the 50% step. A frame interval counts as missed only over 25 ms. Audio is never reduced to help graphics. **Quality scaling must never change sound or physics.**

## 6. Technology

| Layer | Choice | Rule |
|---|---|---|
| Language | TypeScript, strict | |
| Build | Vite | |
| Package manager | npm | |
| UI panels | Svelte 5 | Panels only. The void is not a Svelte component. |
| Audio | Web Audio, one AudioWorklet | One custom engine. Don't use per-voice Web Audio nodes or Tone.js in the product. |
| Chip language | TypeScript first | Rust and WebAssembly only if a checkpoint in [08](08-architecture-and-stack.md) is met |
| Graphics | WebGL2, hand-written | No Three.js or scene graph. Add a WebGPU path only if requested later. |
| Unit tests | Vitest | |
| Browser tests | Playwright | |
| Hosting | Cloudflare Pages | Chosen because it allows the `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers |
| Packaging | PWA, then Trusted Web Activity | [11](11-platform-strategy.md) |
| Runtime dependencies | As few as possible | Check the licence of each. This repo is MIT. Never copy from GPL sources. |

**Secure context:** AudioWorklet and shared memory need HTTPS, or localhost. **Testing on a phone over the local network needs HTTPS too,** so set up a local certificate or a tunnel on day one.

## 7. Repository layout

Follow this unless there's a clear reason not to, and record the reason in the build log.

| Path | Contains |
|---|---|
| `design/` | This pack |
| `experiments/<letter>-<name>/` | Phase 0 throwaway experiments |
| `src/app/` | Startup, lifecycle, wiring |
| `src/input/` | Gesture recogniser, key and controller adapters |
| `src/world/` | Audible World physics and matter |
| `src/governor/` | Musical decisions, Keeper, Tides |
| `src/visitors/` | One file per Visitor |
| `src/memory/` | Master ROM, Working Memory, Corruption, Tick Program machine |
| `src/audio/` | Worklet host, master bus, socket agreement, Halcyon-independent mixing |
| `src/chips/sound/<chip>/` | One folder per sound chip |
| `src/chips/video/<chip>/` | One folder per video chip, with its shaders |
| `src/safety/` | Limiter and Safe Light. **No dependencies on chips or Working Memory.** |
| `src/data/styles/`, `src/data/dimensions/` | Style and Dimension data |
| `src/ui/` | Svelte panels |
| `src/storage/` | Cartridges, settings, session |
| `tools/crawler/` | Combo Crawler |
| `tests/` | Tests not sitting beside their source |

## 8. Budgets

Measured on the **baseline device**, the owner's own mid-range Android phone in Chrome.

| Measure | Budget |
|---|---|
| Frame rate at adaptive quality | 60 fps target, never under 30 |
| Audio glitches in a ten-minute session | **None audible** to the owner, plus no reported dropouts where the browser exposes playout statistics |
| Audio headroom | The chip can render at **2× real time or better** with 23 units active, measured by a stress mode |
| First response to touch on screen | Within 1 displayed frame |
| Touch to sound | Whatever experiment D shows is achievable. Must pass the finger-drumming feel test. |
| Load to first touch-ready | Under 3 seconds on 4G |
| Initial download | Under 1 MB compressed, excluding later chips |
| Memory | Under 300 MB |
| Sustained play | 20 minutes without thermal throttling making the app feel worse |

**Measuring it:** the AudioWorklet has limited timing tools, so experiment A ships an on-screen readout with a stress mode (all 23 units on), and quantum timing averaged over 1,000 quanta. Verify which measures are available on the target Chrome. An offline benchmark in Node backs this up.

## 9. Storage

| Data | Where |
|---|---|
| Settings, including Safe Light and input preferences | `localStorage` with try/catch; defaults apply if unavailable |
| Saved Cartridges | IndexedDB |
| Session autosave | IndexedDB, in Cartridge format, every 23 seconds and when hidden |
| Marrow silicon seed | `localStorage`, set once |

## 10. Privacy and network

- **No accounts, analytics or trackers** in the default product.
- **No network after load,** except fetching lazily loaded chips, or service worker updates.
- All third-party assets are bundled, which also avoids cross-origin isolation problems.
