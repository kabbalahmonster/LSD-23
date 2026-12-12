# State Report (2026-12-11, Session 7: energies merged, owner's requests, faster crawler, spec 28)

A starting point for the next agent. The design pack, [BUILD-PLAN](BUILD-PLAN.md) and [BUILD-LOG](BUILD-LOG.md) hold the detail.

## Where we are

- **Phases 0–4 are built, and Session 6 did the agent-side release checklist.** What's left for v1.0 is the owner's: checkpoint verdicts, PEAT, phone budgets, deployment, sign-off.
- **Session 6 added (owner-directed):** real physics by default (D59: PARK law off by default, mutual gravity, annihilation, throws at finger speed, the Bang as a blast with a Crunch buzz); Shake (Reseat or Panic); ROLLBACK; the Operator's Guide in the SERVICE MENU, offline; draggable Surveyor markers; Inspector SIZE and SNAP (rule 11); a VIDEO readout; the N0 navigable-space lab (D58, v1.1).
- **Session 6 fixed:** the soft, zoomed desktop picture (resolution floor 0.75 canvas px per CSS px); Space stolen by mouse-focused buttons; reduced motion before the first touch ignored; Stress and Big Crunch firing on a swipe; datasheet Escape; the narrow Bay row; the Hive with no Pulsar; fallback recording clones; Safe Light called from chip code in the 2D path (rule 10); Shake never re-arming on fast shakes.
- **Audits and paperwork:** `docs/TEST-PLAN-AUDIT.md` (42/56 rows covered, from 30), `docs/ACCESSIBILITY-AUDIT.md` (axe scan added, owner approved MPL-2.0), `docs/LICENCES.md`, `docs/PEAT-RUN.md` (32 worst-case clips, 0 over on our analyser), `docs/PLAY-STORE.md`, `docs/PRIVACY.md`, `docs/CHECKPOINTS-SESSION-6.md`, `docs/CHECKPOINT-N0.md`.
- **Tests at merge:** unit 1,681 passed + 2 skipped (full run); svelte-check 0 errors; browser 108 passed, 62 skipped by design (full run, 18.8 min); crawl 161/161 (standard with Corruption stages 1–5, after a verdict fix: a living Visitor that arrives after the Panic's quiet window is not a leak); PARK off 106/107 before the run was killed by memory pressure (the one fail, 19 Glitch/IDM halcyon "leak", is the pre-fix verdict), rest to finish with `--park off --resume`.
- **Session 7 (build/s7):** energies merged; unit suite fixed (2 failures); browser specs all pass (run in parts); crawl 161/161 with PARK on + off and Corruption 1–5 (28 min, 2 jobs).

## Owner's standing instructions

- **Checkpoints are batched.** Build, then hand over "what to try" packs. Never mark one passed for the owner.
- **Git:** small commits on a session branch, merged into `main` when asked. Never push.
- **Priorities:** UX and aesthetics first. Smooth on low-spec, glorious on high-spec. Fast, with parallel agents.
- **Rule 1 is upheld** (D57): no mode may hide the world.
- **Owner decisions this session:** D58 (navigable space, v1.1), D59 (real physics by default), faint text stays (High contrast covers it), MPL-2.0 approved (lightningcss, axe-core), store name "Liminal Sonic Dimension - 23", source maps ship, shake assignable, doc 21 matches the shared Saucer alteration.

## Checkpoints: all PENDING with the owner

One index of every open checkpoint is in [docs/CHECKPOINTS-SESSION-6.md](../docs/CHECKPOINTS-SESSION-6.md) (H1–H16, the Phase 4 gate). New since that pack:
- **H3 re-run** (60-second test): PARK now defaults to off, which changes the first minute.
- **Feel:** the Bang, collisions and annihilation, throws and walls (all numbers in `src/world/tuning.ts`); Shake thresholds (note shows `Shake N of 13`); Stress and Big Crunch's 100 ms commit; Surveyor marker size on a phone; the 7-item Inspector ring on narrow phones.
- **Desktop picture** after the resolution floor (VIDEO line in the SERVICE MENU).
- **N0 lab** ([docs/CHECKPOINT-N0.md](../docs/CHECKPOINT-N0.md)): decides N1 for v1.1.

## Waiting on the owner

1. **Checkpoint verdicts**, especially H15 cuts and H3 with PARK off.
2. **PEAT or Harding FPA** on the clips (`docs/PEAT-RUN.md`; clips must be regenerated with `node tools/peat/record.mjs`, the scratchpad copy is temporary).
3. **Public HTTPS deployment**, then Play Store ([docs/PLAY-STORE.md](../docs/PLAY-STORE.md)): developer account, 14-day closed test with 12+ testers, privacy policy details.
4. **Horizon brightness:** keep, or lower `HORIZON_AMBIENT` (e.g. 0.6).
5. **Ladder on phones:** keep 50% at quality 3 (20 §5), or 0.75 until level 4.

## Open issues

1. **Nothing has been checked on the owner's phone or a strong GPU** this session. Phone-side quality fixes (pacer backlog, probe frames, missed-frame threshold) are code-reasoned only.
2. ~~Annihilation shock ring~~ (closed, Session 7).
3. ~~Dust's Bang~~ (closed, Session 7: louder than a downbeat by 2+ LU).
4. **The crawl's reference performance pins PARK on**; since Session 7 every combination also plays it with PARK off (the shipped default) and gets the same standard checks, in the same crawl.
5. ~~**`--bars 8` crawls fail "leak"** at short lengths.~~ Closed in Session 7: a short crawl now plays its bars, then the Panic and the 23-bar run's 3 quiet bars (`quietEnd`); `--bars 8 --quick` passes 46/46 on Halcyon and Dust.
6. **The "only a click" report** couldn't be reproduced (Session 5).
7. ~~**Smaller gaps:** fallback recording still allocates a small view per returned block; the SNAP toggle blip ignores its state; the N0 lab's glints are drawn after Safe Light (lab only).~~ All three closed in Session 7 (BUILD-LOG, "small fixes and test gaps").

## Operator's Guide

[docs/OPERATORS-GUIDE.md](../docs/OPERATORS-GUIDE.md) is at REV 23 (of 6), checked against the code and updated with every Session 6 change; linked from the SERVICE MENU and precached. Not yet walked on a device.

## Next steps

**Session 7 (2026-12-11, `build/s7`, not merged into main, not pushed) did:** Stream energies merged (E1, E2) and verified (unit, browser, crawl 161/161 with PARK on + off); Pause, Full screen, always-present INSTALL THIS UNIT, brighter corner glyphs; SPEED OF LIGHT 20–330 BPM; annihilation shock ring on every video chip and Dust's Bang (open issues 2 and 3 closed); crawler `--jobs`, PARK-off fold, `--quick`; spec [28](28-second-row.md) and D61 (second row, v1.2); Play closed-testing details in `docs/PLAY-STORE.md`; checkpoint pack `docs/CHECKPOINTS-SESSION-7.md`.

0. **Merge the QA/fixes branch** `worktree-agent-a8a713099c81ef911` (SNAP blip, `--bars 8` leak, fallback recording allocation, N0 glints under Safe Light, video crawl 16:10 shape, Nebula/Horizon browser Bang and Fake Crash scenes, doc 24 wording). Stopped at session end with 4 commits (SNAP blip, recording allocation, N0 glints, short crawls) and **uncommitted** work in `.claude/worktrees/agent-a8a713099c81ef911` on the video crawl's 16:10 shape, the Nebula/Horizon scenes and doc 24 (`fake-scene.ts`, `render-s3.test.ts`, `video-crawl.spec.ts`, `experiments/E-look/main.ts`, 24, the audit): review, finish, test, commit there, then merge. Note: Session 7's worktree agents branched from `main`, not `build/s7`, so expect conflicts with energies code (keep both sides; resolved this way for the shock ring).
1. **Regenerate the PEAT clips** (`node tools/peat/record.mjs`, now 6 scenes incl. lightning and annihilate) into `tools/peat/out/` (on disk; **never /tmp, which is RAM here**), and point `docs/PEAT-RUN.md` at them.
2. **Full suites once more** after the merge: unit (`npx vitest run --maxWorkers=2`), browser (run specs in parts on this machine), `npm run crawl`.
3. **Owner:** Pack 7 (E3, N0, Session 7 requests), then Pack 6's open checkpoints, H15 cuts, PEAT, phone budgets, deployment, Play closed test (start the account and 12+ testers early: 14 days), sign-off.
4. **Tune** from the owner's feel reports.
5. **v1.1:** N1–N3 of [26](26-navigable-space.md) if N0 passes. **v1.2:** the second row ([28](28-second-row.md)).
6. **Owner's machine:** the KDE file indexer was suspended for test runs; `balooctl resume` restores it.

## Gotchas

- **Every change a player can see, hear or do updates [the Operator's Guide](../docs/OPERATORS-GUIDE.md)** in the same work ([25](25-operators-guide-guide.md)).
- **Parallel agents:** give each one owned folders; expect merge contact in `docs/OPERATORS-GUIDE.md` (the REV changelog row), `design/25`, `src/chips/video/registry.ts` and `ChipPanel.svelte`. Keep both sides. Video memory: Glyph $7000, Prism $7800, Cathode $8800, Copper $9000, Horizon $B000, Silt $B800 (`src/app/video-rom-ranges.test.ts` guards overlaps). Cross-Bus rings in scratch: $FD00 wire, $FE00 text.
- **The crawler takes chip availability from `BUILT_CHIPS`.** Before a fresh crawl, move `tools/crawler/out/rows` aside, or `--resume` skips stale rows.
- **Crawl speed (Session 7):** `npm run crawl` runs in parallel by default (jobs from cores and free memory; `--jobs N` overrides) and folds the PARK-off standard run into each combination. `npm run crawl -- --quick` (Corruption stages 3 and 5, no contact sheets) is for day-to-day checks; release gates use the full crawl. On this 2-core laptop 3 jobs is ~1.5× (12 combos: 181 s → 117 s); a desktop scales much further.
- **`/tmp` is RAM (tmpfs) on this machine.** Big outputs (PEAT clips, frame dumps) go under the project (git-ignored), never the scratchpad. Session 6's PEAT clips held 3.4 GB of RAM there until Session 7 deleted them.
- **Vite 8 allows one dev and one preview process per project.** Browser tests use `tools/serve-dist.mjs` for `dist/`. The owner's dev server (5223) can serve a stale module after a file swap; restart it with `--force`.
- **On a loaded 4-core machine,** timing tests and SwiftShader screenshots are unreliable. Re-run failed files alone (`--no-file-parallelism`) before believing them.
- **`pkill -f <pattern>` kills your own shell** if the pattern appears in the command line. Find the PIDs with `pgrep` first.
- **`git add -A` in the main checkout** would add `.claude/worktrees/`; it's excluded in `.git/info/exclude`.
- **Test across the real path.** Use the real Governor → ring → host path for anything crossing threads.
- **Safe Light tests judge from frame 0.** Never slice off the first second.
- **Vite labs are dev-server only;** the N0 lab has its own `experiments/N-camera/vite.config.ts` for builds and its unit tests (`npx vitest run --config experiments/N-camera/vite.config.ts`).
- **Browser tests against one worktree:** build into a scratch folder, serve it with a copy of `tools/serve-dist.mjs` on a free port, run with `LSD_BASE=https://localhost:<port>`. The full suite needs a dev server on 5223 (Playwright reuses it).
- **World and crawler tests pin PARK on** where they test parking; anything new about motion should test PARK off too.
