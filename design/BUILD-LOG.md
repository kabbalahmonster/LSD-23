# Build Log

Dated entries: decisions where the specs are silent, conflicts and how they were resolved, changed numbers, checkpoints and experiment outcomes. The plan is in [BUILD-PLAN.md](BUILD-PLAN.md).

## 2026-12-08: Session 1

### Owner instructions
- Build v1.0 to spec over several sessions with a documented plan; big team allowed; UX and aesthetics first; smooth on low-spec, glorious on high-spec.
- Checkpoints: **batched** (keep building; deliver "what to try" lists; log PENDING).
- Git: commit on branch `build/v1`; no push/merge/publish without asking.

### Conflicts and resolutions
- **Guide "stop at each checkpoint / Phase 0 is throwaway / gates before phases" vs owner "build v1.0, batch checkpoints".** The owner ranks first. Resolution: Phase 0 experiments become lab pages built on the real modules, and sessions follow the roadmap's phase order. Checkpoints are handed over in batches and never claimed. If one fails, its documented fallback becomes the next session's first task.

### Decisions (specs silent)
- **`src/core/`** added to the repo layout for cross-thread contracts (units, transport, record layouts, channels). Reason: four threads and five agents need one source of truth that belongs to none of the listed folders.
- **All channels carry Float64 records**, so sample times stay exact past 2^24 samples (Float32 would lose precision after ~6 minutes).
- **Clock frame counter is Int32 (Atomics)**: wraps after ~12 h at 48 kHz. Accepted; sessions that long are rare, and wrap handling can come later.
- **Governor runs in the Sim Worker**, beside the World (per 20 §2 "Audible World owns Governor").
- **Laws and Macros live in Working Memory at $1000–$10FF** (`src/memory/tables.ts`), so Law Leak and healing work on them; Governor tables start at $1100.
- **Header tick divider** byte 128 = 1×, decoded exponentially from ⅛× to ~8× (Clock Slip can push macros toward audio rate).
- **Style slots:** Style A at $0100, Threshold partner B at $0880 (0x780 bytes each).
- **Program slots:** 0–9 chip A roles, 10–19 chip B roles, 20–31 macros.
- **Palettes:** 32 palettes × 32 RGB colours at $6000; palette 0 is the live one.

### Tooling
- Vite 8.4, Svelte 5.60, TypeScript 5.9 (strict), Vitest 5, Playwright 1.65.
- Local HTTPS via mkcert for `localhost`, `127.0.0.1` and the LAN IP, on port 5223. Cloudflare `_headers` set COOP/COEP.

### Governor (specialist report)
- **Byte layout:** the live Governor table sits at $1100–$11CF. It holds grid, swing, meter, bpm, key, scale, Tide length, 8 chord bytes, the 16-step pattern, the Taboo mask, maxVoices, per-role density, 9 scales as intervals, and Leash curves at 4 points. The Style record is 68 bytes at $0100 and $0880. Every byte decodes legally for all 256 values.
- **Tuned numbers** (in `TUNING`, `DICE`, `BASE_OCTAVE`):
  - Recipe pitches: kick at the key root in octave 1, snare octave 3, tom 2, clang 5, hat 8, shifted ±2 semitones per su of height. Pitch is clamped to 27.5 Hz–12 kHz.
  - Stream sustain is 0.5 × temperature. Void hum is 0.02 + 0.08 × temperature.
  - Harshness is full at 1.5 su/s. Glide is 0.25 s × viscosity. Decay multiplier is 2^(2(elasticity − 0.5)).
  - Pulsar pings hold their claim for 1 beat, tap bells for 1.5 s. Couple lasts 0.1 s.
  - The Keeper is at full strength while the Leash is below about 0.5. Parking turns off at Leash 0.95.
  - The density limit scales by 0.5 + 0.5 × score, which favours louder and on-beat events.
- **Deviation:** Epochs never mute a role. Removing one lowers it to −12 dB, because the guardrails say never silently remove something visible. Epochs also start only after the first 23-bar arc, so a newcomer's first minute is never thinned.
- **Known gaps:**
  - `captureBars` and `undoOracle` are stubs.
  - Flight Plan has no one-bar crossfade.
  - `noReverbTails` can't set the World's reflections law.
  - The Bang has no full-spectrum hit yet.
  - The Slow Epoch only drifts density.
  - Ghost strikes are treated as direct touches.

### World (specialist report)
- **Contract fix (lead):** the light-trim byte now decodes as 2^((b−128)/128), so byte 128 is exactly 1×. The old exponential decode gave 1.0027, which made strikes about 65 samples late at 120 BPM and broke "space is time".
- **Contract fix (lead):** `ROM_INSTALLERS` now includes the Governor's installers.
- **Fixes found by the World's tests:**
  - Huge Intent velocities produced NaN. Velocities are now clamped, and speed is capped at 20 su/s.
  - Beat steering's "5% per step" can't correct large errors. It's now a 5% total limit per approach, re-solved each step.
  - A restored world was silent. Its objects now announce `objectBorn` at the first touch, so they claim voices.
- **Decisions where the spec was silent:**
  - Parking threshold 0.6 su/s (300 px/s × 0.002). Capture band read as ±band/2.
  - The Crunch runs at least one beat before the Bang.
  - A non-anchor Pulsar set to Pattern plays at the Whole rate. For Interference, an anchor's pattern counts as Whole.
  - Absorb edges kill Sparks and stop Masses dead. Strike warming applies to every kind except Sparks.
  - Each swallow takes 2 of a Void's 6 DAC pages.
  - A deleted object reports `objectDied` immediately, then fades over 0.3 s.
  - The first-touch Pulse absorbs a duplicate tap Pulse within 0.5 s and 0.05 su.
  - All other starting values are in `src/world/tuning.ts`.
- **Sim cost:** about 0.3 ms per step with 85 objects on the dev machine (desktop measurement).
- **Gaps:**
  - Visitors are a no-op, and Tilt falls back to Down.
  - Ghost capture exists only as the 16-bar buffer.
  - In fallback mode, Working Memory reaches the main thread through a `memorySync` copy about 4×/s.

### Input & Interface (specialist report)
- **Layout:** in landscape and on desktop, the Big Five are vertical faders, and on short landscape screens the Action Row sits beside them. As horizontal sliders they pushed the Action Row below the fold.
- **Tuned:**
  - Strip long-press for Panic takes 800 ms. Tapping a free part of the Strip toggles the Deck.
  - Slider spring is k 900, c 38, for a slight overshoot.
  - A delete fling counts as off-screen if it would leave the screen within 500 ms.
  - Releases under 300 px/s are sent with velocity 0, which the World parks (its threshold is 0.6 su/s).
  - Three fingers that lift before 300 ms do nothing.
- **Safety:** turning Safe Light off is never persisted, so it is back on at every load. That's stricter than the spec, deliberately.
- **Integration notes:**
  - The UI bridge plays the dull refused tick, so nothing else should.
  - Audio resume is retried on `activation` (pointer-up or key-down), because pointer-down isn't user activation on every browser.
  - `snapMain` freshness is judged by `SH.seq`.
- **Gaps:**
  - The Inspector has a callback only; its UI is Phase 2.
  - Controls don't play chip blips yet.
  - There's no Ghost, Tide or Threshold panel content yet.
  - Lab D uses its own worklet until it's switched to `createAudioEngine`.

### Audio (specialist report)
- **Speed:** stress mode renders at 13–22× real time on the dev machine with 23 units active (budget 2×). The worklet bundle is 65 KB.
- **Decisions:**
  - Program byte 1 is the hold offset; code starts at byte 2.
  - Each voice keeps its own tick phase from its strike, so recipes don't jitter. Pressure runs on the global tick.
  - Operators drop in the order 4, 3, 2.
  - There are 64 voice slots, so Crush is reachable. Stress voices are pinned.
  - Recording taps after the limiter and before master volume.
  - Load is timed with `performance.now()`, falling back to `Date.now()`.
  - `UnitPool` lives in `src/audio/`.
- **Socket rules the Governor must follow:**
  - A held voice needs a Sustain at or before its first Strike, otherwise it's treated as a one-shot.
  - Sustain `level` is the final amplitude.
  - Negative voice ids in the Chip Report are chip-internal.
- **Tuned:**
  - Strike decays: bass 1.2 s, lead 3 s, pad 6 s, pluck 1.6 s.
  - Bass trim 0.5.
  - Loudness trim starts at −2 dB, clamped to −14…+10 dB, gated below −45 LUFS.
  - Snare tone holds at 39% after the flip.
  - Kick: 2-tick hold, fade −24 per tick, a noise click, drive 2.4.
  - Bit depth 12 / 9 / 4.5 bits at Crunch 0 / 0.3 / 1. Lo-fi filter 15 kHz → 3.2 kHz.
  - Sample-rate reduction up to 6× above Crunch 0.5. Hard panning above Crunch 0.62.
  - Echo 0.25. One-shot auto-release after 40 ticks.
  - Limiter: 2 ms lookahead, 120 ms release.
  - Hat high-pass 450 Hz. Pad dip at 1.1 kHz, about −4 dB.
  - Crush cover noise −16 dB.
- **Gaps:**
  - The Shared Zone timbre offset isn't done.
  - The Keeper can't yet be preempted at Drift under Pressure 4.
  - Daughterboard socket B isn't routed.
  - In fallback mode, POKEs don't reach the Sim.
  - A 23-minute recording as float is about 265 MB, which is over budget. It needs Int16 or chunked storage (Session 3, with export).

### Video (specialist report)
- **Palette layout at $6000** (proposed by Video, accepted by lead): colour 0 is the tint, 1 the accent, 2–9 per kind (already blended 30% toward the accent), 10–25 a cycling ramp. `installPalettes` is registered. The Dimension loader copies a slot into palette 0.
- **Safe Light tuning:**
  - While limiting, a 0.8 s smoothing applies on top of the under-10%-per-frame rule. The 10% cap alone still let a 5 Hz strobe swing by about 0.5.
  - It engages in about 80 ms and releases over about 0.7 s.
  - It watches the chip's image, not its own output.
  - Reduced motion tightens the limits to 2 flashes/s over 10% of cells.
- **Browser check:** an 8 Hz strobe that flashes 90–99% of cells is reduced to 0% flagged frames in the worker, main-thread and 2D paths.
- **Adaptive quality:** if a step up has to be undone within 30 s, the next wait to step up doubles, up to 8×.
- **Look:**
  - The Dimension tint fades in with scene light, so silence stays pure black.
  - Motion stepping starts above Crunch 0.62. Pixels reach 96 px on the short side at Crunch 1.
  - Phosphor keeps the brighter of old and new (an additive version whited out).
  - The Bang is a burst with a shockwave, particles and an RGB split, not a white-out.
- **Dev machine (Intel HD 4400, 1280×720):** level 0 runs at ~50 fps (20 ms GPU), levels 1–4 at 60 fps. Auto picks level 3.
- **Gaps:**
  - The no-WebGL2 fallback is a 2D Nebula, not the Canvas 2D Glyph that 20 §3 specifies.
  - The Threshold crossfade between video chips isn't built.
  - Level 0 is unverified on a strong GPU.

### Integration (lead)
- **App wiring in `src/app/main.ts`:**
  - The renderer starts first, so the breathing point shows at once.
  - The AudioContext is created early (suspended), so the Sim learns the real sample rate. `createAudioEngine` gained a `context` option for this.
  - The Sim builds Working Memory, then the engine loads.
  - The first touch resumes audio, retried on later activations. On coarse-pointer devices only, it also requests fullscreen and a wake lock; desktop isn't forced fullscreen.
  - Autosave runs every 23 s, on hide and on pagehide. A share link beats the autosave, which goes to the rollback slot.
- **Bug fixed:** a page CSS rule let the UI's full-screen root swallow all pointer events.
- **Bug fixed:** the World read setting id 1 as reduced motion, but the UI uses 2. `SettingId` moved to `src/core/types.ts`, and the Governor now forwards volume and speaker voicing to the audio thread.
- **Postmessage fallback:** main relays between Sim, audio and renderer when the page isn't isolated. It is not yet exercised by a test.
- **Cartridge restore:** brings back matter and macros only for now. Laws and Dimension return with Dimensions in Session 3.
- **Look tuning:** non-striking pattern rings 0.32 → 0.16. Flash dye 0.32 → 0.17. Pulsar-fire glow 1.2 → 0.75. Pulsar pour ×0.35 → ×0.2. The anchor's rings were cluttering the screen and its fluid blew out to white.
- **Verified in headless Chromium** (desktop 1280×800 and Pixel 7 emulation, SwiftShader GL):
  - The page is cross-origin isolated and audio runs after the first touch.
  - Bar 1 starts, and the heartbeat Pulsar appears. Taps, double-taps, holds and drags produce the right matter.
  - Chip Reports flow, peak output is 0.045 (under the ceiling) and audio load is about 7%.
  - There are no console errors.
- **Budget:** the production bundle is about 198 KB gzipped across all threads (budget 1 MB).

### Human checkpoints, Session 1: PENDING (owner)
H1 kit, H2 finger drum, H3 60-second test, H4 on-beat physics, H5 the look, H9 kill question, H10 slice, H11 phone speaker. Instructions are in `docs/CHECKPOINTS-SESSION-1.md`. Beat Steering ships on by default (at Groove or tighter) until H4 says otherwise.

## 2026-12-08: Session 2

### Owner instructions
- Session 1 merged into `main` locally (no push). Session 2 continues on `build/s2`. The owner is testing in parallel.

### Lead
- **Contracts added:** `Intent.uiBlip` (46) and `Intent.restoreState` (47, reserved). `SCRATCH_SHARED_DELTA` ($D700, 32 bytes, Sim-written). `HDR.corruptionStage` ($0011).
- **Offline PWA:**
  - A Vite plugin (`tools/sw-plugin.ts`) generates `sw.js`, precaching every built file under a content-hashed cache name.
  - Navigation is network-first, falling back to the cached page.
  - It registers in production only.
- **Browser tests (`tests/e2e/platform.spec.ts`):**
  - The postMessage fallback without isolation passes (audio running, world started, Chip Reports flowing, audible output).
  - The offline relaunch of the installed PWA passes.
  - They're served by `tools/serve-dist.mjs`, because Vite 8 allows only one dev or preview process per project.

### World, Session 2 (specialist report)
- **Laws demonstrate themselves:** a player change to Gravity mode or strength, or Edges, drops one audible test Spark from near the top. It doesn't fire for Ghosts, before the first touch, during Hold or Crunch, or when the value is unchanged.
- **Rim memory:** each Void owns 6 DAC pages and each swallow writes the next 2, overwriting the oldest. The snapshot rim fill is pages held / 6, fading over 2 bars.
- **Hold sound:** SimCore sends `Op.holdAll` on Hold and resume, and `Op.fadeAll` (one bar) on a full stop, unless the Governor sets `handlesHoldAudio`.
- **Panic** also drops queued touches and clears a Hold.
- **Cartridge restore:**
  - The `restoreState` message, or `settings.state` at init, loads the Dimension at once, then writes the Cartridge's laws and macros over its defaults.
  - The save reply now includes `state`, read from the Clean Image and the Governor (main.ts uses it, so damage is never saved).
  - Interpretation: "queued touches fire on release" means they fire on the resume beat.
- **Kind-group mutes** set `Flag.Muted` in the snapshot only; muted matter keeps its units.
- **Shared Zone delta** and `HDR.corruptionStage` are written every 15 steps.
- **Performance, all limits full (~170 objects):** a step averages 0.49–0.60 ms, p95 under 1.2 ms (budget ~2 ms).
- **Contract change (lead):** added optional `WorldAccess.duckAt`.
- **Tuned:** `rimLeakBars` 2, `lawDemoInset` 0.04 su, `lawDemoVx` 0.25 su/s, `lawDemoVy` 0.15 su/s, `lawDemoMinS` 0.4 s.

### Interface, Session 2 (specialist report)
- **Added:** the Inspector ring (per-kind actions), the Time panel, the full Laws panel, Mix levels and mutes, a Dimensions slot grid, `uiBlip` from controls, desktop hover preview and keyboard navigation (focus rings, Escape returns focus), One-Finger buttons, the Pressure 4 beat haptic, glyph size/contrast scaling, and the install item in Settings. Lab D now runs on the real `createAudioEngine`.
- **Tuned:**
  - Blips: at most one per control every 60 ms, 14 steps, strength 0.32.
  - Ring radius 66–124 px, petals 46 px.
  - Opening spring k 260, c 17.
  - Delete needs a confirming second tap within 2.6 s.
  - Arrow keys repeat after 380 ms, then every 85 ms.
  - Rate trim steps by 0.1%, tension by 0.05.
- **Decisions:**
  - Visitor names show in the Inspector only in X-Ray, so the lore stays unexplained.
  - Patch slot labels 0–7 are proposed as BRASS, GLASS, SLAP, WARM, PLUCK, METAL, TICK, DRUM.
- **Gaps:**
  - The Inspector has no key binding.
  - Visitor pin/dismiss/reseed waits for Phase 4.

### Video, Session 2 (specialist report)
- **Canvas 2D Glyph fallback (20 §3):**
  - Without WebGL2, the world draws as character cells, 23 across the short side, from `CHAR_ROM`.
  - Each cell has two colours, and overlapping objects clash.
  - The JS Safe Light runs on the cell image.
  - The old `fallback2d/` was removed. The rasteriser has no DOM, so the GPU Glyph chip can reuse it in Session 3.
- **Mappings:**
  - All 10 required sound→light mappings are tested.
  - Amplitude brightness 1.1→1.35. Harshness fringe 0.006→0.009.
  - Colour steps at harshness 0.25/0.5/0.75 (timbre-flip stepping).
  - Pressure 3 sharing lights small objects in rotating groups of up to 3, at 2.5 turns/s under Safe Light.
  - With sound off, mean brightness swings 20% with the beat on Nebula and 12% on Glyph. That's only a proxy for H12.
- **Also new:** greyscale shape distinctness checked on both chips. Muted matter dims to 30% and greys. Hold freezes the fluid. There's a Panic sweep ring, interference nodes, Void rim pages, and the Pressure 4 chunky look.
- **Quality:**
  - Level 0 is now high-end: fluid 256, dye 1080, 7 bloom levels, 32k particles.
  - A fast climb (under 6.5 ms for 20 s) lifts a GPU the probe under-rated.
  - HD 4400 GPU ms by level 0–4: 20.5 / 11.0 / 11.5 / 9.7 / 9.1. There's about 6 ms of fixed per-pass overhead.
- **Safety change:** Safe Light engages at 80% of the 25% area limit (a Glyph strobe was letting the odd frame through at 0.253). After it, no output frames are flagged on any path. With Safe Light on, the Bang's biggest one-frame brightness jump is 0.046 (0.60 with it off).
- **Gaps:**
  - Level 0 is unverified on a strong GPU.
  - The fixed per-pass overhead on weak GPUs isn't optimised.
  - The GPU Glyph chip comes in Session 3.

### Sound & Governor, Session 2 (specialist report)
- **Full-stack offline harness** (`tools/crawler/harness.ts`, `npm run crawl`): the real SimCore, Governor and Halcyon in lockstep.
  - 23/23 Styles pass the standard and crowded runs.
  - LUFS −17.4…−16.3. Every Style reaches Pressure 4, and every requested kick is heard.
  - Stress runs at 18.1× real time.
- **Bugs it found and fixed:**
  1. **Latency:** the FIFO note ring let one future-timed strike hold back everything after it (1,071 late requests, worst 127 ms). The host now keeps a time-ordered queue that allocates nothing.
  2. **Crunch never reached audio.** The Governor now sends `Op.setCrunch`.
  3. **Hold:** a full stop fades and resume re-claims every held voice (`handlesHoldAudio`).
  4. **Sustain ordering:** held voices get their Sustain with their Claim, before any Strike.
  5. **Keeper flag** could never be cleared at Feral.
  6. **Lost kick:** an X-step snare overwrote the kick when every slot was full.
  7. **Echo storms** starved Claims. Echoes now keep 8 slots free, and a Claim evicts the oldest echo.
  8. **Echo unit leak** on finished voices.
  9. **Releases** could land before a quantized Strike was due.
  10. **Rim capture:** it ran at 8 kHz instead of 4 kHz, and overwrote the base page every time.
  11. **Thin-tier** bass was buzzy and the bell lost its glass.
- **Tuned:**
  - Thin feedback: bass 0.55→0.38, bell 0.14→0.6.
  - Rim leak: at most every half beat, 60% chance per grid point, level 0.5, 2 bars.
  - Void hum +0.04 at a full rim.
  - Bang re-strike 0.6; the swell under `noSuddenEvents` is 0.45.
  - UI blip about −34 dB at strength 0.32.
  - Sound events more than 50 ms stale are dropped.
- **Decisions:**
  - Void ducking scales each object's own sound via `duckAt`, not per-role `Op.duck`.
  - A half Keeper at Crush keeps at least one unit.
  - Recording is Int16, folded into Blobs every 8 MB.
  - Patch slots 0–7 BRASS…DRUM map to the lead, bell, bass, pad, pluck, clang, hat and tom patches.
- **Contract changes (lead):** optional `SoundChip.setPatch` and `playDac`. Protocol comments added for the Claim patch slot, `fadeAll` < 0 and `playDac` on a live id.
- **Lead fix:** the World marks Ghost/Visitor `strikeObject` strikes with `b = 3`, so they aren't treated as direct touches.
- **Gaps:**
  - The World can still emit strikes up to 1.3 s stale after a Hold release (the Governor drops them).
  - Flight Plan crossfade.
  - Slow Epoch filter drift.
  - Corruption reruns and spectrogram sheets in the crawler.

### Human checkpoints, Session 2: PENDING (owner)
H12 Silent and Blindfold, H13 Ten-Minute, and an H2 re-try after the latency fix. Instructions are in `docs/CHECKPOINTS-SESSION-2.md`. Session 1's checkpoints are still pending.

## 2026-12-08: Session 3

### Owner instructions
- Session 2 merged into `main` locally. Session 3 is on `build/s3`. "Don't sacrifice quality but be fast; use as many parallels as you can; tight deadline." Seven specialists ran at once.

### X-Ray (specialist report)
- `src/ui/xray/` provides `mountXRay`, wired in main.ts to the X key and the Chip panel toggle. It shows:
  - full Beat Rings and ownership lines;
  - flash labels;
  - daemon process names (Fnord never listed);
  - the transport and chips;
  - a 64 KB memory map with damage glow (only changed rows upload);
  - the 24th pip (lit only while a finger is down, pale for Ghosts);
  - the boundary readout;
  - Socket 24 with a trace off the edge.
- **Cost:** in software GL it drops headless Chromium from about 60 fps to 30–40. It paints at half rate when frames run long.
- **Gaps:**
  - The clean reference for the map is taken from the first frame, not the Clean Image.
  - There's no exact quantize offset on flash records.
  - There's no Attract Mode flag yet (heuristic: idle 90 s with a Visitor present).

### Corruption (specialist report)
- **Engine:** `src/memory/corruption.ts`, stages 1–3 with all eight effects, contained by the Leash and capped by the Style's max.
  - Stage is set by the Strangeness band, plus a temporary +1 at Pressure 4, at max Heat + Crunch, or near a Parasite.
  - Stress forces stage 3's rate. Healing applies the Style's multiplier. Reseat restores everything on the next downbeat with `Evt.boot`.
  - Fault codes start at 0x10, so they can never fake the real 0x05 fault. Déjà vu is in place.
  - It's hooked into sim-core in seven marked lines.
- **Safety tests:** all pass. Fuzzed memory at stages 0–5 and the Stress button keep audio finite and under the ceiling. Touch works at every stage. Reseat leaves the Clean Image exact. A save made during damage is clean.
- **Decisions:**
  - Stuck-bit pins last 4 bars. Déjà vu chance per bar is 1/23 at stage 2 and 1/12 at stage 3. At most 16 damage events per second.
  - The Keeper's programs are protected below Drift.
  - Macros, the Time law, bpm, meter and header identity are never damaged. Damage pauses during Hold.
- **Rule 9 bug found:** Threshold and Dice undo re-encoded Style records read from damaged live memory as legitimate writes. Sent to the Groovebox specialist. Until it's fixed, `STYLE_TABLE_DAMAGE = false` keeps the Style table out of reach.
- **H6 material:** 16 WAVs in `tools/crawler/out/corruption/`.

### Groovebox logic (specialist report)
- **Ghosts:** Capture Past/Next and cancel; replay through the player path with source = Ghost id 1..23; local handles; references matched within 0.05 su; normalised positions; mute, delete and level; saved in Cartridges.
- **Dimensions:** load on the downbeat with chips (pinning via `pinChip` only), and palette 0 written legitimately. The Threshold morph is live; different chips swap at 0.5, and unit-by-unit migration is Phase 4.
- **Dice:** with one undo. **Flight Plan:** with a one-bar crossfade. Kits via `Op.setKit` (36, now in the contract).
- **Rule 9 fixed:** every read that feeds a `writeLegit` now comes from the Clean Image. A test damages $0100–$1000 continuously through Threshold, roll/undo and the Flight Plan, and the Clean Image stays byte-identical.
- **Tuned:**
  - Gestures still open at loop end close 1/64 beat before it.
  - Ghost Intents more than 1 beat stale are skipped.
  - The Slow Epoch dips brightness by 0.2 (no bus filter op yet).

### UI panels (specialist report)
- **Chip panel:** the Hardware Bay with pins and Console names, a kit selector, the Hack Library, and the Stress button.
- **Time panel:** Capture and a Ghost list, and the Flight Plan editor.
- **Dimensions panel:** 23 slots, a Threshold pair, the Visitor cast, Cartridge save/list/share/file with generated label art, catalogue numbers and warranty text, and WAV export.
- **Also:** Dice scopes with Undo for 4.2 s; boot and fault screens; the Workbench layout (≥ 1400 px landscape, on by default); `patchOf` for X-Ray; Fnord never named.
- **Lead fix:** the Ghost list used ids 0..22, but the Sim and Governor use 1..23 (bit id − 1). Every Ghost mute, delete and level would have hit the wrong Ghost.

### Visitors (specialist report)
- **Built:** the framework, the director (Strangeness bands, Style cast, attraction rules, first-visit Saucer), the Saucer (Lévy darts, scan → abduct → return altered → heal after 8 bars) and the Surveyor (Euclidean E(k,16) temporary Pulsar). All interactions are in.
- **Decisions:**
  - If a Style's likely Visitors aren't built yet, the Saucer or Surveyor comes instead.
  - The first-visit Saucer respects the per-type disable flag.
- **Lead:** the first-visit state and played time persist in localStorage (`lsd23.visitors.v1`). `SH.firstSaucerDone` = 58.
- **Gaps:**
  - The abductee's change is a different patch slot, not altered bytes.
  - The Surveyor's markers aren't drawn yet.
  - Touching a Visitor makes no strike sound.

### Lead integration
- `src/app/chips.ts` sets the built chips (Halcyon, Sparrow, Nebula, Glyph) in both the main thread and the Sim Worker.
- **Loading a Cartridge mid-session** saves it as the session autosave and reloads, the "insert cartridge" ritual. This reuses the tested restore path; a live hot-swap of a whole world can come later.
- **Open (load-related, to re-run on a quiet machine):** the crowded-scene step budget (measured 3.7–9.5 ms at load average 15–19 against 2 ms) and three 5 s timeouts.

### Glyph & video bay (specialist report)
- **GPU Glyph chip:** one fullscreen pass. Its character ROM lives at $7000 (`installGlyphRom`, registered) and is read every frame, so damage decays the symbols and healing restores them.
  - Words under Corruption: one every 40 s at stage 1, rising to one every 4 s at stage 5. "FNORD" appears for about 0.4 s, 1 in 60 words, from stage 2 up.
  - Attribute blink every 2 beats.
- **Video hot-swap:** a boot screen in each chip's style. Threshold dissolves in a dithered band, or cuts on a bar line at quality ≥ 3.
- **Déjà vu light:** replays the last bar from a 128-slot snapshot ring.
- **Nebula Corruption:** colour and velocity leaks, capped so the picture can't white out.
- **Cost:** two fewer passes per fluid step. Glyph costs about 0.8 ms CPU per frame.
- **Video crawl** (`tests/e2e/video-crawl.spec.ts`): 13/13 pass. Strobe input to Nebula went from 37 flagged frames to 0 output.
- **Gaps:**
  - No real-GPU measurement.
  - The 2D path has no Déjà vu or dissolve.
  - Corruption doesn't drive `HDR.videoGlitch` yet.
  - The renderer reads the Threshold pair's chips from the Style slots. An explicit snapshot field would be safer.

### Sparrow & sound bay (specialist report)
- **Sparrow:** pulse and noise, 23 tone cells (full voice 6, shared Noise 5), 3 kits, Address Slip map at +$020. Stress runs at 2.8× real time on a loaded machine (budget 2×).
- **Hot-swap:** lands on the downbeat with a boot chime. Claims carry across.
- **New ops:** `setKit` 36 and `dejaVu` 37, promoted to `Op`. Optional `setKit` added to `SoundChip`.
- **Crawl** (cut short at the owner's request, 46 of 47 rows):
  - 44 pass. Corruption stages 1–3 pass everywhere, and everything is clean after Reseat. LUFS −17.5…−15.9.
  - **Glitch/IDM fails "kick missing" on both chips** (Sparrow 43/82 kicks, Halcyon 81/82). Open.
  - Spectrogram contact sheets are not generated yet.
- **Lead integration:**
  - The Governor installs the incoming chip's tables into Working Memory when it schedules a swap. They land up to a bar before the audio swap, so the old chip may read the new tables for that bar. Accepted for now.
  - The Sim sends `Op.dejaVu` when Corruption schedules Déjà vu.
- **Performance check:** the crowded-scene test reads 3.3–4.8 ms per step on both `main` (Session 2) and `build/s3` under the same machine load (load average 5–7, the owner's Chrome running). So this is not a regression. The 2 ms budget and the fuzz test's 5 s timeout still need a quiet-machine run; the Session 2 measurement on a quieter machine was 0.5 ms.

### End of Session 3 (lead)
- **Unit tests:** 626/628 pass. The two failures are the load-sensitive crowded-scene budget and a fuzz timeout; `main` reads the same under the same load.
- **Browser tests:** the fallback and offline tests pass. `app.spec` fails: after the first touch the page main thread starves under SwiftShader on a loaded machine. Unresolved; it's the top item in `STATE-REPORT.md`.
- `design/STATE-REPORT.md` was added and linked from `AGENTS.md`. `build/s3` was merged into `main` at the owner's request.

## 2026-12-09: Session 3, finishing Phase 3

### Owner instructions
- "Run a team to finish the current phase." Fix phone access to the dev server. Keep depth and quality, but be efficient. Commit and merge into `main` when done. Work is on `build/s3-finish`.

### LAN server (lead)
- **Causes found:** the committed `dev:lan` script crashed (`Unknown option --https`; the owner had already corrected it locally). The HTTPS port gave plain `http://` requests an empty reply. `npm run dev` bound localhost only. Port 5223 was open in the firewall's runtime rules but not its permanent ones (the owner has the command in `docs/PHONE-TESTING.md`). The certificate was valid and covered the LAN IP.
- **Fix:** `tools/lan-plugin.ts` redirects plain HTTP to HTTPS on the same port, serves the public dev CA at `/ca.pem`, logs connections and certificate rejections, regenerates the certificate if the LAN IP changes, and answers `/__lan` so localhost share links can use a reachable address. Network access stays opt-in, through `dev:lan` and `npm run phone` (production build, new).
- **Verified:** a Pixel 7 emulation over the LAN address, starting from `http://`, reached HTTPS with `crossOriginIsolated` true and HMR connected. **Not verified on a real phone.**

### Audit (independent, read-only)
- 19 gaps against the pack. Disposition is below. Left open: #8 Android build (needs a public deployment, owner's decision), #16 recording `postMessage` in the worklet (below), #17 shake to Reseat and the rollback UI, #18 possible keyboard-only results (owner's call).

### Video (specialist report)
- **Main-thread starvation fixed.** The render worker had no GPU back-pressure, so submitted frames queued in the GPU process and input waited behind them. Timer queries gave up and hid it, and frames ≥ 0.5 s were never counted by adaptive quality. Under SwiftShader: first click 3411 → 163 ms; rAF 4433 → 25–40 ms (load 4–9, noisy). HD 4400 never starved, before or after.
- **Added:** `src/render/pacer.ts` (fences; up to 3 frames in flight, 2 above 66 ms, 1 above 150 ms; 4 s watchdog). Adaptive fast step-down: `slowMs` 50 (one level per 2 s), `crawlMs` 150 (straight to level 4). Fluid: one sub-step at level 3 and up. Spec 20 §5 updated.
- **Also:** the Saucer's beam drawn (rule 1), Canvas 2D Déjà vu, Threshold pair chips as snapshot fields (`SH.thresholdChipA/B` 59, 60). The 2D path has no dissolve, on purpose: it only has Glyph.
- **Not cut:** per-pass overhead. The evidence points at `SHAPE_FS` shape instances instead. The "60 fps at levels 1–4" figure needs a quiet re-check.
- **Risk:** the pacer can't shorten one long GPU frame. Fast step-down also reacts to machine load, and climbing back takes 60 s or more.

### Sound & Governor (specialist report)
- **Glitch/IDM kick loss was a rule 9 bug.** A rotted POKE wrote 0 over a kick's level; the poked bitmap made healing skip it "until the voice ends", `clearPoked` had no caller, and a Keeper voice never ends. Sparrow seed 23: 9/82 → 79/82. The tick machine now lifts POKE marks when the run ends.
- **Crawler criterion changed:** where Corruption can reach the Keeper (doc 13: "the Keeper can be shaken"), at least 75% heard and no silence of 2 bars or more. Everywhere else, every kick. Crowded runs now fail with no kicks under Crush. Pinned rows no longer install the Dimension's chip tables. `--resume` and `--report` added.
- **Audit #1 kits:** `sendKit` and the host disagreed on arguments, so kits 1 and 2 never reached a chip. Fixed, with a test on the real path. **Non-default kits now sound different.**
- **Swaps:** the old chip keeps a private table snapshot and rings out (`TAIL_HOLD_S` .25, `TAIL_END_S` .6, quiet 1e-4 for 50 ms). The host writes incoming tables on the swap's sample. Spec 20 and 15 updated.
- **Also:** Dice Undo cancels a pending roll; palette moves with Threshold (from the Clean Image); `Op.busTone` 38 gives the Slow Epoch a real filter (`slowToneLowHz` 2500).
- **Deferred to Session 4:** audit #16, the worklet's `postMessage` while recording, needs a shared ring and an export browser test.
- **Listening notes** are in `docs/CHECKPOINTS-SESSION-3.md`. The first swap of a session measured 1.4× real time cold, under load (budget 2×).

### World & Visitors (specialist report)
- **Fixed:** Surveyor markers; Visitors strikeable; Saucer alters real patch bytes (pinned 8 bars, then healed; Reseat ends it); stale strikes after Hold (mutation-checked); Ghost matter no longer saved, so it doesn't duplicate; Ghost records rounded and thinned (a synthetic busy 8-bar Ghost: 3782 Intents → 344 records, 15.9 KB); Dice overrides and per-object `patch` saved; `HDR.videoGlitch` driven (0, 0, 48, 96, 160, 160 by stage).
- **`STYLE_TABLE_DAMAGE` is now on.** The stated reason was stale. Every `legit` call reads clean or input values, and the one leak (`kit` getter) is fixed. Re-run H6 WAVs.
- **Conflict:** 21's 4,096 Intents per Ghost can't fit its own 64 KB limit (at 46 B a record, about 1,400 records in total). **Owner to decide.** Proposal: 512 per Ghost, keep 64 KB.
- **Conflict resolved:** 12 says altered patch bytes, 13 said a scratch slot. Chips can't read a private scratch patch, so 12 stands and 13 is corrected. Other voices using that patch change too.
- **Open:** versioning (an unbuilt chip falls back silently; needed before any chip reaches revision 2). Markers can only be moved by dropping the Surveyor.

### Chip Controls (specialist report)
- `<PART> ADJUSTMENTS` per declared parameter, and a folded `BENCH WORK` for tick macros and patch fields, generated from descriptors as data. `Intent.chipEdit` 55, `SocketOp.chipByte` 60. Edits are kept per chip, survive swaps, and save to `patchEdits`.
- **Decisions:** Hack Library stays read-only (03 describes tricks as patch behaviour; 06, 13 and 23 require nothing more). Tick is a threshold read, so the parameter declares `bytes: [0, 128]`.
- **Lead:** out-of-range `patchEdits` numbers clamp, as 21 says; only rows without a number are dropped.
- **Gaps:** edits on an unseated chip are lost on save; no adding instructions; fallback mode untested.

### Groovebox & Interface (specialist report)
- **Gate spec:** `tests/e2e/groovebox.spec.ts` covers make, save, reload, share to a fresh context, file round trip, WAV (Canvas 2D path).
- **Found and fixed:** a failed clipboard saved a surprise file; localhost links handed out silently; no To-file button; a bad `#c=` link let the next autosave overwrite the session; reload lost up to 23 s of work (pagehide writes abort, so a copy is parked in localStorage); same catalogue number on every Cartridge; kit, Threshold pair and patch-by-kind unsaved; save could hang; **Bare view wasn't built**; touch targets of 22–34 px, now 44 on coarse pointers.
- **Also:** save failures surface in voice; Sound B reads NOT FABRICATED; Inspector key **I**; X-Ray Clean Image and `patchOf`.
- **Lead:** Visitor pin and seed (`Intent.visitorControl` 56; a pinned Visitor shows `Flag.Immortal` and doesn't leave by itself). Sparrow's kit names in `bay.ts` now match the chip.
- **Gaps:** panel screenshots seen on the 2D path, as a sample. Chip panel body overflows 8 px in landscape, Time panel 2 px. The flash quantize offset stays derived. `android/` needs an icon and `assetlinks.json` from the owner.

### Human checkpoints: PENDING (owner)
- H6, H7, H8, H13, H15 and the Phase 3 gate are in `docs/CHECKPOINTS-SESSION-3.md`. Packs 1 and 2 are still pending too. None is marked passed.

### Safe Light margin (lead)
- **Found at integration:** one Nebula strobe run under Corruption flagged 1 output frame (0.307 of cells, limit 0.25). It's rare (1 in 45 runs at 80% margin; 0 of 10 under heavy CPU load), and output often reached 0.24. No trace of the failing frame was captured, so the mechanism is inferred: a one-frame jump past the engage level, before Safe Light reacts.
- **Number changed:** `ENGAGE_MARGIN` 0.8 → 0.6, so it engages at 15% of cells. Only ever stricter; the pass/fail definition stays at 25%. Possible cost: more fades on legitimate flashing. Recordings now carry Safe Light's own reading, with a per-frame trace around any flagged frame.

### Code-review fixes before merge (specialist report)
- **Threshold pair on restore:** the pair now travels in the Sim's Cartridge state and comes back without re-applying anything. Style A stays as the overrides left it; Style B and palette 0 aren't saved, so they're rebuilt. The next Threshold move morphs exactly as a live session would.
- **Save after tapping a Dimension (decision):** the two goals conflict, so Save waits for the bar line: at least 3 s, or a bar plus 0.5 s at slow tempos. If it never lands, the Cartridge is what's actually loaded. Save can take up to a bar longer in that window.
- **Parked session:** the autosave slot now stores its write time, and a parked copy stores when it was taken; the newer wins. A parked copy is removed only after the commit. Database writes now report success on commit, not on the request.
- **First-visit Saucer (decision):** PIN does nothing on it, and it never shows as pinned. Spec 12 says Hold offers pin; this one passes through regardless.
- **Without shared memory:** a swap writes new tables and edits to the Sim's live memory at once, so the host's copy can get them up to one memory sync before the swap's sample.

### End of finishing Phase 3 (lead)
- **Results on the merged code:** unit 750/750; svelte-check 0 errors; browser 50 passed, 18 skipped by design (run once, on desktop), through the repo's config, desktop and phone profiles. Nebula strobe under Corruption at the new margin: 25/25, worst output 0.10 against 0.25 (these runs happened to strobe hard, so quiet-machine marginal cases are less tested).
- **Crawl:** 46/46 before the review fixes; 8 representative rows (House, Techno, Glitch/IDM, Ambient on both chips) re-run after them, all pass. H6 WAVs regenerated with Style table damage on.
- **Not verified:** anything on a real phone, by ear, or on a strong GPU. All checkpoints are PENDING.
- **Owner:** network access stays explicit, through `dev:lan` and `phone`. `build/s3-finish` merged into `main` at the owner's request. Not pushed.

### Owner decisions after the merge
- **Ghost limit (conflict in 21 resolved):** 512 Intents per Ghost, keeping 64 KB. `capGhostIntents` fits a Ghost when it's built and when it's loaded: it thins one-shots and continuous updates evenly, and keeps begins and ends. Ghosts up to the old 4,096 limit are fitted on load, so older Cartridges still open; beyond that they're rejected, as 24 requires.
- **Keyboard-only results (audit #18):** deferred until the owner's checkpoint feedback.
- **Port 5223:** the owner opened it permanently.

## 2026-12-09: Operator's Guide

### Owner instructions
- Add a full Operator's Guide in the voice of an excited intern at an understaffed dev house that maintains the hologram of reality, plus a guide to writing and maintaining it. Each update and feature going forward updates the guide, explicitly in the design guidance.
- **Approved limits:** no imitating or naming the influences; keep the 24th-operator secret; keep the "reality" joke one the reader is in on (18).

### Conflicts and resolutions
- **Agent Guide "no text before first touch", Mission "read never":** kept. The guide is for after the first minute and is never required (D52).
- **18's voice ("dry, slightly worried"):** stays for the Service Manual and lore channels. The owner set a different voice for this guide. 18 now says so.
- **Service Manual versus guide:** the manual stays hidden lore (D29); the guide is plainly available. They're separate documents.

### Design changes
- New: [25](25-operators-guide-guide.md), D52, item 8 in the Definition of Done, a release checklist line, a feature index row, and rules in the Agent Guide and Build Plan.

### Fact-check (independent reader) and lead's calls
- **11 plain errors corrected** against the code. Examples: Corruption's real fault lines, Inspector items on Visitors, PIN ending at Alone, Drop Epochs turning a role down instead of removing it.
- **Limits:** "smudge" on the extra-pip ticket came too close to the touch secret, now "count again". "Jumpsuits" came too close to an influence's iconography, now cardigans. Two lines that could read as being about the reader's real surroundings were changed.
- **Bug found while checking:** under plain `npm run dev`, `/__lan` still gave an address the server wasn't listening on, so share links went dead. It now answers only when the server was opened with `--host`.
- **Findings for the owner, written into the guide as tickets (Section 17):** MOVE THRESHOLD TO CROSS shows with no B chosen; Arcade Cathedral names an unfabricated socket B; Ghost capture is silent when it can't capture; the tempo slider stops at 60 and 180 while slots use 40 and 190; PATCH names are Halcyon's on Sparrow too; the rollback slot has no UI. When one's fixed, its ticket changes too.
- **Doc-versus-code conflicts for the next pass:** Heat affects only cooling (06 says more; the Hack Library text mentions feedback); DISMISS sends away a whole type (12 reads as one Visitor); the Surveyor's marker is set by dropping the Surveyor (12 says drag markers); parking stops at Leash 0.95; Panic on the Strip and SERVICE MENU aren't in 02 or 06.
- **Not verified:** the guide hasn't been walked on a device, and sound and look descriptions weren't heard or seen. Section 3 states that Safe Light hasn't been through an independent analyser, which is true today.


## 2026-12-09: Session 4 (Phase 4a)

### Owner instructions
- Approved starting Phase 4a, with a team. Checkpoints stay pending; the owner chose to proceed.
- Keep `OPERATOR 24 ... NO RESPONSE` on the boot screen (an earlier session added it; it wasn't in the pack). **Embed easter eggs where the opportunity presents itself** (D53, [18](18-lore.md)).

### Tin Whisker (specialist report)
- `src/chips/sound/tinwhisker/`. A repeating scan of 23 turns on one wire; a voice's loudness is its share of the scan, level is pulse width. Slots scattered by a stride coprime with their length. 70% of idle slots lent. Drums take the wire for `pause` ticks (kick outranks snare and tom); two at once split 2:1; a drum with no slot stops nothing. `couple` XORs the streams. Stage 3 rotates slots, Keeper's excepted.
- **Decisions:** each sample goes to the role buffer of the voice driving the wire. Mono. Non-sub bass goes up octaves below 120 Hz.
- **Numbers:** swing 0.6 (the crawl found Punk starting near −11 LUFS), cone 5.5–11 kHz, capacitor 18 Hz. Kits' LUFS −15.6 to −15.8, about 4–8% energy above 6 kHz; Sparrow is −15.8 and 3.9%. 0% of samples pinned at the ceiling.
- **Contract:** `SoundChip.setRoleLevel?`; role levels apply at source on single-wire chips.

### Mnemosyne (specialist report)
- `src/chips/sound/mnemosyne/`. 8 permanent kit pages, 15 pool. Unit u is DAC page u in socket A, 22−u in B. Four heads: Keeper, then just struck, then loudest; a voice without one is silent but moves, and counts as Waiting (`UnitPool.extraWaiting`). Kits rendered by the chip at 8–11 kHz, about 20 ms cold here, 6 KB.
- **Decisions:** kit voices hold no pages, so a drum sounds alike at every tier. Keeper's 2 pages hold a private copy of its kick's top. At shares of 8 or fewer, wave roles share one page. A fifth held sound thins everything. A chip cursor heals DAC bytes, 16 per tick; captures aren't restored.

### Marrow (specialist report)
- `src/chips/sound/marrow/`. Filter 8 permanent, full 5. One cutoff, weighted by loudness × `grip` (kick strongest). State runs per role bus with shared coefficients, equivalent below the soft limit. Bounded by a soft limit, a hard ±4 and a non-finite reset. Damped after 15 ticks with nobody through it (rule 1).
- **Decisions:** below a share of 11 the filter is pulled. A Thin voice uses the filter during its Share turn, as Share is defined by it. Keeper's reservation scales: 5, 3 or 1.
- **Silicon:** per device in `lsd23.marrow.silicon`, never in Working Memory or a Cartridge; fixed factory value offline. Same Cartridge sounds slightly different elsewhere, by design (16: "the silicon lottery"). `UnitPool.setBudget`, `ChipContext.silicon?`.

### Psalm (specialist report)
- `src/chips/sound/psalm/`. Source through 1–5 series resonators at about 8 kHz, 40 Hz frames, 23 phonemes in Working Memory. Measured vowel gap at F2 32/27/2 dB at 5/3/1 resonators. No L, R, W or Y in the ROM; tests enforce row rules.
- **Bugs fixed:** formants above the rate's ceiling collapsed level at raised Crunch (Keeper's kick nearly vanished); frame steps spiked peaks 13×; Keeper's kick decayed twice.
- **Decision for the owner:** the one utterance from 16 is a data row gated by a compare on the `rows` byte, one value in 256. Tested by forcing it; rate under real Corruption unknown.
- **Risk:** babble over threshold 18–21% of the time on slots 5 and 9, 51% on slot 11.

### Dust (specialist report)
- `src/chips/sound/dust/`. Pool unit u is generator u; a Hat strike fires one grain. Sources: a 16-entry table (seed waves, 2^17-sample history, DAC, any region masked to 64 KB; flat regions fall back to a seed). Freezing reads `L.viscosity` directly at `freezeAt` 0.98; Hold also freezes. Kick is low Sine grains on one phase, exempt from the level follower; clouds duck 72% for 110 ms.
- **Known at report:** Ambient at −21.1 LUFS (see integration). Kick test changed after failing, and several test titles overstated.

### Bay (specialist report)
- **Daughterboard:** every chip built twice at start-up, about 93 ms, 4.4 MB. `UnitPool.setUnits` moves a share at run time (borrowed, Visitors, quietest, Keeper last). Claim carries a socket via `SOCKET_BY_KIND`. Host state per socket. `UnitFlag.ChipB` on all of B's pips. Split-only change lands as `SocketOp.setSplit` with no reset.
- **Stress under load:** Halcyon alone 9.6×; Halcyon 16 + Sparrow 7 11.3×; two Halcyons 4.3× (budget 2×).
- **Migration:** `crossingSeats`, `stepCrossing`, one pip per `crossingPipS` 0.04 s. Replaces the swap at 0.5. Reads Threshold from Clean Image.
- **Also:** `src/data/consoles.ts` (chimes), `src/data/cross-bus.ts`, `src/storage/chip-versions.ts` with X-Ray NOTE rows.
- **Decisions:** far chip stays seated with 0 units at rest. Three chips in a pair: each side's own chips at its end, the two first chips between. Void routes to the first chip. Couple across chips is dropped. Chime tables are host-side constants, like the clunk, so Corruption can't reach them.
- **Deferred:** worklet `postMessage` while recording. Prism, Cathode and Copper Cross-Bus pairings wait for Session 5.

### Interface (specialist report)
- **Rough edges fixed:** Threshold with no B, Ghost capture messages, tempo 40–190, patch names per chip with `SoundChipDescriptor.patchNames`, `benchEdits` for unseated chips, IMMORTAL off Pulsars, BIG CRUNCH key.
- **Built:** SplitControl, Strip split marks, Console boot screens as data, seven-chip tray, per-chip Hack Library.
- **Decision:** VISITOR CAST names the Saucer and Surveyor from a first run, so that one can be kept out before it arrives (12).

### Lead
- Chips ran in parallel, not one at a time as 09 suggests, at the owner's request for a team. H15 can still cut any.
- `session4Chips` in `src/data/dimensions`, explicit ids so that worker bundles don't import chip code.
- **Budget caveat:** phone start-up and two-chip load are unmeasured.
- **Eggs (D53, recorded so nobody "fixes" them):** in the guide, ticket #0552 is 23 × 24, footnote [16] mentions 0x18, and the first letters of the seven closed-ticket lines in Section 17 spell LEAVE IT.
## Session 4 integration leftovers

- **Dust numbers changed:** master trim 1 → 1.8, kick trim 0.95 → 1, duck 110 → 150 ms, and a crowd now deepens the duck (`CROWD_DUCK` 0.35). Dust's reported voice amp leaves out the master trim. All are starting values for H15; none has been heard.
- **Crawler:** a row now fails if its standard run is over 3 LU from the −16 target. Daughterboard samples don't have this check yet.
- **Decision:** the Cross-Bus text ring at $FE00 holds phoneme numbers, not character codes, so any byte in it can only show a phoneme's letters. A fragment is four consonants or three vowels, never mixed.
- **Decision:** `ownsDacPages` on a chip's descriptor sends Void capture and rim playback to that chip, in either socket.
- **Harness:** it now uses the app's video chip list, so slots 14 and 19 seat Glyph as they do in the app.

### Guide fact-check, Session 4 (lead's calls)
- **Limit 1:** Lines implying someone is being asked and failing to answer ("something was asked", "Awaiting response", "rude", "I can't think of anything") came too close to the secret when read together. Removed, and #0552 stays an unexplained fault. Section 1's "OPERATORS STANDING BY! Just touch the screen!" separated.
- **Open:** an Inspector PATCH on the anchor Pulsar does nothing (the anchor has no Voice). Ticket #0322 in the guide; to fix, or to remove the item from its ring.
- **Player-facing rough edges for the next pass:** the Kit row always shows Sound A's kit names; Dice CHIP empties Sound B unless pinned; moving a chip between sockets takes several steps.

### End of Session 4 (lead)
- **Results:** unit 1,195/1,195; svelte-check 0 errors; browser 56 passed, 18 skipped by design, on desktop and phone profiles; crawl 161/161 (Dust and a sample re-run on the final code, Psalm slot 17 re-run after its last fix; the other single-chip rows predate the final fixes); 21 Daughterboard samples pass; H6 WAVs regenerated. Bundle about 415 KB gzipped.
- **Psalm's lost kick:** a kick on a voice just struck by a snare, with no units free, went to a sub-voice with no resonators, in silence. It now takes the anchor's own voice. Regression tests added.
- **Not verified:** nothing was heard, or run on a real phone. All checkpoints are PENDING. `build/s4` merged into `main` at the owner's request. Not pushed.

## 2026-12-09: Session 5 (Phase 4b)

### Owner instructions
- Continue to the next phase (Phase 4b), fast, with as much parallel work as possible. This is approval to start Session 5 while the checkpoints stay pending.
- Report: "only a click-like drum when I click, not rhythm and geometry like it used to; should be more intuitive on start."

### The "only a click" report (lead)
- **Reproduced?** No, in headless Chromium. Session 3 (`build/s3-finish`) and current `main` behave the same on a fresh profile, a returning visit, the non-isolated postMessage fallback, and the owner's dev server under a Pixel 7 touch profile: the first tap brings the heartbeat Pulsar and a kick pattern that keeps going.
- **Likely cause:** a returning session whose autosave holds a world with no Pulsar. 22 said no heartbeat on return, so each tap made only a Pulse and its Contact Tick: a click.
- **Change (22 updated, owner's instruction outranks it):** if the restored world has no Pulsar, the heartbeat comes in at the first touch, at full level; the −6 dB lead-in stays first-visit only. It's an app-level SimCore option (`heartbeatIfEmpty`, on in the Sim Worker) so offline harnesses and the crawl start as before. Test added. Guide's Autosave section updated.
- **Not verified on the owner's device.** If it's still only a click with a Pulsar on screen, that's a different fault, and the owner should say which device and URL.

### Open issue 4: the silent Keeper kick on other chips (lead)
- **Confirmed** with one cross-chip test (`src/audio/keeper-kick-chips.test.ts`): a Keeper kick on the anchor's running snare, with no units free, was silent on Sparrow, Tin Whisker, Marrow and Dust (Halcyon plays it on Noise; Mnemosyne's kit needs no page; Psalm was fixed in Session 4). A control with free units passes on every chip.
- **Fix:** Psalm's, on all four: with no unit spare, the Keeper's kick takes the anchor's own voice instead of an empty sub-voice. Sound chip and audio tests 464/464. Crawl not re-run yet; golden renders unaffected.

### Lore channels and the Service Manual (specialist report, merged)
- `public/service-manual.html` (self-contained, prints, precached): Sections 1–9, Appendices A, B, then two blank pages and Appendix Z (18's FT5 text verbatim, not in the contents). Section 5 is fault codes, matching the audio fault screen's "SECTION 5". Reached only from the bottom of the SERVICE MENU.
- `src/data/lore.ts` + 16 tests: `OP24_NEVER` forbids touch/player/asking words in every Operator 24 line in the app and in the manual outside Appendix Z.
- **Bridge wiring (lead-reviewed):** fault lines now carry their address, so `FAULT_CODES` text and `TABLE FAULT AT $0018` finally reach the screen. Player-visible: guide updated.
- Socket 24: an unlabelled footprint on the Bay board under X-Ray only, `aria-hidden`.
- **Eggs (D53, never "fix", never list in the guide):** ~1 in 23 fault asides (OPERATOR 24 NOT IN TABLE; ENTRY 24 SKIPPED; BIT 24 STUCK, BYTE HAS 8; COUNTED TO 24; LAW CONSTANT 24 UNDEFINED); ~1 in 23 Cartridge small print (OPERATOR 24 NOT INCLUDED; COVERS OPERATORS 1 TO 23 ONLY; FOR OPERATOR 24, SEE APPENDIX Z); X-Ray row OP 24 ... NOT FITTED (static); Fake Crash boot lines WARM START ... NOTHING HAPPENED / LAST BAR ... KEPT (needs `bootText({crash:true})` from the Fake Crash); in the manual, the contents skip page 24, revisions A–W with X never issued, $0018 "a coincidence", the trace redrawn three times, "no record of an LSD-24", printings A and B withdrawn, and the Fnord field note.
- Not built: Encyclopedia Entry 24 (no surface yet). Unverified in a browser.

### Horizon (specialist report, merged)
- `src/chips/video/horizon/`. The screen stays the play plane: each object sits on the camera ray through its world position, over a tilted floor, so touch needs no inverse mapping in the input layer. 23 facets per object, on the body or loose (motes, shards, fallen segments). Pressure 1–4 takes 0/4/8/13 facets off a body, minimum 3.
- Mesh table at **$B000–$B4DF** (video region), installed via `ROM_INSTALLERS` (lead wiring). Glyph sits at $7000.
- Mappings: pitch = ripple height, loudness = light pools/fog/horizon glow, harshness = vertex jitter, kick = floor lift. Crunch: 240→120 px, 31→7 colour levels. Bang under Safe Light is a bloom, invert ≤ 0.3.
- **The WebGL side has never rendered.** The specialist's one-off headless screenshot was refused by its permission check; shaders were reviewed by hand only. Not yet in `session4Chips`, so the Bay doesn't offer it until video availability is switched on with the other four.

### Visitors and Attract Mode (specialist report, merged)
- Swarm (boids, 23–64, ≤ 8 audible Sparks), Mimic (Markov over degree × length, error 5%→30%), Gardener (L-system Strings, ≤ 8, arpeggio a bar ahead), Hive (rule 110 on three 16-cell rings), Oracle (one change every 23 bars, undo log of 8), Parasite (infects via the Saucer's scratch-patch path, drains 1 unit per 4 bars, floor 0.35), Fnord (no body; 1 in 230 per bar at Strangeness ≥ 0.55, a 0.006–0.018 su nudge).
- Attract Mode after 138 s idle; never Parasite or Fnord; doesn't raise Corruption.
- **Additive wiring (lead-reviewed):** `sim-core` passes corruption and routes Intents to `visitors.noteInput`; `Body.drained`; Governor `drainGain`/`drainRetier` (skips the Keeper); `SH.attract = 61`, `SH.oracleUndo = 62`; Visitors may strike and patch only their own bodies; `Intent.undoOracle`.
- **Decisions:** every Visitor sounds by striking its own body; Oracle stays 1–3 readings; Parasite leaves once shaken off; Mimic's errors are pitch and length only.
- **Still to build:** X-Ray's 24th pip reading slot 61, a Laws UNDO driven by slot 62, `visitorSeen` for the new six, and chips drawing Swarm motes and Hive cells.

### Corruption 4–5, MIDI, gamepad, tilt (specialist report, merged)
- **Mutiny:** 230 B/s; half of Program Rot copies a 4–24 byte run over a neighbour slot inside the Leash; Keeper spared below Drift.
- **Fake Crash:** on a bar line, 1/3 chance once allowed, 1–2 bars, at most once per 23 bars; only Leash ≥ 0.5 and Invaded (or forced); never from Stress, in Hold or before the first touch. No damage while down; the reboot reseats Working Memory exactly. Picture: a static 8×8 tile mosaic of real Working Memory bytes, channels capped at 0.5, built once, touch opens a hole onto the live world; reduced motion fades. Buzz loop bar/96 (12–40 ms) at 0.5, before the limiter. Safe Light and limiter always after it; flash analyser passes with a 10 Hz touch storm.
- **Contract additions (logged):** `SettingId.tilt = 8`; `SocketOp.fakeCrash = 64` with preallocated loop buffers in the socket host; `world.setTilt`; `FakeCrashLayer` in `render/core.ts` before `safe.run`; Glyph 2D `crash` field.
- **Lead wiring:** the Fake Crash boot passes `crash` to `bootText`, so its WARM START lines show.
- **Tilt** only while Gravity is Tilt, permission asked inside a tap. **Gamepad:** sticks are two virtual fingers through the real Recogniser. **MIDI:** off by default, SERVICE MENU toggle; notes 36–58 strike objects, others make Pulses; CC64 Hold, CC70–78 macros and laws. Every output is an Intent touch can already send (rule 11).
- **Unverified:** none of it ran in a browser or on a device.

### Visitors on screen (specialist report, merged)
- X-Ray's 24th pip goes dark while `SH.attract` is 1 (the 90 s idle guess is gone). Laws panel UNDO appears only while `SH.oracleUndo` > 0, sends `Intent.undoOracle`, with marks counting what's left.
- Cast lights remembered per device (`lsd23.seen.v1`, never in a Cartridge); Fnord can never get one.
- Swarm motes and Hive cells drawn in Nebula, Glyph (GPU and 2D) and Horizon. Horizon keeps 23 polygons: the Swarm is an 8-polygon core plus 15 flying.
- **Changed behaviour:** in Glyph, punctuation is exempt from the Visitor blink (otherwise dozens of motes would flash as solid cells); a Visitor's orbiting dot no longer blinks.
- **Contract (lead):** `SH.attract = 61` and `SH.oracleUndo = 62` named in `protocol.ts`; the director and UI now read them from there.
- **Open:** a Hive with no Pulsar has no centre in the snapshot, so no chip can draw its cells then.

### Prism and Cathode (specialist report, merged)
- **Memory:** Prism pattern atlas $7800–$87FF; Cathode vector ROM $8800–$8FFF (registers, 64 shapes, stroke font). Both installers in `ROM_INSTALLERS` (lead). Copper and Silt told to stay in $9000–$AFFF or $B4E0–$BFFF.
- **Prism:** CPU compositor per scanline into a 224-line indexed picture; GPU does colour lookup, scale-up, glow. Atlas pixels are shade codes, sprites carry a hue; 9-bit colour. Sprites 8/16/32/64 px (64 uses 2 slots a line). Fingers and Void cores never rotate out. Flicker claim order turns at 6 Hz under Safe Light, 20 Hz without. Muted/dying matter in shadow mode.
- **Halcyon + Prism Cross-Bus:** Halcyon's patch table folds onto Prism's colour RAM; only bytes that differ from the factory table XOR in, only with Halcyon's magic byte present; black and transparent never touched.
- **Cathode:** "screen-length" is the long side; blank travel costs a third; rolling refresh when over budget, fingers first. Short pictures burn brighter (0.7–1.5). Scope mode rebuilds the signal from the Chip Report (a true sample tap would need a new channel). Phosphor auto picks amber/green/white from the Dimension accent; Visitors stay mint. A LONG coordinate flag the factory ROM never sets makes Corruption throw long stray lines.
- **Open:** Cathode's phosphor ($8802) and scope ($8803) registers have no touch control yet (rule 11 says every musical result by touch; these are visual, flagged for the owner).
- **Verified:** shaders compile and both boot screens play in lab E on SwiftShader. Flash checks pass before Safe Light. Frame rates under load (~14–18 fps on SwiftShader, quality 3) aren't trustworthy; Prism's CPU side ~25 ms/frame under load 8–13, unmeasured on a quiet core.

### Copper and Silt (specialist report, merged)
- **Copper:** 240 lines on the short side; its 23 are colour writes per line. Every sounding voice is a group of raster bars at its height (pitch = spacing, loudness = brightness, harshness = per-line noise, kick = jump). Over budget, whole spans are kept by importance; one leftover write lets the next span's colour bleed right, once per line. Program at **$9000–$94FF**.
- **Silt:** 144 px short side, 4 shades, ordered dither, a dark backlit panel (unlit = black, so "loudness → darkness" reads as driven deeper into the shades). Its 23: at most 23 changed rows rewritten per tick, so busy scenes tear. Tables at **$B800–$B9FF**.
- **Conflict resolved (13, 17 updated):** the docs said the Copper List is rebuilt each frame inside Working Memory, exempt from healing. Mnemosyne and Dust read video memory, so the picture would feed back into sound (rule 5). Built instead: the program lives in Working Memory and heals; the per-line list is expanded from it each frame in the renderer's own memory.
- **Not built:** Tin Whisker + Copper Cross-Bus (a sound-chip write range would have to live in live scratch memory).
- **Numbers (loaded machine):** Copper 2.5–10 ms CPU a frame, the main phone risk; Silt 2.5–4 ms. Raw flash analysis before Safe Light: 0 frames flagged on both.

### All seven video chips in stock (lead)
- `session5Chips` and `BUILT_CHIPS`: every chip in the design is now built. Video revisions 1 for all seven; `VIDEO_MEMORY` rows for Copper, Horizon, Silt; all six table installers in `ROM_INSTALLERS`. New test `src/app/video-rom-ranges.test.ts`: each installer writes only inside its own range in the video region, and no ranges overlap.
- Crawler harness now takes availability from `BUILT_CHIPS`, so it can't fall behind the app again. The Dimension test now checks each Dimension opens on its catalogue video chip.

### Operator's Guide, Session 5 (two editor passes, merged)
- Guide at REV 23 (of 4), matching d8afffa; design/25 coverage table has rows for everything Session 5 added. Fact-checks fixed 17 draft-vs-code errors across both passes (e.g. Fake Crash also needs Strangeness ≥ 0.8; only four Dimensions reach stage 5; Psalm ticks at 40 Hz, not 50/60).
- ~~Gap: Prism, Cathode, Copper and Silt didn't draw the Swarm's flock or the Hive's cells~~: closed, all seven chips draw them (below).
- **For the owner:** whether Silt belongs under accessibility (17 says "once tested"); Cathode's phosphor/scope control.

### Swarm and Hive on the last four chips (specialist report, merged)
- Prism: mote sprites take turns with matter (fingers and Void cores claim first); cells are 2×2 ring blocks using no sprite slots. Cathode: short strokes along each boid's path, costing beam. Copper: one-line ticks and two-line spans at decoration priority, only from writes left after everything audible. Silt: single pixels and 3×3 dithered blocks through the 23-row refresh. 9 new tests in `visitor-draw.test.ts`. Guide Section 10 updated (rev 5 of REV 23).

### Owner decisions (2026-12-10)
- **D55:** Cathode's phosphor and scope registers get a Chip panel control. Built by a specialist (below, when merged).
- **D56:** Silt is the calm, low-stimulation option in guide Section 14. Worded without a battery claim, since power hasn't been measured.

### D55 built: Cathode adjustments (specialist report, merged)
- Chip panel shows **LSD-VB23 ADJUSTMENTS** while Cathode is in VIDEO: PHOSPHOR (Auto, Green, Amber, White, Duo) and SCOPE (Off, Overlay, Scope only). Auto and Off are factory. Closes the Prism/Cathode "Open" note.
- `VideoChipDescriptor.controls?` (additive); `src/chips/video/controls.ts` allowlists only $8802 and $8803. Edits go through `Intent.chipEdit` → `ChipEdits` → `wm.writeLegit`: Corruption heals back to the pick, Reseat keeps it. Only the player's hand can edit. New dependency: `src/memory/chip-edits.ts` imports `src/chips/video/controls.ts`.
- **Cartridge (additive, format stays 1):** `videoEdits: Array<[address, byte]>`, validated against the allowlist; older Cartridges load with `[]`.
- **For the owner:** SCOPE ONLY hides the whole world (Visitors, the Bang, the Panic sweep): only the trace and finger crosses remain. That may stretch rule 1 and "the world always fills the screen". It already existed in the register; D55 puts it a tap away.

### Session 5 crawl (lead)
- Fresh crawl of all 161 combinations (old rows moved aside). **149/161 pass.** All 12 failures are in slots 19 (Bad Sector) and 23 (Deep Field): 'leak' on 12 rows, plus loudness on 0-19 and keeper-lost on 3-19.
- Reproduced on Marrow slot 23: a Visitor (the Gardener) can plant a String after a Panic, before the sweep removes it, and in another run a Governor voice outlived its object. Handed to a specialist with the repro.
- **D57 (owner, settled after two rounds):** keep a Scope mode, uphold rule 1. Scope only no longer hides the world: the trace leads at full strength and the world is drawn at `SCOPE_WORLD_DIM` 0.2 behind it, fingers at full. The panel option is now SCOPE. A test runs all 256 scope bytes and checks the world is always drawn.
- **Owner:** start the remaining build items in parallel: chip datasheets (D54), the Tin Whisker + Copper Cross-Bus, the two engine issues (recording postMessage, Safe Light headroom), and the UI rough edges.

### UI rough edges (Interface specialist report)
- **Kit row:** shows the selected sound socket's chip names (`kitChip` in `bay.ts`), labelled KIT: <CHIP> with two chips. The kit stays one choice (the Style's `SR.kit` byte, sent to both sockets), so no per-socket kit was added: that would need a contract change for little gain.
- **Dice CHIP (23 "The Dice", 15 Daughterboard):** the spec gives no rule for B, and silently emptying it works against "musically safe". A CHIP roll now keeps the Bay's shape: one chip stays one; a seated, unpinned B gets a new chip (never A's), with the same split. Pins are passed to `rollDice` so picks avoid a pinned chip. `reseat-tail.test.ts` relied on the old eject; it now uses the B replacement (same tail path).
- **SWAP:** one gesture in the Bay (Swap button beside Pin, or drag a sound socket's chip onto the other). Sent as two `installChip` Intents, socket A first with B's chip; the Governor reads that as a swap (`pendingSwap`), so on the downbeat each chip keeps its own pips (split turns round, from wherever a crossing has walked it, 0 and 23 included) and its pin bit. A swap mid-crossing keeps `crossing` set; `crossingSeats` already keeps a seated chip in its socket, so the walk carries on. No contract files touched.
- **#0322:** PATCH removed from the anchor's Inspector ring, per 06 ("Everything here is optional") and rule 12: the anchor plays the kit's kick, snare and hat, each its own recipe, and one patch over all three would make them one sound. Its timbre is the Kit row. PATCH BY KIND still skips the anchor (documented).
- Guide: Sections 6, 7, 11 and 17 (field note and #0322 closed), changelog row 23 (of 5); 25's ticket and coverage rows. Unverified: the drag on a real phone (touch-action pan-y on the sockets), and how the swap's double clunk sounds.

### UI rough edges (specialist report, merged)
- **Kit row** shows the selected sound socket's chip's kit names, labelled KIT: <CHIP> when two are seated. The kit itself is still one choice both chips follow (`SR.kit`).
- **Dice CHIP** keeps the Bay's shape: one chip stays one; an unpinned seated B gets a new chip, never A's; the split stays; pinned sockets stay; with two chips available it swaps them. Spec silent; "musically safe" read as never emptying B.
- **Swap** button beside Pin, or drag one sound socket's chip onto the other. Each chip keeps its pips and pin; a swap mid-crossing keeps the walk. Two reboots, so a double clunk.
- **#0322 closed:** PATCH removed from the anchor's Inspector ring. The anchor plays three kit recipes; one patch over all three would make them one sound (rule 12). Its timbre is the Kit row.

### D54 built: chip datasheets (specialist report, merged)
- `src/ui/datasheet/`: 14 sheets built from descriptors, ROM factory bytes, layouts, Cross-Bus, Consoles, revisions and the Hack Library, so they can't drift. Opened by a DATASHEET button in the Bay's button row; lazy chunk 10.7 KB gzipped (+1.4 KB on first load), precached for offline.
- **Decisions:** a non-modal paper sheet over the world; in portrait a bottom sheet of ~86% height (taller than 06's ~40% for panels, because a spec sheet needs room). Muted paper tone (#d9d3c3) so it isn't a big bright flash. Hand-written SVG, no dependency. No global hotkey.
- **Eggs (D53, never "fix", never in the guide):** 24-pin DIP with pin 24 "NC: No internal connection. Do not connect."; date code 2323; units Min 23 / Typ 23 / Max 23; "Not orderable. Supplied."; revision date "NOT RECORDED"; footer "Nobody here remembers furnishing it."; the 23-cell unit grid leaves a 24th slot empty.
- **Unverified:** phone look and scrolling, a real screen reader, the four-button row in a narrow panel. If focus leaves the sheet, Escape closes the panel instead (CLOSE still works).

### Crawl leaks fixed (specialist report, merged)
- **Cause 1 (slot 23, all chips):** Visitors knew nothing about Panic; the Gardener's String queued for the Panic's own step was born after the sweep marked what to remove, and its `onLeave` only deleted Strings already planted. **Fix:** `director.panic()`: every Visitor leaves (taking what it planted), alterations heal with pins cleared, and a quiet window (one bar, or the sweep's crossing if longer) blocks arrivals and Visitor matter. Matter queued by a Visitor that has left is dropped at any time. 22 §Panic and the guide clarified.
- **Cause 2 (slot 19 crowded, 6 chips; predates Session 5):** a damaged Tick Program sent a released voice past byte 255, and the pc wrapped into hold code that loops forever, even after healing. **Fix:** `RELEASE_MAX_TICKS = 255` in `src/memory/tick-machine.ts`: a voice still running 255 ticks after Release fades out over 6 ticks. Clean releases on all 7 chips finish within 62 ticks, so normal sound is untouched.
- **The "voice outlived its object" variant** wasn't reproducible: instrumented, every leftover voice belonged to the living orphan String.
- **Crawl, slots 19 and 23 × 7 chips: 12/14 now pass.** Left: 0-19 loudness −20.8 LUFS (Corruption on Glitch/IDM; −16.6 with Corruption off; −16.5 on Session 4's code) and 3-19 keeper-lost, 1 Crush kick in 32 (Mutiny reached via the Pressure-4 raise). Handed to a Corruption specialist.

### Tin Whisker + Copper Cross-Bus (specialist report, merged)
- Psalm + Glyph pattern: a 256-byte wire ring at **$FD00–$FDFF** in scratch (live, never healed), defined in `cross-bus.ts`. One bit per Copper line at 14.4 kHz (240 lines × 60), majority-sampled. Tin Whisker only writes it; its audio is identical whether the ring is closed, open or overwritten with garbage (rule 5).
- Copper XORs each high line's lit writes with `CP.wireMask` (+$080, clean 0x02, blue's top bit only, so a fast wire reads as hue shimmer, not a strobe). Black stays black; the 23 writes per line are unchanged. Active only when the pair is seated, the magic byte is present and the head moved in the last 0.25 s.
- FlashAnalyser on every line flipping on alternate frames: 0 flagged. **Unverified:** the look on a phone; stripes lead the sound by the output latency.
- Every Cross-Bus pairing in the design is now built.

### Panel scrolling over sliders (owner's phone report, fixed)
- **Cause:** PhysSlider had `touch-action: none` on the track and its whole wrapper, captured the pointer and set the value on pointerdown, so every touch was claimed before the browser could scroll.
- **Fix:** `src/ui/controls/axis-drag.ts`: on touch nothing is captured or changed on pointerdown; after 8 px, mostly along the axis starts the drag from where the finger landed, mostly across lets the panel scroll. Tap-to-jump moves to pointerup, only if no scroll started; a cancel mid-drag puts the value back. Mouse and pen grab at once as before. Applied to every horizontal PhysSlider, the SPLIT row and the swap-drag sockets. PadButton and ActionKey use `touch-action: manipulation`; press-and-hold keys (Stress, Big Crunch) keep `none`, so a swipe starting on them still presses them. Vertical faders (landscape Deck) grab at once.
- Tests: 11 unit, plus `tests/e2e/panel-scroll.spec.ts` (phone, real CDP touch): it failed on the old slider and passes on the new one.

### Last two crawl failures fixed (Corruption specialist, merged)
- **3-19 keeper-lost:** not Mutiny's copy. A damaged kick-patch strike-decay byte (0 = 0.03 s) with a half-speed Clock Slip: Mnemosyne applied the held decay on the strike's own first tick, so the kick reached −80 dB before its first sample. **Fix:** the Keeper's strike tick plays at full level; decay starts on the next tick (`mnemosyne.ts` ~1033). A damaged byte now gives a click, which is timbre. Also fixed a real Leash gap: the tick machine's Mutiny POKE could redirect into the Keeper slots on any Leash; below Drift it can't now (`KEEPER_PROGRAM_SLOTS`, `KEEPER_SHAKEN_LEASH_BYTE` = 127, tested against `leashLevel`).
- **0-19 loudness:** bisected to the commits that filled the video tables (227be2b, d8afffa). The Corruption code is unchanged, but Table Scramble now draws different damage, so it isn't a regression. That damage exposed a missing guardrail: a damaged kick burst at +26 LUFS held the bus rider's measurement up for ~6 bars, keeping the trim at −14 dB. **Fix:** the rider measures at most a full-scale signal (`RIDER_MAX_MS = 2`, about +2.3 LUFS); anything louder is the limiter's job. Row: −20.8 → −16.7 LUFS.
- Rows 0-19, 3-19, 3-23 pass. The rider cap applies everywhere; the full crawl checks for movement.

### Safe Light output guard and the recording ring (specialist report, merged)
- **Safe Light was failing far more than "1 run in 45":** 89/113 GPU strobe runs and 115/200 uneven-frame-rate CPU runs went past the area limit, judged from frame 0. **Three causes:** (1) engagement was decided from the chip's image and ramped at 12/s, so the crossing frame showed nearly unlimited; (2) the blend mixed sRGB-encoded values, so falls ran ~2× faster than the 0.8 s low-pass; (3) the tests only judged after the first second, hiding (1).
- **Fix (rule 10):** Safe Light tracks its own output with the reference tracker, blends per cell in linear light, and while >60% of the area limit is one transition short, holds each such cell to the largest weight that can't flash. `ENGAGE_MARGIN` unchanged. After: 0 excursions on every case (CPU, GPU float and 8-bit, Fake Crash with a touch storm, Prism/Copper/Silt/Cathode/Glyph 2D). Cost: ~0.4% of cells held per frame on busy scenes; CPU blend 2.1 ms vs 8.4 ms. 24 updated.
- **Recording (rule 4):** `PcmRing` (additive contract in `src/core/channels.ts`), 2^19 frames, drained every 50 ms; the worklet never posts while recording when isolated. Fallback uses a preallocated pool (the browser still clones). Dropouts are reported: `TAPE DROPOUT: N.NN S LOST. WAV SAVED ANYWAY.`
- **Outside its folders:** Glyph's 2D path calls `protect()` with the reference sampler (the old sampler read ~25% bright).
- **Audit:** the harness flagged a possible destructive action. Its own list shows only deletions of its scratch files and builds into its own `dist/`; nothing outside its worktree and the scratchpad. Checked independently: main checkout, branches, other worktrees and the owner's dev server untouched.

### End of Session 5 (lead)
- **Results:** unit 1,497 + 2 skipped on the full run (one timing test passed alone), then 629 on every area changed after it; browser 72 passed and 34 skipped by design, then 38 on the changed areas (video crawl with Safe Light, panel scroll, export, first touch); **crawl 161/161** on the final code; svelte-check 0 errors. Main script 259 KB gzipped.
- **Not verified:** nothing has been checked on the owner's phone or a strong GPU, and no independent flash analyser has been run. All checkpoints are PENDING.
- `build/s5` merged into `main` at the owner's request. Not pushed.

### Owner decision: faint text contrast (2026-12-10)
- Default `--faint` text (2.6:1) stays as it is; the High contrast setting (7.7:1) is the accessible path, as 06 commits. Recorded in `docs/ACCESSIBILITY-AUDIT.md` row 10.

### Owner decision: MPL-2.0 approved (2026-12-10)
- lightningcss (Vite's build-time CSS tool) and axe-core (test-only) approved. Neither ships in `dist/`. axe-core added as a dev dependency with `tests/e2e/axe.spec.ts` (serious/critical violations fail; color-contrast off per the faint-text decision). `docs/LICENCES.md` updated.

### Owner decisions (2026-12-10)
- **Saucer's altered patch:** keep the shared behaviour (every voice on that patch changes). Conflict found by the Systems specialist: 21's `patchOverride` row said private scratch slots; 21 corrected to match 12, 13 and the code.
- **Surveyor markers:** build marker dragging per 12 (Input specialist).
- **Play Store name:** list as "Liminal Sonic Dimension - 23"; launcher label and app stay LSD-23 (`docs/PLAY-STORE.md`).
- **Source maps:** keep shipping them.
- **Operator's Guide:** link it from the SERVICE MENU, offline (App & Storage specialist). Third-party notice: file only, no link.
- **Rule 11:** audit keyboard/mouse-only results and add touch equivalents (Input specialist).
- **Shake to Reseat and the autosave rollback UI:** build for v1.0 (App & Storage specialist).
- **Merge `build/s6` into `main`** after the full suites and crawl pass.

### Owner reports (2026-12-10)
- **Picture lower resolution, "zoomed in", on every chip since yesterday.** Lead's hypothesis: adaptive quality sits at level 3/4 (renderScale 0.5), probably pushed there by the Safe Light output guard's added GPU cost, and the 60 s under 12 ms climb is out of reach on a phone. Handed to Video Performance: measure, cheapen the guard without weakening it, gentler ladder, a quality readout.
- **Space doesn't crunch.** Space presses a focused button (accessibility rule in `pointer.ts`), and focus stays on Strip buttons after a click or a panel close. Handed to Input: a pointerdown on the void clears UI focus.
- **The Bang doesn't explode.** At Crunch macro 0 the Bang throws free matter at 0.6 su/s (a drift) and parked matter just eases home. Owner wants collision and explosion, seen and heard. New Bang specialist: collisions while crunching, a real blast with overshoot, a clear audio hit on every chip, and a motion-based explosion on every video chip within Safe Light.

### Shake to Reseat, ROLLBACK, the guide in the app (App & Storage specialist, merged)
- **Shake to Reseat (#0207):** `src/app/shake.ts`, off by default (13: "if enabled in settings"). Jolt ≥ 20 m/s² (gravity removed), re-arm < 10; 3 shakes = 4 alternating jolts (dot < −0.3) within 1000 ms, gaps 60–400 ms; 3 s rest after; ignored while Gravity is Tilt or the page is hidden. Never listens before the first touch. **Unverified on a device.**
- **ROLLBACK (#0184):** `swapRollback` swaps the slot and the autosave in one transaction (damage never saved: built from the Clean Image). **Decision:** a swap, so a second tap brings the link's universe back.
- **Operator's Guide in the SERVICE MENU:** `tools/guide-plugin.ts` (own converter, no dependency) renders `docs/OPERATORS-GUIDE.md` to `operators-guide.html`, precached. **Service worker fix:** each page is cached under its own path (opening the guide used to overwrite the cached app at `/`).

### Surveyor markers, rule 11, Space focus (Input specialist, merged)
- **Markers grabbable** (owner, per 12): hit radius = drawn 0.01 su + pad, capped at half the gap to the next marker; objects win ties. Drop within 0.055 su of the ring → nearest step, placed; off the ring → removed, step kept clear (hits never below 3). No more reset at kMax: an 8th placement adds nothing. Snapshot e5 bits 16–20 = held step + 1 (chips still read bits 0–15). `Intent.visitorControl` ops 2/3/4 (additive).
- **Rule 11 audit:** wheel-for-size and Shift-for-no-snap had no touch path. 22 was silent, so **decision:** Inspector **SIZE** (Mass 0.02–0.14, Void 0.02–0.10, 0.01 steps) and **SNAP** (Mass, String; `Flag.NoSnap = 65536`, not saved; the position is).
- **Space focus (owner report):** Space/Enter go to a focused control only if the keyboard put focus there (`src/input/focus.ts`, capture-phase tracking; `:focus-visible` can't decide at keydown in Chrome). A press on the void blurs UI focus. Also fixed: the world swallowed Space's keyup, so Tab-then-Space never clicked a button.
- **Merge:** `ActionKey.svelte` conflict between press-hold and focus imports; kept both. Type fix in `tools/guide-plugin.test.ts`.

### Shake to Reseat retuned (owner report: nothing happened)
- A good shake did nothing on the owner's phone. Changed: jolt 20 → 13 m/s² (~1.3 g), re-arm 10 → 6, two shakes (three alternating jolts) instead of three, window 1000 → 1200 ms, longest gap 400 → 500 ms. **Bug found:** at 60 Hz a fast shake can swing through the re-arm zone between samples, so it never re-armed; a hard reading pointing the other way now re-arms at once.
- The SERVICE MENU note shows the last second's strongest reading against the threshold (`Listening. Shake N of 13`), so the owner can see what the phone reports. Walking test (≈1 g) still passes.

### Owner decision: the shake is assignable (2026-12-10)
- The owner expected a shake to clear the world. SERVICE MENU **Shake** now has **A shake does: RESEAT / PANIC** (`settings.shakeAction`, default Reseat as 13 says). 13 updated. Panic by shake has no undo; the guide says so.

### Owner decisions: free motion (2026-12-10)
- New Laws-panel law **PARK: ON / OFF**, **default OFF** (owner): matter moves under gravity, attracts, orbits, collides from the start. Parking (22, "space is time") stays one tap away. Building with the Bang specialist; 22, 10 and the guide to be updated at merge. This changes the default feel of the instrument, so it goes into the next checkpoint pack (H3 60-second test re-run).

### Video performance, desktop softness, PEAT kit (specialist report, merged)
- **Owner's soft, zoomed desktop picture: cause found.** `renderScale` applied to `cssW × min(2,dpr)`; at Q3/Q4 (0.5) a 1× desktop drew at half CSS resolution, and an Intel iGPU starts at Q2–3. **Fix:** a floor of 0.75 canvas px per CSS px (`effectiveScale`, `MIN_CSS_DENSITY`); weak devices shed fluid, bloom, particles and iterations first. 20 §5 updated. Safe Light's output guard was **not** the cause (4 small passes on the 32×18 grid). Phone-side: pacer backlog counted only past 75 ms (90/120 Hz screens stepped down falsely), probe frames drain first, missed frame > 25 ms. Unverified on devices.
- **Readout:** `VIDEO Q… WxH d PX/CSS fps ms SKIP n` (`src/render/readout.ts`), shown in the SERVICE MENU by the lead.
- **Copper:** list build identical output, −0–14% on capable devices; at Q3/Q4 the list rebuilds every 2nd/3rd frame unless something is touched or fires (rule 2 kept), ~46%/61% less build work (estimate). Horizon 1.0–1.8 ms, unchanged. `tools/perf/video-cpu.ts --ab`.
- **Horizon brightness:** 75.6% lit, mean 0.21 (Nebula 42.3%, 0.13). Knob `HORIZON_AMBIENT` (1 = as built); look unchanged, owner's call.
- **PEAT kit:** `tools/peat/record.mjs`, 8 chips × 4 worst-case scenes × 6 s at a stepped 1/60 s; 0 frames over on our analyser (worst 0.118 vs 0.25); Safe Light off control: Nebula 155/180 over in strobe. `docs/PEAT-RUN.md`. Independent run is the owner's.
- **Rule 10 (QA F2) closed:** Canvas 2D Safe Light moved from Glyph into `src/render/safelight-2d.ts`; no chip imports `src/safety`. Isolation test tightened by the lead. Video crawl now covers Copper, Silt and a desktop shape (lead).
- **Not the renderer:** the boot message is a CSS overlay (`BootScreen.svelte`) sized in CSS px × glyph scale.

### Proposal: navigable space (2026-12-10)
- Owner asked whether the world could be a navigable map (pan, zoom, rotate). Drafted `design/26-navigable-space.md` (proposal, not binding): a 3 × 3 field, camera with Map mode, camera-relative audio with distance fade and off-screen glints, per-chip camera capabilities, phases N0–N3. Recommended for v1.1. Five questions for the owner.
- **Owner approved all five recommendations (D58):** 3 × 3 wrapping field, Map mode, fading off-screen sound with glints, rotation in N2, v1.1 with the N0 lab built alongside release prep.
## 2026-12-10 — Session 6: Bang, motion, impacts, PARK (Bang specialist)

Owner, 2026-12-10 (outranks 22/23 numbers): "Holding Big Crunch sent them to the center but did not cause any to explode. I want collision and explosion with both visual and audio results." Then: "There is supposed to be motion … if it collides with another element there should be an impact, one or both annihilated." Then: "I want things to be able to move and interact. Elements need gravity." PARK defaults OFF (owner decision).

### The Crunch and the Bang (22 §Big Crunch and the Bang: structure kept)
- **Why nothing exploded:** parked Masses (most of what players make) had infinite mass and were placed kinematically at home × (1 − mix), so they never touched; the Bang gave free matter 1.2 × (0.5 + Crunch) = 0.6 su/s at Crunch 0, a drift; parked matter eased home on a smoothstep.
- **Crunch:** parked Masses born before the Crunch now **fall freely** with free matter (finite mass, real collisions), keeping their parking for the return (`crunchLoose`). Not knocked loose, not swallowed by Voids. Fixed matter (Pulsars, Strings, Voids) is pulled to 0.95 of the way in (was 0.85, τ 1.2 s, was 1.5). Contacts closing slower than 0.08 su/s are resolved silently, so a resting pile doesn't buzz. Fuse/Split/annihilation stay off. Scene test: 61 collision events in a 1.6 s Crunch (was 0).
- **Bang:** free matter thrown at `bangSpeed` 4 × (0.5 + Crunch) su/s (was 1.2) with ±0.25 rad spread, then a drag of 2/s for the bar: ~0.45 su in the first 0.5 s at Crunch 0 (was ~0.2 su in the whole bar), > 0.8 su path at Crunch 1, settled by the bar's end. Fixed matter springs from where it was to home: e(k) = exp(−ζk)·cos(ωk), home crossed at 0.2 bar, ζ = 3 − 1.5 × Crunch, faded to exactly home over the last quarter bar: overshoots outward by ~30 % of its distance (Crunch 0), ~55 % (Crunch 1). Tests: `src/world/bang.test.ts`.
- **No real shrapnel Sparks from the Bang** (rule 7 kept simple): debris is the matter itself flying; chips already draw their Bang rings/bursts.
- **Audio:** the Bang was **not** bigger than a normal downbeat after the limiter on 6 of 7 chips (offline, 250 ms window: Halcyon −14.0 vs −12.5 LUFS; Dust −16.3 vs −11.0). Causes: the bus's Auto-Engineer 1/√(voice count) gain fell as every voice fired; the hit's hat played on a sub-voice that could get no unit. **Fixes:** new socket op `Op.bangHold` (39, additive contract): the voice-count gain may rise but not fall for 0.6 s (limiter still follows, rule 10 untouched). The hit is three layers (clang, snare −0.35 pan, hat +0.35) each **claimed** on its own voice (`BANG_LAYER_ID` 0x7fffffe8 − k, priority 0.95, decay ×3, released after a bar). Also fixed: with no anchor the hit used `BANG_HIT_ID − 1` = `SPARK_GROUP_ID`.
- **Crunch buzz (04 "rising buzz", 22 §1) was never built.** Now: a sustained voice on the Lead role (`CRUNCH_BUZZ_ID`; timbre = the chip's own Lead recipe, so data), from the key root octave 2 rising 0.75 oct/s up to 3 octaves, level 0.15 → 0.55 and harsher over 2.5 s; everything else ducks −12 dB (kick −6 dB) over 1.5 s via the existing `Op.duck`, restored on the Bang's sample (or a Panic). After, 250 ms / 500 ms LUFS, Bang vs normal downbeat, and vs the beat before: Halcyon −9.8/−12.5, −11.7/−13.8, pre −15.9; Sparrow −10.0/−16.8, −11.1/−14.9; TinWhisker −11.7/−13.1, −12.7/−14.7; Mnemosyne −11.1/−13.4, −12.3/−14.6; Marrow −5.6/−18.5, −7.1/−17.3; Psalm −9.4/−14.5, −12.1/−14.4; Dust −11.2/−11.0, −13.0/−13.5 (Dust's grain level-follower keeps it closest; still ≥ a downbeat and +5.6 LU out of the Crunch). `src/audio/bang-render.test.ts`.

### Motion
- **Viscosity:** `viscosityK` 3 → 0.6 /s at Viscosity 1. At House's 0.35 a throw lost 65 % of its speed per second; now ~19 %.
- **Walls:** Reflect edges give back at least 0.85 (`edgeRestitution`) whatever the Elasticity (which still sets Mass–Mass restitution). At Elasticity 0.5 a bounce halved the speed.
- **Throw gain on phones:** `max(0.002, 1 / short side)` su per px/s (was 0.002 fixed): matter leaves the finger at the finger's own screen speed (0.0025 on a 400 px phone). Desktop unchanged. Park threshold 300 px/s unchanged.
- Flicking an existing Mass already launches it (grab, move, lift ≥ 300 px/s → free at that velocity), so no new gesture.
- Test: 1 su/s throw at House Laws still > 0.3 su/s after 4 s, path > 2 su (was ~0.015 su/s).
- Test fix: `behaviours.test.ts` Drift orbit compared to 1 bar; orbit tuning pulls to the nearest of 1/2/4/8 bars, so it now compares to that target.

### Impact and annihilation (new rule above Split, extends 22 §Collisions)
- Mass–Mass at relative speed ≥ 2.5 su/s (× 1.3 at Locked, × 0.7 at Feral, read from the Leash hooks; no contract change) annihilates the smaller; **both** if the bigger is within 1.5× the smaller's mass and speed ≥ 1.4 × threshold. The survivor recoils (normal impulse). The wreck throws up to 3 audible Sparks at 0.35 × impact speed, **only into free population room** (never evicts). Victim dies with `DiedBy.annihilated` (9); its voice is released by the normal death path (units back, rule 7).
- **Decisions:** Mass–Mass only (Pulsars invulnerable; a Spark hit never annihilates). A parked Mass can be annihilated when it's the smaller (logged; it needed a ≥ 0.6 impulse to be knocked loose before and still does for that). Never during a Crunch or the Bang's bar. Held Masses never.
- **Sound:** the collision event carries b = 1; the Governor plays a full-impulse hit (Kick role at impulse 1) plus a noise crack (Hat, 1.0) on the survivor's voice (the wreck's if both died), through the normal quantize and density path. Found while testing: the Governor dropped any collision whose first body had already died.
- **Light:** every chip already bursts on collisions in proportion to impulse, so an annihilation (impulse 1) gives each chip's biggest collision burst, plus the Sparks flying. No dedicated per-chip shock ring (video files untouched: Video Performance specialist is in them).

### PARK law
- New law byte `L.park` ($100D, bit 0: 1 on), `Law.Park` = 8, snapshot `SH.park` = 63, Cartridge `laws.park` (optional; missing → default). Additive contracts. **Default OFF** (`PARK_DEFAULT`, one constant): nothing parks; every Mass is free under Gravity, mutual Mass gravity, Void pull, kick shove; collides/fuses/splits/annihilates. The Leash's musical rules (quantize, Keeper, Taboos) are unchanged; parking also stays off at Feral. Turning it off frees already-parked Masses. Pulsars, Strings, Voids stay fixed. Laws panel: PARK OFF/ON segmented.
- **Mutual gravity:** G = 5 reads on a phone for charged Masses: two r = 0.05 Masses 0.3 su apart with Gravity None close by > 0.1 su in a second. Small ones (r 0.02) barely pull; left as is.
- **Gravity None Styles with PARK off** (Chiptune, Electro, Footwork, Glitch/IDM, Minimalism, Ambient): released Masses keep their small release velocity and drift, attract each other, bounce off walls. Chose not to add Pulsar gravity (would change orbits and "space is time" for everyone). The opening Dimension, Nursery (House), is Well 0.2: Masses swirl to the centre. **Unverified by ear/eye on the phone.**
- World test harnesses pin PARK on (they test parking); `worldHarness({ park: false })` for the shipped default.
- **Found by the crawler smoke (PARK off):** an annihilated Mass died at the contact time, but a Pulse strike computed earlier in the same step could land after it; the Governor then re-claimed the dead voice (`lostVoices` 21 on 16-Bit FM). The death now happens at the step's end.
- **Crawler:** `standardScript` and `crowdedScript` pin PARK on at beat 0 (the reference performance and the stress scene were written for parking; with PARK off the crowded Masses fall together and fuse, and panel tests compare against the reference). The rim-memory check now accepts more than one swallow. **The crawl doesn't yet exercise PARK off;** a PARK-off script is a lead task.
- **Open:** Dust's Bang is only level with a downbeat after the limiter (500 ms −12.7 vs −12.9 LUFS with PARK off), because Dust's grain level-follower (chip code) turns everything but the kick down as grains pile up. It still jumps +5.9 LU out of the Crunch. The test asserts ≥ downbeat − 0.5 LU for all chips.

### N0 lab: navigable space (specialist report, merged)
- `experiments/N-camera/` (throwaway, own `vite.config.ts`; no `src/` changes): real SimCore/Governor/audio in a 3 × 3 Wrap field; camera 0.33×–3× with 1× snap, momentum, eased Home; Map mode (MAP / M) with a made-matter counter (0 in the headless check); desktop right/middle-drag and wheel; camera-relative pan (identical to `panFromX` at Home) and a distance gain on strike/sustain levels (approximate dB); edge glints sized by Chip Report amplitude, slew-limited, drawn after Safe Light (lab only; N1 draws them before). 16 unit tests.
- **Lab-only limits:** Nebula dye stays in screen space when panning; wavefront rings not drawn across the seam; Glyph characters don't zoom.
- Checkpoint pack `docs/CHECKPOINT-N0.md`, **PENDING** with the owner.

### End of Session 6 (lead)
- **Results:** unit 1,681 passed + 2 skipped (full run); svelte-check 0 errors; browser 108 passed, 62 skipped by design (full run, 18.8 min); **crawl 161/161** with Corruption stages 1–5.
- **Crawl verdict fix:** 4 rows (19 Glitch/IDM on Sparrow, Tin Whisker, Mnemosyne, Psalm) failed "leak". Instrumented: the one voice left was a live Visitor's Bell (Glitch/IDM invites every Visitor) that arrived after the Panic's one-bar quiet window. Not a leak. `leak` now counts voices whose object is gone, or units with no voice at all (`ownedVoicesAtEnd`, verdict test added). Rows re-run: pass.
- **PARK-off crawl:** 106/107 ok when the process was killed (machine at ~570 MB free; the dev server segfaulted too). Its one fail is the same pre-fix verdict. Finish with `npm run crawl -- --park off --stages none --resume`.
- **Stream energies (D60):** E1 and E2 built by a specialist on `worktree-agent-a3011fdc77cd1fac7`, not yet merged: needs the full suites and crawl first (Cartridge format 2, a new Corruption zone, snapshot +144 floats). Next session starts there.
- `build/s6` merged into `main` at the owner's request. Not pushed.

## 2026-12-11, Session 7: Stream energies merged

E1 and E2 of [27](27-stream-energies.md) (D60) merged into build/s7. E3 (tuning) waits for the owner's checkpoint.

### Decisions (specialist's choices, spec silent)
- **Fire + Fire:** the Stream not under a finger merges into the other (both under fingers: nothing; neither: the younger goes into the older).
- **Fire drifts up even with Gravity None** (buoyancy 0.15 su/s², independent of the Laws).
- **Drops** land on the floor, on a Mass, or wherever they are after 0.8 s.
- **Arcs** stay drawn 0.15 s (at least 3 frames at 20 fps), ramped in and out.
- **Visitors are nudged out of pools** to the rim. Fire makes a Visitor leave early unless it's pinned.
- **Fire and Acid destroy at half speed at Locked** (27 open question 2): 3 s to ignite, 1 s to burn through a String, half the corrosion. Applies only at the Locked end of the Leash (capture band ≥ 0.06).
- **ENERGY key icons are SVG pixel art** in `src/ui/energy.ts`, not ROM icons (the icon ROM is full).

### Doc and code conflicts, resolved to the code
- **The key's label:** handoff and 27 say "the ENERGY key"; on screen it reads PLS, FIR, BLT or ACD (only its spoken name says Energy). The guide uses the real labels.
- **"Saved in Cartridges":** only the energy for new Streams is saved. Format 2 has a per-object `energy`, but Streams aren't persistent matter, so it's always 0. Recorded in 21.
- **Touch:** 22 said Streams are transparent to touch. A let-go Stream's head is now hittable for the Inspector only (loses to anything grabbable; a moving press still draws; a tap strikes it). 22 fixed.
- **Lightning lifetime:** its half-life stays 4 s, with a hard limit of one bar after release. Cooling table in 22 says both.
- **"Free at Feral"** means the Leash at or above `parkOffAt` (0.95), the same point where parking stops.
- Docs updated: Operator's Guide 23 (of 7) (Sections 1, 4, 5, 6, 11, 12, 14, 16, changelog); 25 coverage row and canon; 21, 22, 23, glossary, 27 status.
- **Doc 13:** its Working Memory map now lists the `energies` Corruption zone (`$1020`–`$109F`, stage 3, Leash at Drift or looser).

## 2026-12-11, Session 7: owner's high-priority interface requests

- **Full screen:** a SERVICE MENU switch (second row, under Master volume) that follows `document.fullscreenElement`, so Esc or Back keep it true. Disabled with "Not in this browser" where the Fullscreen API is missing (iPhone Safari). The first-touch request on phones is unchanged.
- **Install:** INSTALL THIS UNIT is always shown now (`src/ui/install.ts`, tested). The browser prompt where `beforeinstallprompt` fired; otherwise directions per browser (iOS Share → Add to Home Screen, Android menu, desktop address-bar icon, Safari File → Add to Dock, Firefox desktop can't); "NEEDS THE RELEASE BUILD" on a dev server, which never registers the service worker (why the owner never saw the button); "INSTALLED" when running as an app (display-mode checked at mount, before any fullscreen request, because Chrome reports display-mode fullscreen for a fullscreen tab).
- **Corner glyphs:** idle opacity 0 → 0.2 and awake 0.42 → 0.62. The 45 s first-visit delay is kept (rule 12). 06 updated. Departs from 07's "the void is pure black at rest" by a faint mark in each corner; owner's instruction.
- **Pause** (new, owner): Action Row key and **P**. Reuses the interruption path (Sim `suspend`, AudioContext suspend, autosave, wake lock released) and holds it until resume; a hidden-then-shown tab and pointer activations no longer resume audio while paused. A veil (rgba 0,0,0,0.38, D57: the world stays visible) takes taps to resume; every other key is swallowed and the void takes no gestures, so nothing queues to fire on resume. Gamepad and MIDI aren't gated (they're rare and queue harmlessly; revisit if it matters). Portrait Action Row is now always the 4-column grid (8 keys). Tests: `src/input/pause-key.test.ts`, `tests/e2e/pause.spec.ts` (context suspended, Sim sequence frozen, resumes).
- **Unit suite after the energies merge:** 1,762 passed, 2 failed, 2 skipped. Fixed: per-object `energy` was written on every Cartridge object (now Streams only); the Marrow panel render test timed out at 5 s on this loaded machine and fails the same on build/s6 (now 60 s, like Mnemosyne's).

## 2026-12-11, Session 7: crawl results and a faster crawler

- **Crawl after the energies merge:** 161/161 pass, standard with Corruption stages 1–5, single process, 2,294 s. Browser: every spec passed across separate runs (the full run segfaulted under memory pressure; the video crawl, axe, input-focus, panels and groovebox were re-run alone and pass; the one groovebox "format 1" failure was a stale `serve-dist` from Session 6 serving an old `dist/`).
- **Profile of one combination:** ~80% is real audio rendering (Halcyon `span`, the bus's `process`), ~12% the harness's own audits and loudness, ~6% process start. No big waste inside the crawler; the bus is a candidate for a later optimisation that would help phones too.
- **`--jobs N`, default automatic** (`tools/crawler/run.ts`): child crawls with `--shard i/N`, each taking every Nth combination; the parent builds the report and sheets and fails if any combination wasn't crawled. Measured on this i5-4300U (2 cores, 4 threads), 12 combinations: 1 job 181 s, 2 jobs 123 s, 3 jobs 117 s, 4 jobs 122 s. Auto picks logical cores − 1, capped by MemAvailable (~700 MB a job, 1 GB kept). The 12 parallel rows match the single-process baseline exactly (rt aside).
- **PARK-off run folded in:** each combination also plays the standard performance with PARK off and gets the standard checks tagged `off:` (`checkParkOff` in `verdict.ts`, tested). The crowded and Corruption runs pin PARK on, so the old second crawl re-ran the crowded run for nothing. `--park on` / `--park off` keep a single standard run.
- **`--quick`:** Corruption stages 3 and 5 only (5 reaches every zone and the Fake Crash; 3 is the first with Tick Programs, Style tables and the Keeper), no contact sheets. For day-to-day checks; release uses the full crawl.
- **Memory:** `/tmp` is tmpfs here; Session 6's PEAT clips (3.4 GB) and another old scratchpad were deleted with the owner's permission, and the KDE indexer suspended (`balooctl resume` to restore). Available memory went from ~1.4 GB to ~4.9 GB.
- **Full combined crawl (2 jobs, alongside the owner's testing):** 161/161 pass with PARK on + off and Corruption stages 1–5, 1,687 s. Before: 2,294 s for PARK on alone, plus a separate PARK-off crawl. PARK off, the shipped default, is now crawled clean on every combination (Session 6's run stopped at 106/107).

## 2026-12-11, Session 7: speed of light widened (owner)

- **Tempo range 40–190 → 20–330 BPM** on the Time panel's SPEED OF LIGHT slider. The tempo byte (`$1103`) was `30 + b` (30–285), so it's re-encoded: `b < 200` → `20 + b` (1-BPM steps to 219, so every Style tempo is exact), `b ≥ 200` → `220 + 2(b − 200)` (to 330). `BPM_MIN`/`BPM_MAX` in `src/governor/tables.ts` drive the slider, the Governor's setTempo and the Cartridge validator (was 20–300). ROM Style records go through `encBpm`, so they re-encode by themselves; Cartridges store BPM as a number, so old ones load unchanged. Corruption of the byte now reaches 20–330. Test: every Style tempo round-trips; the scale is monotonic.
- Rule 6 holds: wavefronts stay 0.5 su per bar, so at 20 BPM (4/4) a bar is 12 s and a ring crawls; at 330 a bar is 0.73 s. Nothing else changes.
- **Merge note:** the guide's REV row "23 (of 9)" is this change; later rows renumber.

## 2026-12-11, Session 7: annihilation shock ring, Dust's Bang (Video + Audio specialist)

### Annihilation shock ring (State Report open issue 2)
- **Source:** the World's collision event with `b = 1` (already in the protocol), fired at its audible contact sample. No contract change on the video side. Shared facts in `src/chips/video/shock.ts` (`ShockRings`, `isAnnihilation`): 0.42 s to 0.17 su, reduced motion 0.6 s to 0.08 su, level ramps up over 60 ms then fades squared. Copper and Silt read it through `FrameSignals.shock`.
- **Per chip (17 §Annihilation):** Nebula fluid shove + double ring; Prism star-sprite crown (counts against the 23 per line); Cathode beam circle with 12 ticks (costs beam); Glyph a ring of `*` with a dotted wake (GPU and Canvas 2D share the rasteriser); Copper band disturbance; Horizon floor shockwave with a trough + 12 shards; Silt smeared dither ring.
- **Decision:** the ring starts at the contact (as every collision burst does), not at the quantized hit's Deferred Flash: the Flash carries no annihilation mark, and adding one would touch the Governor.
- **Tests:** `src/chips/video/shock.test.ts` (ring all round an annulus on the 5 CPU pictures, 24/24 sectors vs 0/24 after an ordinary collision of the same strength; Nebula/Horizon by instances and floor sources; reduced motion smaller). FakeScene `annihilateEvery` (beats); new `annihilate` scene in `src/render/safelight-excursion.test.ts` and the PEAT kit (`tools/peat`, one every half beat).

### Dust's Bang (open issue 3)
- **Additive socket change:** optional `SoundChip.bang?(seconds)`; the host forwards `Op.bangHold` to the seated chip(s). Bus and limiter untouched (rule 10).
- **Dust:** for the hold (≤ 0.6 s) the level-follower opens to 1.4 (about +3 dB) and the clouds stop ducking under the kick, then the follower eases back over 0.35 s. At 1.0 the Bang was only +1.1 LU over a downbeat (Dust's downbeat is the densest of all chips, near the limiter); 1.4 gives +2.1.
- **After (offline, limiter on):** Dust 250 ms −8.4 vs −10.5 LUFS, 500 ms −10.8 vs −12.9 (was −11.2/−11.0, −13.0/−13.5). Others unchanged: worst margins TinWhisker +2.0 (250 ms), Sparrow +1.6 (500 ms). `bang-render.test.ts` now asserts ≥ downbeat + 1.5 LU (250 ms) and + 1 LU (500 ms) on every chip (was −1 / −0.5). Halcyon's golden render unchanged (Dust has none).

## 2026-12-11, Session 7: small fixes and test gaps

- **SNAP blip:** the Inspector's SNAP item played the "turning on" note both ways. Its flag is NoSnap, which the ring's flag lookup didn't know. `toggleOn` and `toggleBlipPos` (`src/ui/inspector.ts`) read each toggle's shown state: up a fifth turning on, back down turning off. The ring keeps its own off note (degree −3, a step below Toggle.svelte's root), unchanged for the other toggles. Operator's Guide 23 (of 11), Section 6 (renumbered at the Session 8 merge).
- **`--bars 8` crawls:** on this branch they already passed 46/46 (Halcyon and Dust, `--quick`) before any change, thanks to Session 6's verdict fix. They passed only because the world was still busy: the short standard script kept starting gestures after its Panic (slot 5 ended with 17 units sounding), so the leak check had nothing quiet to judge. The crawler now uses `quietEnd` (`standardScript`, `crowdedScript`): a short run plays its N bars, then the Panic and the 23-bar run's 3 quiet bars (`quietTailBars`), and nothing starts after the Panic. The added bars stay out of the ungated loudness, so the silent share matches the 23-bar run's. A first try, cutting the script at the old mid-run Panic, failed 12/46 on loudness because it judged only the sparse opening. After the fix: 46/46, 409 s. At 23 bars (12 crowded) scripts and loudness are identical, tested. Other callers keep the busy short scripts their goldens use. Audit F3 closed.
- **Fallback recording (rule 4):** the main thread transfers each block back as its own Int16Array, so the worklet pools the received view and never builds one itself.
- **N0 lab:** the glints were a CSS overlay over the finished frame, after Safe Light. They're now drawn on a hidden canvas and laid into each chip's target right after the chip renders, before Safe Light (`experiments/N-camera/glint-layer.ts`). `docs/CHECKPOINT-N0.md` updated.
- **Video crawl desktop shape:** already there (1280 × 800, added in Session 6, a944c16). Only the audit was out of date.
- **Browser flash limit for Nebula and Horizon:** the Bang and a Fake Crash, judged from the first recorded frame, with a check that the event fell inside the recording (`tests/e2e/video-crawl.spec.ts`). FakeScene can stage a Fake Crash (`crashSoon`, SH.stagedUntil), and lab E takes `crash=<s>`.
- **Docs:** 24 lists where the Working Memory sweeps live (Halcyon has no sweep of its own; Prism's tiles are damaged but not swept byte by byte) and which flash scenes run where. The reduced-motion and four-shape wording was already fixed. `docs/TEST-PLAN-AUDIT.md`: 44 covered, 6 partial (was 42, 8).
- **Results (affected files only):** inspector 12/12, recorder 12/12, render-s3 15/15, N0 lab 17/17, harness "a short crawl ends quietly" 3/3; crawl `--bars 8 --quick --jobs 2 --chips halcyon,dust` 46/46; browser `export.spec.ts` 2/2 (the fallback included) and the four new flash tests 4/4 (0 output frames over the limit; the Fake Crash scenes stepped the mean luminance by up to 0.25 and Safe Light still held), against this worktree's build and dev server on ports 5317–5319; svelte-check 0 errors. N0 lab headless check: glints drawn into the picture at 1×, 0.33× and the top-left view, with no console errors before its 3× screenshot timed out under SwiftShader on the loaded machine.
- **Running browser tests from a worktree without touching shared ports:** the project's Playwright config starts its own servers (it builds `dist/` and serves 5225 if nothing answers there), so use a scratch config that spreads it with `webServer: undefined`. Run the dev server from a scratch Vite config with its own `cacheDir`, because a worktree whose `node_modules` links to the main checkout would otherwise share the owner's dep cache. `video-crawl.spec.ts` takes `LSD_BASE` for the lab E server, and `export.spec.ts` takes `LSD_ISO` and `LSD_NOISO`.

## 2026-12-12, Session 8: start (build/s8)

- **Owner:** make `build/s8`, merge the fixes, start on navigation (N1 of [26](26-navigable-space.md)). The owner is still running the checks (N0 and the Pack 6/7 checkpoints) and asked to proceed **as if approved**; anything can be undone. N0's verdicts are therefore still PENDING; N1 is built on the lab's numbers.
- **Merge:** `worktree-agent-a8a713099c81ef911` (6 commits, clean; the State Report's "uncommitted" note was out of date) into `build/s8` from `main`. Conflicts only in the log (kept both) and the guide's REV row: the SNAP row was "23 (of 9)" on both branches; it's now **23 (of 11)**. `fake-scene.ts` auto-merged (shock ring + Fake Crash staging). Affected tests 73/73, svelte-check 0 errors.

### N1 contracts (lead)
- `src/core/camera.ts`: the camera (from the N0 lab), the **CAM record** and its safe decoder, distance gain, camera-relative pan, `placeSound`, glint placement, `PIXEL_ZOOM_STEPS` (1/3, 1/2, 1, 2, 3). `src/core/view.ts`: snapshot (including Stream energy pools, drops and arcs), events and Intents between world and view. Both are exact identities while the field is closed (tested).
- `Intent.setField` (58): tiles per side, 1 or 3. Channels `camRender` and `camSim` (Main → Render / Sim triple buffers; optional in inits, missing = Home).
- `ScreenInfo` gains optional `zoom`, `camX`, `camY`, `fieldW`, `fieldH`; `VideoChipDescriptor.camera` (`zoomSteps`, `rotate`). The host moves the view into the snapshot, so a chip that ignores the camera still draws the view.

### N1 decisions where 26 is silent (small, reversible; flagged to the owner)
- **The field opens on first navigation.** Until the player first uses Map mode, desktop right-drag or the wheel (or loads a Cartridge saved with an open field), the field is **closed**: one tile, the camera fixed at Home, everything exactly as today. Rule 12 and the N1 gate ("60-second test with the camera at Home") both need this: a 3 × 3 field from the start would let a newcomer's first throw fly off screen. Once open, it stays open for the session and is saved.
- **Opening the field sets Edges to Wrap** (owner decision 1 in 26). The Laws panel shows it, and the player can change it back.
- **Pitch stays with world height** (as in the N0 lab): the field is one keyboard, higher tiles are higher. With Wrap, crossing the top seam drops to the bottom.
- **With Reflect or Absorb at an open field,** the camera still pans round the seam (the view wraps; the matter doesn't). Revisit if it reads oddly.

## 2026-12-12, Session 8: N1 input and interface

Input and interface specialist, branch `s8-input` (from `build/s8` at the N1 contracts). Built on [26](26-navigable-space.md) option A and the Session 8 decisions above.

- **Navigation** (`src/input/navigation.ts`, grown from the N0 lab's listeners): `Navigator` (Map mode, pan with momentum, pinch zoom about its centre, double-tap Home, wheel zoom, Pause) and `CameraPublisher` (writes the CAM record to `camRender` and `camSim` only on frames the camera changed). `attachInput` takes `camera`; without one (labs, the dev preview) nothing changes. The camera is created in `main.ts`, advanced in input's frame loop and published from there.
- **Routing:** navigation sees each press first. Map mode takes every press, so nothing reaches the recogniser (no Contact Tick either: the world moving under the finger is the instant response). Without Map mode, only a mouse right or middle press on **empty space** pans; on an object right-drag still makes a String.
- **The field opens on first navigation** (MAP key, M, a desktop pan or a wheel zoom on empty space): `openField` writes `Intent.setField` (3) to the ring synchronously, before the camera can move, so it always leaves ahead of any world-coordinate Intent from the new field. `__lsd.openField()` / `input.nav.openField()` is the hook for a Cartridge with an open field.
- **Intents in world su:** `IntentWriter.camera` (set by `attachInput`); `write` runs `intentToWorld` with the live camera when the field is open (allocation-free; exact identity while closed). Every sender (recogniser, keys, gamepad, MIDI, UI) goes through it. Contact Ticks stay screen-relative (screen x, home-screen size), which is the camera-relative pan at 1×. The refused tick (population limit) now converts its event's world x to screen su first.
- **Hit test through the camera:** the snapshot is moved into screen su (`viewSnapshot(…, zoom)`, cached per snapshot seq and camera version); `hitTestSnapshot` gained a `zoom` argument for the sizes fixed in world su (Pulsar core, Visitor default, Surveyor marker ring). Pads and reaches stay in px. Keys, gamepad and MIDI keep reading the world snapshot (radius and tension values are world su).
- **Hover preview:** degree from the WORLD height under the cursor, beat and bars from world distance (the short way round); drawn at the cursor as before.
- **UI through the camera:** Inspector ring follows its object through `camera.worldToPx` (also on frames where only the camera moved) and sizes its clearance by zoom; X-Ray draws objects, rings, labels and flash tags through the camera. The breathing point needs nothing (before the first touch the camera is Home).
- **MAP key** in the Action Row (four-arrow art, lit while on; before the one-finger keys); **M** on desktop. Turning it on blips like a toggle (0.79 on, 0.5 off) and closes the Deck. While lit: a lit **MAP** key at the bottom centre (tap to leave) and a faint cyan 1 px frame round the screen. A **HOME** key shows at the bottom centre only while the camera is away from Home; **Home** on desktop. The Undo offer and the X-RAY tag move up over them. Nothing covers the world (D57).
- **Matter keys in Map mode** (A S D F G W E) are swallowed: 26 says no matter until you leave Map mode. Strikes (number row), Hold, Dice and the rest still work.
- **Trackpad pinch** (ctrl+wheel) still grows a Void outside Map mode; in Map mode it zooms (6× the wheel's rate, as its deltas are small).
- **Zoom steps:** `camera.zoomSteps` follows the installed video chip's `descriptor.camera?.zoomSteps` on every video change (`src/ui/navigation.ts`).
- **Pause:** Map mode keeps its state through Pause (it's visible state, and resuming into it is less surprising than losing it). While paused no navigation starts, M and Home are swallowed with the other keys, and the momentum stops (a Home ease already running finishes).
- **Trade (logged as asked): desktop right-drag on empty space now pans, so it no longer makes a String there.** It still does from an object, and W and two fingers still make one anywhere. First right-drag on empty space opens the field.
- **Not done here:** the gamepad has no navigation (Map mode is the touch path; the pad's fingers still play in Map mode, since they never pass through the canvas). MIDI notes land relative to the camera, so their pitch follows the world height where you're looking.
- **Fallback transport:** main drains `camRender` / `camSim` in its 4 ms pump; `renderer.ingest('camRender', frame)` works through RenderCore's generic ingest; the Sim needs a new `{ type: 'camera', data }` message (`channels.camSim.ingest(data)`), reported to the lead.
- **Tests:** `src/input/navigation.test.ts` 23/23 (gesture handler, publisher, writer conversion, hit test and hover through the camera, and the full input path through a fake DOM: zero Intents during a compressed minute of Map-mode navigating, setField first, right-drag on an object, wheel, Home, Pause, `,` and `.` unbound); `src/ui/navigation.test.ts` 2/2; the existing input tests (controllers, focus, input-misc, markers, pause-key, recognizer), inspector, ui, session3 and the camera contract 168/168 unchanged (field closed = identity). svelte-check 0 errors. `tests/e2e/map-mode.spec.ts` written, not run (browser suite left for the lead).

## 2026-12-12, Session 8: N1 sim side

World + Governor specialist, branch `s8-sim` from `build/s8`. Everything is an exact identity while the field is closed (all existing world, sim, governor, visitor and golden-render tests pass unchanged).

- **The field.** `World.w/h` stay the home screen ("the screen", as `WorldAccess` says); new `World.tiles/fieldW/fieldH` carry the Edges law, ring wrap distance, reflections, beat-steering walls, resize reflow and Intent clamps. `Intent.setField` (SimCore, routed before the first-touch gate, so a Cartridge can open the field before play): tiles odd, 1 to 5; matter isn't moved; closing reflows matter back inside. `SH.worldW/H` = the field (tiles = `SH.worldW` ÷ home width; no SH slot added).
- **Opening sets Edges to Wrap** through the player's own path (legitimate WM write, Governor told, `SH.edges` shows it), **without** the self-demonstrating test Spark: opening is a camera act, and a Spark at Home while the player looks elsewhere is noise. Closing leaves the law as it is.
- **Wrap round the seam** (only while open with Wrap): Mass gravity, Void pull and swallow, collisions and contact prediction, kick shoves, orbit tuning, nearest Pulsar and parking, interference and ducking take the short way round. Strings drawn or dragged across the seam lie the short way (one end may sit past the edge; the middle stays in the field) and are plucked there. Stream heads chasing a finger across the seam go the short way (the target crosses with the head); points wrap. Rings strike across the seam on time.
- **Rings in an open field** reach and fade by the farthest corner of the home-sized tile they're in (not the field), so a ring sounds and lasts the same in every tile as at Home. Echoes (Reflect) likewise, from the tile at the wall.
- **Stays at Home (where the player is looking):** the test Spark, the Dimension anchor, the Bang / Crunch centre, Visitors (entry, bounds, leaving), Panic's Visitor hush, Ghost normalisation (fractions of the home screen, so they scale with it). **Uses the field:** first-touch clamp, drops' floor and pool clamp (Stream energies), Cartridge matter (±tiles/2 of home; the storage validator still clamps to ±0.5, which needs Cartridge v-next).
- **The listener is the camera.** `src/governor/camera-requests.ts` wraps the request writer in the Sim Worker (camera from `camSim`, decoded with `readCamera`, allocation-free; fallback message `{ type: 'camera', data }`). Strikes and Sustains are placed with `placeSound` from the body's position. A Strike's distance gain scales its strength (as in the lab: it's the only per-voice level a Strike has); a Sustain's scales its level; gain 0 drops the Strike (its unit is still claimed). Held voices follow the camera. **Bodiless voices** (UI blips, Wake Chord, Bang hits) keep the Governor's pan and level: they belong to the screen, not a place (the lab placed them at Home, which would fade a UI blip). At the default fall-off nothing in a 3 × 3 field is ever beyond earshot (the farthest point is about 1.5 screen widths past the view).
- **Pitch** stays with world height. Raw range (A dorian): a landscape field is ±15 degrees, so a big bass Mass at the bottom hits the 27.5 Hz clamp and a Bell at the top reaches 7.9 kHz; a tall portrait field is ±33 degrees and reaches the 12 kHz clamp. So **outside the home tile only**, a note below E1 (41.2 Hz) or above C8 (4186 Hz) moves by whole scale periods into that band (`pitchInField`). Inside the home tile it's exactly today's (big bass Masses on the home floor still sit on 27.5 Hz, as now).

## 2026-12-12, Session 8: N1 pixel chips

Glyph, Prism and Silt with pan and zoom (branch `s8-pixel`, from `build/s8` at the N1 contracts).

- **Declared:** each descriptor has `camera: { zoomSteps: PIXEL_ZOOM_STEPS, rotate: false }` (`PIXEL_CAMERA` in `src/chips/video/pixel-camera.ts`). The descriptors live in each chip's `index.ts`, so `registry.ts` is unchanged.
- **Whole-number pixels:** a logical pixel (Glyph's cell, Prism's picture pixel, Silt's LCD dot) is 1, 2 or 3 × its Home size: the zoom's nearest step, never below 1. At 2× and 3× pixels grow; at 1/2 and 1/3 they keep their Home size and objects get smaller in pixels. Buffer density is `home density × zoom / scale` pixels per world su.
- **Mid-pinch (26 silent):** the pixel size is the nearest step's (in log space: 2× from 1.41×, 3× from 2.45×) and positions stay continuous. The size jumps once as the pinch crosses a midpoint, then the camera settles on a step.
- **World-anchored lattice:** each buffer is laid on a grid fixed to the world (one pixel spare each way) and drawn at a sub-pixel offset (Glyph and Silt shaders: `uShift`; Prism: `uOff`). Pans move the picture smoothly; objects don't shimmer against each other; dither (Prism's ring layer, Silt) and Prism's 8 × 8 field tiles scroll with the world. An odometer (the camera unwrapped) keeps the lattice from jumping at the field seam.
- **Persistence follows the world** when the lattice keeps its size and scale: Glyph's phosphor cells, Prism's ring-layer trails and field tiles (a tile at a time), Silt's latch and crystal shift by whole pixels; particles, panic sweeps and shock rings (shared `shock.ts`, compensated per slot by `ShockFollow`, no shared file changed) move with the camera. During a pinch the scale changes, so trails stay put on screen for their short life.
- **Silt (character call):** the latch and crystal scroll with the world like a hardware scroll register, rather than leaving the glass to smear on every pan. Newly uncovered dots come in through the 23-rows-a-tick refresh, so a fast pan shows a refresh band at the leading edge. Row drivers, the scan, stuck pixels and the pixel grid belong to the glass and stay put.
- **Prism's 23:** the sprite limit is per picture line, so zoomed out (more world per line) a crowd takes turns sooner. That's the chip's character; tested.
- **The Bang** (26 silent): centred on the screen and sized to it at every zoom (radius × 1/zoom), on all three chips. It's a whole-world event, and the ring should cross the screen as it does today.
- **Boot screens** use the Home layout at any zoom.
- **Home is pixel-identical:** at zoom 1 with the camera at 0, 0 (or no camera fields), every chip runs its original layout code. The existing chip tests and goldens pass untouched (76 chip tests, 59 shared video tests). **Contract note for the lead:** `Camera.openField()` leaves `x` at ~4.4e−16 (`wrap(0, 16/3)` isn't exactly 0), so `atHome()` is false right after opening the field. The pixel chips treat |cam| < 1e−9 su as Home. Suggest `wrap` return `v` unchanged when it's already in range.
- **Tests:** `src/chips/video/camera-suite.ts` (shared), run by `glyph-camera.test.ts` 10/10, `prism-camera.test.ts` 10/10, `silt-camera.test.ts` 9/9, plus `pixel-camera.test.ts` 12/12. They check Home identity frame by frame (events and the Bang included), placement at 2× and 1/3× against `Camera.worldToPx` and the expected logical pixel size, identical world-lattice footprints after a one-screen pan (a mutation check confirmed the test fails if Silt's dither isn't anchored), trails following a pan, shock rings on their world spot while panning, no NaNs through fling, pinch, seam and Home, and Safe Light (CPU, judged from frame 0) on a fast pan-and-zoom scene with strobe, Bang, annihilations and a crowd: 0 frames over the limit. Glyph's Canvas 2D placement equals the GPU path's corner. Test helpers: `camera-rig.ts` (moves a FrameRig frame into the view as the host does; a CPU stand-in for the output pass).
- **Docs:** [17](17-video-chips.md) has a new section, "The camera on pixel chips".

## 2026-12-12, Session 8: N1 Cathode, Copper, Horizon

Chip specialist (branch `s8-raster`, from `build/s8` at the N1 contracts). Owned: `src/chips/video/cathode/`, `copper/`, `horizon/`.

- **Found:** Cathode and Horizon didn't follow `screen.worldW/pxPerSu`: both assume the short side is 1 su (Cathode's strike maps su × min(W, H); Horizon's pinhole speaks screen su). So "a chip that ignores the camera still draws the view" held for neither; both now read the zoom. Copper used a fixed 240 px per su; it now uses 240 × zoom.
- **Shared tool:** `horizon/chip-camera.ts` (it isn't Horizon's own; the lead may lift it to `src/chips/video/`). `CameraTrack` (the camera's step each frame, the short way round the field; a zoom ratio; a cut on a jump), `AnchoredFrame` (the frame moved by the camera's anchor, the first-seen centre plus its steps, never wrapped: world su that run on past the seam) and `ScreenFrame` (the frame × zoom, in screen su). Every tool returns the frame itself at Home, so the picture is bit-identical (tested per chip, with the camera fields absent and present at Home).
- **Decision, persistent positions:** sparks, shock rings, the panic sweep and event lights are kept between frames, some in shared readers (`WorldRead`, `FrameSignals`, `ShockRings`) this pass can't change. Cathode and Copper therefore work in anchored world su and subtract the anchor where they draw; Horizon carries its own (ripples, debris, the kick and panic origins) with the camera each frame and keeps shock rings in anchored su. Without this they stay painted on the glass for up to 2 s while the camera moves.
- **Decision, touch charge:** `TS.radius` is taken as SCREEN su (the recogniser's; the host moves only touch positions). Cathode and Copper divide it by the zoom; Horizon already speaks screen su. If the host converts it, change `chip-camera.ts` only.
- **Cathode:** zoom changes the strokes, never the beam's width (px, the tube's). The 23 screen-lengths are the view's long side, so the budget holds zoomed out (tested: 200 rings over the whole field at 1/3×, never over 23, refresh falls). The finger's cross, the scope trace, the Bang and the kick's jump, sag, DAC steps and glitches stay screen-sized. **Phosphor: shifted with the camera** (chosen over a fast fade: the afterglow is the chip's character; one bilinear read per pixel, only while moving; a jump clears it). The decay pass and the CPU reference share the maths (`phosphor.ts reprojection`); tested against a moving-object control. **`panFromX`** was the scope mode's stereo placement of each voice; it now uses `cameraPan` from the view, exactly what the audio does (narrower zoomed out), and identical at Home.
- **Copper:** 240 lines on the screen at every zoom. World-anchored: matter, raster bars at their voices' heights (their spacing × zoom, floors of 1.5 lines apart and 1 line thick), the bass wobble and the plasma (phases from world height and position, continuous across the seam). The raster stays the screen's: line waits, Crunch roll, tears, glitches, the touch guide, the Bang. **Trail:** shifted in whole low-res pixels (the remainder carries), cleared on a zoom or a jump. The quality ladder's 30/20 Hz list on levels 3–4 is kept: the picture steps while panning there, as it does for motion.
- **Horizon:** the frame is scaled into screen su (its play plane is the image plane, so touch still lands under the finger). The **floor grid scrolls and scales with the world** (`HorizonCamera.gridTransform`: X by t0 per su across, Z by the floor's slope at the screen's centre, scaled about the floor point under the centre; anchored, so no jump at the seam; exactly 1, 1, 0, 0 at Home). **The horizon line stays put:** it's at infinity and the camera only translates; moving it would also break the inverse touch-to-floor mapping. Beat Ring spacing, shock and panic radii take the zoom; the bloom's persistence is read from where its world was.
- **Camera caps (data):** all three `{ rotate: false }`, continuous zoom (no `zoomSteps`). Copper's per-line program can't rotate; N2 picks between an overlay and rotating the output.
- **Contract note for the lead:** `core/camera.ts wrap(0, 16/3)` is 4.4e-16, not 0, so `new Camera(w, h, 3)` (and `setScreen`, `openField`) leaves `x` a hair off Home: `atHome()` is false and `viewSnapshot` moves positions by 4e-16. Suggest returning `v` unchanged when it's already in range. `CameraTrack` steps exactly regardless.
- **Results:** Cathode 29/29 (9 new), Copper 51/51 (12 new), Horizon 41/41 (13 new, including `chip-camera.test.ts`), related video tests 81/81, Safe Light excursion 8/8 (shots skipped as usual), tsc clean. Fast-pan Safe Light (3 screens/s diagonally round the seam, zoom swinging 1/3× to 3×, uneven 8–60 fps, strobe / annihilate / crowd): protected output never over the limit for Cathode and Copper (CPU paths). Horizon is GPU-only; its scene stays finite under the same camera.

## 2026-12-12, Session 8: N1 render host and Nebula

The camera in the render host, off-screen glints, Nebula following the camera (branch `s8-render`, from `build/s8` at the N1 contracts; `build/s8` merged in after the input, sim and pixel-chip merges).

- **Host** (`src/render/camera-host.ts`): reads the CAM record from `camRender` every frame (`readCamera`, allocation-free; both transports read the same TripleBuffer, the postMessage one through `RenderCore.ingest('camRender')`). While the field is **open** it moves the interpolated snapshot (`viewSnapshot`, scale 1), the fired events (`viewEvents`) and the fingers (screen su ÷ zoom, not moved through the camera) into the view, and fills `ScreenInfo` (worldW/H = visible world, pxPerSu and cssPerSu × zoom, zoom, camX/Y, fieldW/H). While it's **closed** nothing is touched: the same arrays reach the chip and the screen numbers are unchanged (only the camera fields are added, saying Home), so frames are pixel-identical. Déjà vu records the world in world su and replays it through the camera as it is then. The Fake Crash punches its holes on the glass (`holeScale` = zoom).
- **Interpolation across the seam** (`snapshots.ts`): with the field open, positions, String ends and Stream points move the short way round (`wrap` of the step), then the view wraps them into place. Closed keeps today's rule (a Wrap teleport just appears).
- **Off-screen glints** (`src/render/glints.ts`): for each audible object outside the view (Chip Report voice amplitude, after the Sim's distance gain), a white arrowhead with a dark outline on the screen edge, 14 CSS px in, pointing at it, 5–16 CSS px by loudness. Slewed (up 0.12 s, down 0.5 s; Reduced motion 0.35 / 0.9 s), fades out when the object comes on screen and is forgotten when it dies; at most 24, loudest kept. High contrast: opaque, thicker outline, at least 7 px. Pulses don't glint (a wavefront isn't a place); a String glints from its middle. Drawn into the chip's target right after the chip (and Threshold / Déjà vu compose), before the Fake Crash and Safe Light; on the Canvas 2D fallback into the work canvas before its Safe Light (`Fallback2D.overlay`). Only while the field is open. `RenderSettings.highContrast` is new and optional.
- **Shared for chips** (`src/chips/video/view-anchor.ts`): `ViewAnchor` (remembered positions kept in world su), `seamImages` (the copies of a ring across the seam that reach the view) and `seamCell` (each copy's clip: where it's the nearest copy, |p − c| ≤ field/2). `ShockRings.update` takes the screen info as an optional 4th argument and then anchors rings in the world itself. `signals.ts` and `world-read.ts` are unchanged: the pixel chips compensate their panic/kick/shock positions themselves (`ShockFollow`), and anchoring them in the shared readers too would move them twice.
- **Beat Rings and wavefronts across the seam** (rule 1; the World measures wavefront distance the short way round): chip-level, since each chip draws its own rings. Nebula draws each Beat Ring set and each non-echo Pulse ring at every copy `seamImages` lists, each clipped to its cell in the shape shader (`uCell`), so copies never cross.
- **Nebula** (decision, 26 silent on zoom): the fluid covers the view plus a margin of 0.1 view each side, on the **same grid** as at Home (so GPU cost is flat; the margin costs ~17% of linear fluid resolution while the field is open). Each frame the velocity (forces pass), the dye (its advection; this frame's splats land in last frame's layout) and the phosphor trails are resampled through an affine map from where that world point was last frame: **pan and zoom both resample**. Zooming in magnifies the dye; zooming out shrinks it to the middle with fresh dark round it. Nothing comes in from outside the old extent, and dye fades across the margin band (τ 0.12 s at the edge), so dye leaving the margin is gone. No extra passes. Particles are born in world su and drawn relative to the camera (wrapped); lingering glows, the kick origin and the panic sweep are anchored in the world; the Bang and the Crunch gather centre on the world's centre (Home), as the World does (the pixel chips centre their Bang on the screen instead: **lead, pick one**). Ring instance cap 1024 → 4096 (zoomed out, Beat Rings and their copies add up). Pixel-identical while closed: every camera path sits behind `uOpen`, `uField`, `uCell` = 0, identity offsets.
- **FakeScene** `camera`: 'still' | 'pan' (up to ~3.5 screens/s across the seams) | 'zoom' (1/3× ↔ 3×, 4 s) | 'home' (1.5 s flight out to a corner at 1/3×, then the 0.5 s Home ease) | 'tour'; `cameraAt(t)` is closed-form; the snapshot's world is the whole field; `FakeDriver` writes `camRender`. `FrameRig` views frames through it (`rig.world` keeps the world). Lab E: `cam=`.
- **Safe Light with camera motion** (N1 gate): `src/render/safelight-camera.test.ts` runs the six camera scenes (fast pan, zoom in and out, flights and Home, tour over the strobe, Bang while zooming, annihilations while panning) at uneven 8–60 fps with glints painted in before Safe Light, judged from frame 0: Glyph 2D fallback 12 runs (Reduced motion and High contrast included) 0 over the limit (worst 0.113, zoom 0.33–3.00 covered, 1015 glint-frames); Prism, Copper, Silt, Cathode 6 runs each, 0 over. Nebula is GPU-only: `tests/e2e/video-crawl.spec.ts` gained "Safe Light holds with the camera moving" for Nebula and the 2D fallback (pan, zoom, home, tour + strobe). **Not run here** (no browser suite on this machine): to run on a capable machine.
- **Performance** (Node, no GPU; host view + Nebula scene build + glints, crowd 40): about 0.6–1.2 ms a frame at every zoom (noise larger than any trend). Ring instances 53 at 1×, 85 at 0.5×, 337 at 0.33×; quads unchanged (188). The fluid grid and pass count don't change with zoom. GPU timing at 0.33× vs 1× is still to be measured in a browser (lab E `cam=zoom`, `__stats.gpuMs`).
- **Tests:** `camera-host.test.ts` 11, `view-anchor.test.ts` 4, `safelight-camera.test.ts` 6; render, render-s3, shock, video, core camera and the pixel chips' camera suites pass untouched (121 across 11 files); `safelight-excursion.test.ts` passes.


## 2026-12-12, Session 8: N1 docs

Docs specialist (branch `s8-docs`, from `build/s8` at 11cb625). Operator's Guide **23 (of 12)** and the design pack made true to N1, every claim read against the code.

- **Guide:** Section 4 "The field" (opening, Home, Wrap, the seam, limits and timing unchanged, pitch folded into E1–C8, what stays at Home, hearing from the camera, glints); Section 5 "Moving the view: Map mode" (gesture table from `NAV`, HOME, zoom settle, matter made at a zoom, mouse); MAP row in the Action Row; bottom-centre keys (Section 6); Safe Light and the view (Section 3); Edges and High contrast (Section 7); a "Moving the view" paragraph per video chip (Section 9); Cartridges (11); M, Home, right-drag, middle-drag, wheel, trackpad pinch, gamepad, MIDI (12); Accessibility (14); four troubleshooting entries (15); glossary Field, Glint, Home, Map mode, Seam. Two lines (seam rings on every chip; the Bang and Crunch at Home on every chip) are marked `<!-- verify: s8-finish -->`, as is the matching line in [17](17-video-chips.md) and [26](26-navigable-space.md).
- **Design pack:** [26](26-navigable-space.md) status and "N1 as built"; [06](06-interface.md) MAP and HOME; [11](11-platform-strategy.md) keys and mouse; [22](22-input-and-physics-spec.md) "Navigation" and "The field", Edges row; [21](21-data-model.md) `setField`, world-su Intents, video `camera` caps, Cartridge format 3 and `field`; [20](20-system-spec.md) home screen vs field and spaces, the camera as listener, `camRender` / `camSim`, the host's view transform and glints before Safe Light, `setField`; [glossary](glossary.md); [09](09-roadmap-and-experiments.md) "After v1.0"; [25](25-operators-guide-guide.md) coverage rows.
- **Found in the code (flagged to the lead):**
  1. **The distance fall-off is in home-screen widths, so on a portrait phone the far corners of a 3 × 3 field are silent.** The sim note says nothing is ever beyond earshot; that holds on landscape and square screens (worst about −10 dB at 1×, −14 dB at 3×, 16:9) but on a 390 × 844 portrait screen about 2% of the field is silent at 1× and about 26% at 3× (sampled with `placeSound`'s maths). The guide states the behaviour as built. Fix if wanted: measure `FALL_WIDTHS` in the long side or the diagonal.
  2. **Matter made at a zoom is the size it looks.** `intentToWorld` divides radii and velocities by the zoom, so zoomed in a charged Mass is smaller in the world (higher), zoomed out it hits `massMaxR` sooner, and a throw zoomed out is up to 3× faster in world su (more splits and annihilations). Documented as built; owner's call whether that's the intent.
  3. **Zoom on touch needs two fingers.** Map mode pans with one finger, but zoom is pinch or wheel only, so One-Finger Mode players can pan but not zoom (HOME still returns to 1×). Rule 11 is about musical results, so not a breach, but worth a one-finger zoom (e.g. Map-mode double-tap-and-drag) in N2.
  4. **A right-click on empty space (no drag) opens the field** (and sets Edges to Wrap): `Navigator.down` opens it at the press. Likewise any wheel notch on empty space. Small; consistent with "first navigation", but a stray right-click now changes a Law.
  5. **[17](17-video-chips.md) said the pixel chips' Bang is centred on the screen**; rewritten to Home with the verify marker, to match the lead's pick.

## 2026-12-12, Session 8: N1 fixes from the docs pass (lead's decisions)

Branch `s8-docs2` from `build/s8`. The lead ruled on three of the docs-pass findings:

- **Fall-off is orientation-free:** `placeSound` passes the home screen's long side (max(screenW, screenH)) to `distanceGain`, so −18 dB is at 2 long sides beyond the view. Closed field: still exactly 1. Worst case anywhere in a 3 × 3 field (sampled 121 × 121): 16:9 −10.3 dB at 1×, −13.8 dB at 3×; 390 × 844 portrait −9.9 dB and −13.2 dB (the same as 844 × 390); square −12.7 and −17.0 dB; 0 dB at 1/3×. Never silent. `camera-requests.ts` unchanged (it calls `placeSound`).
- **Zoom changes the view, not the instrument:** `intentToWorld` moves positions only; radii, throw velocities and the delete fling are no longer divided by the zoom (`PAYLOAD` is now point pairs only; `deleteObject` has nothing to convert). The same gesture makes the same matter in world su at 1/3× and 3×.
- **A stray right-click doesn't open the field:** a desktop right/middle press on empty space is owned by the Navigator but stays pending until it moves `NAV.dragPx` (12 px, the recogniser's `movePx`); only then does it open the field and pan, from the press. A click that never drags opens nothing, moves nothing, no fling, no tap. The wheel on empty space still opens and zooms.
- **Not done (not in this pass's files):** `pointer.ts` still calls `first()` and `activity` on a desktop right press, with no Contact Tick. Before N1 a right press on empty space played a Contact Tick (and a two-finger glow). Restoring it is a small change in `pointer.ts` `onDown` (call `sink.contact` for a non-Map right press). Also, a right-drag of 8–12 px used to make a short String; now it does nothing.
- **Docs:** guide (Sections 4, 5, 12, 15, changelog row 23 (of 12) amended), [26](26-navigable-space.md) (decisions, fall-off note, one-finger zoom for N2), [22](22-input-and-physics-spec.md), [20](20-system-spec.md), [11](11-platform-strategy.md), [25](25-operators-guide-guide.md) coverage.
- **Tests:** `camera.test.ts` 24/24 (new: portrait/landscape fall-off worst cases, the same matter at 1/3× and 3×, delete fling untouched), `navigation.test.ts` 25/25 (new: pending desktop press in the Navigator; plain right- and middle-click through `attachInput` opens nothing), `camera-requests.test.ts` 6/6; `src/input`, `src/core` and `camera-host.test.ts` 153/153; tsc clean.

## 2026-12-12, Session 8: Matter Forms proposal (29)

- **Owner:** "author design plans for a greater variety of elements so it's not just the few types but subtypes as well." Written as [29](29-matter-forms.md), a **proposal** (not approved, not built): four forms per kind (default + three; Stream's four energies are its forms, Frost proposed as a fifth), material tags so forms interact without n × n tables, a FORM key generalising ENERGY, three-layer sound (Governor articulation, generic patch modifiers, optional per-chip overrides) and a shape grammar so every chip, including the second row, draws every form. Build order F1–F5; default: F1 after the second row's proving pair.

## 2026-12-12, Session 8: second row scaffold

Scaffold specialist (branch `s8-row2`, from `build/s8` at cfb45c5). The plumbing for the fourteen second-row chips (28, D61, D62), with none of them built. Checklist for every chip specialist: [SECOND-ROW-CHECKLIST.md](SECOND-ROW-CHECKLIST.md).

- **Ids and keys** (contract, 28 §Architecture): sound 7–13 Sinew, Cantor, Moth, Velvet, Spool, Sieve, Bramble; video 7–13 Tally, Filament, Hall, Ridge, Strata, Press, Marquee. `CHIPS_PER_ROW`, `CHIP_ID_COUNT`, `isSecondRow`, `chipIdFromKey` in `src/core/types.ts`.
- **Built is one switch:** `SECOND_ROW_BUILT` and `builtChips` in `src/data/dimensions/index.ts`; `BUILT_CHIPS` is `builtChips`. Empty this session, so only the first row is ever selectable, rolled, restored or seatable. Decision: the Bay catalogue carries no "unbuilt" flag of its own; `BUILT_CHIPS` is the only truth, so the two can't disagree.
- **Governor:** `Intent.installChip` naming a chip this build hasn't got is ignored (it used to resolve to Halcyon/Nebula on the downbeat). `restoreChips` drops the pin of a chip that falls back (the player pinned that chip, not the stand-in). The Threshold dissolve's video ids go through availability.
- **Style table chip bytes** (decision): soundA and video decode `b % 14`. Sound B keeps 7 as "none" (8..14 are ids 7..13, 15 is none too), so **every first-row Style byte decodes exactly as before** and no ROM byte changed (Dust's grains read the Style tables; its golden render is unchanged).
- **Visitor tiers:** `TIER_UNITS` has rows for all fourteen sound chips from 28 §Tiers and costs; an unknown id uses Halcyon's row instead of `chip % 7`.
- **Energies** (decision, 27 silent on more chips): the 32-byte records have one spare byte, so the second row's patch bytes are a 7-byte row per energy right after them, `$10A0–$10BB` (`energyPatchAddr`), same encoding, all 0 (= the lead's own patch) until a specialist fills a column. Added to Corruption zone `energies` (heals). Doc 21 updated.
- **Cartridges:** chip ids validate to 0–13 (an id of 9 used to clamp to Dust). `CARTRIDGE_FORMAT` 4; `cartridgeFormatFor` writes the lowest format that holds it: 2 closed, 3 open field, **4 only when a second-row chip is named** (any socket, so pinned and Daughterboard too, or bench edits). A Cartridge naming an unbuilt chip loads with the usual fallback (A to Halcyon, B empty, video Nebula), its pin dropped, its edits kept waiting for the chip, and X-Ray's NOTE row saying `SOUND A: CANTOR R1 NOT FITTED. USING HALCYON R1`. Doc 21 updated.
- **The Bay with two rows:** each tray is row I over row II, labelled; a row is a grid of seven that scrolls sideways with snap where seven packages at their minimum (44 px on touch) don't fit, so the panel never widens. Decision (07/06 visual language): an unbuilt second-row package is a dashed outline in the line colour with its three letters, focusable (name, part, units, NOT FABRICATED), never seatable, with no DATASHEET button. Package labels per 28 (HLL, MRQ, PRS, SVE). Notes and boot lines for the fourteen are starting copy for each specialist. The a11y spec's "nothing wider than the panel" check now looks past what scrolls inside a tray row.
- **Datasheets:** Cross-Bus rows list built chips only (Mnemosyne's and Dust's ANY rows would otherwise have listed the second row).
- **Crawler:** chip list and `--chips` moved into `tools/crawler/chips.ts` (pure): every registered sound chip, in id order, so a registered chip is crawled before it opens to players; `--chips` takes keys or ids from either row and warns about an unbuilt or unknown one.
- **Tests that walked every id** (golden renders, limiter bypass, isolation, patch names, datasheets, Hack Library, Service Manual) now walk the built chips, so a chip joins them the moment it's registered. The Service Manual lists only built chips: a second-row chip goes in when it's built (lore: the catalogue page is a photocopy, part numbers handwritten).
- **Operator's Guide** §7 Hardware Bay (row II) and changelog 23 (of 12); coverage row in 25; doc 28 notes the scaffold.
- **Pre-existing failure, not this work:** `tests/unit/safety-isolation.test.ts` "only the socket host ... import Safe Light or the limiter" fails on `build/s8` already (`src/chips/video/camera-suite.ts` and `horizon/camera-rig.ts` import them; N1 work). For the lead.
- **Not run (by instruction):** the full suite, browsers (`tests/e2e/second-row.spec.ts` written, not run), the crawler.

- **Merge note (lead):** the scaffold's guide row was also "23 (of 12)", taken by N1; it's **23 (of 13)**.

## 2026-12-12, Session 8: video memory banks (28 step 1)

Memory specialist, branch `s8-banks` (from `build/s8`). No change a player can see.

- **Tables installed on seat** (28, D61). The video region `$7000–$BFFF` is two 10 KB banks (`VIDEO_BANKS`: `$7000–$97FF`, `$9800–$BFFF`). The Master ROM's video tables live in `src/chips/video/tables.ts` (one row per chip with tables; Nebula has none); `ROM_INSTALLERS` no longer writes any video table, so the region starts empty. `src/memory/video-seat.ts` (`VideoBanks`, owned by `ChipEdits`) installs on seat into the ROM image, the Clean Image and Working Memory, clearing the whole bank first, then the player's control edits, then names the bank.
- **Address scheme** (decision, 28 silent): every chip keeps a **home address**, its tables' place in its **home bank**. The first row keeps the addresses it always had (Glyph `$7000`, Prism `$7800`, Cathode `$8800`, Copper `$9000` in bank 0; Horizon `$B000`, Silt `$B800` in bank 1), so `VIDEO_MEMORY`, the descriptors' `tables`, the datasheets, the Cross-Bus and the Operator's Guide's `$8802/$8803` are unchanged. In the other bank a chip sits at the **same offset** (`videoAddrIn(home, bank)`). Each chip fits one bank from its offset (tested; Copper's program ends at `$2500` of 10 KB).
- **Directory** (decision): `HDR.videoBank` (`$0024`, 2 bytes: chip id + 1 per bank) and `HDR.videoSeated` (`$0026`: `$B0` "managed" mark | seated-bank mask). Written legitimately by the Sim (so they heal), in no Corruption zone, added to `NEVER_DAMAGED`. Decoders call `videoTableAt(mem, id, home)` (`src/memory/video-banks.ts`, two byte reads a frame): a named bank → there; managed memory and no bank → the chip's factory tables; unmanaged memory (a test's hand-built image, an offline render, garbage) → the home address, exactly as before the banks. Installers take `(rom, at = home)` and claim the bank they wrote.
- **Placement** (decision): wanted = the seated chip, or a Threshold crossing's two chips when they differ (what `ChipPlan` can draw). A wanted chip already in a bank stays there (a crossing never moves the chip on screen); an incoming chip takes its home bank if no wanted chip holds it, else the other; a chip left away from home goes home once its home bank is free (the end of a crossing), so a chip seated alone is always at its home address. Unwanted chips' banks keep their bytes and name until needed.
- **Race-freedom** (render worker reads the shared bytes): a bank is unnamed (Atomics.store when shared) before its rewrite and named only after; a chip moving home is written before its old bank is unnamed. The one exposure is the OUTGOING chip's bank being rewritten while a read is already in flight: at most a frame of other bytes through its safe decoder, under the swap's boot screen. Logged as a risk, not a rule break (rule 8).
- **Corruption** (rule 9): the `video` zone's static bound stays the whole region (`reachRanges` unchanged), but each hit reads the Clean Image's directory and lands only in the seated chips' table ranges (`videoReach`/`videoAddr`; Table Scramble windows cut at a table's end). Nebula seated, or memory nobody manages: no video damage. RNG draws per effect unchanged.
- **Video control edits** (D55): kept by the control's home address (the public register address, unchanged), written into the chip's bank at the same offset whenever it's seated, remembered while it isn't (`ChipEdits.syncVideo`, `writeVideo`); factory comparison via `videoFactoryByte`, not the ROM image. **Cartridges:** `videoEdits` stay `[home address, byte]`; `videoControlFromCartridge` translates an older Cartridge's absolute address (for the first row, the identity) and validation uses it. No format change: an older build reads new Cartridges the same.
- **Hook outside my area:** `src/world/sim-core.ts` `syncChipEdits` gains one call, `chipEdits.syncVideo(video, thresholdVideoA, thresholdVideoB)`, every step. No change to `src/core`.
- **Tests:** `src/app/video-rom-ranges.test.ts` rewritten for banks (21); new `src/memory/video-seat.test.ts` (21: seat, swap rebuild, crossings for every first-row pair, random swap sequences keep every named bank whole, healing and Reseat per bank, pins cleared on seat, Corruption confined for one chip, a crossing, a left-over bank, Nebula, never the directory, every chip decoding identically from either bank); `src/memory/video-edits.test.ts` 11 (adds swap-away-and-back, other-bank edits, legacy Cartridge into either bank). First-row chip tests untouched and passing.
- **Risks / for later:** during a crossing whose chips share a home bank, the Cross-Bus (`crossBusFor`, sent on seat by the Governor) still names the B chip's home range, so Mnemosyne or Dust read the other chip's tables until the crossing ends (still Working Memory, safe decoders). A preview of a chip that isn't seated now shows its factory tables (its control edits and damage only show when seated). X-Ray / Hack Library show the home addresses.

## 2026-12-12, Session 8: N1 seam rings and the Bang's centre

Video chips finishing specialist (branch `s8-finish`, from `build/s8` at 11cb625). Owned `src/chips/video/`.

- **Moved** `horizon/chip-camera.ts` (and its test) to `src/chips/video/chip-camera.ts`: Cathode, Copper and Horizon all use it.
- **Beat Rings and Pulses across the seam** on Glyph (and so its Canvas 2D path, which shares the raster), Prism, Silt, Cathode, Copper and Horizon, as Nebula already did: each Pulsar's Beat Rings and each non-echo Pulse are drawn at every copy `seamImages` lists, each clipped to its cell (`seamCell`). Echoes don't wrap (their origin is a mirror image outside the world). Units: a copy costs like any ring (Cathode's beam strikes it from the 23 screen-lengths; Copper's spans count against a line's 23 writes; Prism's are ring-layer pixels, no sprite slots). **Horizon:** Beat Ring copies are extra floor-shader entries (array 16, still at most 8 Pulsars) clipped by a new `uCellHalf`; a Pulse's floor ripple is copied but not clipped (sources have no room for a cell); its crest keeps exactly 23 facets (rule 7), each facet standing at the one copy nearest the screen.
- **The Bang's centre (lead's decision, rule 1):** every chip's Bang ring and burst now centres on the world centre (Home) seen through the camera, at its world size (1.45 su/s, through the zoom), replacing "centred on the screen, sized to it" on the pixel chips, Cathode, Copper and Horizon. Horizon's facet throw is outward from Home. Screen-wide kicks that aren't a place stay screen-wide (Glyph paper flood, Prism field flood, Silt bloom, Copper line flash, Horizon bloom/invert/split). No chip besides Nebula draws a positional Crunch. New shared helper `homeInView` (view-anchor.ts; exactly 0 while closed or within 1e-9 su of Home). `PixelLattice.viewScale` removed (unused).
- **Home identity:** with the field closed `seamImages` gives one copy and no clip and `homeInView` gives (0, 0): existing Home-identity tests pass untouched.
- **Docs:** [17](17-video-chips.md) "The camera in the host" gains "Every chip, the seam and the Bang"; the pixel-chip Bang sentence is corrected.

## 2026-12-12, Session 8: wrap-up (lead)

- **Full unit suite on build/s8 (2debcd4):** 2,035 passed, 2 failed, 2 skipped (134 files, 654 s). Both failures came from the **video memory banks** merge: `tools/crawler/cross-bus.test.ts` "there is something to read" (an unseated chip's home region is now empty, so Mnemosyne/Dust's Cross-Bus would read zeros with Nebula seated: an audible change) and `tools/crawler/daughterboard.test.ts` slot 19 mnemosyne + mnemosyne "stuck-voice". **The banks merge is reverted on build/s8** (both pass again, 195/195 across the affected files); the work stays on branch `s8-banks` for Session 9: the Cross-Bus needs to read the seated chip's bank (or a defined region for Nebula), then the stuck voice re-checked. The banks entry above describes that branch, not build/s8.
- **Frozen picture on the owner's phone** (sound still answering touch; once after leaving and returning, once after Panic). Read-only investigation, nothing changed yet. Most likely: **the Sim stays suspended** when `engine.resume()` rejects or never resolves on return (`src/app/main.ts` visibilitychange posts the Sim's `resume` only in `.then`, no `.catch`; `activation` restarts audio but never resumes the Sim; the worker's auto-resume is gated by `hostSuspended`). Snapshots stop, so the picture holds; Contact Ticks go Main → Audio, so touches still sound; Panic is an Intent the stopped Sim never processes. On `main` too (not Session 8). Also possible: WebGL context lost and never restored (`core.ts` `onRestored` clears `lostCtx` before `initGl`; no retry or 2D fallback), or the worker's rAF not restarting (no watchdog). Fix sketches, a Playwright repro and diagnostics (snapshot age, context state, Sim suspended flag on the VIDEO/SIM lines) are in the Session 9 plan. Question for the owner: while frozen, did the music keep going, or only the touch ticks?
