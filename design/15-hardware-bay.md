# 15: The Hardware Bay

**The fictional computer has sockets.** Its sound and video chips can be swapped live, and each one makes the same universe behave like a different machine from an alternate history of computing.

- Physics stays the same: the world, your matter, your Ghosts, the Style.
- Hardware changes how that world is **heard** and **seen**.

The specs are in [16 Sound Chips](16-sound-chips.md) and [17 Video Chips](17-video-chips.md). This page explains how they fit into the system.

*All of these chips are fictional. They borrow from real families of technology (FM, vector displays, character modes) without emulating any real product or using its trademarks.*

## The signal path

| Step | Part | Swappable? |
|---|---|---|
| 1 | **Input** becomes Intents | No |
| 2 | **Audible World:** matter, laws, Visitors | No |
| 3 | **Governor:** applies the Style and Leash | No |
| 4 | **Sound Socket:** a sound chip turns events into audio | **Yes** |
| 5 | **Limiter:** always-on hearing protection | No |
| 6 | **Video Socket:** a video chip turns the world and chip state into an image | **Yes** |
| 7 | **Safe Light:** always-on flash protection | No |

Safety always sits after the sockets, so no chip, however strange or corrupted, can bypass it.

## The rule of 23

**Every chip has exactly 23 of something, and that's what it runs out of.** What the 23 means is what makes each chip different.

| Sound chip | Its 23 | | Video chip | Its 23 |
|---|---|---|---|---|
| **Halcyon** | FM operators | | **Nebula** | Fluid injectors |
| **Sparrow** | Tone cells | | **Prism** | Sprites per scanline |
| **Tin Whisker** | Time slots on one wire | | **Cathode** | Screen-lengths of beam per frame |
| **Mnemosyne** | Memory pages | | **Glyph** | Character cells across the short side |
| **Marrow** | Circuit units | | **Copper** | Register writes per scanline |
| **Psalm** | Formant resonators | | **Horizon** | Polygons per object |
| **Dust** | Grain generators | | **Silt** | Rows refreshed per tick |

The 23 pips of the Operator Strip stay in place whichever chip is installed. Matter still holds those units, and conservation still applies.

## What the sockets guarantee

For chips to be swappable, each has to honour the same agreement. These are the concepts, not an implementation.

**Every sound chip accepts:**

| Request | Meaning |
|---|---|
| **Claim** | Give this object some of the 23 |
| **Strike** | Play a role (kick, snare, hat, bass, lead, pad, pluck) at a pitch and strength |
| **Sustain** | Keep a continuous sound going with live values |
| **Couple** | Two voices collide, so let them interfere |
| **Release** | Return these units to the pool |

**Every sound chip reports, at each tick:** pip ownership, Pressure stage and, for each voice, its amplitude, pitch and **harshness**, a neutral stand-in for FM's modulation index.

**Every video chip receives:** the world's objects and events, the sound chip's report, its palette from Working Memory, the screen's shape and the Crunch level. It returns one image, which fills the screen.

Styles and gestures only ever use these shared concepts. That's why any Style can run on any chip, and why a kit is just a set of role recipes per chip.

**The agreement can't flatten the chips.** Each chip still has its own unique parameters in the Chip panel, and things only it can do. Chips should feel different to use, not just sound different.

## How each law translates

This table is the heart of the design. The same physical event means something different on each sound chip.

| | Unit | **Collision** | **Fusion** | **Thin** | **Share** | **Echo** |
|---|---|---|---|---|---|---|
| **Halcyon** | Operator | One voice FM-modulates the other | Operators pool into one complex voice | 4 to 2 to 1 operators | Fast arpeggio | Spare operators repeat the note |
| **Sparrow** | Tone cell | Duty cycles get swapped | Stacks into a louder, wider tone | Fewer volume and duty options | Classic fast arpeggio | A quieter, delayed copy in a spare cell |
| **Tin Whisker** | Time slot | Bit streams get XORed: raw, nasty noise | Merged into one pulse train | Slots lost, so it gets quieter | Always on: sharing is all it does | Costs time slots; gets noisier |
| **Mnemosyne** | Memory page | Two waves get spliced together | Pages join to form a longer sample | Pages get overwritten mid-sound | Read heads hop between sounds | Plays the page again at lower volume |
| **Marrow** | Circuit unit | Ring modulation and hard sync | Oscillators lock together, detuned | Loses wave options, then filter access | Filter lurches between voices | Filter opens and rings |
| **Psalm** | Formant resonator | Voices trade vowels | A choir on one syllable | Speech gets vaguer, then becomes buzz | Syllables cut each other off | Repeats the last syllable |
| **Dust** | Grain generator | Grains swap their sources | Clouds merge | Clouds thin to separate clicks | Grains get stolen mid-cloud | Older grains replay fainter |

## Consoles: named pairings

Any sound chip works with any video chip, giving 49 combinations. Eight of them are presented as machines from the alternate timeline, each with its own boot chime and startup screen.

| Console | Sound + Video | The fiction |
|---|---|---|
| **Model 23** *(default)* | Halcyon + Nebula | A 16-bit sound chip driving a fluid processor that shouldn't exist |
| **Sixteen** | Halcyon + Prism | The living-room console everyone remembers, wrongly |
| **Pocket** | Sparrow + Silt | The handheld, with a green screen and flat batteries |
| **Terminal** | Tin Whisker + Glyph | The office computer that was never meant to make music |
| **Cabinet** | Marrow + Cathode | A vector arcade machine with a warm, unstable filter |
| **Demo Machine** | Mnemosyne + Copper | The computer that hackers pushed well past its specs |
| **Deluxe** | Psalm + Horizon | A sit-down arcade cockpit that talks to you |
| **Observatory** | Dust + Nebula | An instrument, built for reasons nobody can recall |

## Three ways to use two chips

### Daughterboard: two sound chips at once

Real consoles often paired chips. The second sound socket **splits the same 23** between two chips. For example, Halcyon 16 + Sparrow 7 gives FM voices plus a pulse section, much like the Genesis-style combination that inspired the project. The split is visible on the Operator Strip.

### Crossing Threshold

Moving Threshold between Dimensions with different chips can't blend them as numbers. Instead, **the units migrate**: pips shift across one at a time, so halfway through, both chips are running on half a budget and sounding strained. It's a physical crossing.

For video, the two images dissolve into each other in a region that follows the Threshold position. That costs two chips' worth of graphics power, so weak devices can cut on a bar line instead.

### Hot-swap

Change a chip during play in the **Hardware Bay**, in the Chip panel. The change lands on the next downbeat with a clunk and a short boot chime. The world keeps running throughout.

## Crunch on each chip

Crunch remains one dial. *Low* means a chip in perfect condition, and *high* means it's failing in its own way.

| Sound chip | Crunch high | | Video chip | Crunch high |
|---|---|---|---|---|
| **Halcyon** | Ladder distortion, bit loss | | **Nebula** | Chunky low-res, dithered fluid |
| **Sparrow** | Volume steps collapse, pitch drifts | | **Prism** | Palette shrinks, sprites tear |
| **Tin Whisker** | Slots jitter; the wire gets filthy | | **Cathode** | Beam wobbles and blooms |
| **Mnemosyne** | Sample rate and bit depth fall | | **Glyph** | Character ROM decays into wrong symbols |
| **Marrow** | Filter drifts and self-oscillates | | **Copper** | Bars lose sync and roll |
| **Psalm** | Speech turns into a bitcrushed mumble | | **Horizon** | Polygons wobble and break apart |
| **Dust** | Grains shorten and turn to clicks | | **Silt** | Heavier ghosting, worse contrast |

## Memory and Corruption

Each installed chip contributes its own tables to Working Memory ([13](13-corruption.md)), so **Corruption behaves differently on each machine**. A patch table scrambles differently from a character ROM.

### The Cross-Bus

Different chips share memory in different ways. These pairings allow a kind of cross-talk, even before anything is corrupted:

| Pairing | What crosses over |
|---|---|
| **Halcyon + Prism** | Patches and palettes overlap: one bad byte hits both |
| **Mnemosyne + any** | Read heads can point at video memory, so the picture becomes a sound |
| **Any + Cathode** | Stereo audio can steer the beam directly, drawing the sound as an oscilloscope image |
| **Psalm + Glyph** | Phoneme data appears as text, so you can read what it's saying |
| **Tin Whisker + Copper** | The one-bit audio line flips raster colours |
| **Dust + any** | Grains can read any memory, including the video chip's |

### Other interactions

- **Bus Fault:** a Corruption effect that temporarily rewires the Cross-Bus.
- **Abduction:** the Saucer can abduct a *chip*. The socket goes empty for a bar or two and the world falls back to a bare fallback sound and picture, then the chip is returned.

## Style + chip = texture

**The chip powers the Style, and the combination forms the texture of the sound.** The Style supplies the rules (tempo, groove, harmony, form). The chip supplies the engine that has to carry them out. Techno on Halcyon is metallic and exact. Techno on Tin Whisker is the same rules, played by a machine that can barely manage it.

**Every combination is available at all times.** All Styles work with all chips, with no unlocking, at least during development. There's one exception to the free choice: chips are only selectable once they exist, since they'll still be built one at a time (see below).

With 23 Styles and 49 chip pairings, that's 1,127 combinations, so **they can't be hand-tuned**. Styles must only ever speak through the shared concepts of the socket agreement, and chips must turn those into good-sounding recipes by themselves. Testing will sample combinations, especially the unlikely ones. Awkward results are fine, and often the point. Broken ones aren't.

## Defaults for each Style

These are the approved starting points. Anything can be swapped, and a chip you've pinned stays in place when you change Dimension.

| Style | Sound | Video | | Style | Sound | Video |
|---|---|---|---|---|---|---|
| 01 Chiptune | Sparrow | Silt | | 13 Trap | Mnemosyne | Horizon |
| 02 16-Bit FM | Halcyon + Sparrow | Prism | | 14 Footwork | Mnemosyne | Glyph |
| 03 Tracker | Mnemosyne | Copper | | 15 Boom Bap | Mnemosyne | Silt |
| 04 Synthwave | Marrow | Horizon | | 16 Gabber | Tin Whisker | Copper |
| 05 House | Halcyon | Nebula | | 17 Punk | Tin Whisker | Silt |
| 06 Techno | Halcyon | Cathode | | 18 Thrash | Halcyon | Prism |
| 07 Acid | Marrow | Cathode | | 19 Glitch / IDM | Dust | Glyph |
| 08 Trance | Halcyon | Nebula | | 20 Dub | Marrow | Nebula |
| 09 Electro | Psalm | Cathode | | 21 Krautrock | Marrow | Horizon |
| 10 Jungle | Mnemosyne | Prism | | 22 Minimalism | Halcyon | Cathode |
| 11 UK Garage | Psalm | Nebula | | 23 Ambient | Dust | Nebula |
| 12 Dubstep | Marrow | Nebula | | | | |

## Socket 24

The bay has two labelled kinds of socket and seven catalogued chips of each kind. Under X-Ray view, there's a third, unlabelled socket. Nothing fits in it, at least not officially.

## Realism and order of work

**This is the most expensive idea in the project.** Fourteen chips means fourteen engines, and each sound chip needs its own kit recipes. So:

1. **Build one pair first:** Halcyon and Nebula, with the socket agreement in place from the beginning.
2. **Prove the socket early with the two cheapest and most different chips:** Sparrow and Glyph. An agreement that's only ever had one chip behind it hasn't been tested. This is experiment H ([09](09-roadmap-and-experiments.md)).
3. **Add the rest one at a time, only when they earn it.** Each new chip should make someone want to play differently. Cut any chip that's merely a filter on another.

**The main risks:**

- **Quality spread thin:** one wonderful chip is better than seven adequate ones. Halcyon comes first because the project lives or dies on it.
- **Phone performance:** Nebula and Daughterboard are likely the most demanding. Nothing has been measured yet.
- **Touch accuracy on stylised screens:** on chips like Copper and Horizon, the picture doesn't map simply to where the matter is. Those chips may need faint touch guides.
