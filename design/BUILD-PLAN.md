# Build Plan: LSD-23 v1.0

**The working plan for building v1.0 across several sessions.** Agents starting a new session read this, then [BUILD-LOG.md](BUILD-LOG.md), then continue from the first unfinished session below. Keep it true: tick items off as they land, and record changes to the plan in the log.

## Owner instructions that shape this plan (2026-12-08)

- Build v1.0 to spec, breaking it over sessions with a documented plan. Use as big a team as needed.
- **UX, aesthetic and art are top priority.** Runs smoothly on a low-spec machine; *glorious* on a high-spec one.
- **Human checkpoints are batched.** Keep building; at each session end, hand the owner a build plus a short "what to try" list for every checkpoint that's due. They're logged as PENDING and never marked passed on the owner's behalf. Owner feedback steers the next session.
- **Git:** small commits on branch `build/v1`. No push, merge or publish without asking.

Because the owner asked for v1.0 directly, Phase 0's eight experiments are folded into **lab pages** that use the real modules (`experiments/<letter>-<name>/`), rather than throwaway code. The order of risk is kept: sound and latency first, then playability. If a batched checkpoint fails, its fallback from [09](09-roadmap-and-experiments.md) applies, and the next session starts there.

## Architecture in one paragraph

Four threads ([20](20-system-spec.md)). **Main:** pointer/keys → gesture recogniser → Intents; Svelte panels; Contact Ticks straight to audio. **Sim Worker:** `SimCore` steps the World at 60 Hz until `simTime ≥ audioTime + 30 ms`; World Events go through the Governor, which writes timestamped socket requests to the Note ring and Deferred Flash events to the renderer. **AudioWorklet:** the socket host runs the installed chip(s), master bus and limiter, and publishes the Chip Report. **Render Worker** (OffscreenCanvas, else main): the video chip interpolates the two latest snapshots at the *audible* time and finishes with Safe Light. All channels are lock-free (`src/core/channels.ts`), and fall back to postMessage without cross-origin isolation. Everything musical is bytes in Working Memory (`src/memory/`), read through safe decoders.

### Contracts (owned by the lead; change only with a log entry)

| File | What it fixes |
|---|---|
| `src/core/units.ts` | su, speed of light, ring spacing, pan, degree |
| `src/core/transport.ts` | Musical clock from the sample counter: beats, grid, swing, tempo on bar lines |
| `src/core/types.ts` | Kind, Role, Tier, Flag, Law, Macro, chip ids, limits, home hues |
| `src/core/protocol.ts` | Record layouts of every channel: Intents, socket requests, Contact Ticks, touch state, events, snapshot, Chip Report, clock |
| `src/core/channels.ts` | SPSC ring, triple buffer, shared block, with postMessage fallback |
| `src/core/sim-contract.ts` | Matter, WorldEvent, WorldAccess, RequestWriter, FlashWriter |
| `src/core/writers.ts` | Ring-backed RequestWriter / FlashWriter |
| `src/memory/map.ts`, `decode.ts`, `tables.ts`, `working-memory.ts` | 64 KB map, safe decoders, law/macro bytes, ROM → Clean Image → Working Memory, healing, poked bitmap |
| `src/audio/socket.ts` | The Sound Socket agreement (`SoundChip`) |

## Team model

Each session, the lead writes or adjusts the contracts, then runs parallel specialist agents, each owning a set of directories. Agents don't edit contracts, don't commit, and report the contract changes they need. The lead integrates (`src/app/`), runs the whole test suite, screenshots, commits, and updates this plan and the log.

| Role | Owns |
|---|---|
| **Audio** | `src/audio/`, `src/chips/sound/`, `src/safety/limiter*`, `src/memory/tick-machine*`, `experiments/A-chip/`, offline renderer |
| **World** | `src/world/` (physics, all matter, laws, parking, Crunch/Bang, Hold, Panic, reflow, SimCore and Sim Worker host) |
| **Governor** | `src/governor/`, `src/data/styles/`, `src/data/dimensions/` |
| **Input & Interface** | `src/input/`, `src/ui/`, `experiments/D-latency/` |
| **Video** | `src/render/`, `src/chips/video/`, `src/safety/safelight*` |
| **Lead** | `src/core/`, `src/memory/` (except tick machine), `src/app/`, `src/storage/`, tests/e2e, design docs |

## Sessions

### Session 1: Foundation, labs and the Vertical Slice (Phase 0 A/D + Phase 1)

- [x] Scaffold: Vite 8, Svelte 5, TS strict, Vitest, Playwright; COOP/COEP headers; local HTTPS (mkcert) for phone testing
- [x] Contracts (above), with tests
- [x] **Audio:** Tick Program machine; Halcyon with all 10 role recipes and patches as ROM bytes; unit pool and Pressure 1–4; master bus stages 1–8; limiter; Contact Tick; Wake Chord; worklet host; offline renderer; lab A (kit buttons, load readout, stress mode); render tests
- [x] **World:** all seven kinds, laws, parking and ring capture, collisions, fuse/split, cooling, Pulsar firing and anchor patterns, strikes with exact times, reflections, Crunch/Bang, Hold, Panic, population limits, reflow, SimCore, Sim Worker host
- [x] **Governor:** classify → exempt → density → quantize → pitch → Taboos/Keeper → send → flash; Leash curves; Tides; claims lifecycle; kick shove; all 23 Styles and Dimensions as data in Working Memory
- [x] **Input & Interface:** gesture recogniser (all of [22](22-input-and-physics-spec.md)); key map; haptics; first-touch ritual; breathing point; Operator Strip; corner glyphs; Macro Deck shell and Action Row; pixel font; lab D (latency)
- [x] **Video:** render host (worker + fallback); Nebula (fluid, glow, bloom, phosphor, Crunch); matter shapes; Beat Rings; Deferred Flash; adaptive quality levels 0–4; Safe Light on the GPU plus the JS reference analyser; Canvas 2D fallback
- [x] **Lead:** app wiring, startup and first touch, interruptions, session autosave (Cartridge format), browser tests, perf trace on this low-spec machine
- **Checkpoint pack for the owner:** H1 kit, H2 finger drum, H3 60-second test, H4 on-beat physics, H5 the look, H9 kill question, H10 slice, H11 phone speaker

**Session 1 result:** built, integrated and committed. 359 unit tests plus browser tests pass. The checkpoint pack is in `docs/CHECKPOINTS-SESSION-1.md`, and all checkpoints are **PENDING** with the owner.

### Session 2: The Playground (Phase 2)

**Start with:** the owner's checkpoint verdicts. Apply any fallback from [09](09-roadmap-and-experiments.md) first. Then the carry-overs from Session 1:
- Inspector ring UI
- Switch lab D to `createAudioEngine`
- A browser test of the postMessage fallback
- Chip blips on controls
- Keeper preemption at Drift
- The Bang's full-spectrum hit
- The Canvas 2D *Glyph* fallback (20 §3)
- Restoring laws and Dimension from a Cartridge
- Int16/chunked recording (memory budget)
- Shared Zone timbre offset


Laws panel, Leash Locked↔Feral and the full Macro Deck, Inspector, Time panel, all sound↔light mappings with kick shove on the fluid, levels and mutes, One-Finger Mode, Pressure 4 polish, haptics tuning, colour-independent shapes verified, desktop keys and hover preview, PWA install with offline cache, Interference, rim memory, Beat Steering (if H4 approves). **Checkpoints:** H12, H13 (and any re-runs of S1 failures).

**Session 2 result:** Phase 2 built and committed on `build/s2`. 459 unit tests and 6 browser tests pass; the 23-Style crawl is clean on Halcyon. The checkpoint pack is in `docs/CHECKPOINTS-SESSION-2.md` (H12, H13, and an H2 re-try after the latency fix).

### Session 3: The Groovebox (Phase 3)

**Carry-overs:**
- World: drop strikes that go stale after a Hold release.
- Flight Plan one-bar crossfade.
- Slow Epoch filter drift (needs a bus filter op).
- Crawler: Corruption reruns and spectrogram contact sheets.
- Cut the fixed per-pass GPU overhead on weak GPUs.
- Verify level 0 on a strong GPU.
- An Inspector key binding.


Ghosts and Always-On Capture; Tides and Epochs; full Chip panel with Hack Library and Stress; Dimensions and Threshold; Dice; Flight Plan; Cartridges (save/load/share links/versioning/validation); audio export; Hardware Bay with **Sparrow** and **Glyph**; Combo Crawler; Saucer and Surveyor; Corruption stages 1–3 and Strangeness; X-Ray with the 24th pip and boundary readout; Déjà vu; Workbench layout; Trusted Web Activity test build. **Checkpoints:** H6, H7, H8, H13, H15.

**Session 3 result:** Phase 3 built and merged, with its known bugs closed on `build/s3-finish` (2026-12-09): 750 unit tests, 50 browser tests on desktop and phone profiles, and 46/46 crawl combinations pass. The checkpoint pack is in `docs/CHECKPOINTS-SESSION-3.md`. The Android test build is prepared but not built; it needs a public deployment. Checkpoints and the gate's human half are **PENDING** with the owner.

### Session 4: Sound chips and the Bay (Phase 4a)

Tin Whisker, Mnemosyne, Marrow, Psalm, Dust, one at a time with their kits; Consoles and boot chimes; Daughterboard; Cross-Bus; live unit migration across Threshold. **Checkpoint:** H15 per chip (cut any that don't earn their place, with owner approval).

### Session 5: The Dimension opens up (Phase 4b) and release

Prism, Cathode, Copper, Horizon, Silt; the full Visitor cast and Attract Mode; Corruption stages 4–5 (Mutiny, Fake Crash); MIDI, gamepad, tilt; lore channels, Socket 24, Service Manual with Appendix Z; performance tuning across devices; chip datasheets with an explorer (low priority, late: D54); release checklist; Play Store preparation. **Checkpoints:** H14, H15, H16.

**Session 5 result (2026-12-10):** Phase 4b built and merged into `main` at the owner's request, run as parallel specialist agents on `build/s5`. Every chip, Visitor, Corruption stage and Cross-Bus pairing now exists, plus the datasheets, the Service Manual and the lore channels. The crawl found and fixed real bugs: Visitors outliving a Panic, endless releases in damaged code, Keeper kicks lost to damage, a stuck loudness rider, and Safe Light letting flashes through. Unit and browser suites pass; crawl 161/161. The checkpoint pack is in `docs/CHECKPOINTS-SESSION-5.md`. **Remaining for v1.0:** the release checklist (PEAT, budgets on the owner's phone, accessibility, licences, the guide against the release build), phone performance tuning, Play Store preparation (needs a public deployment), and the owner's H14, H15 and H16.

### Session 6: Release readiness (release checklist)

Run as five parallel specialists on worktrees, integrated on `build/s6` (2026-12-10).
- [x] **QA:** audit every row of [24](24-test-plan.md) against a test (`docs/TEST-PLAN-AUDIT.md`); fill the gaps, safety tests first
- [x] **Video performance:** cut Copper's and Horizon's frame cost; refresh perf figures; measure Horizon brightness (no look change); PEAT capture kit (`tools/peat/`, `docs/PEAT-RUN.md`)
- [x] **Interface & accessibility:** audit 06/07 commitments (`docs/ACCESSIBILITY-AUDIT.md`); press-and-hold keys vs swipe; datasheet Escape; Bay row on narrow phones
- [x] **Systems:** Hive centre without a Pulsar; transferable buffers for fallback recording; findings on shared patch bytes and Surveyor markers
- [x] **Release docs:** licence review (`docs/LICENCES.md`); H14/H16 pack and pending-checkpoint index (`docs/CHECKPOINTS-SESSION-6.md`); Operator's Guide against the code; Play Store and privacy drafts (prepare only)
- [x] **Lead:** integrate, full unit/browser suites, full crawl, log, state report
- [x] **N0 lab** (D58, [26](26-navigable-space.md)): `experiments/N-camera/`, after the Session 6 merge; owner checkpoint on the feel
- [x] **Owner-directed additions:** Surveyor drag, SIZE/SNAP, Shake (Reseat or Panic), ROLLBACK, guide in the app, desktop resolution floor, Space focus, the Bang, annihilation, PARK law off by default (D59)

**Session 6 result (2026-12-10):** agent-side release checklist done; see the state report. Unit 1,681 passed, browser 108 passed (62 skipped by design), crawl 161/161 (standard with Corruption stages 1–5, after a verdict fix: a living Visitor that arrives after the Panic's quiet window is not a leak); PARK off 106/107 before the run was killed by memory pressure (the one fail, 19 Glitch/IDM halcyon "leak", is the pre-fix verdict), rest to finish with `--park off --resume`. Checkpoints PENDING.

- **Owner-only:** checkpoint verdicts, PEAT run, phone budgets, public deployment, Play Store, sign-off

### Session 7: Energies merge and release (planned)

**Start with:** [STATE-REPORT](STATE-REPORT.md) "Next steps" and [HANDOFF-ENERGIES](HANDOFF-ENERGIES.md).
- [x] Merge Stream energies (D60) from `worktree-agent-a3011fdc77cd1fac7`; apply the guide and 21/22/23 edits; full suites, crawl, video crawl
- [x] Finish the PARK-off crawl (now folded into every crawl: 161/161 with PARK on + off)
- [x] Annihilation shock ring on every video chip; Dust's Bang level
- [x] Owner requests: Pause, Full screen, install row, corner glyphs, speed of light 20–330; crawler `--jobs`/`--quick`; spec 28 (D61)
- [ ] Merge the QA/fixes branch `worktree-agent-a8a713099c81ef911`; regenerate PEAT clips
- [ ] Tune from the owner's feel reports (Bang, impacts, Shake, throws, energies E3)
- [ ] Release checklist (09): PEAT, phone budgets, deployment, Play Store, owner sign-off
- **Then v1.1:** N1 of [26](26-navigable-space.md) (D58) if the N0 checkpoint passes; N2 rotation and Follow; N3 minimap
- **Then v1.2:** the second row of chips ([28](28-second-row.md), D61): video memory banks first, then the proving pair (Cantor and Marquee), then one chip at a time to its H15

### Session 8: Navigable space N1, the second row begins (2026-12-12, `build/s8`)

**Owner:** proceed as if the open checkpoints were approved (they're still PENDING); N1 now; then the second row with **every chip a flagship** (D62); Matter Forms designed and approved (D64). Session capped at about 2–3 hours: steps 1–2 tonight, the rest documented.
- [x] Merge the QA/fixes branch (`worktree-agent-a8a713099c81ef911`)
- [x] **N1** of [26](26-navigable-space.md): contracts (`src/core/camera.ts`, `view.ts`, CAM channels, `setField`), field and Wrap, the listener is the camera, Map mode / HOME / desktop pan and zoom, host view transform and glints, all 7 video chips, Cartridge format 3, Operator's Guide 23 (of 12), decisions D63
- [x] Second row **scaffold**: ids 7–13, two-row Bay (row II outlines), Cartridge format 4, crawler, `design/SECOND-ROW-CHECKLIST.md`
- [x] [29 Matter Forms](29-matter-forms.md) written and approved (D64)
- [x] N1 finishing: seam rings on every chip, the Bang at Home
- [ ] **Video memory banks** (28 step 1): built on `s8-banks`, reverted on build/s8 (two failures: Cross-Bus with an unseated chip, a Mnemosyne stuck voice)
- [x] Full unit suite (2,035 passed; the 2 bank failures gone after the revert)
- [ ] Browser suite and crawl (not run: owner's time cap)
- [ ] **Frozen picture on the owner's phone**: investigated (likely the Sim staying suspended after a return), not fixed
- **Checkpoint pack:** [docs/CHECKPOINTS-SESSION-8.md](../docs/CHECKPOINTS-SESSION-8.md)

### Session 9: Finish N1's gate, video memory banks, the proving pair

**Start with:** [STATE-REPORT](STATE-REPORT.md) "Next steps" and any Pack 6–8 verdicts.
- [ ] **Frozen picture** first: repro, fix, diagnostics
- [ ] Video memory banks from `s8-banks`: fix the Cross-Bus and the stuck voice, full suite, merge
- [ ] **N1 gate:** browser suite incl. `video-crawl.spec.ts` "Safe Light holds with the camera moving" (Nebula, glyph2d) and `map-mode.spec.ts`; crawl clean; owner's N1 checkpoint
- [ ] **Cantor** (sound) and **Marquee** (video), one specialist each, to the flagship bar (28 §"The flagship bar"), following `design/SECOND-ROW-CHECKLIST.md`; opened in `SECOND_ROW_BUILT` when done; H15 packs for the owner
- **Size:** one session (Cantor and Marquee about 2–4 h each in parallel, plus integration)

### Session 10: Forms framework and the first chip wave

- [ ] **F1** of [29](29-matter-forms.md): form code in matter, recipe tables, material tags, FORM key and ring, Inspector FORM, V / Shift+V, Cartridges, snapshot, shape grammar defaults on every video chip, Dice scope. Defaults bit-identical
- [ ] **Wave 1** (one specialist per chip): Sinew, Velvet; Tally, Filament
- **Size:** about 2–3 h for F1 alongside 3–4 h for the wave

### Sessions 11–13: Forms F2–F4 and chip waves 2–4

- [ ] **F2** Mass and String forms; **F3** Pulsar and Pulse forms (Lighthouse included); **F4** Spark, Void and Frost — each with its owner checkpoint
- [ ] **Wave 2:** Spool, Moth; Press, Ridge. **Wave 3:** Sieve, Bramble; Strata. **Wave 4:** Hall (last: Safe Light), then Consoles, Cross-Bus, datasheets for pairs that pass H15 (28 build order 4)
- [ ] **F5** rides along: each chip's specialist adds per-chip form overrides and drawings; a handful of Styles get default forms
- **Size:** waves about 3–4 h each; F2–F4 about 2–3 h each, overlapping. In all about 20–30 h of build time across Sessions 9–13, plus owner checkpoint time

### Later

- **N2** rotation and Follow; one-finger zoom (One-Finger Mode). **N3** minimap. Release checklist items still with the owner (PEAT, phone budgets, deployment, Play Store, sign-off).

## Quality bar (every session)

- **The 12 rules** in the Agent Guide are never broken.
- **Low-spec first:** this dev machine (4 cores, 7 GB) is the stand-in for a weak device. Adaptive quality must keep it at 60 fps; a strong GPU gets level 0 with the full fluid and bloom.
- **Art direction:** the void is pure black at rest; light is additive and caused; nothing animates without a physical cause; text is rare and pixel-set.
- **Definition of Done** from [24](24-test-plan.md) applies to every feature, including updating the Operator's Guide ([25](25-operators-guide-guide.md)).
- **Each session** ends with the guide's document control block, changelog and coverage table matching the build.
