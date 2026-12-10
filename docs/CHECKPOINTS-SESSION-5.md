# Checkpoint Pack 5 (Session 5: the Dimension opens up)

Run `npm run phone` (or keep `npm run dev:lan` going), then open `https://192.168.219.13:5223/` on your phone. Setup and troubleshooting are in [PHONE-TESTING.md](PHONE-TESTING.md). Nothing here is marked as passed. **Nobody has seen or heard any of this on a real screen:** everything was checked by numbers, tests and headless screenshots only.

**Good to know first:** every chip in the design is now built, so Dimensions open on their own video chip as well as their sound chip. Many will look nothing like your last session.

## 0. Your "only a click" report

- Reload, tap once. **Within a bar you should hear the heartbeat Pulsar's kick pattern and see it firing rings.** If your saved world had no Pulsar, it now comes back on the first touch.
- **If it's still only a click while a Pulsar is visible,** tell me the device, the browser and the URL. That would be a different fault, and I couldn't reproduce it here.
- To start completely fresh: clear the site's data in the browser, and you get the first-visit start.

## H15: Does each video chip make you want to play differently?

Open **Chip panel → Hardware Bay**, tap **VIDEO**, and tap the chip. Or open a Dimension that starts on it. **Keep, tune or cut each one.**

### Prism (PRI): tiles and sprites
*Try 02 Arcade Cathedral, 10 Bounce Cellar or 18 Iron Gallop.*
- Crowd one horizontal line with Masses. Sprites take turns, so things flicker. **Charming or annoying?** Try it with Safe Light on and off (6 vs 20 turns a second).
- On Arcade Cathedral (Halcyon in Sound A), edit a patch and watch the colours shift. That's the Cross-Bus.

### Cathode (CAT): vector beam
*Try 06 Accretion, 07 Squelch Orbit, 09 Chrome Signal or 22 Slow Phase.*
- Pile things on until the beam runs short. The picture dims and redraws in a roll. **Does that read as the machine straining, or as broken?**
- **Chip panel → tap VIDEO → LSD-VB23 ADJUSTMENTS:** try each PHOSPHOR colour, and SCOPE: Off, Overlay, and Scope (the sound's trace bright, the world faint behind it at 20%). **Is 20% too faint or too strong?**

### Copper (COP): raster bars
*Try 03 Row Zero or 16 Cartridge Burn.*
- Hold a pad and play a melody. Every voice is a band of bars at its height. **Hypnotic, or too busy?**
- Fire several Pulsars. Rings cost writes per line, so colours streak sideways. Copper is the heaviest chip on the processor: **watch for stutter on your phone.**

### Horizon (HOR): low-poly 3D
*Try 04 Neon Tomorrow, 13 Slow Collapse or 21 Endless Road.*
- This is the chip with the least checking. It renders in the browser test, but no one has looked at it closely. **Does "further up the screen is further away" feel natural when you touch?** Does it feel comfortable to watch?
- Kick: the whole floor should lift. Bang: everything shatters into facets and comes home.

### Silt (SIL): slow LCD
*Try 01 Coin Slot, 15 Dust Crate or 17 No Permission.*
- Move things fast. They smear and tear, because it can only redraw 23 rows per tick. **Lovely or muddy?**
- The guide now presents Silt as the calm, low-stimulation option (D56). **Does it feel calmer to you?**

## The Visitors (Ten-Minute Test per Visitor, 12)

Raise **Strangeness** high in the Macro Deck and play for a while. Visitors arrive by themselves; each one's light comes on in **VISITOR CAST** when you've met it.
- **Swarm:** a flock that follows your finger. Lure it across Strings.
- **Mimic:** play a short phrase, stop for a bar. It answers in your style, getting more wrong each time.
- **Gardener:** grows branching Strings that play arpeggios. Prune them.
- **Hive:** cells living on the Beat Rings. Tap to add or kill cells.
- **Oracle:** rare; a deep bell, then one Law, chord or pattern step changes. **The Laws panel shows UNDO** while you can put it back.
- **Parasite:** latches onto a Mass, drains it and spreads Corruption. Shake it off by moving the host fast.
- **The question for each:** is it fun, and does it feel like it belongs?

### Attract Mode
Leave it alone for about **2 minutes 20 seconds** while it's playing. It should start performing by itself, with friendly Visitors. Touch to take it back. **Does it make you want to pick it up again?**

## Corruption stages 4 and 5

Only Arcade Cathedral (02), Cartridge Burn (16), No Permission (17) and Bad Sector (19) can go this far. Strangeness at 0.8 or more, the Leash at 0.5 or looser, and wait.
- **Mutiny:** programs overwrite their neighbours. Sounds start borrowing each other's behaviour.
- **Fake Crash:** the screen freezes into a dim tile mosaic with a buzz for one or two bars, then it "reboots" (WARM START ... NOTHING HAPPENED) and everything is healed. Touch it while it's down: you'll see the live world through a hole.
- **Does the Fake Crash scare you in a good way, or just make you think it broke?** Does anything about it feel uncomfortable to look at?

## New controls

- **Tilt:** Laws panel → Gravity → Tilt. Tilt the phone. Does gravity go the right way in portrait **and** landscape?
- **Gamepad** (if you have one): sticks are two fingers; A or LB is one finger, RB the other. X Sparks, Y Pulsar, hold B for a Void.
- **MIDI** (if you have a keyboard): SERVICE MENU → MIDI in. Notes 36–58 strike your objects; other notes make Pulses.

## Added later this session

- **Panels scroll** on a vertical swipe, even starting on a slider. A sideways drag moves the slider; a tap jumps it. Try the Chip panel, Laws, Time, Settings, and the Macro Deck in portrait. (Restart the dev server with `--force` if it still behaves the old way.)
- **Datasheets:** Hardware Bay → DATASHEET. Browse all 14 chips with < and >. Does it read like a real spec sheet? Do the four buttons in that row fit on your phone?
- **Swap:** with two sound chips seated, tap **Swap**, or drag one socket's chip onto the other. Each keeps its share and pin. Expect a double clunk.
- **Kit row** names the chip it's showing (KIT: SPARROW). **Dice CHIP** no longer empties Sound B.
- **Tin Whisker + Copper:** seat both (Cartridge Burn opens on them) and watch for a blue shimmer on the bars from the wire.
- **Safe Light** now holds back anything about to flash, cell by cell, from the first frame. On very busy scenes you may see small patches freeze for a frame. **Is that noticeable or distracting?**
- **Panic** now clears Visitors too: they leave and take what they planted.
- **Export** says TAPE DROPOUT if it ever loses audio, instead of losing it silently.

## Small things to notice

- **SERVICE MENU** has a faint Service Manual link at the very bottom. It downloads a file.
- Fault lines at the bottom of the screen now show the address that was hit.

## Not measured yet

- Your phone's frame rate with each video chip, especially Copper and Horizon.
- Start-up time with every chip built twice.
- Safe Light on each new chip through an independent analyser (needed before release).
