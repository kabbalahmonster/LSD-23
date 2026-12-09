# Checkpoint Pack 3 (Session 3: the Groovebox)

Run `npm run phone`, then open `https://192.168.219.13:5223/` on your phone. Setup and troubleshooting are in [PHONE-TESTING.md](PHONE-TESTING.md). Nothing here is marked as passed.

If you haven't done them yet, [Pack 1](CHECKPOINTS-SESSION-1.md) comes first: **H1, H4 and H9 gate everything.** Then [Pack 2](CHECKPOINTS-SESSION-2.md).

## Phase 3's gate: make, save, share, reopen

You need a second device, or a second browser profile with no saved data.

1. Make something with a Pulsar, a few parked Masses and a captured Ghost. Change a macro or two.
2. **Dimensions panel:** save a Cartridge. Close the tab and reopen it. Is your world back, with the Ghost playing? Reload three times: the object count should stay the same.
3. **Share** it, opening the app from the phone's LAN address rather than `localhost`. Open the link on the second device. Same world?
4. Export it as a file and load that file. Export a WAV and play it in something else.

## H6: Glitch. Do you reach for Corruption on purpose?

**Listen first:** WAVs of each stage are in `tools/crawler/out/corruption/`.

- Turn **Strangeness** up slowly, then try **Stress** in the Chip panel. Is the damage exciting, or just static?
- **Reseat.** Does healing feel satisfying?
- **Style tables can now be damaged too,** which is new this session. Does a Style bleeding into another sound good? If not, it's one switch to turn off.
- **Glitch/IDM (slot 19):** occasional dropped kicks are now intended. A real bug that silenced the kick for the rest of a run is fixed. Is this the right amount of "shaken"?
- Turn up Corruption on the **Glyph** video chip, and on Nebula. Does the picture go wrong in a good way?

## H7: Visitor. Would you miss the Surveyor if it left?

Set Strangeness around 0.4 and wait.

- **Surveyor:** do the marks around its Pulsar match the pings, on both Nebula and Glyph? (Nebula's were hard to read, so they've been made bolder. Are they readable now?)
- Drop the Surveyor on its ring. A crossbar or `x` should appear. Does the rhythm work around it?
- **Tap a Visitor.** Does the strike sound right? Does it startle only once?
- **Saucer:** can you see the beam while you hear the rising sweep? Does the returned Mass sound different for 8 bars, then go back? Try Reseat during that time. Other voices sharing that patch change too: does this bother you?
- **Hold a Visitor:** pin, dismiss or change its seed. (The first-visit Saucer always passes through, so pinning it does nothing.)

## H8 and H15: Second chip. Do you play differently on Sparrow and Glyph?

**Chip panel → Hardware Bay.** Play the same groove on each.

| Try | Listen or look for |
|---|---|
| **Swap Halcyon and Sparrow** with voices playing | The old chip now rings out for up to 0.6 s under the boot chime. Does it feel musical? Is there a dropout on the **first** swap of a session? |
| **Kit selector, and Dice on Kit** | Kits never reached the chip before this session, so this is their first real test. Styles with a non-default kit will sound different from before. |
| **Halcyon adjustments** | Echo, ladder at high Crunch, LFO rate |
| **Sparrow adjustments** | Arp speed on a lead or bell, drift at high Crunch |
| **Bench Work** (folded, in the Chip panel) | Change a bass's algorithm, a voice's duty and sweep, or a kick's tick macro. Swap chips and back, then save and reopen. |
| **Glyph on the phone** | Do you play differently with characters instead of fluid? |

**The question for each chip:** does it make you want to play differently? If not, its fallback is in [09](../design/09-roadmap-and-experiments.md).

## H13: Ten minutes, again

Play for ten minutes, on headphones and then on the speaker, using Tides, a Flight Plan and a Threshold sweep.

- **Techno (slot 6), after bar 23:** the Slow Epoch now drifts a real filter down to 2.5 kHz at mid-arc. Does it dull the kick's click too much?
- **Threshold sweep:** the colours now move with the sound. Do they match?

## Performance on your phone

This session fixed a freeze on very slow GPUs. Only your phone can confirm it.

- After the first touch, does touch stay responsive?
- Does it get hot in ten minutes?
- Does the picture look rough for more than a minute after a busy spell? Visual quality now drops quickly under load and takes 60 s or more to climb back.

## Tell me

A word per checkpoint is enough: **H6, H7, H8, H13, H15**, plus the gate and any from Packs 1 and 2. Failing one isn't a failure of the project: each has a fallback, and your answers steer Session 4.
