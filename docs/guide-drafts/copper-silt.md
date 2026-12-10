# Guide draft: Copper and Silt (Session 5, Video specialist)

For the lead to merge into `docs/OPERATORS-GUIDE.md` (rules: `design/25-operators-guide-guide.md`). Each block says where it goes. Everything below is checked against the code in `src/chips/video/copper/` and `src/chips/video/silt/`, **on the assumption that the lead makes both chips available** (`src/app/chips.ts`, see the integration notes at the end). Until then the tray still reads NOT FABRICATED and none of this is true for a player.

Other video chips (Prism, Cathode, Horizon) are being built in parallel, so the "backordered" lines below only list what this draft can vouch for. Adjust the count when the other drafts land.

---

## Section 9, after Glyph: two new chip sections

### Copper (LSD-RL23): video. *"Raster bars."*

There's no picture in here at all. **Its 23 are register writes per line.** The screen is about 240 lines on the short side, and each line is a short list of instructions: "from here on, this colour." It gets 23 of them. A line starts black. A Pulse crossing a line costs 2 writes on each side it crosses. A Mass costs about 4. Voids and your finger are always first in the queue.

**Every sounding voice is a group of raster bars at its height.** Height is pitch, so the bars sit on the line where the note lives.

| You hear | You see |
|---|---|
| Pitch | Bar spacing. **Low notes make wide, slow bars; high notes make tight ones.** |
| Loudness | Bar brightness |
| Harshness | The bar's lines flicker at the tick rate, and tear |
| The kick | The bars jump, then settle |
| Bass | A plasma of colour running through the bars (never between them) |
| Echo | Faint ghost rings inside a Pulse |
| Over budget | **Lines fall back to the previous colour** |

The centre bar of a group wears the voice's own colour. The bars out from it walk round the colour wheel. Masses bulge the bars around them. Pulses ripple them sideways as they pass.

**Over budget:** when a line asks for more than 23 writes, the quietest things on that line simply don't get drawn there. If one write is left over, the next thing gets its "start" and not its "stop", and its colour runs on to the right until something else writes. That's the classic way this chip fails. **To see it: park several Masses side by side at the same height.** **To avoid it: spread things up and down the screen,** so no line carries too much. Beat Rings only get the writes nobody else wanted, so they come and go first.

**Touch guide.** The picture doesn't look much like a map, so **your finger lights the whole line it's on,** with a short tick above and below it. That line is the pitch a note would land on.

**Crunch:** low is clean bars and a soft glow. High, the bars lose sync and roll down the screen in steps, and the colour drops to fewer and fewer shades. Let go of Crunch and they lock back on.

**Corruption:** the picture is a program, kept in the unit's memory with everything else, so damage makes it *run differently*. Lines borrow another line's bars, bars split, the plasma tears, a line goes the wrong colour. Your matter stays exactly where it is, so you can still touch it. It all heals.

Its boot screen is the list testing itself: 23 colour bars, one per write, counted down the screen.

[17] *Compliance asked what's in the box. I said a list. Compliance asked of what. I said writes. Compliance has asked me to stop answering. — Intern*

### Silt (LSD-LC23): video. *"Green, slow, haunted."*

The handheld's screen. About 144 pixels on the short side, four shades, and a slow crystal. **Its 23 are rows refreshed per tick.** On every tick of the sound chip (40 to 60 times a second, depending on which one is seated), the screen rewrites at most 23 rows that have changed, working down from where it last stopped. Rows that haven't changed cost nothing.

So a calm screen keeps up. A busy one can't: the rows it hasn't reached yet still show the old picture, and **fast motion tears.** A big flash that covers the whole screen rolls down it as a band instead of arriving all at once.

The crystal is slow on purpose. Pixels come on quickly and fade slowly, so **everything leaves a ghost,** and the ghost lasts as long as the sound's decay (more Elasticity, longer ghosts). The screen runs dark: an unlit pixel is black.

| You hear | You see |
|---|---|
| Pitch | The dither pattern. **Low notes in coarse blobs, high notes in a fine checker.** |
| Loudness | How deep into the four shades a thing is driven |
| Harshness | The dither turns rough and changes every tick |
| The kick | The picture smears down a pixel or two, then settles |
| Over budget | **Refresh falls behind and motion tears** |

**How to play it:** **move things slowly** for clean trails. **Throw things** for smears. **Pile on** and watch the refresh fall behind. Visitors are the one thing it draws in mint. When you press the glass, a bloom and a ring appear under your finger straight away; it doesn't wait for the refresh.

**The tint follows the Dimension:** grey for a grey Dimension, a sickly backlight blue for a blue one, olive for the rest.

**Crunch:** low is a clean panel with short ghosts. High, the ghosts get much heavier and the contrast washes out.

**Corruption:** dead rows that stop refreshing and keep whatever they last showed, stuck pixels, and bands where the light and dark shades swap. It all heals, and a dead row starts again when it does.

It costs very little to run. It was built down to a price, and it shows.

*Site Rule 12: Do not press the glass to see if it's on. (It is. The ring is the glass.)*

> Lead: 12 is a placeholder. Swap this for a Site Rule whose subject has gone, or drop it. Don't add a 24th.

---

## Section 9: replace the "backordered" line after Glyph

> The other video chips in the tray are backordered: Prism, Cathode and Horizon. Two more boxes were on the counter this week, unmarked, with masking tape inside: *slow on purpose. — FT5* in one, and a list of numbers in the other that turned out to be the chip. F. had written *sign.* on both. I signed. As Goods In.

(Edit the list to whatever is still unbuilt when all the video drafts land.)

---

## Section 7, Hardware Bay paragraph (around line 404)

Replace "On video, **NEB** and **GLY** are in stock, and the other five read **NOT FABRICATED**." with:

> On video, **NEB**, **GLY**, **COP** and **SIL** are in stock, and the others read **NOT FABRICATED**.

## Section 7, Consoles line (around line 419)

Two more can be seated: **POCKET** (SPA, SIL) and **DEMO MACHINE** (MNE, COP). Lead: check the Console names as `src/data/consoles.ts` prints them (`Pocket`, `Demo Machine`) and the count of backordered ones.

## Section 7, Cross-Bus paragraph (around line 442)

Mnemosyne's and Dust's reads of video memory now find something on these two (once the lead adds their `VIDEO_MEMORY` rows, below): on Copper they read its program, on Silt its tints, patterns and row drivers. The Tin Whisker + Copper link is still backordered. Keep "The links for Prism, Cathode and Copper are backordered" true by whatever the lead lands.

## Section 8, Dimensions (around line 610)

With both chips available, these Dimensions open on the video chip they asked for:

| Slot | Dimension | Style | Video |
|---|---|---|---|
| 01 | Coin Slot | Chiptune | **Silt** |
| 03 | Row Zero | Tracker | **Copper** |
| 15 | Dust Crate | Boom Bap | **Silt** |
| 16 | Cartridge Burn | Gabber | **Copper** |
| 17 | No Permission | Punk | **Silt** |

Rewrite the sentence "**Battle Circle** and **Bad Sector** get the **Glyph** they asked for" to include these. Lead: confirm the slot names against `src/data/dimensions/index.ts` before merging.

## Section 13, Running Count

Add, before "Dimensions.": "Writes on every line of Copper. Rows Silt can rewrite in a tick."

## Section 14, Accessibility (plain)

Add a bullet:

- **Fewer, softer flashes: seat Silt.** It can't change more than 23 rows a tick, so a flash that covers the screen rolls down it as a band over several ticks instead of arriving at once, before Safe Light even looks. Safe Light still runs after it, as on every chip. It also costs very little to run. Its ghosts linger: lower **Elasticity** for shorter ones, and keep Crunch low.

## Section 15, Troubleshooting, "hot phone" entry

Change "**Seat Glyph, and Pin it**" to "**Seat Glyph or Silt, and Pin it**".

Add an entry:

### Copper looks streaky on the right

That's a line over its 23 writes, with one colour running on. **Spread your matter up and down the screen,** or **mute something** on that line. If it rolls, **lower Crunch.**

## Section 16, Glossary

| Word | Meaning |
|---|---|
| **Copper List** | Copper's per-line program: up to 23 colour writes on every line |
| **Raster bars** | Copper's bands of colour, one group per sounding voice, at its pitch's height |
| **Refresh band** | The rows Silt has just rewritten; the rest still show the last picture |

## Section 17 tickets

None opened or closed by this work.

## Coverage table (design/25)

| Feature | Guide § | Source of truth | Checked |
|---|---|---|---|
| Copper | 7, 8, 9, 15 | `src/chips/video/copper/`, `src/ui/bay.ts`, [17](17-video-chips.md) | (this build) |
| Silt | 7, 8, 9, 14, 15 | `src/chips/video/silt/`, `src/ui/bay.ts`, [17](17-video-chips.md) | (this build) |

## Changelog row

| Build | Change |
|---|---|
| (this build) | Copper and Silt video chips: Section 9 entries, Bay stock, two Consoles, five Dimensions' video, accessibility note on Silt, troubleshooting, glossary. |

---

## Facts behind the text (for the fact-check)

| Claim | Where |
|---|---|
| 240 lines on the short side; 23 writes a line, never from memory | `copper/list.ts` `COPPER_LINES`, `COPPER_WRITES` |
| Pulse crossing 2 writes per side, Mass about 4 (two spans), Voids and touches first | `list.ts` `ring`, `disc`, `PRIO_VOID`, `PRIO_TOUCH` |
| Quietest dropped first; one start without its stop | `list.ts` `compose` (priority = kind priority + brightness; the bleed) |
| Beat Rings only take leftover writes | `list.ts` `DECOR` |
| Bars at the voice's height; spacing from pitch; brightness from loudness; noise from harshness²; kick jump; plasma inside bars only; Mass bulge; Pulse ripple | `list.ts` `bars`, `vert`, `lineBars`, `background`, `offsets` |
| Touch line and tick | `list.ts` `touches` |
| Crunch roll above 0.62, colour 8 then 4 levels per channel above 0.7 / 0.88 | `list.ts` `background`, `compose` |
| Corruption through the program at $9000 (line wait, masks, profile, sine) and the video glitch byte; matter unaffected | `copper/program.ts`, `list.ts` |
| Boot: 23 colour bars | `list.ts` `bootPattern` |
| 144 pixels; 23 changed rows a tick, from where it stopped; unchanged rows free | `silt/lcd.ts` `SILT_PX`, `SILT_ROWS_PER_TICK`, `refreshTick` |
| Tick rates 40–60 Hz | sound chip descriptors (`tickRate`: Psalm 40, Mnemosyne and Marrow 50, the rest 60) |
| Ghost length from Elasticity and echoes, heavier with Crunch; contrast falls above Crunch 0.5 | `lcd.ts` `crystal`, `silt/index.ts` `uContrast` |
| Pitch → pattern, loudness → shade depth, harshness → rough dither per tick, kick smear | `lcd.ts` `pitchPattern`, `matter`, `quantize`, `jolt` |
| Tint from accent: grey / blue / olive | `silt/table.ts` `tintFor` |
| Visitors in mint; finger bloom drawn at once | `silt/shaders.ts` |
| Dead rows, stuck pixels, inverted bands; heal | `silt/table.ts` row drivers, `lcd.ts` `rowState`, `stuckPixels` |
