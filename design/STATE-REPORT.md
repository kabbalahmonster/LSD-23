# State Report (2026-12-08, end of Session 3)

A starting point for the next agent. The design pack, [BUILD-PLAN](BUILD-PLAN.md) and [BUILD-LOG](BUILD-LOG.md) hold the detail.

## Where we are

- **Phases 0–3 are built** and merged into `main`: the labs, the Vertical Slice, the Playground and the Groovebox. **Phase 4 hasn't started.**
- **Built chips:** sound Halcyon and Sparrow; video Nebula and Glyph (plus a Canvas 2D Glyph fallback).
- **Built Visitors:** the Saucer and the Surveyor. **Corruption:** stages 1–3.
- **Tests:** about 630 unit tests (`npm test`) and browser tests (`npm run test:e2e`).
- **Crawler:** `npm run crawl` runs the Combo Crawler over every Style × built sound chip.
- **Budgets on the dev machine (4 cores, Intel HD 4400):**
  - bundle ~200 KB gzipped (budget 1 MB);
  - audio stress at 18× real time on Halcyon and 2.8× on Sparrow (budget 2×);
  - 60 fps at quality levels 1–4.
- **Not yet measured:** the owner's phone, and a strong GPU.

## Owner's standing instructions

- **Checkpoints are batched.** Build, then hand over "what to try" packs. Never mark one passed for the owner.
- **Git:** small commits on a session branch (`build/sN`), merged into `main` at the end of each session when asked. Never push.
- **Priorities:** UX and aesthetics first. Smooth on low-spec, glorious on high-spec. Fast, but not sloppy.

## Checkpoints: all PENDING with the owner

| Checkpoints | Instructions |
|---|---|
| H1, H2, H3, H4, H5, H9, H10, H11 | [docs/CHECKPOINTS-SESSION-1.md](../docs/CHECKPOINTS-SESSION-1.md) |
| H12, H13, plus an H2 re-try after the latency fix | [docs/CHECKPOINTS-SESSION-2.md](../docs/CHECKPOINTS-SESSION-2.md) |
| H6 Glitch, H7 Visitor, H8 Second chip, H15 each chip | Due now: no pack written yet (see below) |

**H1, H4 and H9 gate everything.** If one fails, apply its fallback from [09](09-roadmap-and-experiments.md) before expanding.

## Open issues (fix first in Session 4)

0. **Top priority: main-thread starvation after the first touch in headless tests.**
   - On the production build under SwiftShader with a loaded machine, page frames average about 1.9 s once the world starts, and `tests/e2e/app.spec.ts` times out in `mouse.move`.
   - The page's JS is mostly idle; the time is native "(program)", which points at the render worker's software GL.
   - A comparison against Session 2's build was invalid: its renderer didn't start in that run.
   - The fallback and offline browser tests pass.
   - **Check on a real GPU first** (the owner's Chrome, or a headed run). If it reproduces, bisect Session 3's render changes: Déjà vu second instance, compose pass, Glyph.
1. **Glitch/IDM loses kicks** in the crawler on both chips.
2. **Quiet-machine re-run needed:** the crowded-scene step budget (2 ms) and the World fuzz test's 5 s timeout. Under load, `main` and `build/s3` read the same 3–5 ms.
3. **The full crawl hasn't completed,** and its spectrogram contact sheets aren't generated.
4. **Corruption doesn't drive `HDR.videoGlitch` yet.**
5. **The Session 3 checkpoint pack** (H6, H7, H8, H15) still needs writing. The H6 WAVs are in `tools/crawler/out/corruption/`.
6. **Smaller gaps** are listed per specialist in the Session 3 entries of the build log. Examples: the Surveyor's markers aren't drawn; swaps cut the old chip's tails; the old chip may read the new chip's tables for up to a bar.

## Next steps

1. **Owner checkpoint feedback first.**
2. **Session 4 (Phase 4a):** Tin Whisker, Mnemosyne, Marrow, Psalm, Dust, one at a time with kits; Consoles and boot chimes; Daughterboard; Cross-Bus; unit migration across Threshold.
3. **Session 5 (Phase 4b):** Prism, Cathode, Copper, Horizon, Silt; the other seven Visitors and Attract Mode; Corruption 4–5 (Mutiny, Fake Crash); MIDI, gamepad, tilt; lore channels and the Service Manual; release checklist.

## Gotchas

- Contracts live in `src/core/` and `src/memory/{map,decode,tables,working-memory}.ts`. Specialists don't edit them; the lead does, and logs it.
- **Vite 8 allows one dev and one preview process per project.** Browser tests use `tools/serve-dist.mjs` for `dist/`.
- **On a loaded 4-core machine,** timing tests and SwiftShader screenshots are unreliable. Check `uptime`, and kill stray `tools/crawler/run.ts` processes.
- **`pkill -f <pattern>` kills your own shell** if the pattern appears in the command line. Find the PIDs with `pgrep` first.
- **Phone testing:** see [docs/PHONE-TESTING.md](../docs/PHONE-TESTING.md). The Android TWA is prepared in [docs/ANDROID-TWA.md](../docs/ANDROID-TWA.md).
