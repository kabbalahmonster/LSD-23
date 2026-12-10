# State Report (2026-12-10, Phase 4b built, pending the owner's checkpoints)

A starting point for the next agent. The design pack, [BUILD-PLAN](BUILD-PLAN.md) and [BUILD-LOG](BUILD-LOG.md) hold the detail.

## Where we are

- **Phases 0–4 are built.** Every chip, Visitor, Corruption stage and Cross-Bus pairing in the design exists. What's left for v1.0 is the release checklist, phone tuning and the owner's verdicts.
- **Chips:** sound Halcyon, Sparrow, Tin Whisker, Mnemosyne, Marrow, Psalm, Dust (21 kits); video Nebula, Prism, Cathode, Glyph (+ Canvas 2D), Copper, Horizon, Silt. All in stock (`session5Chips`).
- **Session 5 added:** the five video chips; the Swarm, Mimic, Gardener, Hive, Oracle, Parasite and Fnord, and Attract Mode; Corruption 4 (Mutiny) and 5 (Fake Crash); MIDI, gamepad, tilt; lore channels, Socket 24, the Service Manual with Appendix Z; chip datasheets (D54); Cathode's adjustments (D55, D57); Silt as the calm option (D56); the Tin Whisker + Copper Cross-Bus; Swap and drag between sockets; panel scrolling over sliders; the returning-visit heartbeat.
- **Session 5 fixed:** a silent Keeper kick on four chips; Visitors outliving a Panic; released voices looping forever in damaged code; the Keeper's kick under a damaged decay byte; Mutiny's POKE reaching the Keeper below Drift; the loudness rider stuck low after a burst; **Safe Light letting flashes through** (89/113 GPU strobe runs → 0); recording posting from the audio thread.
- **Tests at merge:** unit 1,497 + 2 skipped on the full run, then 629 on every area changed after it, all passing (timing tests can trip under load and pass alone); browser 72 passed and 34 skipped by design on the full run, then 38 on the changed areas; **crawl 161/161**. Main script 259 KB gzipped (budget 1 MB); datasheets load lazily (11 KB).
- **Not yet measured:** the owner's phone (frame rate per video chip, especially Copper and Horizon; start-up with every chip built twice), a strong GPU, and an independent flash analyser.

## Owner's standing instructions

- **Checkpoints are batched.** Build, then hand over "what to try" packs. Never mark one passed for the owner.
- **Git:** small commits on a session branch, merged into `main` when asked. Never push.
- **Priorities:** UX and aesthetics first. Smooth on low-spec, glorious on high-spec. Fast, with parallel agents.
- **Rule 1 is upheld** (D57): no mode may hide the world.

## Checkpoints: all PENDING with the owner

| Checkpoints | Instructions |
|---|---|
| H1, H2, H3, H4, H5, H9, H10, H11 | [docs/CHECKPOINTS-SESSION-1.md](../docs/CHECKPOINTS-SESSION-1.md) |
| H12, H13, plus an H2 re-try after the latency fix | [docs/CHECKPOINTS-SESSION-2.md](../docs/CHECKPOINTS-SESSION-2.md) |
| H6, H7, H8, H13, H15, the Phase 3 gate | [docs/CHECKPOINTS-SESSION-3.md](../docs/CHECKPOINTS-SESSION-3.md) |
| H15 for each sound chip, the Bay, phone performance | [docs/CHECKPOINTS-SESSION-4.md](../docs/CHECKPOINTS-SESSION-4.md) |
| H15 for each video chip, Visitors, Attract Mode, Corruption 4–5, controllers, the Session 5 additions | [docs/CHECKPOINTS-SESSION-5.md](../docs/CHECKPOINTS-SESSION-5.md) |
| H14 (each Style), H16 (pass the phone) | Phase 4 gate; not yet packed |

The owner reports it is "looking/sounding really good so far" (2026-12-10). That is not a checkpoint verdict.

## Waiting on the owner

1. **Checkpoint verdicts**, especially H15 cuts: any cut chip changes the datasheets, Consoles and the guide.
2. **Public HTTPS deployment** for the Android test build and Play Store closed testing: steps in [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md), then [docs/ANDROID-TWA.md](../docs/ANDROID-TWA.md). Publishing is the owner's call.
3. ~~Keyboard-only results~~ resolved in Session 6: Inspector SNAP and SIZE.
4. **Shake to Reseat and the autosave rollback UI.** Unbuilt, possibly not required.

## Open issues

1. **PEAT (or equal) on worst-case scenes** before release (24). The output guard passes the JS reference analyser everywhere; that isn't independent.
2. **Performance figures are stale** and SwiftShader-only. Copper (up to ~10 ms CPU a frame under load) and Horizon are the phone risks.
3. **Horizon reads bright** (Session 6: 75.6% lit, mean 0.21 vs Nebula 42.3%, 0.13; knob `HORIZON_AMBIENT` in `horizon/scene.ts`, 0.6 → 66%; look unchanged, owner's call) in the video crawl (~50–70% of pixels lit in a busy scene vs ~38% for Nebula). Unjudged.
4. **The "only a click" report** couldn't be reproduced; the fix assumes a Pulsar-less autosave. If it recurs with a Pulsar on screen, get the device and URL.
5. **Smaller gaps:**
   - Altered patch bytes affect every voice using that patch.
   - A Hive with no Pulsar has no centre in the snapshot, so no chip can draw its cells then.
   - The datasheet: with focus outside it, Escape closes the panel instead; four buttons in the Bay row may need wrapping on narrow phones.
   - Press-and-hold keys (Stress, Big Crunch) still fire when a swipe starts on them.
   - Fallback recording still structured-clones about every 85 ms (not isolated only).

## Operator's Guide

[docs/OPERATORS-GUIDE.md](../docs/OPERATORS-GUIDE.md) is at REV 23 (of 5), fact-checked against the code twice this session; not yet walked on a device. The coverage table in [25](25-operators-guide-guide.md) has rows for everything Session 5 added. It isn't linked from the app yet; that's the owner's call.

## Next steps

1. **Owner:** checkpoint pack 5, then H15 keep/tune/cut per chip.
2. **Release checklist** ([09](09-roadmap-and-experiments.md)): full test plan, budgets on the baseline device, PEAT, accessibility check, licence review, the guide against the release build, owner sign-off.
3. **Phone performance tuning** once the owner's frame rates are in.
4. **Play Store preparation** after a public deployment.

## Gotchas

- **Every change a player can see, hear or do updates [the Operator's Guide](../docs/OPERATORS-GUIDE.md)** in the same work ([25](25-operators-guide-guide.md)).
- **Parallel agents:** give each one owned folders; expect merge contact in `docs/OPERATORS-GUIDE.md` (the REV changelog row), `design/25`, `src/chips/video/registry.ts` and `ChipPanel.svelte`. Keep both sides. Video memory: Glyph $7000, Prism $7800, Cathode $8800, Copper $9000, Horizon $B000, Silt $B800 (`src/app/video-rom-ranges.test.ts` guards overlaps). Cross-Bus rings in scratch: $FD00 wire, $FE00 text.
- **The crawler takes chip availability from `BUILT_CHIPS`.** Before a fresh crawl, move `tools/crawler/out/rows` aside, or `--resume` skips stale rows.
- **Vite 8 allows one dev and one preview process per project.** Browser tests use `tools/serve-dist.mjs` for `dist/`. The owner's dev server (5223) can serve a stale module after a file swap; restart it with `--force`.
- **On a loaded 4-core machine,** timing tests and SwiftShader screenshots are unreliable. Re-run failed files alone (`--no-file-parallelism`) before believing them.
- **`pkill -f <pattern>` kills your own shell** if the pattern appears in the command line. Find the PIDs with `pgrep` first.
- **`git add -A` in the main checkout** would add `.claude/worktrees/`; it's excluded in `.git/info/exclude`.
- **Test across the real path.** Use the real Governor → ring → host path for anything crossing threads.
- **Safe Light tests judge from frame 0.** Never slice off the first second.
