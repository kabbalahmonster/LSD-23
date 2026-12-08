# 08: Architecture & Stack

High-level shape only. These are recommendations to test, and most will be proven or overturned by [the first experiments](09-roadmap-and-experiments.md).

## The main insight: two worlds

Doing physics on the graphics card is great for beautiful fluids, but the audio engine needs to hear about collisions **immediately**, and reading results back from a GPU is slow. So we split the simulation in two:

| | **The Audible World** | **The Visible World** |
|---|---|---|
| **Contains** | All sounding matter: Masses, Pulsars, Strings, Voids, key Sparks and a coarse wave grid | Fluid, tens of thousands of decorative particles, glow |
| **Runs on** | CPU, in a worker | GPU |
| **Character** | Small, deterministic, the source of truth | Huge, pretty, disposable |
| **Data flow** | Drives the Visible World | Never feeds back into audio |

**Rule:** if it can be heard, it lives in the Audible World. A player can't tell the difference, since the visual effects are driven by Audible World events.

## System shape

Four independent parts, connected by lock-free message queues so that none of them can stall another.

| Part | Runs in | Job |
|---|---|---|
| **Input & UI** | Main thread | Translates touch, mouse and keyboard into device-neutral Intents ([11](11-platform-strategy.md)); panels |
| **Audible World + Governor** | Web Worker | Fixed-rate physics, musical decisions, Ghost replay |
| **Sound Socket** | AudioWorklet | Whichever sound chip is installed. Must never miss a deadline. Output always passes through the limiter. |
| **Video Socket (the Visible World)** | Render loop (ideally OffscreenCanvas) | Whichever video chip is installed, as a WebGL2 pipeline. Output always passes through Safe Light. |

Data flows in a loop: touch → Audible World → Governor → Chip → chip state → renderer, as shown in [the loop diagram](images/03-one-world-loop.svg). Chip state also returns to the Audible World, so a kick can physically shove matter. The Visible World only ever receives.

**Visitors** run inside the Audible World and act through the same Intents as players ([12](12-visitors.md)).

**Table-driven from day one:** patches, macros, scales, palettes and Style rules all live as data in a Working Memory copied from a read-only Master ROM. Corruption targets that copy and never our real code ([13](13-corruption.md)). Limiter and flash-safety code sit outside it.

**Two timing rules:**
- **Audio is the master clock.** Everything else follows it. Visuals never drive time.
- **Physics runs at a fixed step.** Ghost replay and offline export depend on it. Results only need to repeat on the same device and screen, since other screens are free to perform a Cartridge differently ([11](11-platform-strategy.md)).

## Recommended stack

| Layer | Recommendation | Why | Avoid |
|---|---|---|---|
| **Language** | TypeScript | Safety on a project with a lot of moving parts | |
| **Build** | Vite | Fast and simple, handles workers and WASM | |
| **Chip + Audible World** | **Start in TypeScript.** Move to Rust compiled to WebAssembly only if measurements call for it (see below). | Fastest way to find out if the chip sounds good; the design can change freely | Committing to a new language before there's a sound worth keeping |
| **Audio host** | Web Audio with an AudioWorklet | The only low-latency custom-DSP path in browsers | Tone.js and per-voice Web Audio nodes: too heavy and too imprecise for tick-rate tricks. Tone.js is OK for a throwaway sketch. |
| **Thread comms** | SharedArrayBuffer ring buffers | Real-time-safe messaging, a pattern with established guidance | `postMessage` on any audio path |
| **Graphics** | **WebGL2 first**, WebGPU as later upgrade | See below | Three.js and scene graphs: nothing here needs them |
| **UI panels** | Svelte (or plain Web Components) | Small runtime, little overhead for what's only a few panels | Anything heavy; UI isn't the app |
| **Input** | Pointer Events, with Device Orientation for tilt | Standard multi-touch handling | |
| **Packaging** | Installable PWA, then a Trusted Web Activity for Android ([11](11-platform-strategy.md)) | Offline play, full screen, wake lock; one codebase | Capacitor/WebView, until SharedArrayBuffer support is confirmed |
| **Hosting** | Any static host with custom headers (Cloudflare Pages, Netlify) | See below | Plain GitHub Pages lacks header control |

### TypeScript first, Rust at a checkpoint

Rust compiles to WebAssembly, which browsers run alongside JavaScript. The TypeScript app loads it and calls it, and the two share a block of memory. So choosing Rust wouldn't change the rest of the app, and the chip can be swapped later without redesign.

**Move the chip to Rust if:**

- The phone can't reliably fill audio buffers in TypeScript, causing clicks and dropouts.
- Garbage collection in JavaScript causes audible glitches we can't design out.
- Experiment D shows that a native audio build would be worth doing, as the Rust code could be shared with it.

**Stay in TypeScript if** none of those happen. The audio code must avoid allocating memory while running, but that discipline applies in any language. Since sound no longer has to match exactly across devices, Rust's case for perfectly repeatable math is weaker than when this page was first written.

### Why WebGL2 before WebGPU

WebGPU's compute shaders are ideal for this project, but browser coverage still matters to us. As of the latest sources found (late 2025), Chrome's Android support was limited to Android 12+ devices with certain GPUs, and Firefox's Linux and Android support was still in progress. Android and Linux are exactly what this project starts on. WebGL2 fluid simulation is a well-proven technique, so it's the safer baseline. **Re-check support when rendering work actually starts,** as this info is about a year old.

### Hosting needs special headers

SharedArrayBuffer requires a cross-origin isolated page: `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy` headers. This is a hosting decision we must make early, and it also restricts embedding third-party resources.

## Known technical risks

| Risk | Why it matters | Response |
|---|---|---|
| **Audio latency on Android** | The whole feel depends on it, and we found no current, reliable measurements | **Measure on real devices first** (experiment D). Design principle 3 helps: instant visual and tick response can hide some delay. |
| **Bluetooth headphones** | Add major latency out of our control | Detect via output-latency estimates where available; delay visuals to match |
| **GPU heat and battery on phones** | Fluid sim is demanding | Adaptive resolution; high Crunch is cheap and looks intentional |
| **Cartridges across screens** | A shared Cartridge will play differently by design, but it must still sound good | Keep beat distances, reflow positions, let the Governor hold the grid; test on extreme shapes |
| **Autoplay rules and tab sleep** | Browsers suspend audio | First-touch ritual; graceful resume |

## Licensing note

This project is MIT licensed. Excellent chip resources exist, but several emulator cores (such as Genesis Plus GX) and tools (such as Furnace) carry their own licences, some copyleft. **Study their behaviour and documentation; don't copy their code** without checking compatibility. The chip is our own design, and that makes this easier. We also avoid using console trademarks or game sounds in the product.

## Useful references

**Research this page relied on:**
- [WebGPU is now supported in major browsers (web.dev)](https://web.dev/blog/webgpu-supported-major-browsers)
- [Audio worklet design pattern (Chrome for Developers)](https://developer.chrome.com/blog/audio-worklet-design-pattern)
- [ringbuf.js: wait-free ring buffer for audio, with header requirements](https://github.com/br-matt/ringbuf.js)
- [Audio output latency (web.dev)](https://web.dev/articles/audio-output-latency)

**For chip inspiration:**
- [Yamaha YM2612 (Wikipedia)](https://en.wikipedia.org/wiki/Yamaha_YM2612)
- [YM2612 on Sega Retro](https://segaretro.org/Yamaha_YM2612)
- [Sega Genesis Technical Manual: YM2612 section (SMS Power)](https://www.smspower.org/maxim/Documents/YM2612)
