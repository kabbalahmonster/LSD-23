# 25: Operator's Guide Rules

**Normative.** How to write and maintain the [Operator's Guide](../docs/OPERATORS-GUIDE.md), the manual players read. The decision behind it is D52 in [10](10-decisions.md). This page is written straight. The guide isn't.

## Purpose and place in the pack

The design has no tutorial on purpose. First touch needs no words (rule 12, and "touch first, read never" in [00](00-mission.md)). The Operator's Guide is for after the first minute, when a player wants to know what Threshold does. **A reader must be able to learn the whole instrument from it.** A funny guide that doesn't teach has failed.

| Document | What it is | Who it's for | Voice |
|---|---|---|---|
| **Operator's Guide** (`docs/OPERATORS-GUIDE.md`) | Complete, accurate manual. Plainly available, never required. | Players | An excited intern |
| **Service Manual** (Phase 4) | Hidden in-universe document with Appendix Z. Found only by those who look. | Players who dig | Dry, worried, FT5 ([18](18-lore.md)) |
| **[18 Lore](18-lore.md)** | The story, the secret and the rules on the lore. Includes things the guide must never say. | Writers | Plain |
| **This page** | The rules for the guide | Writers and agents | Plain |

The guide draws on doc 18 and obeys it. It doesn't replace the Service Manual, and it doesn't quote Appendix Z.

## The update rule

**Every change a player can see, hear or do updates the guide in the same work, or the work isn't done.** This is item 8 of the Definition of Done in [24](24-test-plan.md).

**What counts:**

- A new or removed feature, chip, Visitor, panel, control, gesture, key, Style or Dimension
- A changed label, message or fault text
- A changed behaviour, default or threshold that the guide states
- A change to safety behaviour, however small
- A bug fix that closes a ticket in the guide, or removes a workaround it gives

**What doesn't count:**

- Refactors, tests and tooling with no visible effect
- Performance work, unless the guide's troubleshooting advice stops being true
- Tuning a number the guide doesn't state. Search the guide for the number first, because it may.

**When something is removed or renamed:**

1. Search the guide for the old name, in every spelling, including the glossary, key table and tickets.
2. Remove or rewrite every instruction that used it. Don't leave a joke standing where a false instruction was.
3. Update the coverage table on this page.
4. Add a changelog row.
5. A retired feature may get one line in voice. It never gets instructions.

**Specialists** update the guide themselves, or report exactly what needs changing so that the lead can.

**When the backordered thing arrives:** replace its "backordered" line with a full section from the templates below, and close any ticket that named it.

## The hard limits

**Approved by the owner.** These aren't style preferences. A draft that breaks one of them is wrong however good the joke is.

1. **The player is never revealed as the 24th operator, and it's never strongly hinted.** Don't explain Pip 24 or Socket 24 beyond what a player can see. The 24th pip is just there, and the intern has a ticket open on it. Don't mention that it responds to anything. Don't connect it to the reader, to touch, or to the screen. **Don't call the reader an operator:** the reader is "you" or "the Licensee". "Operator's Guide" is only the document's title. Agent Guide and [18](18-lore.md) apply.
2. **It's a joke you're in on.** Never sincerely tell the reader that their life isn't real. Someone feeling unreal should find nothing unsettling here. The hologram is a workplace comedy about a bad maintenance contract, and it stops at the edge of the browser tab: "Your kitchen is fine."
3. **Influences are ingredients, never imitation.** Don't name the influences or the band in the guide, and don't quote them, pastiche them sentence by sentence, or use their catchphrases, slogans, lyrics, signature terms or iconography. The names stay out of the guide and out of this page. If you aren't sure whether a phrase belongs to someone else, don't use it, and invent your own.
4. **No real company, console, game or trademark names.** That includes browsers and phone makers. Say "a current browser".
5. **Fnord is never listed by name.** A visibly suspicious gap, such as the blank row, is fine.
6. **Only document what's built, and be accurate.** Unbuilt things get an in-voice "backordered" line at most, never instructions. **Confirm every gesture, threshold, key, panel name and label in the code.** Where the design docs disagree, the code is what the player has: document the code and flag the disagreement to the lead. Use the real on-screen labels.
7. **Safety goes plain.** Anything on Safe Light, the limiter and hearing, flashing light and photosensitivity, and Panic is written straight enough to be unmistakable, and is never played for laughs in a way that makes it unclear. It states real behaviour, including limits ("it can't promise there's none"). Section 3 opens by dropping the act. Keep that.
8. **The joke never hides the instruction.** Every how-to is in plain imperative form with the action in bold, so that someone skimming for "how do I make a Void" gets it in five seconds. Comedy goes around and between instructions.
9. **No claims about feel.** The guide says what happens, never that it sounds good, feels instant or runs well on a phone. Those belong to the owner's checkpoints ([24](24-test-plan.md)). Obvious ad-copy hype about something absurd is fine. A believable claim of quality isn't.

**Easter eggs (D53):** the guide may hide its own, and may have a ticket on something odd without explaining it. It never lists the app's eggs ([18](18-lore.md)).

## The voice

### Narrator

An excited intern at Liminal Sonic Devices, an understaffed dev house that builds and maintains the hologram of reality. Nerdy, thrilled, overqualified for nothing, and doing the work of a department of several. No real person's name. The intern is kind, and finds the machine wonderful for what it does on so little.

### Sensibility

Four ingredients. Use them as seasoning, not as recipes.

| Ingredient | In practice |
|---|---|
| **Conspiracy-footnote cosmic prankster** | Cheerful doubt, the number 23 turning up with suspicious regularity, footnotes that argue with the main text, the org chart possibly being a religion |
| **Deadpan transgressive manual** | Numbered rules that get stranger, facts stated flatly, one refrain that gains weight, insider technical knowledge as intimacy. Light-hearted: no gore, violence, self-harm or cruelty. |
| **Plainspoken humane absurdist** | Short declarative sentences, small hand-drawn-feeling ASCII diagrams, gentle sad jokes about how things are, kindness underneath |
| **Corporate-pop commercial satire** | Relentlessly upbeat marketing, invented jingles, "as seen on", employee of the month, uniform policy, a bright smile with something slightly wrong behind it. It's selling reality's maintenance contract. |

### Do and don't

| Don't | Do |
|---|---|
| "Ah yes, the Crunch key, let's just say it's a real blast!" | "**To start: hold the Big Crunch key.** There's also a Crunch slider. They've met." |
| Burying the action: "Should you feel the urge to perhaps pinch..." | "**Two fingers, pinch in.** Void at the midpoint." |
| A generic joke that fits any app: "Warning: may cause fun!" | A joke only this machine can make: "A kick is still a kick, by decree." |
| Ending every paragraph on a quip | Letting a plain paragraph be plain, so the next joke lands |
| "This universe is fake, and so are you." | "Everything outside the tab is somebody else's ticket." |
| "It sounds incredible on any phone." | "Nobody has measured this on your phone, including me." |

Avoid generic AI-humour tics: "Ah, yes", "spoiler alert", "let's just say", repeated "(don't ask)". Vary the rhythm. It must also work read straight through as comedy.

### Canon: running gags and story

Keep these consistent. Add to this list when you add to them.

| Thread | Canon |
|---|---|
| **The firm** | Liminal Sonic Devices, Reality Maintenance & Sundry. "Reality" is a product line name, says Legal. It runs in a browser tab. |
| **The intern** | Twenty-three weeks in. Hired to refill the toner, and there's no printer. Certificate in Spreadsheets (Intermediate). Holds 17 of 23 org chart boxes: Documentation, Marketing, Compliance, Morale and more. Employee of the Month, five months running. Line manager is a vacancy. |
| **The refrain** | **"Twenty-three is what we have."** The company motto. Use it sparingly, after a real limit. It ends with "It's enough for a kick." Don't overuse it, or replace it. |
| **FT5** | A distant legend. Notes on masking tape and slips inside the equipment, terse and slightly worried, signed FT5. Never answer who built it, whether FT5 is reliable, or what's Outside ([18](18-lore.md)). Never reveal anything beyond doc 18's public rules. |
| **Facilities** | A person. Walks through weekly with a torch. Speaks in single lowercase words in pencil, signed "F." Their first spoken sentence is at the end: "You wrote it down." Don't give them another. |
| **Compliance** | The intern, in footnotes, arguing with the intern. Has moved its desk. |
| **The Queue** | The ticketing system. It only issues multiples of 23, and nobody configured it to. |
| **The mug** | Coffee machine fills only returned mugs. 23 hooks, 22 mugs. The intern drinks from a measuring jug. The mug comes back in the last memo. |
| **The wall planner** | The source of most of the firm's guidance |
| **The org chart** | Laminated, in an alcove by the lifts. Somebody leaves a biscuit on Fridays. Don't read it aloud. |
| **Site Rules** | Exactly 23, scattered at section ends, getting stranger. 19 is removed for servicing. 23 is "See above", at the very end. Don't add a 24th. New text goes without a rule, or swaps one in only if a rule's subject is removed. |
| **The jingle** | "Twenty-three, twenty-three, that's the most there'll ever be! Claim one, share one, give it back: nothing's lost but what you lack!" |
| **Footnotes** | Bracketed and numbered, directly after the paragraph, so they read in order on a phone |
| **Backordered** | The word for anything unbuilt |
| **Déjà vu** | Its paragraph is printed twice. Warranty clause 2 lists it twice. Don't fix this. |
| **Running count** | Section 13 lists things that are 23. Add new ones. Only true ones. |
| **The boxes** | New chips turn up in unmarked boxes on the kitchen counter, with FT5's tape inside. Nobody delivers here. The intern signs, as Goods In, because F. wrote *sign.* on the box. The intern is still the only one here. The video chips came the same way, three and then two. Every chip is now in. The datasheets (D54) didn't come in a box: the Bay prints them from the chips. The three Stream energies came in one more, FT5's tape reading *handle with tongs*; the intern used the salad servers. |
| **Operator 24** | Ticket #0552, kept open forever, plus short unexplained mentions: footnotes [14] and [16], the Bay's DAUGHTERBOARD line, the messages table, the glossary. Nobody can account for it. Never connect it to touch, a finger, the screen, the reader or the outside, and never answer it. Don't connect it to the pip's lighting. |
| **Hidden in the guide (don't fix, don't list for players)** | #0552 is 23 × 24, unstated. Footnote [16]'s 0x18 is 24. The first letters of the seven closed-ticket lines in Section 17 spell LEAVE IT: keep the order, and keep those opening words. |
| **The ending** | The handover memo to the next intern, in Section 18, followed by the warranty's end. **It stays last.** Nothing goes after it but the changelog. The final line of the memo is "It's enough for a kick." |

**Tickets as of this build.** Each maps to something real. When the real thing changes, close the ticket in voice and fix the instruction. Keep to multiples of 23.

| Ticket | Subject | Real thing behind it |
|---|---|---|
| #0023 | Extra pip | The 24th pip in X-Ray. **Stays open forever.** |
| #0046 | Keeper won't let go of the kick | The Keeper. Closed: Keeper is right. |
| #0069 | Mug | Story. Closes in the handover memo. |
| #0092 | Two things called Crunch | Closed: the key reads Big Crunch. |
| #0115 | Threshold says cross with no B | Closed: the panel and the slider say to choose a B. |
| #0138 | Blank row | The Visitor table's blank row. **Stays open forever.** |
| #0161 | Sound B and Arcade Cathedral | Closed: Sound B is real, and slot 02 plays Halcyon and Sparrow. |
| #0184 | Rollback slot has no handle | Closed (Session 6): `swapRollback`, ROLLBACK in `SettingsSheet.svelte` |
| #0207 | Shake to Reseat | Closed (Session 6): `src/app/shake.ts`, opt-in in the SERVICE MENU |
| #0230 | Ghost capture says nothing | Closed: `CAPTURE_EMPTY`, `CAPTURE_FULL` in `bay.ts`. |
| #0253 | Tempo slider range | Closed: slider 40 to 190; widened to 20 to 330 in Session 7 (owner). |
| #0276 | PATCH names on Sparrow | Closed: `patchNamesOf`, `chipForObject` in `chip-controls.ts`. |
| #0299 | Edits on an unseated chip | Closed: `unseated` edits save in the Cartridge. |
| #0322 | PATCH on the anchor does nothing | Closed: the anchor's ring has no PATCH (`ringItems` in `inspector.ts`), since its drums are the kit's role recipes and the Governor never patches the anchor. PATCH BY KIND still skips it, and the guide says so. Closed in a dated field note in Section 17, after the LEAVE IT lines. |
| #0552 | OPERATOR 24 ... NO RESPONSE | `bootText` in `bay.ts`. **Stays open forever.** 552 is 23 × 24. |
| #2323 | Wrong black | Closed. Every Dimension has its own void tint. 2323 is 23 × 101. |

**After the ending.** The story has finished, and the guide keeps growing. Body text stays in the same voice, as though the intern's notes are being kept up from the van. A later writer may add short dated field notes to Section 17, ahead of the ticket table. Don't undo the ending, don't bring Facilities back to speak, and don't resolve #0023 or #0138.

## Section structure

| § | Section | Holds |
|---|---|---|
| Top | Control block and opening memo | Build the guide matches. The premise, and the reassurance about the tab. |
| 1 | If You Read Nothing Else | One page, as a late-night ad. Links out to safety. |
| 2 | The First Minute | Without spoiling discovery |
| 3 | Safety | Plain |
| 4 | The World | Matter, cooling, rings, parking, Pulsar |
| 5 | Touching Things | Gestures with thresholds, collisions, orbits, Crunch, Hold, Panic |
| 6 | The Interface | Strip, glyphs, Deck, Action Row, Inspector |
| 7 | The Panels | Time, Chip, Laws, Dimensions, Dice, SERVICE MENU, Bare, X-Ray |
| 8 | Music, in Plain Words | Governor, Leash, Keeper, Pressure, Tides, Epochs, Ghosts, the 23 |
| 9 | The Hardware | One subsection per built chip |
| 10 | Things That Go Wrong on Purpose | Corruption, Reseat, Déjà vu, Visitors |
| 11 | Saving | Cartridges, autosave, links, every message |
| 12 | Desktop Keys | Complete key table |
| 13 | Running Count | Things that are 23 |
| 14 | Accessibility | Written close to plain |
| 15 | Troubleshooting | Numbered steps |
| 16 | Glossary | Player-facing words |
| 17 | Open Tickets, Closed Tickets | Ticket table, then #2323's resolution |
| 18 | Warranty | Warranty, handover memo, final Site Rule, changelog |

Text only: no images. **ASCII diagrams fit in about 70 columns and read on a phone.** Tables are welcome for reference.

## How to add new things

Every new thing states what the player touches, what happens and why they'd want it. Then add it to the glossary if it has a new word, and to the coverage table.

### A new chip

Goes in Section 9, and update the Hardware Bay text and the Dimension notes in Section 8.

- **Heading:** name, part number from `bay.ts`, its tray note as a quote
- **Its 23:** what they are, and what a voice or object costs
- **How to play it:** what to do differently on this chip, with an action in bold. Describe what it does. Don't say it sounds good.
- **Adjustments:** a table of each label from its descriptor (`parameters`), with what it does
- **Bench Work:** its patch fields, and which ones change the most, if it has any
- **Kits:** names from `bay.ts`
- **Corruption:** what goes wrong on it, in a sentence
- **Which Dimensions now use it by default.** Check `resolveChips`, and remove the "backordered" lines.

### A new Visitor

Goes in the Section 10 table. **Keep the blank row last,** and fix the count of NOT YET SEEN.

- **What it does**, in concrete terms and numbers from `src/visitors/`
- **Sound**
- **Working with it:** bold actions a player can take, confirmed in the code
- **Any Inspector items beyond PIN, SEED, DISMISS**
- **Fnord** gets no entry, whatever else changes.

### A new panel or panel section

Goes in Section 7, and the screen map in Section 6 if it has a new corner.

- **Where it is,** exact label, and how to open and close it
- **A table of every control:** real label, range or options, what it does, why you'd touch it
- **Anything that lands on a beat or a bar,** stated
- **Keyboard path,** if it has one

### A new gesture or key

Goes in the Section 5 tables and Section 12, and the Section 1 table if it's central.

- **Exact conditions** from `src/input/params.ts` and `recognizer.ts`: time, distance, speed
- **Result,** in matter or action
- **The desktop equivalent** (rule 11), and touch equivalent for a key
- **Conflicts:** what it might be mistaken for

### A new Style or Dimension

There's one row per Dimension in Section 8, and 23 is the number. A change to one edits its row.

- **Slot, Dimension name, Style name, BPM,** all from `src/data/`
- **What it does:** key and scale, Laws that matter, Taboos in plain words, and anything surprising (no drums, Corruption by default)
- **Chips actually used in this build,** after fallback, if not Halcyon and Nebula
- **The intern's note:** one line, specific to this Style's Law. Not a generic joke.

### A new message or fault

Add a row to the messages table in Section 11. State the exact text, what it means and what to do, with the action in bold.

## Coverage table

**Use this to find what to update.** "Checked" is the build this row was last read against. Update it when you re-check.

| Feature | Guide § | Source of truth | Checked |
|---|---|---|---|
| Safe Light behaviour, off-switch, warning | 3, 7 | `src/safety/safelight.ts`, `safelight-math.ts`, `src/ui/SettingsSheet.svelte`, `src/ui/settings.ts` | f7e7edb |
| Limiter and first-run volume | 3 | `src/safety/limiter.ts`, `src/ui/settings.ts` | f7e7edb |
| Panic | 3, 5, 6 | `src/world/world.ts` (`panic`), `src/world/sim-core.ts`, `src/ui/OperatorStrip.svelte`, `src/input/keys.ts` | f7e7edb |
| First minute, glyph delay | 2, 6 | `src/ui/bridge.ts`, `src/ui/CornerGlyphs.svelte`, `src/world/world.ts` | f7e7edb |
| Seven kinds of matter, limits | 1, 4 | `src/core/types.ts` (`LIMITS`), `src/world/world.ts` | f7e7edb |
| Cooling, Heat | 4, 6 | `src/world/tuning.ts`, `src/world/world.ts` | f7e7edb |
| Rings, parking, capture bands | 4 | `src/world/world.ts`, `src/governor/governor.ts` (`captureBand`, `parkOffAt`) | f7e7edb |
| Pulsar, anchor, rates, dial | 4, 6 | `src/world/world.ts` (`electAnchor`), `src/input/recognizer.ts`, `src/input/hittest.ts`, `src/ui/inspector.ts` | f7e7edb |
| Touch gestures and thresholds | 1, 5 | `src/input/recognizer.ts`, `src/input/params.ts`, `src/input/hittest.ts` | f7e7edb |
| Fuse, split | 5 | `src/world/world.ts`, `src/world/tuning.ts` | f7e7edb |
| Orbit tuning, beat steering | 5 | `src/world/world.ts`, `src/governor/governor.ts` | f7e7edb |
| Big Crunch, Bang, Hold | 5 | `src/world/world.ts`, `src/ui/MacroDeck.svelte`, `src/input/keys.ts` | 13cf216 |
| Annihilation shock ring, per video chip | 5 | `src/chips/video/shock.ts`, each chip's renderer (`nebula/scene.ts`, `prism/ppu.ts`, `cathode/beam.ts`, `glyph/raster.ts`, `copper/list.ts`, `horizon/scene.ts`, `silt/lcd.ts`) | build/s7 |
| Operator Strip | 6 | `src/ui/OperatorStrip.svelte` | 13cf216 |
| Corner glyphs, Workbench | 6 | `src/ui/CornerGlyphs.svelte`, `src/ui/Panel.svelte`, `src/ui/groove.ts` | f7e7edb |
| Macro Deck, macros, Action Row (MAP key included) | 6 | `src/ui/MacroDeck.svelte`, `src/ui/controls/ActionKey.svelte`, `src/ui/controls/PhysSlider.svelte` | build/s8 (MAP row; rest 13cf216) |
| Inspector, all items (no PATCH on the anchor) | 6, 10 | `src/ui/inspector.ts` (`ringItems`), `src/ui/Inspector.svelte`, `src/governor/governor.ts` (`sendPatch`) | build/s5 |
| Time panel, Capture, Ghost list, Flight Plan | 7 | `src/ui/panels/TimePanel.svelte`, `src/ui/groove.ts`, `src/world/ghosts.ts` | 13cf216 |
| Chip panel, Hardware Bay, kits (the selected socket's names), Mix, Stress, Hack Library | 7 | `src/ui/panels/ChipPanel.svelte`, `src/ui/bay.ts` (`kitChip`) | build/s5 |
| Swap and drag between sound sockets | 7, 11 | `src/ui/bay.ts` (`swapIntents`, `dropSocket`), `src/ui/panels/ChipPanel.svelte`, `src/governor/governor.ts` (`pendingSwap`, `installChips`) | build/s5 |
| ADJUSTMENTS, BENCH WORK, FACTORY SETTINGS | 7, 9 | `src/ui/panels/ChipControls.svelte`, `src/ui/chip-controls.ts`, `src/chips/sound/*/panel.ts` | 13cf216 |
| Laws panel (Edges goes to Wrap when the field opens) | 4, 7 | `src/ui/panels/LawsPanel.svelte`, `src/world/sim-core.ts` (`setField`) | build/s8 (Edges row; rest f7e7edb) |
| Dimensions panel, Threshold pair, cast, To file, WAV | 7, 11 | `src/ui/panels/DimensionsPanel.svelte`, `src/governor/threshold.ts`, `src/governor/governor.ts` | 13cf216 |
| Dice (CHIP keeps the Bay's shape) | 6, 7 | `src/governor/dice.ts` (`rollChips`), `src/ui/MacroDeck.svelte`, `src/ui/groove.ts` | build/s5 |
| SERVICE MENU (High contrast reaches the glints) | 7, 14 | `src/ui/SettingsSheet.svelte`, `src/ui/settings.ts` | f7e7edb (High contrast row build/s8) |
| Bare view | 7 | `src/ui/UIRoot.svelte`, `src/ui/bridge.ts` | f7e7edb |
| X-Ray view, 24th pip | 6, 7 | `src/ui/xray/index.ts`. **Hard limit 1 applies.** Never mention the OP 24 row or Socket 24 (D53). | 13cf216 |
| Leash values | 8 | `src/core/types.ts`, `src/governor/governor.ts`, [23](23-music-and-audio-spec.md) | f7e7edb |
| Keeper | 8 | `src/governor/governor.ts`, `src/chips/sound/*/*.ts` (`keeperUnits`) | 13cf216 |
| Pressure | 8 | `src/audio/pool.ts`, [23](23-music-and-audio-spec.md) | f7e7edb |
| Tides, Epochs | 8 | `src/governor/governor.ts`, `src/data/styles/index.ts` | f7e7edb |
| Styles and Dimensions table, each Dimension's video chip and Console | 8 | `src/data/styles/index.ts`, `src/data/dimensions/index.ts` (`session5Chips`, `resolveChips`, `CONSOLES`), `src/app/chips.ts` (`BUILT_CHIPS`) | d8afffa |
| Halcyon | 9 | `src/chips/sound/halcyon/`, `src/ui/bay.ts`, `src/governor/classify.ts` | 13cf216 |
| Sparrow | 9 | `src/chips/sound/sparrow/`, `src/ui/bay.ts`, `src/governor/classify.ts` | 13cf216 |
| Tin Whisker | 9 | `src/chips/sound/tinwhisker/`, `src/ui/bay.ts` | 13cf216 |
| Mnemosyne, Void capture routing | 9 | `src/chips/sound/mnemosyne/`, `src/ui/bay.ts`, `src/audio/socket-host.ts` (`dacChip`) | 13cf216 |
| Marrow, filter curve | 9, 15 | `src/chips/sound/marrow/`, `src/ui/bay.ts` | 13cf216 |
| Psalm | 9 | `src/chips/sound/psalm/`, `src/ui/bay.ts` | 13cf216 |
| Dust (incl. the Bang letting go of the level-follower) | 9 | `src/chips/sound/dust/`, `src/ui/bay.ts` | build/s7 |
| Sound B, SPLIT, routing | 6, 7, 12 | `src/ui/panels/ChipPanel.svelte`, `src/ui/panels/SplitControl.svelte`, `src/ui/chip-controls.ts` (`chipForObject`), `src/audio/bus.ts` (output colour by share) | 13cf216 |
| Threshold crossing by pips, pinned B, Bay changes mid-crossing (Swap keeps the walk) | 7 | `src/governor/threshold.ts` (`crossingSeats`), `src/governor/governor.ts` (`seatCrossing`, `stepCrossing`, `installChips`) | build/s5 |
| Consoles (all eight seatable) | 7 | `src/data/consoles.ts`, `src/ui/bay.ts` (`consoleName`, `CONSOLE_BOOT`), `src/ui/panels/ChipPanel.svelte` | d8afffa |
| Cross-Bus, Psalm + Glyph fragments, what each video chip keeps in memory | 7, 9 | `src/data/cross-bus.ts` (`CROSS_BUS`, `VIDEO_MEMORY`), `src/chips/video/glyph/words.ts` | d8afffa |
| Halcyon + Prism Cross-Bus | 7, 9 | `src/data/cross-bus.ts` (`PALETTE_MIRRORS`), `src/chips/video/prism/mirror.ts` | 067f89e |
| X-Ray NOTE row | 7, 11, 15 | `src/storage/chip-versions.ts`, `src/ui/xray/index.ts` | 13cf216 |
| Hardware Bay video stock (all seven in the tray) | 7, 9 | `src/app/chips.ts` (`BUILT_CHIPS`), `src/ui/bay.ts` (`VIDEO_CHIPS`, `chipAbbr`), `src/ui/panels/ChipPanel.svelte` (NOT FABRICATED) | d8afffa |
| Hardware Bay row II (28): fourteen outlines, NOT FABRICATED, no datasheet; rows slide sideways on a phone | 7 | `src/ui/bay.ts` (`trayRows`, the second-row catalogue), `src/data/dimensions/index.ts` (`SECOND_ROW_BUILT`), `src/ui/panels/ChipPanel.svelte` (`.trow`, `.unfit`) | build/s8 |
| Nebula | 9, 15 | `src/chips/video/nebula/`, `src/ui/bay.ts`, [17](17-video-chips.md) | d8afffa |
| Glyph | 9 | `src/chips/video/glyph/`, `src/ui/bay.ts`, [17](17-video-chips.md) | f7e7edb |
| Prism | 8, 9, 15, 16 | `src/chips/video/prism/`, `src/ui/bay.ts`, [17](17-video-chips.md) | 067f89e (stock lines d8afffa) |
| Cathode's PHOSPHOR and SCOPE controls (LSD-VB23 ADJUSTMENTS, D55) | 7, 8, 9, 15, 16 | `src/chips/video/cathode/controls.ts` (`$8802`, `$8803`), `src/chips/video/controls.ts`, `src/ui/panels/VideoControls.svelte`, `src/memory/chip-edits.ts` (`videoEdits`), [17](17-video-chips.md) | build/s5 (stock lines d8afffa) |
| Horizon | 8, 9, 10 | `src/chips/video/horizon/`, `src/ui/bay.ts`, [17](17-video-chips.md) | 067f89e (stock lines d8afffa) |
| Copper | 7, 8, 9, 13, 15, 16 | `src/chips/video/copper/` (`list.ts`, `program.ts`), `src/ui/bay.ts`, [17](17-video-chips.md) | d8afffa |
| Silt | 7, 8, 9, 13, 14, 15, 16 | `src/chips/video/silt/` (`lcd.ts`, `table.ts`, `shaders.ts`), `src/ui/bay.ts`, [17](17-video-chips.md) | d8afffa |
| Tin Whisker + Copper Cross-Bus (the wire flips line colours; Reduced motion slows it) | 7, 9 | `src/data/cross-bus.ts` (`CROSS_BUS` row, `CROSS_WIRE_*`), `src/chips/sound/tinwhisker/tinwhisker.ts` (`tap`, `setCrossBus`), `src/chips/video/copper/wire.ts`, `src/chips/video/copper/program.ts` (`CP.wireMask`) | build/s5 |
| Chip datasheets: DATASHEET in the Bay, the browser, CLOSE / Escape / < > / [ ] | 7, 9 | `src/ui/datasheet/` (`sheet.ts`, `Datasheet.svelte`, `DatasheetButton.svelte`, `open.ts`), `src/ui/panels/ChipPanel.svelte`, D54 in [10](10-decisions.md). **Never list the sheets' eggs.** | 7c7fc0c + datasheets |
| Corruption stages, Leash limits | 10 | `src/memory/corruption.ts`, `src/ui/bay.ts`, `src/ui/FaultStrip.svelte` | f7e7edb |
| Mutiny (stage 4) and the Fake Crash (stage 5), its safety behaviour | 3, 10, 15 | `src/memory/corruption.ts`, `src/render/fake-crash.ts`, `src/render/core.ts`, `src/audio/socket-host.ts` (`SocketOp.fakeCrash`), `src/ui/bay.ts` (`bootText` `crash`) | 067f89e |
| Fault lines with addresses | 10 | `src/memory/corruption-faults.ts` (`FAULT_CODES`), `src/ui/bay.ts`, `src/ui/FaultStrip.svelte`. **Never list the rare fault readings (D53).** | 067f89e |
| Reseat, healing | 10 | `src/governor/governor.ts`, `src/memory/working-memory.ts`, `src/ui/bay.ts` | f7e7edb |
| Déjà vu | 10 | `src/memory/corruption.ts` | f7e7edb |
| Visitor bands, touches | 10 | `src/visitors/types.ts`, `src/visitors/director.ts`, `src/visitors/base.ts` | f7e7edb |
| The Saucer | 10 | `src/visitors/saucer.ts`, `src/visitors/director.ts` | f7e7edb |
| The Surveyor | 10 | `src/visitors/surveyor.ts` | f7e7edb |
| The Swarm | 10 | `src/visitors/swarm.ts`, `src/chips/video/shared.ts` (`swarmMote`) | 067f89e |
| The Mimic | 10 | `src/visitors/mimic.ts` | 067f89e |
| The Gardener | 10 | `src/visitors/gardener.ts` | 067f89e |
| The Hive | 10 | `src/visitors/hive.ts`, `src/chips/video/shared.ts` (`hiveLive`, `hiveCellPos`) | 067f89e |
| The Oracle, Oracle UNDO (Inspector and Laws panel) | 6, 7, 10 | `src/visitors/oracle.ts`, `src/ui/inspector.ts`, `src/ui/panels/LawsPanel.svelte` (`SH.oracleUndo`, `Intent.undoOracle`) | 067f89e |
| The Parasite | 10 | `src/visitors/parasite.ts`, `src/governor/visitors.ts` (`drainGain`) | 067f89e |
| Swarm and Hive drawing per video chip (only Nebula, Glyph, Horizon draw flock and cells) | 10 | `src/chips/video/nebula/scene.ts`, `src/chips/video/glyph/`, `src/chips/video/horizon/` | d8afffa |
| Attract Mode | 10 | `src/visitors/director.ts` (`SH.attract`), `src/core/protocol.ts` | 067f89e |
| Visitor cast lights, remembered per device | 7, 10 | `src/ui/visitor-seen.ts` (`lsd23.seen.v1`), `src/ui/panels/DimensionsPanel.svelte`. **Fnord never gets a light or a name.** | 067f89e |
| Cartridges, share links, files | 11 | `src/ui/cartridges.ts`, `src/storage/cartridge.ts`, `src/storage/db.ts` | 13cf216 |
| Autosave, returning-visit heartbeat | 2, 11 | `src/app/main.ts`, `src/storage/db.ts`, `src/world/sim-core.ts` (`heartbeatIfEmpty`), `src/world/sim-worker.ts` | 067f89e |
| Messages and fault screens | 11 | `src/ui/panels/DimensionsPanel.svelte`, `src/ui/FaultScreen.svelte`, `src/app/main.ts` | 13cf216 |
| Desktop keys, hover, wheel (M, Home, right-drag String only from an object, middle-drag, wheel zoom on empty space, trackpad pinch in Map mode) | 4, 12 | `src/input/keys.ts`, `src/input/pointer.ts` (`navKey`, `onDown`, `onWheel`), `src/input/navigation.ts`, `src/ui/UIRoot.svelte` | build/s8 |
| Gamepad (no navigation; plays in Map mode) | 12 | `src/input/gamepad.ts` | build/s8 |
| MIDI in, SERVICE MENU toggle | 7, 12, 15 | `src/input/midi.ts`, `src/ui/SettingsSheet.svelte`, `src/ui/settings.ts` | 067f89e |
| Tilt gravity | 7, 15 | `src/input/tilt.ts`, `src/ui/panels/LawsPanel.svelte`, `src/world/world.ts` (`setTilt`) | 067f89e |
| Service Manual link | 7, 16 | `public/service-manual.html`, `src/ui/SettingsSheet.svelte`, `src/data/lore.ts`. **Never quote or describe Appendix Z.** | 067f89e |
| One-Finger Mode | 14 | `src/input/recognizer.ts`, `src/ui/MacroDeck.svelte` | 13cf216 |
| Colour-independent shapes | 14 | `design/07-visual-language.md`, `src/ui/OperatorStrip.svelte` | 13cf216 |
| Reduced motion, contrast, glyph size | 14 | `src/ui/settings.ts`, `src/safety/safelight-math.ts` | f7e7edb |
| Phone troubleshooting | 15 | `docs/PHONE-TESTING.md` | f7e7edb |
| Adaptive quality | 15 | `src/render/quality.ts` | 13cf216 |
| Stream energies: energy key (PLS, FIR, BLT, ACD) and V, Inspector ENERGY, let-go Stream head held for the Inspector, movement, interactions, pools, arcs, cooling, drawing by shape | 1, 4, 5, 6, 11, 12, 14, 16 | `src/world/energy.ts`, `src/memory/energies.ts`, `src/ui/energy.ts`, `src/ui/inspector.ts`, `src/chips/video/energy-shapes.ts` (also `src/input/hittest.ts`, `src/input/keys.ts`, `src/ui/MacroDeck.svelte`) | build/s7 |
| Pause (Action Row, P, veil), Full screen switch, INSTALL THIS UNIT always present with directions, corner glyphs never fully fade | 6, 7, 12, 16 | `src/ui/PauseVeil.svelte`, `src/ui/install.ts`, `src/ui/SettingsSheet.svelte`, `src/ui/CornerGlyphs.svelte`, `src/ui/bridge.ts` (`actions.pause`, `actions.fullscreen`), `src/app/main.ts` (`onPause`), `src/input/keys.ts` (P) | build/s7 |
| The field: opening on first navigation, Edges to Wrap, the seam, rings per tile, pitch folded into E1–C8 outside Home's height, what stays at Home | 4, 5, 7 | `src/core/camera.ts` (`FIELD_TILES`), `src/world/world.ts` (`setField`, `seam`), `src/world/sim-core.ts` (`setField`), `src/governor/pitch.ts` (`pitchInField`) | build/s8 |
| Map mode, MAP and HOME keys, the frame, pan with momentum, pinch zoom 0.33×–3×, 1× settle and pixel-chip steps, double-tap Home, Pause, matter keys swallowed | 1, 5, 6, 12, 15 | `src/input/navigation.ts` (`NAV`, `Navigator`), `src/input/pointer.ts`, `src/core/camera.ts` (`ZOOM_*`, `HOME_S`, `PIXEL_ZOOM_STEPS`), `src/ui/NavKeys.svelte`, `src/ui/navigation.ts`, `src/ui/bridge.ts` (`mapChanged`) | build/s8 |
| Matter made at a zoom: the same size and speed as at 1× (only positions go through the camera) | 5 | `src/core/view.ts` (`intentToWorld`, `PAYLOAD`) | build/s8 |
| Hearing from the camera: pan, distance fall-off in home-screen long sides (nothing in the field ever silent), narrowing zoomed out, unplaced blips and Bang | 4, 15 | `src/core/camera.ts` (`placeSound`, `distanceGain`, `cameraPan`), `src/governor/camera-requests.ts` | build/s8 |
| Glints (shape, size by loudness, slew, High contrast, Reduced motion, before Safe Light) | 3, 4, 7, 14 | `src/render/glints.ts`, `src/render/camera-host.ts`. **Never state the glint cap: it's 24.** | build/s8 |
| Each video chip with the view moved; rings across the seam and the Bang at Home on every chip | 5, 9, 15 | `src/render/camera-host.ts`, `src/chips/video/pixel-camera.ts`, `src/chips/video/view-anchor.ts`, `src/chips/video/nebula/`, `cathode/`, `copper/`, `horizon/` (`chip-camera.ts`), `glyph/`, `prism/`, `silt/` | build/s8 (seam rings and the Bang on every chip: marked `verify: s8-finish` in the guide) |
| Cartridges and autosave keep an open field and the camera | 11 | `src/storage/cartridge.ts` (`field`, format 3), `src/app/main.ts` | build/s8 |

## Checking accuracy before a release

The release checklist in [09](09-roadmap-and-experiments.md) requires this.

1. **Read against the code.** Go through the coverage table, row by row, with the guide open beside the source file. Update "Checked".
2. **Labels and keys.** Search the UI source for each quoted label, and read `KEY_MAP` in `src/input/keys.ts` against Section 12. Every label in the guide must appear on screen in the same spelling.
3. **Numbers.** Read `src/input/params.ts`, `src/world/tuning.ts` and `src/visitors/types.ts` against every stated threshold. Check the 23 Dimension rows against `src/data/`.
4. **Messages.** Search the source for every `say(`, `notice(` and fault text. Each one a player can see has a row.
5. **Limits pass.** Search the guide for "24" (it may appear as an unexplained technical reference, D53, or the real 24 px pinch threshold, but never connected to touch, the screen or the reader), the names of unbuilt Visitors, real trademark names, and anything borrowed from an influence. Read Section 3 aloud and ask whether anything in it is unclear.
6. **Walk it on a real device.** With the guide in hand, on a phone and on a desktop, follow every bold instruction. If an instruction doesn't produce what it says, either the guide or the build is wrong.
7. **No claims about feel.** Remove any claim that something sounds good, feels fast or runs well, unless the owner has said so in a checkpoint ([24](24-test-plan.md)). Agents can't verify these.
8. **Report it.** Record the check and any differences found in the build log. Never mark a human checkpoint passed on the strength of this.

## Changelog convention

The control block at the top of the guide and the changelog table at its end carry the build.

- **The revision is always "23 (of N)".** N goes up by one with each change to the guide. It's a joke, and it also gives you a real count.
- **`MATCHES`** in the control block is the version and commit of the build last checked against.
- **Each change adds one row:** revision, build, then what changed, in a plain sentence naming the features and sections. Written straight, even though it sits in the guide. It's there so that a reader can tell what's new.
- **Fixes to the guide alone** still add a row, and say so.
- **In the build log,** note the guide changed in the entry for the feature, and any conflict you found between code and docs.
