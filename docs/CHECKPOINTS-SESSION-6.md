# Checkpoint Pack 6 (Session 6: release readiness)

**These are yours to judge.** Nothing here is marked as passed, and nothing in any earlier pack has been either. This pack has the last two checkpoints in the [test plan](../design/24-test-plan.md), **H14 (each Style)** and **H16 (pass the phone)**, which together with H15 make the **Phase 4 gate**. It ends with **one index of every checkpoint still open**, so you have one place to start.

**Nobody has heard any Style on a real speaker or seen it on a real screen.** Everything so far was checked by tests, offline renders, the Combo Crawler (161/161 pass its automatic checks) and headless screenshots. None of that says whether a Style has its character.

## Setup

Use whichever you have:

- **Your computer, on your network:** run `npm run phone` (or keep `npm run dev:lan` going), then open `https://<YOUR-COMPUTER-LAN-IP>:5223/` on the phone. Last time that was `https://192.168.219.13:5223/`. Setup and troubleshooting: [PHONE-TESTING.md](PHONE-TESTING.md).
- **A public deployment, if you've made one:** `https://<YOUR-PUBLIC-HOST>/`. Steps in [DEPLOYMENT.md](DEPLOYMENT.md). This is the better one for H16, because other people's phones can open it and share links work anywhere.

Volume at about half. Do H14 on **headphones and on the phone speaker** (that's H11 as well).

**To open a Dimension:** tap the **bottom-right corner glyph** (Dimensions), then **tap a slot**. It loads on the next downbeat, with its own chips. **To start each Style clean:** press **Panic** (Action Row, or hold the Operator Strip) before loading the next slot, so the last Style's matter doesn't colour your verdict.

**Recording verdicts:** each table has a **Verdict** column. Write **keep**, **tune: <what>** or **rework: <what>**, plus a few words. A blank row is fine; it just stays pending. Send me the file back, or paste the rows into a message.

---

## H14: Does each Style have the character its entry describes?

*From the test plan: "Does it have the character its entry describes?"* Each Style's entry in [14 Style Encyclopedia](../design/14-style-encyclopedia.md) opens with **The Law**, one sentence the Style can't exist without, and ends with its **Taboos**, what the Governor stops under a tight Leash. That's what to judge against.

### What to try, for each slot

1. **Panic, wait for the sweep to finish (Pulsars go a bar later), then load the slot.** Loading into a world with no Pulsars puts an anchor Pulsar at the centre, so within a bar or so you should hear the Style's drum pattern. 23 Deep Field has no drum pattern and no anchor, by design.
2. **Play it for two or three minutes** the way its Law suggests (the "Try" column). Use the gestures you know: tap for Pulses, hold for a Mass, flick for Sparks, double-tap for a Pulsar.
3. **Leave the Leash where the Style puts it**, then pull it to **Locked** for a moment. Under a tight Leash the Taboos should become hard to break. Try to break one on purpose (the "Taboo" column).
4. **Ask:** if someone who knows the genre heard this blind, would they name it, or at least say "that's the idea"? Does the look (palette, video chip) belong with the sound?
5. **Write a verdict.** If something's off, say what: tempo, kit, pattern, too busy, wrong chip, too bright.

**Not every Style needs to sound like a record.** These are genres rewritten as physics on fictional chips. The question is character, not accuracy.

### The 23 Styles

| # | Dimension | Style | BPM | Chips it opens on | The Law (from 14) | Try | Taboo to test (Leash at Locked) | Verdict |
|---|---|---|---|---|---|---|---|---|
| 01 | Coin Slot | Chiptune | 150 | Sparrow + Silt (Pocket) | Too few voices, so every note has to do two jobs | Crowd it with Pulses: voices should steal from each other | Reverb tails, more than four sounds at once | |
| 02 | Arcade Cathedral | 16-Bit FM | 132 | Halcyon + Sparrow, Prism (Sixteen) | Metal out of math: a tiny chip that sounds like a whole arcade | Throw Masses at each other; listen for bright metal | Soft, clean timbres | |
| 03 | Row Zero | Tracker | 125 | Mnemosyne + Copper (Demo Machine) | The pattern is the program | Drop Masses; edges wrap, so they fall back in from the top | Anything off the grid | |
| 04 | Neon Tomorrow | Synthwave | 100 | Marrow + Horizon | Nostalgia for a future that never arrived | Slow, long gestures; thick Viscosity | Swing, harsh noise | |
| 05 | Nursery | House | 124 | Halcyon + Nebula (Model 23) | The kick never stops, and everyone's welcome inside it | Just play. This is where a newcomer starts | Stopping the kick | |
| 06 | Accretion | Techno | 132 | Halcyon + Cathode | Repetition is the journey. Change one thing, slowly | Set a loop going, then change one object at a time | Catchy melodies, sudden key changes | |
| 07 | Squelch Orbit | Acid | 128 | Marrow + Cathode (Cabinet) | One line and one knob. The drama is in the filter | Try Bench Work on Marrow's filter while it plays | Chords, a second lead | |
| 08 | Event Horizon | Trance | 138 | Halcyon + Nebula (Model 23) | Tension and release | Wait for a Drop Epoch; build into it | A drop with no build | |
| 09 | Chrome Signal | Electro | 120 | Psalm + Cathode | The robot has funk | No gravity, bouncy: throw things and listen to the syncopation | Four-on-the-floor kick | |
| 10 | Bounce Cellar | Jungle | 170 | Mnemosyne + Prism | The break is the instrument | Throw things at the floor and let it write the break | A straight kick; a weak sub | |
| 11 | Skip Protocol | UK Garage | 134 | Psalm + Nebula | The missing kick: the groove is what's left out | Listen for the gaps and the heavy swing | A kick on every beat, straight hats | |
| 12 | Deep Pressure | Dubstep | 140 | Marrow + Nebula | Weight and space: the sub and the silence round it | One big Mass, and leave space | A busy mix | |
| 13 | Slow Collapse | Trap | 140 | Mnemosyne + Horizon | Slow bass, fast hats | Flick for fast hats against slow Masses | A busy kick, bright harmony | |
| 14 | Battle Circle | Footwork | 160 | Mnemosyne + Glyph | Rhythm for feet | Tap answers to the pattern; things that leave the screen are gone | Four-on-the-floor, long tails | |
| 15 | Dust Crate | Boom Bap | 80 | Mnemosyne + Silt | Swing lives in the error | Loose Leash; let it be a bit wrong | Perfectly quantized drums | |
| 16 | Cartridge Burn | Gabber | 180 | Tin Whisker + Copper | The kick is everything: drum, bass, melody and threat | Let the kick take over; watch for Visitors. **The limiter still holds.** | Subtlety | |
| 17 | No Permission | Punk | 170 | Tin Whisker + Silt | Three chords, no permission. If it falls apart, keep going | Play fast and sloppy | Long intros, virtuosity | |
| 18 | Iron Gallop | Thrash | 190 | Halcyon + Prism (Sixteen) | Precision at speed | Try to be sloppy: the tight Leash should pull you back | Sloppy timing | |
| 19 | Bad Sector | Glitch / IDM | 110 | Dust + Glyph | Failure is the material | Corruption is on by default; let it spread, then Reseat | A clean, predictable loop | |
| 20 | Echo Chamber | Dub | 85 | Marrow + Nebula | The mixing desk is the instrument | Use the **Mix mutes** in the Chip panel to drop parts in and out | A busy, dry mix | |
| 21 | Endless Road | Krautrock | 125 | Marrow + Horizon | Forward forever | Leave it running; Wind pushes things along | Fills, drops, interruptions | |
| 22 | Slow Phase | Minimalism | 120 | Halcyon + Cathode | The process is the piece | Two Pulsars at nearly the same rate; try TRIM on one | Interrupting the process | |
| 23 | Deep Field | Ambient | 40 | Dust + Nebula (Observatory) | As ignorable as it is interesting | Don't watch it. Do something else, come back | Sudden events. **No drums is correct here.** | |

*Chips are what each Dimension opens on in this build (`src/data/dimensions`, as listed in the [Operator's Guide](OPERATORS-GUIDE.md) Section 8). If you cut a chip under H15, the Dimensions that use it will change, and their H14 verdicts may need another look.*

### Also note, across all 23

| Question | Answer |
|---|---|
| Which three Styles did you like best? | |
| Any Style you'd never go back to? | |
| Any two that sound too alike? | |
| Did any look wrong for its sound (palette, chip, brightness)? Horizon reads bright in the crawl (open issue 3). | |
| Any Style uncomfortable to watch (flicker, strobing, brightness)? **Report this even if you're unsure.** | |

---

## H16: Pass the phone. Do people want it back?

*Before release. This one needs other people.* It's the last word on rule 12: "A newcomer sounds good in 60 seconds, with no instructions and no text."

### What to try

1. **Pick two to five people** who haven't seen it. Different ages and different levels of interest in music, if you can. **Before you hand it over, tell them it has flashing light and sound,** and skip anyone who's photosensitive. (Safe Light limits flashes, but it can't promise there's none.)
2. **Reload, so it starts at the first-visit void,** or clear the site's data for a truly fresh start. Volume at about half.
3. **Hand it over and say nothing** beyond "have a go." Don't explain, point or demonstrate. Don't take it back for **at least three minutes**, unless they hand it back.
4. **Watch, and note:** what they tried first; whether they found sound within 60 seconds; whether they found a second gesture by themselves; whether they opened a corner glyph; whether they smiled, frowned, or looked for a menu.
5. **When they're done, or after about ten minutes, ask for it back.** Note whether they hand it over straight away, or say "wait, one more thing." That's the real question.
6. **Ask one question:** "Would you open this again?" Write down the answer in their words.
7. **Optional, later:** a day or two later, ask whether they thought about it again.

### Record

| Person (first name or initial) | First thing they tried | Sound within 60 s? | Found by themselves | Wanted it back? | "Open it again?" in their words | Anything that went wrong |
|---|---|---|---|---|---|---|
| | | | | | | |
| | | | | | | |
| | | | | | | |
| | | | | | | |
| | | | | | | |

**Overall H16 verdict:** _____ (do people want it back?)

---

## The Phase 4 gate

From the [roadmap](../design/09-roadmap-and-experiments.md): **"each Style has its character, and each chip earns its place."** That's H14 above, H16 above, and H15 for every chip (packs [4](CHECKPOINTS-SESSION-4.md) for sound chips and [5](CHECKPOINTS-SESSION-5.md) for video chips).

| Part | Where | Verdict |
|---|---|---|
| H14: all 23 Styles have their character | Above | |
| H15: each sound chip earns its place (Halcyon, Sparrow, Tin Whisker, Mnemosyne, Marrow, Psalm, Dust) | Packs 3, 4 | |
| H15: each video chip earns its place (Nebula, Glyph, Prism, Cathode, Copper, Horizon, Silt) | Packs 3, 5 | |
| H16: people want it back | Above | |
| **Gate** | | **pending** |

**If a chip is cut,** tell me which. It changes the Bay, the Consoles, the datasheets, the Dimensions that open on it, and the Operator's Guide, so I'd rather know before the release build.

---

## Every checkpoint still open (Sessions 1 to 6)

None of these has a verdict yet. **Suggested order** if you're short of time: the ones marked ★ are the release blockers, and the rest can follow.

| Order | Checkpoint | The question | Instructions |
|---|---|---|---|
| ★ 1 | **H9: the kill question** | Is it fun with bad graphics? | [Pack 1](CHECKPOINTS-SESSION-1.md) |
| ★ 2 | **H10: the slice** | Make a groove on your phone. Does it hang together? | [Pack 1](CHECKPOINTS-SESSION-1.md) |
| ★ 3 | **H2: finger drum** (and the re-try after the latency fix) | Does tapping feel playable? | [Pack 1](CHECKPOINTS-SESSION-1.md), [Pack 2](CHECKPOINTS-SESSION-2.md) |
| ★ 4 | **H11: phone speaker** | Do the drums still work on the phone's speaker? | [Pack 1](CHECKPOINTS-SESSION-1.md); check it during every other one |
| ★ 5 | **H15: each chip** (14 chips) | Does it make you play differently? If not, cut it. | [Pack 3](CHECKPOINTS-SESSION-3.md) (Sparrow, Glyph), [Pack 4](CHECKPOINTS-SESSION-4.md) (sound), [Pack 5](CHECKPOINTS-SESSION-5.md) (video) |
| ★ 6 | **H14: each Style** | Does it have its character? | This pack |
| ★ 7 | **H16: pass the phone** | Do people want it back? | This pack |
| ★ 8 | **Phone performance** | Frame rate per video chip (especially Copper and Horizon), heat, start-up time | [Pack 3](CHECKPOINTS-SESSION-3.md), [Pack 4](CHECKPOINTS-SESSION-4.md), [Pack 5](CHECKPOINTS-SESSION-5.md) |
| 9 | H1: the kit | Would you loop this kit for ten minutes? | [Pack 1](CHECKPOINTS-SESSION-1.md) |
| 10 | H3: 60-second test | Does a newcomer make a beat in 60 seconds? (H16 covers much of this) | [Pack 1](CHECKPOINTS-SESSION-1.md) |
| 11 | H4: on-beat physics | Do the hits feel physically real? | [Pack 1](CHECKPOINTS-SESSION-1.md) |
| 12 | H5: the look | Gorgeous on the phone, without getting hot? | [Pack 1](CHECKPOINTS-SESSION-1.md) |
| 13 | H12: Silent and Blindfold | Rhythm with sound off? Motion with eyes shut? | [Pack 2](CHECKPOINTS-SESSION-2.md) |
| 14 | H13: Ten-Minute | After ten minutes, still pleasant? | [Pack 2](CHECKPOINTS-SESSION-2.md), [Pack 3](CHECKPOINTS-SESSION-3.md) |
| 15 | H6: Glitch | Do you reach for Corruption on purpose? Includes stages 4 and 5 | [Pack 3](CHECKPOINTS-SESSION-3.md), [Pack 5](CHECKPOINTS-SESSION-5.md) |
| 16 | H7: Visitor | Would you miss the Surveyor? Plus the Ten-Minute Test for each Visitor, and Attract Mode | [Pack 3](CHECKPOINTS-SESSION-3.md), [Pack 5](CHECKPOINTS-SESSION-5.md) |
| 17 | H8: second chip | Do you play differently on Sparrow and Glyph? | [Pack 3](CHECKPOINTS-SESSION-3.md) |
| 18 | Phase 3 gate | Make, save, share to another device, reopen | [Pack 3](CHECKPOINTS-SESSION-3.md) |
| 19 | Session 5 additions | Tilt, gamepad, MIDI, panel scrolling, datasheets, Swap, Safe Light holding cells, the "only a click" report | [Pack 5](CHECKPOINTS-SESSION-5.md) |
| 20 | Android test build | Does the app keep `XPORT: SHARED` inside the Android wrapper? | [ANDROID-TWA.md](ANDROID-TWA.md), after [DEPLOYMENT.md](DEPLOYMENT.md) |

### Release checklist items that need you

From [09](../design/09-roadmap-and-experiments.md). Agents can prepare these, but not finish them.

| Item | What you do | Status |
|---|---|---|
| Budgets met on the baseline device | Run the performance steps in packs 3 to 5 on your phone and send the numbers | pending |
| Worst-case scenes through an independent flash analyser (such as PEAT) | See `docs/PEAT-RUN.md` when it exists | pending |
| Accessibility commitments | See `docs/ACCESSIBILITY-AUDIT.md` when it exists | pending |
| Operator's Guide walked on a real device | Follow its bold instructions on a phone and a desktop ([25](../design/25-operators-guide-guide.md), step 6) | pending |
| Licence review | Read [LICENCES.md](LICENCES.md); one MPL-2.0 build tool needs your OK | pending your OK |
| Play Store | [PLAY-STORE.md](PLAY-STORE.md): everything is drafted, nothing is submitted | pending |
| **Owner sign-off** | Yours alone | pending |

## Added later in Session 6 (try these first)

Reload the app first (restart the dev server with `--force` if it looks unchanged).

| # | What to try | What to judge | Verdict |
|---|---|---|---|
| S6-1 | **H3 re-run.** Hand the phone to someone new: no instructions, 60 seconds. PARK now starts OFF, so things move under gravity. | Do they sound good in 60 s? Is the moving world fun or chaotic? | PENDING |
| S6-2 | Make several Masses and watch them. Throw one hard into another. | Do they fall, attract and orbit? Does a hard hit annihilate with a satisfying crack and spray? Too easy or too hard to trigger? | PENDING |
| S6-3 | Hold Space or Big Crunch for 2 s, let go. Repeat with the Crunch macro high. | Do things crash together under the rising buzz? Does the Bang read as an explosion, seen and heard? | PENDING |
| S6-4 | SERVICE MENU: Shake on, try RESEAT and PANIC; walk around with it on. | Does a firm shake trigger it (note shows `Shake N of 13`)? No false triggers? | PENDING |
| S6-5 | On desktop: SERVICE MENU, read the VIDEO line. Look at the picture on each video chip. | Sharp, not zoomed? Note the Q level. | PENDING |
| S6-6 | In a scrolling panel, swipe starting on Stress or Big Crunch; then press and hold them. | Swipe scrolls without pressing; a press still feels instant (100 ms commit)? | PENDING |
| S6-7 | When a Surveyor visits, drag its markers along and off its ring. | Big enough to grab on the phone? | PENDING |
| S6-8 | Hold a Mass to open the Inspector: try SIZE and SNAP. | Does the 7-item ring fit on a narrow phone? | PENDING |
| S6-9 | The N0 navigation lab: see [CHECKPOINT-N0.md](CHECKPOINT-N0.md). | Go or no-go for N1 in v1.1 | PENDING |
