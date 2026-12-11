# Checkpoint Pack 7 (Session 7: energies, and the owner's interface requests)

Run `npm run dev:lan`, then open `https://192.168.219.13:5223/` on your phone (setup in [PHONE-TESTING.md](PHONE-TESTING.md)). For **9. Install**, use `npm run phone` instead (the release build). Nothing here is marked as passed. **Nobody has seen or heard any of this on a real screen:** it was checked by tests, offline renders, the crawl and headless screenshots only.

**Recording verdicts:** write **keep**, **tune: what** or **rework: what** in the Verdict column, plus a few words. Blank rows just stay pending. Send the file back or paste the rows. The full list of older open checkpoints is still in [Pack 6](CHECKPOINTS-SESSION-6.md).

## E3: Stream energies ([27](../design/27-stream-energies.md))

**Choosing:** open the Macro Deck. The energy key in the Action Row reads **PLS**, then **FIR**, **BLT**, **ACD** as you tap it (or press **V**). New Streams (drag a finger) get that energy. To change a Stream that's already there: let go of it, then **hold its head** for the Inspector's **ENERGY** item.

**Set up a test scene first:** a Pulsar (double-tap), two or three Masses (hold), and a String (two fingers, lift together). Then draw each energy through it.

| # | What to try | What to judge | Verdict |
|---|---|---|---|
| E3-1 | **Plasma (PLS):** draw a Stream as you always have. | It should be exactly the Stream you know. Anything different? | |
| E3-2 | **Fire (FIR):** fling a Stream and let go mid-swing. Hold it against a Mass for 1.5 s. Drag it across a String. | Does it feel like a fireball: momentum, overshoot, flying on after release? Does the Mass warm, rise in pitch, then ignite and burst? Does the String burn through? Sound: rough attack, bending up with speed, crackle? | |
| E3-3 | **Lightning (BLT):** draw slowly near Masses and the String; then near the Pulsar. | Does it snap in jagged steps on the grid? Do arcs jump to things within reach and strike them on the beat? Does the Pulsar fire an extra ring? Sound: buzzy, staccato, one note per jump? **Any flashing that bothers you, even slightly, tell me.** | |
| E3-4 | **Acid (ACD):** draw it over a Mass and leave it; watch for drops and pools. | Does it lag like syrup and sag? Does the Mass shrink and rise in pitch, then dissolve? Do pools slow things that cross them? Sound: filtered, wobbling, slightly out of tune? | |
| E3-5 | Try each energy with the Leash at **Locked**, then at **Feral**. | At Locked, Fire and Acid destroy at half speed. Too destructive, or too tame, at either end? | |
| E3-6 | The Action Row now has 8 keys (energy and Pause added). | Does it fit and read well on your phone, upright and sideways? | |
| E3-7 | Overall | Is any energy too destructive, too quiet, or not worth having? | |

## The N0 navigation lab ([CHECKPOINT-N0.md](CHECKPOINT-N0.md))

Open `/experiments/N-camera/`. This is the **go or no-go for v1.1** (Navigable Space, N1). The full steps are in that pack; the questions are: **does navigating feel good, and does off-screen sound make sense?**

| # | Verdict (go / no-go, and why) |
|---|---|
| N0 | |

## Your Session 7 requests

| # | What to try | What to judge | Verdict |
|---|---|---|---|
| 7-1 | **Pause:** open the Macro Deck, tap **Pause** (next to Hold). On a keyboard, press **P**. Tap anywhere to carry on. | Does everything stop at once, sound included, and carry on exactly where it was? Is the veil right (world still visible, clearly paused)? | |
| 7-2 | **Full screen:** SERVICE MENU (bottom of the Chip panel), second row. Switch it off and on; leave with Back or Esc and check the switch follows. | Works on your phone and desktop? | |
| 7-3 | **Corner buttons:** wait 5 s without touching. | They now dim to a faint mark instead of vanishing, and are brighter when awake. Right amount, or more / less? | |
| 7-4 | **Speed of light:** Time panel (top-left corner), the top slider, now 20 to 330 BPM. Try both ends. | Is the range right? Is the slider fine enough around the usual tempos (80 to 180)? | |
| 7-6 | **Annihilation ring:** throw one Mass hard into another (PARK off, the default). Try a few video chips. | Each chip now draws its own shock ring when a Mass is destroyed. Does it read as an impact on every chip? Too big, too small? | |
| 7-7 | **Dust's Bang:** Dust in Sound A (Chip panel, Hardware Bay), hold Big Crunch 2 s, let go. | The Bang should now land clearly louder than a normal downbeat. | |
| 7-5 | **Install:** with `npm run phone` running, SERVICE MENU, **INSTALL THIS UNIT**. In Chrome it shows the browser's prompt; elsewhere it tells you where your browser keeps its install command. Then turn on airplane mode and open the installed app. | Installs? Opens and plays offline? | |

## Small things to notice

- **Saved Cartridges** now record only the energy for new Streams (Streams themselves were never saved).
- **A let-go Stream's head** can be held for the Inspector; a press that moves still draws a new Stream.

## Not checked yet

How any of this feels or sounds, how it runs on your phone, and whether Lightning is comfortable to watch. The PEAT clips for the independent flash check are being regenerated with the Lightning scene; [PEAT-RUN.md](PEAT-RUN.md) will say where they are.
