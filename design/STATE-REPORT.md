# State Report (2026-12-09, Phase 3 finished, pending the owner's checkpoints)

A starting point for the next agent. The design pack, [BUILD-PLAN](BUILD-PLAN.md) and [BUILD-LOG](BUILD-LOG.md) hold the detail.

## Where we are

- **Phases 0–3 are built, and Phase 3's known bugs are closed.** The automated half of the Phase 3 gate passes. **The gate itself needs the owner** (a real second device; do second chips change how you play?).
- **Phase 4 hasn't started.**
- **Built chips:** sound Halcyon and Sparrow; video Nebula and Glyph (plus a Canvas 2D Glyph fallback).
- **Built Visitors:** the Saucer and the Surveyor. **Corruption:** stages 1–3.
- **Tests at merge:** `npm test` 750/750; `npm run test:e2e` 50 passed, 18 skipped by design (desktop and phone profiles); `npm run crawl` 46/46 (about 32 min alone; `-- --resume` continues, and a filtered run without it re-renders those rows). The full crawl predates the review fixes; 8 representative rows were re-run after them.
- **Not yet measured:** the owner's phone, and a strong GPU.

## Owner's standing instructions

- **Checkpoints are batched.** Build, then hand over "what to try" packs. Never mark one passed for the owner.
- **Git:** small commits on a session branch, merged into `main` when asked. Never push.
- **Priorities:** UX and aesthetics first. Smooth on low-spec, glorious on high-spec. Fast, but not sloppy.

## Checkpoints: all PENDING with the owner

| Checkpoints | Instructions |
|---|---|
| H1, H2, H3, H4, H5, H9, H10, H11 | [docs/CHECKPOINTS-SESSION-1.md](../docs/CHECKPOINTS-SESSION-1.md) |
| H12, H13, plus an H2 re-try after the latency fix | [docs/CHECKPOINTS-SESSION-2.md](../docs/CHECKPOINTS-SESSION-2.md) |
| H6, H7, H8, H13, H15, the Phase 3 gate | [docs/CHECKPOINTS-SESSION-3.md](../docs/CHECKPOINTS-SESSION-3.md) |

**H1, H4 and H9 gate everything.** If one fails, apply its fallback from [09](09-roadmap-and-experiments.md) before expanding.

## Waiting on the owner

1. **Phone access.** Test the fixed server ([docs/PHONE-TESTING.md](../docs/PHONE-TESTING.md)). Port 5223 is open permanently.
2. **Android test build.** Needs a public HTTPS deployment, `public/icon-512.png` and `public/.well-known/assetlinks.json` ([docs/ANDROID-TWA.md](../docs/ANDROID-TWA.md)). The isolation question stays open until then.
3. **Possible keyboard-only results (rule 11).** Shift for no-snap and wheel for size. Not a clear breach. Deferred until checkpoint feedback.
4. **Shake to Reseat and the autosave rollback UI.** Unbuilt, possibly not required by Phase 3.

## Open issues

1. **Versioning:** an unbuilt chip falls back silently, with no X-Ray note. Needed before any chip reaches revision 2.
2. **Worklet `postMessage` while recording** (rule 4, export only). Needs a shared ring and a browser test of export.
3. **Safe Light headroom:** a one-frame excursion past the area limit was seen about 1 run in 45 at the old margin. The margin is now 60%. The mechanism is inferred, not traced; if it recurs, the test's per-frame trace will show it. Run a dedicated analyser such as PEAT before public release, as 24 requires.
4. **Performance figures are stale:** "60 fps at quality levels 1–4" needs a quiet-machine re-check with a real scene. Fast step-down reacts to machine load, and climbing back takes 60 s or more.
5. **Smaller gaps:**
   - Chip edits on an unseated chip are lost on save.
   - Altered patch bytes affect every voice using that patch.
   - Surveyor markers can only be moved by dropping the Surveyor.
   - Chip panel body overflows 8 px in landscape, Time panel 2 px; a few small targets remain in the Hardware Bay sockets and Deck/Inspector internals.

## Operator's Guide

[docs/OPERATORS-GUIDE.md](../docs/OPERATORS-GUIDE.md) is written and fact-checked against the code, not yet walked on a device. It isn't linked from the app yet; that's the owner's call. Section 17 lists rough edges as in-voice tickets. Fixing one means updating its ticket. Rules: [25](25-operators-guide-guide.md).

## Next steps

1. **Owner's quick test, then the owner approves starting the next phase. Don't begin before that.** Checkpoint feedback steers it.
2. **Session 4 (Phase 4a):** Tin Whisker, Mnemosyne, Marrow, Psalm, Dust, one at a time with kits; Consoles and boot chimes; Daughterboard; Cross-Bus; unit migration across Threshold.
3. **Session 5 (Phase 4b):** Prism, Cathode, Copper, Horizon, Silt; the other seven Visitors and Attract Mode; Corruption 4–5 (Mutiny, Fake Crash); MIDI, gamepad, tilt; lore channels and the Service Manual; release checklist.

## Gotchas

- **Every change a player can see, hear or do updates [the Operator's Guide](../docs/OPERATORS-GUIDE.md)** in the same work ([25](25-operators-guide-guide.md)).
- Contracts live in `src/core/` and `src/memory/{map,decode,tables,working-memory}.ts`. Specialists don't edit them, or only additively with a report; the lead logs it.
- **Vite 8 allows one dev and one preview process per project.** Browser tests use `tools/serve-dist.mjs` for `dist/`.
- **On a loaded 4-core machine,** timing tests and SwiftShader screenshots are unreliable. Check `uptime`, and kill stray `tools/crawler/run.ts` processes. On a quiet machine the crowded-scene budget and fuzz tests pass.
- **`pkill -f <pattern>` kills your own shell** if the pattern appears in the command line. Find the PIDs with `pgrep` first.
- **Test across the real path.** The kit bug hid because each side's test passed alone. Use the real Governor → ring → host path for anything crossing threads.
- **`Surveyor.pinned` is its marker bitmask;** a Visitor pinned by the player is `VisitorBase.stays`, shown as `Flag.Immortal`.
- **Phone testing:** see [docs/PHONE-TESTING.md](../docs/PHONE-TESTING.md). The Android TWA is prepared in [docs/ANDROID-TWA.md](../docs/ANDROID-TWA.md).
