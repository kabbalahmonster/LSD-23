# Guide draft: Prism and Cathode (Session 5, Video)

Draft for the lead to merge into `docs/OPERATORS-GUIDE.md` (rules: `design/25-operators-guide-guide.md`). Written against the code in `src/chips/video/prism/` and `src/chips/video/cathode/`. Notes for the lead are in plain text like this; everything in quotes or under a "Guide text" heading is meant to go in as written.

**Before merging, check these, because they decide what's true:**

1. Prism and Cathode only reach players once `src/app/chips.ts` marks them available (a `session5Chips` that includes `VideoChipId.Prism` and `VideoChipId.Cathode`), and their ROM installers are in `src/app/rom.ts` (`installPrismRom`, `installCathodeRom`). Until the installers are in, both chips run from built-in copies, so Corruption can't reach their tables and the Corruption lines below would be false.
2. Cathode's **phosphor** and **scope** settings are bytes in its vector ROM ($8802, $8803) with no panel control yet. The draft calls the switch backordered. If the Chip panel gets a control, replace those lines with the real labels.
3. The Fake Crash's garbage tiles on Prism only show once Corruption stage 5 exists (`SH.corruptionStage` 5 with `SH.stagedUntil` set). The draft leaves them out. Add one sentence to Prism's Corruption line when stage 5 lands: "The Fake Crash is native here: the screen fills with garbage tiles from its own pattern ROM."

---

## Section 9: The Hardware

Replace "The other five video chips in the tray are backordered: Prism, Cathode, Copper, Horizon and Silt..." with the two subsections below, then: "The other three video chips in the tray are backordered: Copper, Horizon and Silt. Two boxes turned up on the counter this week, with FT5's tape inside. F. wrote *sign.* on both. I signed."

### Guide text

### Prism (LSD-SP23): video. *"Sprites and palettes."*

The world as a sixteen-bit picture: 224 lines along the short side, two scrolling layers behind, and sprites on top. Rings, Strings, Streams and Void rims are drawn on the layers. Masses, motes, Sparks, Pulsars, Visitors, String pins, Void cores, your fingers and the little flecks thrown off by collisions are all sprites.

**Its 23 are sprites per scanline.** Any one horizontal line of the picture can show 23 sprites. Past that, the rest of that line isn't drawn. The chip takes turns over who gets the 23, so a crowded line flickers instead of losing the same thing forever. Under Safe Light the turns are slow, about six a second. Your fingers and Void cores are drawn first and never take turns.

**To watch it happen: line Masses up side by side across the screen.** Count to 23. The ones after that start blinking, and big ones lose slices. A big Mass is several sprites stacked, so it needs more than one of the 23 on every line it crosses. Its motes are sprites too.

**Masses snap between four sizes as they grow:** 8, 16, 32 and 64 pixels. Hold one and watch it step.

```
   one scanline, 23 slots
   |o o O o o O o o o o O o o o o O o o o o O o o|o o o
   |<------------------ 23 ------------------>|  ^ blinking
```

What the sound does to it:

| You hear | Prism shows |
|---|---|
| Pitch | How fast a sounding sprite wobbles, line by line. Low notes sway, high notes shiver. |
| Loudness | The whole palette gets brighter, in visible steps, and loud matter moves up a palette |
| Harshness | The Stream colours run faster. Streams flow by palette cycling: no pixel moves. |
| A kick | A shock runs through the lines from the anchor, and the picture ripples sideways |
| Too many on a line | Sprites flicker and vanish |

Bass wobbles the back layer more than the front one, so the picture gets some depth. Light lingers round sounding things as dithered tiles, for as long as the sound rings. It goes back to black.

**Crunch** shrinks the palette, from 512 possible colours to 64, then to 8, tears sprites across the line where the picture was updating, and makes motion step at the chip's tick rate.

**Corruption:** its shapes live in a pattern ROM in the unit's memory, so damage draws the wrong tiles, and the glitch knob swaps palettes on whole sprites. It all heals.

**Seat it with Halcyon for a Sixteen.** That's the Cross-Bus (Section 7). Arcade Cathedral, Bounce Cellar and Iron Gallop open on it.

### Cathode (LSD-VB23): video. *"Vector beam, warm phosphor."*

One electron beam drawing lines on phosphor. Nothing is filled in. The dark disc of a Void is just where the beam never goes.

**Its 23 are screen-lengths of beam per frame.** Every sixtieth of a second the beam can travel 23 times the long side of your screen. Every line costs its length. Moving with the beam off costs a third of the distance. The part of a ring that's off the screen isn't drawn: the beam can't go there, so it jumps across, beam off, to where the ring comes back.

When a picture needs more than 23, the beam can't finish it in one frame. It carries on next frame from where it stopped, so each line gets drawn less often, and fades a little between visits. **The picture dims and flickers.** That's the limit. **To see it: throw a lot of Masses, or let a Pulsar fill the screen with rings.** A short picture does the opposite: the beam has time to linger, and its lines burn brighter.

**Your fingers' crosses are always drawn first,** before anything else gets any beam.

What the sound does to it:

| You hear | Cathode shows |
|---|---|
| Pitch | A wave drawn on the line. Higher notes put more waves round a Mass. |
| Loudness | The beam gets brighter |
| Harshness | The wave goes from smooth, to square, to saw, to torn |
| A kick | The whole picture jumps |
| Too much to draw | The refresh falls, and the picture dims and flickers |

A String is drawn as its own wave. A Mass is a ring with a smaller hot ring inside, and motes as little diamonds. A Pulsar is a starburst. Visitors are always mint. Everything else uses one or two phosphor colours, picked to match the Dimension: warm ones get amber, green ones get green, cool or grey ones get white. Flashes, fingers and the Bang burn in the second colour. The phosphor holds light for as long as the sound rings, so a wet scene smears and a dry one stays sharp.

**Crunch** makes the beam wobble with the load and the bass, blooms it, and coarsens its steps, so curves go stair-shaped.

**Corruption:** the beam's coordinates get damaged, and it shoots off across the screen, drawing long stray lines. Its shapes and its lettering live in a vector ROM in the unit's memory, so a bad byte can bend a Pulsar or a letter. It heals.

**Scope mode** lets the stereo sound steer the beam itself, so the sound draws itself in the middle of the screen. The switch for it is backordered. It lives in the vector ROM, though, which means Corruption can find it before I do.

**Seat it with Marrow for a Cabinet.** Accretion, Squelch Orbit, Chrome Signal and Slow Phase open on it.

---

## Section 7: the Cross-Bus paragraph

Replace "The links for Prism, Cathode and Copper are backordered with those chips." with:

> **To see Halcyon and Prism share memory: seat both, then raise Strangeness.** Prism's colours sit on Halcyon's patch table, so when Corruption breaks a timbre, a colour goes wrong at the same moment. It heals back together. Cathode's link, the sound steering the beam, comes with Scope mode, whose switch is backordered. Copper's is backordered with Copper.

## Section 8: Dimensions

In "Every Style names the chips it wants...": "Most of the video chips they want are backordered, so they open on **Nebula**" becomes: "Copper, Horizon and Silt are backordered, so the Dimensions that want them open on **Nebula**." Add to the table's "What it does" column:

| # | Add |
|---|---|
| 02 Arcade Cathedral | **On Halcyon and Sparrow, split 16 + 7, and Prism.** (replaces the current bold) |
| 06 Accretion | **On Cathode.** |
| 07 Squelch Orbit | **On Marrow and Cathode.** (replaces "On Marrow.") |
| 09 Chrome Signal | **On Psalm and Cathode.** (replaces "On Psalm.") |
| 10 Bounce Cellar | **On Mnemosyne and Prism.** (replaces "On Mnemosyne.") |
| 18 Iron Gallop | **On Prism.** |
| 22 Slow Phase | **On Cathode.** |

## Section 3 or 14: Safe Light (plain)

> Prism takes turns on crowded lines, which makes sprites blink. With Safe Light on, the turns are slowed to about six a second, and only small things blink. Cathode dims and flickers when it has too much to draw. Its lines are thin, and Safe Light still checks the whole picture after the chip, on every chip.

## Section 13: Running Count

Add: "Sprites on one line of Prism. Screen-lengths of Cathode's beam in a frame."

## Section 15: Troubleshooting

> **Prism: things are blinking.** More than 23 sprites share a line. Spread them out vertically, or let a few Masses fuse.
>
> **Cathode: the picture is dim and flickery.** It has more than 23 screen-lengths to draw. Fewer Pulses, fewer Masses, or a Leash with fewer rings. A Dimension with lots of Pulsars will do this on purpose.

## Section 16: Glossary

| Word | Meaning |
|---|---|
| **Sprite** | On Prism, a small stamped picture that sits on top of the layers. 23 to a line. |
| **Scanline** | One row of Prism's picture. There are 224 along the short side. |
| **Beam** | On Cathode, the single point of light that draws everything. 23 screen-lengths a frame. |
| **Phosphor** | What Cathode's beam lights up. It glows, then fades. |

## Section 18: changelog line

> Added Prism and Cathode (Section 9): Prism's 23 sprites per scanline and Cathode's 23 screen-lengths of beam. Dimensions 02, 06, 07, 09, 10, 18 and 22 open on them. The Halcyon + Prism Cross-Bus link (Section 7). Safe Light, running count, troubleshooting and glossary updated.

## Coverage table rows (design/25)

| Thing | Guide section | Code |
|---|---|---|
| Prism, its 23, sprite turns, stepped sizes, sound mapping, Crunch, Corruption | 9 | `src/chips/video/prism/ppu.ts`, `cram.ts`, `patterns.ts` |
| Halcyon + Prism Cross-Bus | 7 | `PALETTE_MIRRORS` in `src/data/cross-bus.ts`, `prism/mirror.ts` |
| Cathode, its 23, rolling refresh, dwell, sound mapping, phosphor, Crunch, Corruption | 9 | `src/chips/video/cathode/beam.ts`, `phosphor.ts`, `rom.ts` |
| Cathode Scope mode (register only) | 9 | `CR.scope` in `cathode/rom.ts`, `CathodeBeam.scope` |
