# Test Plan Audit (Session 6, release readiness)

Every row of [design/24-test-plan.md](../design/24-test-plan.md), with the tests that prove it and their status. Audited against the code on 2026-12-10, on branch `worktree-agent-aee6fa3ae3faefb2e`, from `main` at `d6de645`.

**Status:** **covered** means a test proves the whole row. **partial** means some of it is proved and the gap is named. **missing** means nothing proves it. **human** means the row can't be automated (the owner judges it, or it's a process step). "Before" is the status at `d6de645`. Where it differs, this audit added the test that changed it (marked **new**).

**How this was run:** only the files touched or next to them were run, because the machine was shared (4 cores, 5 agents). No full unit suite, no full browser suite, no full crawl. The last full results are in [STATE-REPORT](../design/STATE-REPORT.md): unit 1,497 passed, browser 72 passed, crawl 161/161.

## Summary

| | Covered | Partial | Missing | Human |
|---|---|---|---|---|
| Unit tests (12) | 12 | 0 | 0 | 0 |
| Audio render tests (5) | 5 | 0 | 0 | 0 |
| Combo Crawler (11) | 9 | 2 | 0 | 0 |
| Safety tests (5) | 5 | 0 | 0 | 0 |
| Safe Light specification (9) | 7 | 1 | 1 | 0 |
| Browser tests (6) | 4 | 2 | 0 | 0 |
| Definition of Done (8) | 2 | 1 | 0 | 5 |
| **Total (56)** | **44** | **6** | **1** | **5** |

Session 7 (2026-12-11) closed two more rows: Flash limit (Nebula and Horizon now judged through the Bang and a Fake Crash in the browser) and DoD 6 (the video crawl has all four shapes). It was 42 covered and 8 partial.

At `d6de645` the total was 30 covered, 19 partial, 2 missing (PEAT and the panels browser test) and 5 human. The one row still missing is PEAT, which is a manual step before release.

## Unit tests

| Row | Tests | Before | Status |
|---|---|---|---|
| **Gesture recogniser**: every threshold in 22, boundary values | `src/input/recognizer.test.ts` (180 ms / 12 px, 300 ms / 40 px double tap, 250 ms / 800 px/s flick, 300 px/s park/throw, 120 ms / 30 % pinch, 150 ms / 300 ms Crunch, strike 180 ms, inspect 500 ms, fling 1,200 px/s, each at value and value ± 1); `src/input/input-misc.test.ts` (hit areas, keys) | covered | covered |
| **Space and time**: speed of light, ring spacing, degree mapping at several aspects and tempos | `src/world/world.test.ts` "space and time" (aspect × BPM × metre grid), "strike timing from a Pulsar"; `tests/unit/core.test.ts` "space and time" | covered | covered |
| **Governor**: quantize, pitch, density gate, Keeper, Taboos at each Leash stage | `src/governor/governor.test.ts` (quantize, density gate, Keeper, Taboos, each at Locked/Groove/Drift/Feral); `src/governor/pitch.test.ts`; `src/governor/logic.test.ts` | covered | covered |
| **Pressure**: one stage per combination; recovery; conservation; held + reserved + free = 23 | `src/audio/pool.test.ts` ("every combination … exactly one stage", recovery, fuzz); `src/audio/session2.test.ts` (Keeper vs Crush); conservation in each chip suite | covered | covered |
| **Tick machine**: every byte executable; step limit; wrap in slot; `POKE` in its slot below Mutiny | `src/memory/tick-machine.test.ts` (all four, plus the Mutiny and Keeper cases and a program fuzz) | covered | covered |
| **Working Memory**: every field safe for all 256 values; healing restores the Clean Image exactly, player changes included | `tests/unit/core.test.ts` (laws finite); `src/governor/tables.test.ts` (every byte of the Governor and Style tables); the chip suites (each chip's half, e.g. `tinwhisker.test.ts`, `mnemosyne.test.ts`); `src/memory/corruption.test.ts` "healing restores the Clean Image exactly, including the player's legitimate changes"; **new** `tests/unit/working-memory-decode.test.ts` (each shared decoder, law and macro inside its *declared range*, not just finite, with garbage around it) | covered (laws checked only for finiteness) | covered |
| **Cartridges**: round trip; rejects malformed and oversized; old versions load; damage never saved | `tests/unit/cartridge.test.ts`; `src/memory/chip-edits.test.ts`, `video-edits.test.ts` (older Cartridges without the field); `src/memory/corruption.test.ts` "a Cartridge saved during damage is clean"; **new** `tests/unit/safety-cartridge.test.ts` "a Session 1 Cartridge" (the first format, from commit `0a68130`, validated and played in the real SimCore) | partial (no whole old-format Cartridge) | covered |
| **Reflow**: beat distances survive screen shape, except whole-bar reductions | `src/world/sim-core.test.ts` "reflow"; `src/world/session2.test.ts` "reflow on rotation"; `src/world/world.test.ts` "resize"; `src/world/ghosts.test.ts` | covered | covered |
| **Fuzzing**: random Working Memory and random Cartridges never crash anything | Memory: `src/memory/corruption-safety.test.ts`, `tick-machine.test.ts`, `src/world/sim-core.test.ts` "fuzz", the chip suites. Cartridges: `tests/unit/cartridge.test.ts` (validator only); **new** `tests/unit/safety-cartridge.test.ts` "random but valid Cartridges load into the real SimCore and run" | partial (random Cartridges only reached the validator) | covered |
| **Determinism**: same seed, screen and Intents give the same event list | `src/world/sim-core.test.ts` "determinism" (World events, recording Governor); **new** `tests/unit/determinism-full-stack.test.ts` (Governor requests, World events and audio identical through the full offline stack, with Corruption, Feral and a Daughterboard) | partial (World only) | covered |
| **Parking**: beat distance kept through gravity and kick shoves at every Leash except Feral | `src/world/world.test.ts` "parking" (per Leash, and Feral parks nothing) | covered | covered |
| **Collisions**: ordinary collisions reach all three impulse bands | `src/world/world.test.ts` "ordinary collisions reach all three impulse bands"; `src/governor/governor.test.ts` (band → sound) | covered | covered |

## Audio render tests

| Row | Tests | Before | Status |
|---|---|---|---|
| **Non-finite samples**: none | `src/audio/render.test.ts`; `src/memory/corruption-safety.test.ts`; the chip suites; **new** `tests/unit/safety-limiter-bypass.test.ts` | covered | covered |
| **Clipping after limiter**: nothing above −1 dBFS | `src/safety/limiter.test.ts` (any input); `src/audio/render.test.ts`; the crawler (`valid` in `tools/crawler/verdict.ts`); **new** `tests/unit/safety-limiter-bypass.test.ts` (all seven chips) | covered | covered |
| **Silence**: no role silent when it should sound | `src/audio/render.test.ts` "no role is silent, at any tier, in stereo or summed to mono"; `tools/crawler/harness.test.ts` "every role is reachable and sounds"; `src/chips/sound/halcyon/session2.test.ts` | covered | covered |
| **Loudness**: within 3 LU of target across a session | `src/audio/render.test.ts` (integrated, and short-term every few seconds); `tools/crawler/harness.test.ts` "the loudness check"; the crawl (23 bars a combination) | covered | covered |
| **Golden renders**: changes to a chip's output are flagged | `src/audio/render.test.ts` (Halcyon); **new** `tests/unit/golden-chips.test.ts` + `golden-chips.json` (all seven chips, same kit loop; Halcyon's hash matches the existing one) | partial (Halcyon only) | covered |

## The Combo Crawler

The per-combination checks lived inline in `tools/crawler/run.ts`, which runs the crawl as soon as it's imported, so they couldn't be tested. They've been moved into `tools/crawler/verdict.ts` unchanged (the two thresholds are now named constants), and **new** `tools/crawler/verdict.test.ts` tests each check at its threshold. A one-combination crawl (slot 5, Halcyon, 23 bars, stage 3) passes after the move.

| Row | Tests | Before | Status |
|---|---|---|---|
| **Runs**: no exception | `verdict.ts` `valid`; `verdict.test.ts`; `harness.test.ts` | partial (verdict untested) | covered |
| **Audio valid**: finite, ceiling not breached | as above | partial | covered |
| **Not silent**: ≥ −50 LUFS; kick role sounds when the anchor has K | `verdict.ts` (`SILENT_LUFS`, Keeper verdict); `verdict.test.ts`; `harness.test.ts` "the Keeper verdict", "the anchor kick is heard every time" | partial | covered |
| **Not a wall**: short-term loudness range ≥ 1 LU | `verdict.ts` (`WALL_LU`); `verdict.test.ts` | partial (threshold untested) | covered |
| **Conservation**: units never exceed 23 | the pool audits every quantum (`harness.ts`); `verdict.test.ts`; `harness.test.ts` "conserved" | covered | covered |
| **Under Pressure**: crowded run valid, stage 4 reached, Keeper's kick present below Feral | `harness.test.ts` "crowded at Leash …"; `verdict.test.ts` | covered | covered |
| **Under Corruption**: valid at each stage, clean after a Reseat | `harness.test.ts` "Corruption rerun" (stage 3 on each chip); the crawl runs stages 1–5 (`runCorrupted`); `verdict.test.ts` | covered | covered |
| **Output**: table with result and loudness, contact sheet of spectrograms | `run.ts` writes `crawl.md`, `crawl.json`, `spectrograms-<chip>.png`; `spectrogram.ts` has no test | partial | partial: the contact sheet is checked only by looking at it |
| **Video crawl**: every video chip, same world, the four screen shapes, Playwright | `tests/e2e/video-crawl.spec.ts` (every built chip, Glyph 2D included, × portrait phone, landscape phone, desktop 1280 × 800 (16:10), ultrawide) | partial | partial: it drives lab E's scripted FakeScene, not the app's Sim. (The desktop shape was added in Session 6.) |
| **Daughterboard samples** | `tools/crawler/daughterboard.test.ts`; `run.ts` `auditDaughterboard`; `tools/crawler/dimensions.test.ts` | covered | covered |
| **Full matrix 161 / 161** | `npm run crawl` | covered (161/161, Session 5) | covered, but **re-run it before release.** This audit didn't, as instructed. |

## Safety tests

| Row | Tests | Before | Status |
|---|---|---|---|
| **Limiter bypass**: fuzzed Working Memory and malicious Tick Programs can't get audio past the limiter | `src/audio/render.test.ts` "safety: limiter bypass" (Halcyon); `src/memory/corruption-safety.test.ts` (Halcyon, full stack, stages 0–5); `tools/crawler/chip-controls.test.ts` (Halcyon, Sparrow tables); **new** `tests/unit/safety-limiter-bypass.test.ts`: **all seven chips** at stages 4 and 5, every byte from $0012 to $D6FF garbage, hostile programs in every slot, NaN / ±Infinity / 1e30 in every op the host accepts (including a +60 dB "duck" and volume 1e30), and a storm of Contact Ticks; plus three Daughterboard pairs with a hostile split. Every sample is ≤ −1 dBFS and finite. | partial (Halcyon only) | covered |
| **Flash limit**: test scenes on all video chips, including Fake Crash and Bang | `src/render/safelight-excursion.test.ts` (Cathode in 3 modes, Prism, Copper, Silt, Glyph 2D: strobe, Bang, crowd, panic, garbage memory, the Fake Crash picture, at uneven frame rates, from frame 0); each chip's own suite; `src/memory/corruption-safety.test.ts` (Fake Crash picture); `tests/e2e/video-crawl.spec.ts` "Safe Light holds" (every chip, the strobe with and without Corruption; **Session 7:** Nebula and Horizon also through the Bang and a Fake Crash, from the first frame, with a check that the event fell inside the recording) | partial | covered. The browser runs SwiftShader only, so a real GPU is still the owner's (and PEAT's) to check. |
| **Isolation**: `src/safety/` imports nothing from chips or memory | `src/safety/limiter.test.ts`, `src/safety/safelight.test.ts` (direct imports); **new** `tests/unit/safety-isolation.test.ts` (transitive closure; src/safety imports only itself; an allow-list of who may import Safe Light or the limiter; no sound chip on either socket holds a reference to the limiter or the host, by walking the object graph) | covered | covered (see finding F2) |
| **Cartridge can't disable safety** | `tests/unit/cartridge.test.ts` "never stores safety"; `src/ui/ui.test.ts` (Safe Light off is never persisted); **new** `tests/unit/safety-cartridge.test.ts` (safety fields at every depth are dropped, giving output identical to the clean Cartridge; `__proto__` / `constructor` pollute nothing; a Ghost's setSetting, Stress, Reseat, chip, Dimension, macro, Panic and Hold records never replay through the real SimCore and Governor, checked by mutation) | covered | covered |
| **Touch survives**: input works in all Corruption stages, including a Fake Crash | `src/memory/corruption.test.ts` "touch and Intents still work at stage 0–5" (touches land before any crash is scheduled); `src/memory/corruption-safety.test.ts` (touch storm over the buzz and the picture); **new** `tests/unit/touch-survives-crash.test.ts` (waits until a Fake Crash really holds in the real SimCore, then touches: matter born, contact heard, world intact after the reboot) | partial | covered (Sim level; not exercised in a browser) |

## Safe Light specification

| Row | Tests | Before | Status |
|---|---|---|---|
| **Definition**: WCAG 2.3.1, 10 % pairs, darker state < 0.80, saturated red | `src/safety/safelight.test.ts` "flash analyser" (5 Hz flagged, 2 Hz passes, fades, small area, red, ≥ 0.80 ignored) | covered | covered |
| **Runs on the GPU, no readback**: 32 × 18 analysis, per-cell state | The shaders (`safelight-shaders.ts`) mirror `safelight-math.ts`, which is tested on the CPU; the GPU path is exercised only by `video-crawl.spec.ts` | partial | partial: nothing asserts the "no readback" property, and the GPU passes are checked only under SwiftShader |
| **Limit**: > 25 % of cells at 3 flashes / s → blend, < 10 % change a frame | `src/safety/safelight.test.ts` "Safe Light state math"; `safelight-guard.test.ts` | covered | covered |
| **Output guard (Session 5)** | `src/safety/safelight-guard.test.ts` (2–12 Hz from cold, uneven fps, random patches, red, reduced motion, allowed content untouched) | covered | covered |
| **Canvas 2D fallback**: same logic in JS | `src/chips/video/glyph/glyph.test.ts` "Glyph pixels + JS Safe Light"; `src/render/safelight-excursion.test.ts` "Glyph (its Canvas 2D fallback …)" | covered | covered (see finding F2) |
| **Testing**: recorded frames replayed offline through the reference analyser | `safelight-excursion.test.ts`; `corruption-safety.test.ts`; `video-crawl.spec.ts` (`__flashTest`) | covered | covered |
| **Off switch**: settings only, with a warning; never changed by a Cartridge, Dimension or Dice | `src/ui/ui.test.ts`; `safelight-guard.test.ts` "off in settings means off"; **new** `tests/unit/safety-cartridge.test.ts`. Dimensions and Dice can't reach it by construction: settings aren't in Working Memory or a Cartridge (`src/ui/settings.ts`). | covered | covered |
| **Reduced motion**: reduce field shoves, screen shake (if any) and fast flicker | Flicker: `safelight.test.ts` "reduced motion is stricter", `safelight-guard.test.ts`, the Glyph, Copper and Fake Crash fade tests. **new** `tests/unit/reduced-motion.test.ts`: a kick's field shove on free matter is about half as strong, and the setting arrives by Intent (this found bug F1) | partial (field shoves untested) | covered. There is no global screen shake in the build to reduce. |
| **Before public release: PEAT (or equal) on worst-case scenes** | none | missing | missing (manual, release checklist; STATE-REPORT open issue 1) |

## Browser tests

| Row | Tests | Before | Status |
|---|---|---|---|
| App loads and reaches touch-ready | `tests/e2e/app.spec.ts` | covered | covered |
| First touch starts audio and draws | `tests/e2e/app.spec.ts` (audio `running`, `started`, peak) | partial | partial: drawing is captured as a screenshot for evidence but not asserted (software GL can be too slow) |
| Basic gestures produce the right Intents | `tests/e2e/app.spec.ts` (Pulsar and Mass appear); Stream, Sparks, String and Void are covered only at unit level (`recognizer.test.ts`) | partial | partial |
| Panels open and don't pause the world | **new** `tests/e2e/panels.spec.ts`: Time, Chip, Laws and Dimensions each open while snapshots, musical beat, the audio clock and sound all keep going. Passed once on desktop against this branch's build. | missing | covered |
| Save, reload, share link and reopen work | `tests/e2e/groovebox.spec.ts` (save/insert, hard reload, share to a fresh context, `.lsd23` round trip, malformed links fail safely) | covered | covered |
| Offline PWA launch works | `tests/e2e/platform.spec.ts` "installed PWA launches offline" | covered | covered |

## Definition of Done (automated parts)

| # | Item | Status |
|---|---|---|
| 1 | Behaves as the specs describe | human (this audit maps the automated parts) |
| 2 | Automated tests exist and pass | covered for every row above, except where marked |
| 3 | Budgets in 20 hold on the phone | partial: `src/audio/render.test.ts` benchmark (≥ 2× real time with 23 units). Bundle size and frame time are measured by hand; the phone needs the owner |
| 4 | Works by touch, and on desktop | human (the browser suite runs `desktop` and `phone` profiles as a smoke check) |
| 5 | Both senses respond | human |
| 6 | Screen shapes: portrait phone, landscape phone, desktop, ultrawide | covered: `video-crawl.spec.ts` runs every chip on all four (desktop 1280 × 800); the browser `desktop` profile; reflow unit tests. |
| 7 | Docs still match | human |
| 8 | Operator's Guide updated | human |

## Findings

**F1, bug, fixed (`src/world/sim-core.ts`, `route`).** Before the first touch, `SimCore.route` sent every Intent that didn't start the world to the Governor only. So `Intent.setSetting(SettingId.reducedMotion, …)` and tilt never reached the World. A reduced-motion change made in Settings before touching the void was dropped for the whole session, because the bridge sends a setting only when it changes. Only the start-up value (`sim-worker.ts`, `init.reducedMotion`) applied.
Repro: `new SimCore({…, governor})`, then `c.intent(Intent.setSetting, -1, [SettingId.reducedMotion, 1]); c.runUntil(2400)`. Before the fix, `c.world.reducedMotion` was `false`.
Fix: the not-started branch now also passes `setSetting` to `world.applyIntent` (four lines). Test: `tests/unit/reduced-motion.test.ts` "before the first touch". Nearby suites pass: `sim-core`, `session2`, `ghosts`, `world`, `controllers`, `panic`.

**F2, architecture, documented (not changed).** In the Canvas 2D fallback, Safe Light is called from chip code. `GlyphPixels` in `src/chips/video/glyph/canvas2d.ts` owns its own `SafeLightCpu` and calls `protect()` itself, and a soft glow is drawn *after* the protected buffer (it fades while Safe Light limits). Rule 10 says safety sits after the sockets and can't be reached by any chip. Today it holds by the code being right, not by structure: a change to Glyph2D could skip or weaken it. Recommendation: the render core (`src/render/core.ts`) should own the fallback's `SafeLightCpu`, run it on the chip's buffer, and include the glow in what it judges. `tests/unit/safety-isolation.test.ts` allow-lists `canvas2d.ts` and `cells.ts`, so any new importer of `src/safety` fails until someone looks at it. This needs the video and render owners; it's too big for a test-agent fix.

**F3, crawler, pre-existing.** `npm run crawl -- --bars 8 …` (the "shorter" example in `run.ts`'s header) reports `FAIL leak` for slot 5 on Halcyon, both before and after the verdict move. At the default 23 bars it passes. Short runs don't leave time for the end-of-script Panic to drain. Either fix the example or make the script scale its Panic to `--bars`.
**Closed in Session 7.** By then the verdict fix of Session 6 already let `--bars 8` pass (46/46, Halcyon and Dust, `--quick`), but only because the world was still busy at the end: the short standard script kept starting gestures after its Panic, so 17 units were still sounding on slot 5 when the run stopped. The leak check had nothing quiet to judge. The crawler now asks for `quietEnd` (`standardScript` and `crowdedScript` in `harness.ts`): a short run plays its N bars of the performance, then the Panic, then the same 3 quiet bars the 23-bar run ends with (`quietTailBars`), and nothing starts after the Panic. The added bars are left out of the loudness, which is ungated, so its silent share stays the 23-bar run's (a first try that cut the script at the old mid-run Panic failed 12 of 46 on loudness: it judged only the sparse opening). At 23 bars, and at 12 for the crowded run, the scripts and the loudness are identical (`harness.test.ts` "a short crawl ends quietly", which also runs slot 5 at 8 bars and finds 0 units, 0 chip voices, 0 Governor voices and the loudness in spec). `--bars 8 --quick --chips halcyon,dust`: 46/46.

**F4, coverage gaps left open.**
- ~~No browser Flash-limit scene with the Bang or a Fake Crash for Nebula and Horizon.~~ Added in Session 7 (`video-crawl.spec.ts`; the lab E FakeScene can now stage a Fake Crash, `crashSoon`).
- Spectrogram contact sheets aren't tested.
- The video crawl uses lab E, not the app.
- "No readback" in GPU Safe Light isn't asserted.
- No browser test touches during a Fake Crash.

## For the lead: doc changes worth making

- ~~**24, Safe Light, Reduced motion:** "screen shake" has nothing to act on.~~ Done: 24 says there is no global screen shake, and reduced motion removes one if it's ever added.
- ~~**24, Combo Crawler, video:** "three screen shapes" against the DoD's four.~~ Done: 24 says the four shapes, and the video crawl runs all four.
- ~~**24, Unit tests, Working Memory:** list the decoders that are swept and where.~~ Done (Session 7): 24 lists where each sweep lives, under the unit tests table.
- **STATE-REPORT, Gotchas:** browser tests can be run against one worktree's build without touching shared ports. Run `vite build --outDir <scratch>/dist`, serve it on a free port with a copy of `tools/serve-dist.mjs`, then run `LSD_BASE=https://localhost:<port> npx playwright test <file> --project=desktop`. `groovebox.spec.ts` and `panels.spec.ts` honour `LSD_BASE`.

## New and changed test files

| File | Rows |
|---|---|
| `tests/unit/safety-limiter-bypass.test.ts` | Limiter bypass (all chips, Daughterboard), Non-finite, Clipping |
| `tests/unit/safety-isolation.test.ts` | Isolation (transitive, allow-list, object graph) |
| `tests/unit/safety-cartridge.test.ts` | Cartridge can't disable safety, Fuzzing (Cartridges into SimCore), old versions, Off switch |
| `tests/unit/touch-survives-crash.test.ts` | Touch survives (during a real Fake Crash) |
| `tests/unit/working-memory-decode.test.ts` | Working Memory, all 256 values in range |
| `tests/unit/determinism-full-stack.test.ts` | Determinism (full offline stack) |
| `tests/unit/reduced-motion.test.ts` | Reduced motion (field shoves), F1 |
| `tests/unit/golden-chips.test.ts`, `golden-chips.json` | Golden renders (all chips) |
| `tools/crawler/verdict.ts`, `verdict.test.ts` (moved from `run.ts`) | Crawler checks |
| `tests/e2e/panels.spec.ts` | Panels don't pause the world |
