# State Report (2026-12-12, Session 8: navigable space N1, the second row begins, Matter Forms designed)

A starting point for the next agent. The design pack, [BUILD-PLAN](BUILD-PLAN.md) (Sessions 9–13 are planned there) and [BUILD-LOG](BUILD-LOG.md) hold the detail.

## Where we are

- **v1.0 (Phases 0–4)** is built; what's left for it is the owner's: checkpoint verdicts (Packs 6, 7, 8), PEAT, phone budgets, deployment, sign-off.
- **Session 8 (`build/s8`, not merged into main, not pushed)**, owner's instruction: *proceed as if the open checkpoints were approved; they can be undone.* Session capped at ~2 hours by the owner; steps 1–2 done, the rest documented.
  - **QA/fixes branch merged** (SNAP blip, short crawls end quietly, recording allocation, N0 glints before Safe Light, Nebula/Horizon flash scenes).
  - **N1 of [26](26-navigable-space.md) built** (D58, decisions D63): `src/core/camera.ts` + `view.ts` (contracts), CAM channels, `Intent.setField`; the field (3 × 3, opens on first navigation, Edges → Wrap, seam-correct physics); the listener is the camera (`src/governor/camera-requests.ts`, fall-off in long sides, pitch folded E1–C8 outside Home); Map mode / MAP / M / HOME / desktop right-drag and wheel (`src/input/navigation.ts`, `src/ui/NavKeys.svelte`); the render host views every frame and draws glints before Safe Light (`src/render/camera-host.ts`, `glints.ts`); all 7 video chips pan and zoom (pixel chips on whole-number scales, `pixel-camera.ts`; Cathode/Copper/Horizon via `chip-camera.ts`); seam rings and the Bang at Home on every chip; Cartridge format 3 for an open field. Operator's Guide 23 (of 12).
  - **Second row started** (D61, **D62: every chip is a flagship**): scaffold (ids 7–13, two-row Bay with row II outlines NOT FABRICATED, Cartridge format 4 only when needed, crawler). **Video memory banks** (28 step 1) were built on branch `s8-banks`, merged, then **reverted on build/s8** after the full suite found two failures they cause (Cross-Bus reads an empty region when the chip isn't seated; a Mnemosyne + Mnemosyne stuck voice); they wait on that branch for Session 9. Guide 23 (of 13). The chip-by-chip checklist: [SECOND-ROW-CHECKLIST](SECOND-ROW-CHECKLIST.md). The flagship bar: [28](28-second-row.md) §"The flagship bar".
  - **[29 Matter Forms](29-matter-forms.md) written and approved** (D64): four forms per kind, Frost, material tags, FORM key; not built.
- **Tests (final `build/s8`, 3afd5e1):** unit 2,035 passed + 2 skipped on 2debcd4 with the 2 bank failures, which pass again after the revert (195/195 across the affected files); svelte-check 0 errors; tsc clean. **Not run this session (owner's time cap):** the browser suite (including the three new specs) and the crawl.

## Owner's standing instructions

- **Checkpoints are batched.** Build, then hand over "what to try" packs. Never mark one passed for the owner.
- **Git:** small commits on a session branch, merged into `main` when asked. Never push.
- **Priorities:** UX and aesthetics first. Smooth on low-spec, glorious on high-spec. **Use a team of parallel specialists**; the lead keeps contracts, decisions, integration and design, and stays free for the owner's questions.
- **Every chip is a flagship. No excuses** (D62).
- **Session length:** the owner may cap a session (Session 8: ~2 h, 3 h absolute max). Plan to the cap; document the rest.

## Checkpoints: all PENDING with the owner

- **[Pack 8](../docs/CHECKPOINTS-SESSION-8.md)** (new): N1-1 to N1-12 (first minute unchanged, Map mode feel, no accidents, same instrument at every zoom, off-screen sound and glints, the seam, HOME, pitch in the field, each chip, right-click trade, save/reload, phone performance), B2-1 (row II in the Bay), and the decisions made for the owner.
- [Pack 7](../docs/CHECKPOINTS-SESSION-7.md) (E3 energies and Session 7 requests; its N0 row is superseded by N1), [Pack 6](../docs/CHECKPOINTS-SESSION-6.md) (H1–H16, H15 cuts, H3 with PARK off).

## Waiting on the owner

1. Checkpoint verdicts (Packs 6–8).
2. **Right-click Contact Tick:** before N1 a plain right-click on empty space played one; now it doesn't. The fix is one line in `src/input/pointer.ts` (call `sink.contact` for a right press outside Map mode in `onDown`); a specialist was refused permission to edit that file, so it wasn't worked around. Owner: say if you want it.
3. PEAT, public HTTPS deployment, Play closed test, horizon brightness, the phone ladder (Session 7's list, unchanged).

## Open issues

0. **Frozen picture, sound still playing (owner, on a phone, 2026-12-12; not yet reproducible on demand):** twice the graphics froze while sound kept responding to touch: once after leaving the app and coming back, once after a Panic (the Panic didn't clear the picture). Points at the render path stopping or holding a stale frame (context loss on resume, the render clock after a background jump, a held Safe Light or Fake Crash frame). A read-only investigation ran (log, "Session 8: wrap-up"). **Most likely: the Sim stays suspended after returning** — `src/app/main.ts` sends the Sim's `resume` only when `engine.resume()` resolves (no `.catch`), and later touches restart audio without resuming the Sim; snapshots stop (frozen picture), Contact Ticks still play (Main → Audio), Panic is never processed. Present on `main` too. Next: WebGL context lost and never restored, or the worker's rAF not restarting. **First job in Session 9:** a Playwright repro (stub `resume` to reject, fake hide/show), the fix (resume the Sim independently of the audio promise; `statechange`-driven), a context-loss retry/2D fallback and a render watchdog, plus diagnostics on the SERVICE MENU (snapshot age, context state, Sim suspended). Ask the owner: while frozen, did the music keep going, or only the touch ticks?
1. **N1 gate not yet run in a browser:** `tests/e2e/video-crawl.spec.ts` "Safe Light holds with the camera moving" (Nebula, glyph2d; Nebula and Horizon are GPU-only, so this is their only Safe Light check with the camera), `tests/e2e/map-mode.spec.ts` and `tests/e2e/second-row.spec.ts` are written, never run. **Horizon's floor-shader changes (seam copies, `uCellHalf`, 16 slots) haven't been compiled in a browser.**
2. **Crawl** not run on `build/s8` (needed for the N1 gate and after the banks).
3. Horizon's Pulse floor-ripple seam copies aren't clipped to their cell (matters only for Pulses wider than 1.5 su).
4. **Banks:** a chip swap can show stray bytes for up to a frame (safe decoders, under the boot screen); during a Threshold crossing between two chips with the same home bank, Mnemosyne/Dust's Cross-Bus reads the other chip's tables (safe; a Governor change would fix it); X-Ray and the Hack Library show home addresses.
5. Short right-drags (8–12 px) no longer make a tiny String (the 12 px pan threshold).
6. One-finger zoom for One-Finger Mode: N2.
7. From earlier sessions: nothing checked on the owner's phone or a strong GPU; the "only a click" report unreproduced.

## Next steps (Session 9; full plan in [BUILD-PLAN](BUILD-PLAN.md))

0. **Frozen picture** (open issue 0): repro, fix, diagnostics. Then **the video memory banks** from `s8-banks`: fix the Cross-Bus (read the seated chip's bank, define what Nebula offers), re-check the Mnemosyne + Mnemosyne stuck voice, full suite, merge.
1. **N1 gate:** browser specs in parts (the three new ones above first, Horizon in a real browser), `npm run crawl` (full), fix anything found. The owner's Pack 8.
2. **The proving pair: Cantor and Marquee**, one specialist each, to the flagship bar, following the checklist; open each in `SECOND_ROW_BUILT` when done (before its H15; a cut removes it); H15 packs with renders/contact sheets.
3. Then Session 10: **Forms F1** + chip wave 1 (Sinew, Velvet; Tally, Filament). Sessions 11–13: Forms F2–F4 and waves 2–4 (Hall last). Estimate: 20–30 h of build time across Sessions 9–13, plus checkpoint time.
4. **Owner's machine:** the KDE indexer may still be suspended from Session 7 (`balooctl resume`).

## Gotchas

- **Use the team model:** contracts first (lead), then specialists in worktrees with owned folders; tell each to `git checkout -B <name> build/s8` (worktrees may branch from `main`). Expect merge contact in `design/BUILD-LOG.md` (always), `docs/OPERATORS-GUIDE.md` (the REV row: **renumber on merge**, two branches will pick the same number), `design/17`, `design/21`, `src/storage/cartridge.ts`.
- **Camera contracts:** everything is an identity while the field is closed (tested); `wrap()` leaves in-range values untouched; touches are in screen su (divide by zoom for view space); matter sizes and speeds never scale with zoom.
- **Test kits:** test-only helpers that import Safe Light or the limiter must be named `*.testkit.ts` (the safety-isolation test allows them only there, and checks nothing else imports them).
- **Video tables live in banks now:** read through `videoTableAt` (`src/memory/video-banks.ts`); controls and Cartridge `videoEdits` keep home addresses.
- **Second-row chips:** `SECOND_ROW_BUILT` in `src/data/dimensions/index.ts` is the one switch; follow [SECOND-ROW-CHECKLIST](SECOND-ROW-CHECKLIST.md).
- **This laptop:** 2 cores, ~7.8 GB, `/tmp` is RAM. At most 3–4 specialists at once, targeted tests only for them; full suites by the lead alone. Big outputs go under the project (git-ignored), never `/tmp`.
- From earlier sessions (still true): Vite 8 allows one dev and one preview process per project (browser tests use `tools/serve-dist.mjs`); `pkill -f <pattern>` kills your own shell; `git add -A` in the main checkout would add `.claude/worktrees/` (excluded in `.git/info/exclude`); Safe Light tests judge from frame 0; world and crawler tests pin PARK on where they test parking.
