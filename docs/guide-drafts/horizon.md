# Guide draft: Horizon (for the lead to merge into docs/OPERATORS-GUIDE.md)

Written to [25](../../design/25-operators-guide-guide.md)'s "A new chip" template, from the code in
`src/chips/video/horizon/` and `src/ui/bay.ts`. Every number below is checked against the code.
**Two facts depend on lead wiring** (marked ⚑): Horizon being in stock (`setChipAvailable`), and its
mesh table being installed in Working Memory (`installHorizonRom` in `src/app/rom.ts`). Drop or
adjust those lines if the wiring changes.

---

## Section 9, new subsection (after Glyph)

### Horizon (LSD-PG23): video. *"Flat-shaded depth."*

The void tips over and becomes a floor. It runs away from you to a horizon, and fog hides how little
of it there really is. Pulses roll across it as ripples. Matter floats above it as faceted bodies,
drawn at about 240 pixels on the short side, and every corner of every polygon snaps to that grid, so
things wobble a little as they move. That's not a fault. It came out of the box like that.

**Its 23 are polygons per object.** Every object on Horizon is made of exactly 23, whatever its size,
so a big Mass is as crude as a small one, only more so. They're never added or thrown away. A polygon
that isn't in place on its body is still drawn: circling it, flying off it, or lying on the floor
under it. A Mass at rest keeps 20 on its body, and the other three orbit it as motes. A ring is 23
segments. A String, a Stream and a Spark's tail are each 23 pieces long.

**How to play it:**

- **Look straight down from where you touch.** Everything is exactly where it is on any other chip,
  so a finger lands on what's under it. The floor under your finger lights up while you're touching,
  and a Mass you're charging shows its size there as a ring.
- **Throw two Masses into each other.** Each throws shards of itself, its own polygons, and they fly
  home in about a second.
- **Crowd the stage.** As Pressure rises, every body gives up polygons: 4 at stage 2, 8 at stage 3
  and 13 at stage 4, never keeping fewer than 3. The ones it lost circle it. Rings and Strings get
  gaps, and the missing segments lie on the floor beneath them.
- **Listen with your eyes.** A high note raises tall ripples on the floor under whatever is playing
  it, and a low one rolls long, low waves. Loud music lights the floor and the fog, and the horizon
  starts to glow. A harsh sound makes polygons jitter. The kick heaves the whole floor.

Visitors are made of 23 too. The Saucer's seven lamps fold into its beam while it scans. The
Surveyor lays one of its own polygons on each step it tends around its Pulsar; the ones it isn't
using circle it.

**Crunch** takes pixels, colours and precision away: down to half the pixels, fewer colours, a
coarser grid for the corners to snap to, polygons breaking off their bodies near the top, and motion
that steps at the chip's tick rate.

**Corruption** ⚑ reaches its mesh table, so shapes go wrong and come back as it heals. A video
glitch flings single corners off to wild places for a frame.

On a weaker device it drops the reflections in the floor first, then the glow, then the loose shards
that are only decoration. The 23 stay. Nobody has measured it on your phone, including me.

It opens **Neon Tomorrow, Slow Collapse and Endless Road** ⚑. Seat it with Psalm for a **Deluxe**.

**[nn]** *The box was on the counter with the others. FT5's tape inside it said "the floor is not
there." I have walked on it, on screen. It held. — Intern*

---

## Other edits this needs

- **Section 7, Hardware Bay paragraph:** "On video, **NEB** and **GLY** are in stock" → add **HOR**,
  and "the other five read NOT FABRICATED" → four (or fewer, as the other video chips land). ⚑
- **Section 9, closing paragraph of Glyph:** remove Horizon from "The other five video chips in the
  tray are backordered: Prism, Cathode, Copper, Horizon and Silt", and fix the count.
- **Section 8, Dimensions table:** rows 04 Neon Tomorrow, 13 Slow Collapse and 21 Endless Road ask
  for Horizon (`src/data/styles/index.ts`, `one(S.Marrow, V.Horizon)` etc.). Once it's in stock they
  open on it: "**On Marrow and Horizon.**", "**On Mnemosyne and Horizon.**", "**On Marrow and
  Horizon.**" ⚑ Also the sentence "Most of the video chips they want are backordered, so they open on
  Nebula" needs updating.
- **Section 13, running count:** add "Polygons in everything on Horizon."
- **Coverage table (25):** new row `| Horizon | 9 | src/chips/video/horizon/, src/ui/bay.ts, [17](17-video-chips.md) | <commit> |`.
- **Glossary:** none needed ("polygon" is plain English).
