# Second-row checklist: adding a chip end to end

**For every chip specialist on the Bay's second row ([28](28-second-row.md), D61, D62).** The scaffold (Session 8) has already given every one of the fourteen chips its id, key, Bay catalogue entry, Cartridge format, Style-table bytes, Visitor tier row and empty energy column. Nothing on the second row is built: it's catalogued, drawn as an outline in row II of the tray, and never selectable, rolled, restored or seatable.

This page is the exact list of files a chip touches to go from that to **built and open to players**, modelled on how the first row is wired (Sparrow and Dust for sound, Glyph and Silt for video). Work down it in order. Tick each line in your build-log entry. **The flagship bar ([28 §The flagship bar](28-second-row.md)) is the definition of done; this is only the wiring.**

Rules that apply to every line: the 12 rules ([AGENT-GUIDE](AGENT-GUIDE.md)); no Style-specific or combination-specific code; everything a chip reads is ROM bytes in Working Memory through safe decoders (rule 8); the audio thread never allocates (rule 4).

## The fourteen

| Kind | Id | Key | Name | Part | Abbr | Its 23 | Owner of shared files |
|---|---|---|---|---|---|---|---|
| sound | 7 | `sinew` | Sinew | LSD-WG23 | SIN | delay lines | |
| sound | 8 | `cantor` | Cantor | LSD-AD23 | CAN | partials | proving pair |
| sound | 9 | `moth` | Moth | LSD-LG23 | MOT | light cells | |
| sound | 10 | `velvet` | Velvet | LSD-DD23 | VEL | divider stages | |
| sound | 11 | `spool` | Spool | LSD-TP23 | SPO | tape heads | |
| sound | 12 | `sieve` | Sieve | LSD-BK23 | SVE | frequency bands | |
| sound | 13 | `bramble` | Bramble | LSD-CF23 | BRA | feedback nodes | |
| video | 7 | `tally` | Tally | LSD-TH23 | TAL | heat banks per line | |
| video | 8 | `filament` | Filament | LSD-VF23 | FIL | grid drives per refresh | |
| video | 9 | `hall` | Hall | LSD-FB23 | HLL | feedback taps | last (Safe Light) |
| video | 10 | `ridge` | Ridge | LSD-VX23 | RID | height bands | |
| video | 11 | `strata` | Strata | LSD-SS23 | STR | slits | |
| video | 12 | `press` | Press | LSD-HT23 | PRS | ink loads per bar | |
| video | 13 | `marquee` | Marquee | LSD-BL23 | MRQ | amps | proving pair |

Ids, keys, names, parts and abbreviations are a contract: don't change them. The **note and boot line** in `src/ui/bay.ts` are starting copy; rewrite them in the house voice ([18](18-lore.md)) if they don't fit your chip.

## Parallel work: shared files

Fourteen specialists touch a handful of the same files. Keep your diff in those to **your own row, column or entry** so merges are line-local:

- `src/chips/sound/index.ts`, `src/chips/video/registry.ts`, `src/data/dimensions/index.ts` (`SECOND_ROW_BUILT`): one line each.
- `src/memory/energies.ts`: your column in the four `patch` arrays (index = your id) and nothing else.
- `src/governor/classify.ts`: your `TIER_UNITS` row only.
- `src/ui/bay.ts`: your catalogue entry, your `HACKS` row, your `KITS` row (if any), your `CONSOLE_BOOT` row (later).
- `docs/OPERATORS-GUIDE.md`: your §9 section; the Bay paragraph and the changelog are the lead's to merge.

**Opening the chip to players** (`SECOND_ROW_BUILT`) is the **last step of the build**, once everything above passes (lead, 2026-12-12): the owner can't judge an H15 on a chip they can't seat. The H15 verdict comes after: **keep** leaves it open, **tune** reworks it, and a **cut** (owner only) takes the id back out of `SECOND_ROW_BUILT`.

---

## A. Sound chip (Sinew, Cantor, Moth, Velvet, Spool, Sieve, Bramble)

Model: `src/chips/sound/sparrow/` (the simplest) and `src/chips/sound/dust/` (the newest).

### A1. The chip itself: `src/chips/sound/<key>/`

- [ ] `layout.ts`: every byte offset of its patch half (`$2000–$2FFF` socket A, `$3000–$3FFF` socket B, each `PATCH_HALF` = 4 KB) and its decoders. Header, role map, patches, any tables. Every byte decodes to a legal value.
- [ ] `<key>.ts`: the factory (`create<Name>(): SoundChip`) and the descriptor `<NAME>_DESC: SoundChipDescriptor` (`src/audio/socket.ts`): `id: SoundChipId.<Name>`, `key`, `name`, `revision: 1`, `unitName`, `tickRate`, `tiers` (28 §Tiers and costs), `keeperUnits`, `pressureFree`, `permanentUnits` (Velvet 3), `singleWire`, `aux`, `kits` (three names), `parameters` (Chip panel controls), `patchNames` (eight, ≤ 7 characters, for the Inspector's PATCH), `patchTable` (what the panel may edit), `tickBrightness`, `crunchMap`, `laws` (coupling, thinning, sharing, echo). Its 23 are a hard limit in code, conserved (rule 7). No allocation in `render`.
- [ ] `kit.ts`: `install<Name>(rom, half)`: writes the patch half and the ten program slots for `half` (recipes for all ten roles, three kits). Only inside `soundChipRanges(half)`.
- [ ] `panel.ts` (if its patch table is big): `<NAME>_PATCH_TABLE: ChipPatchTable`, as Sparrow, Psalm, Mnemosyne.
- [ ] `index.ts`: re-exports.
- [ ] `<key>.test.ts`: the chip's own tests (23 conserved, all five collision behaviours, Pressure 1–4, every byte of its tables decodes legally, Keeper kick, Thin playable with one unit, no allocation while running).

### A2. Registry and data

- [ ] `src/chips/sound/index.ts`: one line in each of `SOUND_CHIPS` (factory), `SOUND_CHIP_DESCS` (descriptor), `SOUND_CHIP_INSTALLERS` (installer). This registers it: the socket host builds it at start-up, the crawler crawls it, golden renders, limiter bypass, energy, Bang and Keeper-kick tests pick it up (they walk the registry), and the datasheet appears.
- [ ] `src/governor/classify.ts`: check your `TIER_UNITS` row (`[thin, medium, full, keeper]`, already filled from 28) against your descriptor. It caps Visitors.
- [ ] `src/memory/energies.ts`: your column (index = your id) in `ENERGY_DEFAULTS[e].patch` for Fire, Lightning and Acid (Plasma stays −1): Fire a bright saturated lead, Lightning the buzziest metallic slot, Acid the filtered resonant one ([27](27-stream-energies.md)). Second-row bytes live at `$10A0–$10BB` (`energyPatchAddr`); you only edit the defaults. `tests/unit/stream-energies-data.test.ts` fails until a registered chip has its column.
- [ ] `src/ui/bay.ts`: review your catalogue entry (note; boot line short enough that the dotted boot-screen line stays within 34 characters, `src/ui/session3.test.ts` checks); add your `HACKS` row (its Hack Library; 28 lists the tricks); `KITS` only if the descriptor has no `kits`.
- [ ] `src/ui/datasheet/memory.ts`: your `HALF_REGIONS` row (the patch half's regions, in order, from `layout.ts`). `datasheet.test.ts` requires it for every registered chip.
- [ ] `src/storage/chip-versions.ts`: nothing (sound revisions come from the descriptor).

### A3. Tests and proofs

- [ ] Golden render: `UPDATE_GOLDEN=1 npx vitest run --maxWorkers=1 tests/unit/golden-chips.test.ts -t <key>` writes `tests/unit/golden-chips.json`; commit it. Then run without `UPDATE_GOLDEN` to confirm.
- [ ] `tests/unit/safety-limiter-bypass.test.ts`: picks you up automatically at stages 4 and 5; **add one cross-row Daughterboard pair** with you in it to the pairs list (28 §Testing).
- [ ] `tests/unit/safety-isolation.test.ts`, `src/audio/energy-render.test.ts`, `bang-render.test.ts`, `keeper-kick-chips.test.ts`, `src/ui/chip-controls.test.ts`, `src/ui/datasheet/datasheet.test.ts`: automatic; run them.
- [ ] Leak tests from 28 §Testing where they're yours: Spool's tape erased by Panic, Sinew's loop-gain clamp, Bramble's normalisation.
- [ ] Combo Crawler: `npm run crawl -- --chips <key>` (23 Styles × your chip; `--quick` while working, the full crawl before H15). Daughterboard samples (`tools/crawler/harness.ts` `daughterboardSamples`) add you automatically. No Dimension asks for a second-row chip (28 §Dimension defaults), so `tools/crawler/daughterboard.test.ts` `PAIR_SLOT` stays as it is.
- [ ] Offline WAV renders of its best moments and a "what to listen for" list for the owner's H15 (flagship bar 8), with an honest side-by-side against its first-row neighbours.

---

## B. Video chip (Tally, Filament, Hall, Ridge, Strata, Press, Marquee)

Model: `src/chips/video/silt/` (CPU picture, the newest) and `src/chips/video/glyph/`. **Video memory banks land first** (28 §Architecture, build order 1): your tables must fit one 10 KB bank and are installed on seat. Follow whatever the banks change put in `src/data/cross-bus.ts` and `src/app/video-rom-ranges.test.ts`.

### B1. The chip itself: `src/chips/video/<key>/`

- [ ] `index.ts`: `create<Name>(): VideoChip` and `<NAME>_DESCRIPTOR: VideoChipDescriptor` (`src/chips/video/types.ts`): `id: VideoChipId.<Name>`, `key`, `name`, `revision: 1`, `unitName`, `units: 23`, `resolutionRule`, `tables` (every Working Memory range it reads, with names), `reportMap`, `crunchMap`, `touchGuides`, `gpu`, `controls` (if any), **`camera`** (zoom range, `zoomSteps`, `rotate`; 28 §Building the video chips, [26](26-navigable-space.md)).
- [ ] `table.ts` (or `rom.ts`): its ROM installer and decoders. Everything it draws from is bytes in its bank (rule 8). Corruption reaches it only there (zone `video`, rule 9) and looks like *this* chip breaking.
- [ ] The renderer (WebGL2 pipeline, or CPU into a small canvas scaled without smoothing), drawing every matter kind recognisable by shape or motion, the four Stream energies by shape, Visitors, the Bang, Annihilation rings, X-Ray overlays, and the camera transform from day one.
- [ ] `<key>.test.ts` and `<key>-camera.test.ts` (as `silt-camera.test.ts`, using `src/chips/video/camera-suite.ts`).

### B2. Registry and data

- [ ] `src/chips/video/registry.ts`: one line in `FACTORIES`.
- [ ] `src/app/rom.ts`: its table installer in `ROM_INSTALLERS` (or the bank installer the banks change provides).
- [ ] `src/data/cross-bus.ts`: its `VIDEO_MEMORY` row (or bank entry): where its picture lives, so Mnemosyne and Dust read it (their `ANY` rows).
- [ ] `src/storage/chip-versions.ts`: `VIDEO_REVISIONS[VideoChipId.<Name>] = 1` (the Sim Worker doesn't load video code; `datasheet.test.ts` keeps it in step with the descriptor).
- [ ] `src/ui/datasheet/sheet.ts`: add the descriptor to the `VIDEO_DESCS` list.
- [ ] `src/ui/navigation.ts`: add the descriptor to `DESCRIPTORS` (the zooms it settles on).
- [ ] `src/chips/video/controls.ts`: a `SETS` row if it has Chip panel controls (D55, as Cathode).
- [ ] `src/ui/bay.ts`: review your catalogue entry (note, boot line).

### B3. Tests and proofs

- [ ] `src/app/video-rom-ranges.test.ts`: its installer writes only its own bank.
- [ ] `src/render/safelight-excursion.test.ts` (CPU chips) or `tests/e2e/video-crawl.spec.ts` (GPU chips): every scene from frame 0, with and without garbage memory, 0 frames over. **Hall and Press add their extra scenes** (feedback runaway; large ink areas).
- [ ] `src/render/safelight-camera.test.ts`: the six camera scenes.
- [ ] `src/chips/video/energy-shapes.test.ts` and `shock.test.ts`: add it to the `chips` list in each; `visitor-draw.test.ts`: a case for it, as Silt has.
- [ ] `src/chips/video/pixel-camera.test.ts` if it's a pixel chip (whole-pixel camera).
- [ ] `tests/e2e/video-crawl.spec.ts`: add `{ key: '<key>', q: 'chip=<key>' }` to `CHIPS`.
- [ ] PEAT: add the key to `ALL_CHIPS` in `tools/peat/record.mjs` (the capture page already takes any key from `VIDEO_CHIP_KEYS`). Hall first.
- [ ] Contact sheets and a short capture of its best moments, and a "what to look for" list for H15.

---

## C. Both kinds: opening it, and the paperwork

- [ ] `src/data/dimensions/index.ts`: add the id to `SECOND_ROW_BUILT.sound` or `.video`. **Last step of the build, before the owner's H15** (a cut removes it again). This is the one switch: from here the Bay seats it (row II package lights up), the Dice roll it, Cartridges restore it, and its datasheet button shows. A test refuses an opened sound chip that isn't registered.
- [ ] `tests/unit/second-row.test.ts`: delete the line `expect(SECOND_ROW_BUILT).toEqual({ sound: [], video: [] })` (the first chip to open does this; everything else in the file already adapts).
- [ ] `tests/e2e/second-row.spec.ts`: adapts by itself (it counts outlines); run it once on a phone profile.
- [ ] `public/service-manual.html`: its row in the parts table (`<tr><td>LSD-XX23</td><td>Name</td><td>Its 23</td></tr>`). `src/data/lore.test.ts` checks every built chip is listed.
- [ ] `docs/OPERATORS-GUIDE.md`: its section in §9 (in the guide's voice, [25](25-operators-guide-guide.md)); move its three letters in §7's Hardware Bay paragraph from row II ("nothing fitted yet") to in stock; a changelog row. `design/25-operators-guide-guide.md`: its coverage row.
- [ ] Design docs: move its entry from [28](28-second-row.md) into [16](16-sound-chips.md) or [17](17-video-chips.md) (28 keeps only what's still to come); log numbers you changed in `design/BUILD-LOG.md`.
- [ ] **After its pairs pass H15** (28 build order 4): Consoles (`src/data/consoles.ts`: a `CONSOLES` row and a `CHIMES` row; `src/ui/bay.ts` `CONSOLE_BOOT`), Cross-Bus (`src/data/cross-bus.ts` `CROSS_BUS` row, the sound chip's `setCrossBus`, `tools/crawler/cross-bus.test.ts`).

## What you never touch

`src/core/types.ts` ids and keys; `src/storage/cartridge.ts` (format 4 already covers every second-row id); `src/governor/tables.ts` chip bytes; the scaffold's `trayRows` and the Chip panel's tray markup; Safe Light, the limiter, and anything after the sockets (rule 10). If one of these seems to need a change, ask the lead.
