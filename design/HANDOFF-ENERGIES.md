# Handoff: Stream energies (D60) — done

**Merged and applied in Session 7 (2026-12-11).** Kept as a record; nothing below is still to do. See the build log for how each item was resolved.

Branch `worktree-agent-a3011fdc77cd1fac7` (5 commits on top of build/s6 adf58ee): E1 (World, recipes in Working Memory at $1020–$109F, Governor articulation, Cartridge format 2, ENERGY key, V, Inspector ENERGY) and E2 (all 7 video chips draw energies by shape; Lightning storm in the Safe Light tests and the PEAT kit). Area tests pass (energy 31, data 11, render 28/28, shapes 9, Safe Light 8/8 at 0 over). Not run: full suites, crawl, video crawl; Nebula and Horizon never drawn on a GPU.

## Before merging
- Full unit + browser suites, crawl (a new Corruption zone shifts which bytes are picked), video crawl.
- `render.test.ts` "stress ≥ 2× real time" measured 1.3× under load; re-run alone.
- Action Row now has 7 keys; check wrapping on narrow phones.
- Behaviour change: a let-go Stream's head is hittable (Inspector, delete); tapping a lingering head strikes it instead of making a Pulse. 22/25 said Streams are transparent; resolve in the docs as below.

## Contracts (additive)
`Energy` enum, `ENERGY_*`, `toEnergy()` in types; `beginStream` p2 = energy; `Intent.setEnergy = 57`; `Evt.energy = 35`; `EnergyAct`; `OE.stream.energy = 14`, `energyTime = 15`; snapshot effects section (8 pools, 8 drops, 12 arcs; SNAP_SIZE +144); Matter optional `energy`, `pitchSemis`, `boostUntil`; `Z.energies = 11` Corruption zone; `DiedBy.burnt = 10`, `dissolved = 11`; `CARTRIDGE_FORMAT` 2 (format 1 opens as Plasma).

## Specialist's choices (log them)
Fire + Fire: the Stream not under a finger merges into the other. Fire drifts up even with Gravity None. Drops land on the floor, a Mass, or after 0.8 s. Arcs show 0.15 s. Visitors are nudged out of pools. Fire and Acid destroy at half speed at Locked. ENERGY icons are SVG pixel art (ROM full).

## Operator's Guide text to apply
- §1 Drag row: add "**Its energy (ENERGY key) makes it fire, lightning or acid.**"
- §4 Stream row: "A ribbon of charged matter. Height sets pitch. Its **energy** decides how it moves, what it does to what it touches, and how it sounds (below)." Use: "Melody, long tones, mayhem".
- New §4 "Stream energies": choose with the ENERGY key (or **V**), cycling PLS → FIR → BLT → ACD; change a live Stream by holding it (Inspector ENERGY); saved in Cartridges. Table per energy (Moves / Does to what it touches / Sounds) as in [27](27-stream-energies.md), with the numbers: Fire +1 semitone per 0.5 s up to +5, ignites after 1.5 s, burns Strings in 0.5 s, burns out in 1.5 s; Lightning arcs within 0.15 su, 3 hops, ≤3 strikes a step, free at Feral, lives a bar; Acid shrinks Masses 0.01 per beat, pools up to 8 for two bars at half speed. Nothing during Hold or the Crunch; Pulsars immune; Panic clears pools and arcs; half speed at Locked; reduced-motion variants.
- §5 touching: a let-go Stream can be held for its Inspector; a press that moves draws a new Stream; anything grabbable wins.
- §6 Action Row row: ENERGY (PLS/FIR/BLT/ACD), key **V**. Inspector row: ENERGY on a Stream; add to Value items; DELETE now includes Streams.
- §12 Desktop Keys: **V**. Cooling: Fire 1.5 s, Acid 6 s, Lightning a bar.
- Changelog row, glossary (Energy, Pool, Arc), and a coverage row in 25 (`src/world/energy.ts`, `src/memory/energies.ts`, `src/ui/energy.ts`, `src/ui/inspector.ts`, `src/chips/video/energy-shapes.ts`).

## Design doc edits to apply
- 22 Collisions: row "Stream head (non-Plasma), arcs, pools → see 27"; "All others ignore each other (except Stream energies, 27)".
- 22 Streams: head moves by its energy's recipe; 64 points (Fire 32); trail factor Plasma 1, Fire −0.5, Lightning 0, Acid 1.5; cooling by energy.
- 22 Cooling table: Stream 4 s (Plasma), Fire 1.5 s, Acid 6 s, Lightning a bar.
- 22 Touching: a let-go Stream's head is hittable for the Inspector only.
- 23 lead row: energy articulation is data (patch slot per chip, harshness, crackle, noisy attack, bend with speed, LFO, detune, sustain multiplier); contacts strike the touched object's voice plus the Stream's; Lightning one strike per segment.
- 21: Stream `energy`; `beginStream` energy; `setEnergy`; `energy` event; Cartridge format 2; energy table at $1020.
