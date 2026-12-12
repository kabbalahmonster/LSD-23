# 24: Test Plan

**Normative.** How to prove the app works. Automated checks cover what a machine can judge. **Human checkpoints** cover what only ears, eyes and fingers can judge. Don't skip them or claim them on the owner's behalf.

## Automated tests

### Unit tests

| Area | What to prove |
|---|---|
| **Gesture recogniser** | Scripted pointer traces produce the right gesture at every threshold in [22](22-input-and-physics-spec.md), including boundary values |
| **Space and time** | Speed of light, ring spacing and degree mapping are right at several aspects and tempos |
| **Governor** | Quantize, pitch mapping, density gate, Keeper and Taboos are right at each Leash stage |
| **Pressure** | Every combination of Free, Waiting and voice tiers gives exactly one stage; recovery works; units are always conserved; total held, reserved and free is always 23 |
| **Tick machine** | Every byte is executable; step limit holds; addresses wrap inside a slot; `POKE` stays in its slot below Mutiny |
| **Working Memory** | Every field decodes to a safe value for all 256 byte values; healing restores the Clean Image exactly, including the player's own changes |
| **Cartridges** | Round trip; validation rejects malformed and oversized data; old versions load; damage is never saved |
| **Reflow** | Beat distances stay the same across screen shapes, except for whole-bar reductions |
| **Fuzzing** | Random bytes in Working Memory and random Cartridges never crash anything |
| **Determinism** | Run offline in lockstep: same seed, same screen and same Intents produce the same event list on the same machine |
| **Parking** | A parked Mass keeps its beat distance through gravity and kick shoves, at every Leash except Feral |
| **Collisions** | A range of ordinary collisions reaches all three impulse bands |

**Where the Working Memory sweeps live,** so a new table gets its own next to them: the shared decoders, every law and every macro in `tests/unit/working-memory-decode.test.ts`; the live Governor table and the Style records in `src/governor/tables.test.ts`; the Stream energy records in `tests/unit/stream-energies-data.test.ts`; the PARK law in `src/world/park.test.ts`; Tick Programs in `src/memory/tick-machine.test.ts`; the laws again in `tests/unit/core.test.ts`; and each chip's own tables in that chip's suite (Sparrow, Dust, Marrow, Psalm, Mnemosyne, Tin Whisker, Glyph, Cathode, Copper, Silt and Horizon each have a sweep, by every byte value or by random bytes). Halcyon has no sweep of its own: its patches are covered by the fuzzed-memory test in `src/audio/render.test.ts`. Nebula keeps only its palette in Working Memory, covered in `src/chips/video/video.test.ts`; Prism's tiles and palettes are damaged on purpose in `src/chips/video/prism/prism.test.ts`, but not swept byte by byte.

### Audio render tests

Run chips offline, faster than real time, without a browser audio device.

| Check | Pass |
|---|---|
| Non-finite samples | None |
| Clipping after limiter | None above the −1 dBFS ceiling |
| Silence | No role silent when it should sound |
| Loudness | Within 3 LU of target across a session |
| Golden renders | Changes to a chip's output are flagged, so that they're deliberate |

### The Combo Crawler

A tool in `tools/crawler/`. For every Style and sound chip combination (23 × 7 = 161, plus Daughterboard samples), render the same scripted performance offline for 23 bars and check it:

| Check | Fails if |
|---|---|
| **Runs** | Any exception |
| **Audio valid** | Non-finite values, or limiter ceiling breached |
| **Not silent** | Under −50 LUFS overall, or the kick role is silent when the anchor pattern contains K |
| **Not a wall** | Short-term loudness flat within 1 LU across the whole render (usually a stuck voice) |
| **Conservation** | Units ever exceed 23 |
| **Under Pressure** | Rerun with a crowded script: still valid, stage 4 reached. If the pattern contains K and the Leash is below Feral, the Keeper's kick is still present. |
| **Under Corruption** | Rerun at each Corruption stage: still valid, and clean again after a Reseat |
| **PARK off** | The standard performance again with PARK off (the shipped default, D59): the same standard checks. (The crowded and Corruption runs pin PARK on.) |

The crawl runs in parallel by default (`--jobs`); `--quick` (Corruption stages 3 and 5, no contact sheets) is for day-to-day checks, and release gates use the full crawl.

Output: a table listing each combination's result and loudness, plus a contact sheet of spectrograms. It runs for video chips as well, using scripted scenes and screenshots, in Playwright: every video chip with the same world, on the four screen shapes of the Definition of Done (portrait phone, landscape phone, desktop, ultrawide). The full 1,127 combinations don't need separate audio runs, because video doesn't affect audio.

### Safety tests

Must always pass. **A release can't ship with any of these failing.**

| Check | Pass |
|---|---|
| **Limiter bypass** | Fuzzed Working Memory and malicious Tick Programs can't get audio past the limiter |
| **Flash limit** | Rendered test scenes on all video chips, including Fake Crash and Bang, stay within the flash limit (see below) |
| **Isolation** | `src/safety/` has no imports from chips or memory modules |
| **Cartridge can't disable safety** | A Cartridge with fields attempting this doesn't change settings |
| **Touch survives** | Input still works in all Corruption stages, including a Fake Crash |

### Safe Light specification

Runs after every video chip, on the final image.

- **Definition:** follows WCAG 2.3.1. A flash is a pair of opposing changes of 10% or more of maximum relative luminance, with the darker state under 0.80. A saturated-red flash counts too.
- **Run on the GPU, with no readback,** since reading a frame back would detect a flash only after it's been shown. Each frame, render a 32 × 18 texture of luminance and redness. A state texture holds each cell's transition count over the last second.
- **Limit:** if over **25% of the screen's cells** have reached **3 flashes per second**, the final pass blends the frame with the previous one, using a strength that keeps the luminance change per frame under 10%. That turns flashes into slower fades.
- **Output guard (Session 5):** Safe Light also tracks its own output with the same definition. The blend is per cell and in linear light. While more than 60% of the area limit is one transition short of the flash limit, those cells may not make that transition: each gets the largest of w, w/2, w/4 or w/8 that can't make it, and is otherwise held. Limiting on the input alone let the frame that crossed the limit through, both from cold and after a release. With the guard, the output can't exceed the limit by construction.
- **Canvas 2D fallback:** applies the same logic in JavaScript.
- **Testing:** recorded frames from test scenes get replayed offline through a reference analyser in JavaScript, using the same definition, judged from the first frame. Chips with a CPU picture run the strobe, the Bang, a crowd, the Panic sweep, a Lightning storm and the Fake Crash in `src/render/safelight-excursion.test.ts`. Nebula and Horizon draw only on the GPU, so the browser judges them (`tests/e2e/video-crawl.spec.ts`): the strobe, the strobe under Corruption, the Bang and a Fake Crash.
- **Off switch:** only in settings, with a clear warning. Never changed by Cartridge, Dimension or Dice.
- **Reduced motion:** when the system preference is set, reduce field shoves and fast flicker (there is no global screen shake; if one is ever added, reduced motion removes it).
- **Before public release:** run recorded video of worst-case scenes through a dedicated analyser, such as PEAT. Automated checks are a safeguard, not a certificate.

### Browser tests

With Playwright, using headless Chromium, and mobile emulation where useful.

- App loads and reaches touch-ready.
- First touch starts audio and draws.
- Basic gestures produce the right Intents.
- Panels open and don't pause the world.
- Save, reload, share link and reopen work.
- Offline PWA launch works.

## Human checkpoints

The agent prepares a build and clear instructions, then **asks the owner to judge**. Record each result in the build log.

| Checkpoint | Phase | Question |
|---|---|---|
| **H1: The kit** | Experiment A | Would you happily loop this kit for ten minutes? |
| **H2: Finger drum** | Experiment D | Tapping on your phone, does it feel playable? |
| **H3: 60-second test** | Experiment B | Does a newcomer make a beat in 60 seconds, with no instructions? |
| **H4: On-beat physics** | Experiment C | Do the hits feel physically real? |
| **H5: The Look** | Experiment E | Does it look gorgeous on the phone, without getting hot? |
| **H6: Glitch** | Experiment F | Do you reach for Corruption on purpose? |
| **H7: Visitor** | Experiment G | Would you miss the Surveyor if it left? |
| **H8: Second chip** | Experiment H | Do you play differently on Sparrow and Glyph? |
| **H9: Kill question** | After experiments A, B and C | Is it fun with bad graphics? |
| **H10: Slice** | Phase 1 | Make a groove on your phone. Does it hang together? |
| **H11: Phone speaker** | Each phase | Do the drums still work on the phone's speaker? |
| **H12: Silent and Blindfold** | Phase 2 | Can you sense rhythm with sound off? Motion with eyes shut? |
| **H13: Ten-Minute** | Phase 2 and 3 | After ten minutes, is it still pleasant? |
| **H14: Each Style** | Phase 4 | Does it have the character its entry describes? |
| **H15: Each chip** | Phase 3 and 4 | Does it make you want to play differently? If not, cut it. |
| **H16: Pass the phone** | Before release | Do people want it back? |

**Failing a checkpoint isn't failure.** Each experiment in [09](09-roadmap-and-experiments.md) says what to do if it doesn't work. Report honestly, then follow that path or ask.

## Definition of Done

A feature is done when all of these are true:

1. It behaves as the specs describe.
2. Automated tests exist and pass.
3. Budgets in [20](20-system-spec.md) still hold on the phone, or the owner has been told.
4. It works by touch, and on desktop.
5. Both senses respond, unless it's a panel or setting.
6. Screen shapes are checked: portrait phone, landscape phone, desktop, ultrawide.
7. The docs still match. If the design changed, the doc changed.
8. **The [Operator's Guide](../docs/OPERATORS-GUIDE.md) is updated,** along with its coverage table, if a player can see, hear or do anything different ([25](25-operators-guide-guide.md)).
