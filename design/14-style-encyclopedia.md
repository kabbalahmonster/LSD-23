# 14: The Encyclopedia of Styles

**A Style is a set of laws for a universe.** Each genre here is treated as a physics: the rules that shape it, translated into what the chip, the world and the Governor do.

There are 23 entries, one to seed each of the 23 Dimension slots.

*Genres are living traditions, and all of them have exceptions. Tempos are typical ranges and origins are one-line sketches, not histories. These entries exist to generate rules for a universe, not to define anyone's music.*

## How to read an entry

| Field | Meaning |
|---|---|
| **The Law** | The one sentence that the style can't exist without |
| **What forms it** | The musical DNA of the style |
| **Pulse** | Tempo, meter, and where the weight of the rhythm falls |
| **Harmony** | Scales, chords, and how they move |
| **Chip** | How the 23 operators are spent; drum and voice recipes |
| **Laws** | Settings for the physics |
| **Form** | How the music changes over time; how Epochs behave |
| **Visitors** | Who tends to show up |
| **Corruption** | How this style reacts to being broken |
| **Taboo** | What the Governor blocks or steers away from under a tight Leash |

## How Styles fit with everything else

- **Style chooses the rules. The Leash sets how strictly they apply.** Locked enforces every rule and every Taboo. At Feral, the Style is just a memory.
- **A Dimension is a Style plus specifics:** a palette and a kit. Each of the 23 slots begins with one Style, and players can overwrite them.
- **The chip powers the Style.** Any Style runs on any chip, and the combination forms the texture of the sound. Each Style has default sound and video chips ([15](15-hardware-bay.md)). The **Chip** lines below use Halcyon's terms, and each chip translates them in its own way.
- **Styles are data.** Each one fills the same set of fields, so adding a style means adding data, never new mechanics. They also live in Working Memory, so Corruption can bleed one into another.

### Mixing with Threshold

Moving Threshold between two Dimensions blends their Styles:

- **Numbers interpolate:** tempo, swing, viscosity and reflections all glide between values.
- **Choices flip at the midpoint:** scale, kit and form can't be halfway, so they cross over at a musical boundary.
- **Taboos are dropped in between.** Near the middle, both styles' prohibitions are lifted. The liminal zone is literally where the rules don't apply.

Pairs at double or half tempo tend to mix best, because their beats still line up: Footwork (160) with Boom Bap (80), or Jungle (170) with Dub (85).

## Index

| # | Style | Family | BPM | The Law, in brief |
|---|---|---|---|---|
| 01 | [Chiptune](#01-chiptune) | Machine | 120–180 | Too few voices |
| 02 | [16-Bit FM](#02-16-bit-fm) | Machine | 90–170 | Metal from math |
| 03 | [Tracker](#03-tracker) | Machine | 100–170 | The pattern is the program |
| 04 | [Synthwave](#04-synthwave) | Machine | 80–118 | Nostalgia for a future |
| 05 | [House](#05-house) | Club | 118–128 | The kick never stops |
| 06 | [Techno](#06-techno) | Club | 125–145 | Repetition is the journey |
| 07 | [Acid](#07-acid) | Club | 120–135 | One line, one knob |
| 08 | [Trance](#08-trance) | Club | 130–145 | Tension and release |
| 09 | [Electro](#09-electro) | Club | 110–130 | The robot funk |
| 10 | [Jungle](#10-jungle) | Broken | 160–180 | The break is the instrument |
| 11 | [UK Garage](#11-uk-garage) | Broken | 130–138 | The missing kick |
| 12 | [Dubstep](#12-dubstep) | Broken | 138–142 | Weight and space |
| 13 | [Trap](#13-trap) | Broken | 130–170 | Slow bass, fast hats |
| 14 | [Footwork](#14-footwork) | Broken | 155–165 | Rhythm for feet |
| 15 | [Boom Bap](#15-boom-bap) | Broken | 80–100 | Swing lives in the error |
| 16 | [Gabber](#16-gabber) | Extreme | 160–200+ | The kick is everything |
| 17 | [Punk](#17-punk) | Extreme | 150–200+ | Three chords, no permission |
| 18 | [Thrash](#18-thrash) | Extreme | 160–220 | Precision at speed |
| 19 | [Glitch / IDM](#19-glitch--idm) | Extreme | Any | Failure is the material |
| 20 | [Dub](#20-dub) | Space | 60–90 | The mixing desk is the instrument |
| 21 | [Krautrock](#21-krautrock) | Space | 110–140 | Forward forever |
| 22 | [Minimalism](#22-minimalism) | Space | Steady | The process is the piece |
| 23 | [Ambient](#23-ambient) | Space | None | As ignorable as it is interesting |

---

# The data

These tables are **the starting values to load**. Each row becomes a Style and Dimension record ([21](21-data-model.md)). Tune by ear. If a table and an entry's prose disagree, the table wins, then fix the prose. Macros and Laws run from 0 to 1 unless noted.

## Dimension catalogue

The app opens in slot 05, **Nursery**. All names are provisional.

| Slot | Dimension | Style | Sound | Video | Console |
|---|---|---|---|---|---|
| 01 | Coin Slot | Chiptune | Sparrow | Silt | Pocket |
| 02 | Arcade Cathedral | 16-Bit FM | Halcyon + Sparrow | Prism | Sixteen, with a Daughterboard |
| 03 | Row Zero | Tracker | Mnemosyne | Copper | Demo Machine |
| 04 | Neon Tomorrow | Synthwave | Marrow | Horizon | |
| 05 | **Nursery** | House | Halcyon | Nebula | Model 23 |
| 06 | Accretion | Techno | Halcyon | Cathode | |
| 07 | Squelch Orbit | Acid | Marrow | Cathode | Cabinet |
| 08 | Event Horizon | Trance | Halcyon | Nebula | Model 23 |
| 09 | Chrome Signal | Electro | Psalm | Cathode | |
| 10 | Bounce Cellar | Jungle | Mnemosyne | Prism | |
| 11 | Skip Protocol | UK Garage | Psalm | Nebula | |
| 12 | Deep Pressure | Dubstep | Marrow | Nebula | |
| 13 | Slow Collapse | Trap | Mnemosyne | Horizon | |
| 14 | Battle Circle | Footwork | Mnemosyne | Glyph | |
| 15 | Dust Crate | Boom Bap | Mnemosyne | Silt | |
| 16 | Cartridge Burn | Gabber | Tin Whisker | Copper | |
| 17 | No Permission | Punk | Tin Whisker | Silt | |
| 18 | Iron Gallop | Thrash | Halcyon | Prism | Sixteen |
| 19 | Bad Sector | Glitch / IDM | Dust | Glyph | |
| 20 | Echo Chamber | Dub | Marrow | Nebula | |
| 21 | Endless Road | Krautrock | Marrow | Horizon | |
| 22 | Slow Phase | Minimalism | Halcyon | Cathode | |
| 23 | Deep Field | Ambient | Dust | Nebula | Observatory |

Two Consoles aren't used as defaults here: *Terminal* (Tin Whisker + Glyph) and *Deluxe* (Psalm + Horizon). Both are available from the Hardware Bay.

## Music values

Swing: 50 is straight, 66 is full triplet. Tide is in bars, and 0 means no chord changes. Meter is 4/4 throughout v1.

**Anchor pattern:** the 16-step rhythm played by a Dimension's anchor Pulsar. **K** is kick, **S** is snare, **X** is both and **.** is a rest.

| # | Style | BPM | Swing | Key | Scale | Progression | Tide | Anchor pattern | Taboos |
|---|---|---|---|---|---|---|---|---|---|
| 01 | Chiptune | 150 | 50 | C | major | I V vi IV | 4 | `K...S...K...S...` | noReverbTails, maxVoices(4) |
| 02 | 16-Bit FM | 132 | 54 | E | naturalMinor | i VI III VII | 4 | `K..KS...K.K.S...` | |
| 03 | Tracker | 125 | 50 | A | minorPent | i i iv i | 8 | `K.K.S..KK.K.S...` | onGridOnly |
| 04 | Synthwave | 100 | 50 | A | naturalMinor | i VI III VII | 8 | `K...S...K...S...` | forbidSwing |
| 05 | House | 124 | 56 | A | dorian | i7 IV7 | 8 | `K...X...K...X...` | keepKick |
| 06 | Techno | 132 | 50 | F | minorPent | i | 16 | `K...K...K...K...` | noMelody |
| 07 | Acid | 128 | 54 | A | minorPent | i | 0 | `K...K...K...K...` | singleLead, noChords |
| 08 | Trance | 138 | 50 | F | naturalMinor | i VI III VII | 8 | `K...K...K...K...` | forbidSwing |
| 09 | Electro | 120 | 52 | D | phrygian | i bII | 8 | `K..KS.K...K.S...` | noFourOnFloor |
| 10 | Jungle | 170 | 50 | G | naturalMinor | i iv | 8 | `K.K.S.....K.S...` | noFourOnFloor |
| 11 | UK Garage | 134 | 62 | C | dorian | i7 v7 | 8 | `K...S.....K.S...` | noFourOnFloor, requireSwing |
| 12 | Dubstep | 140 | 50 | F | phrygian | i | 8 | `K.......S.......` | noBusyMix |
| 13 | Trap | 140 | 50 | F | phrygian | i VI | 8 | `K..K....S..K....` | noBusyMix |
| 14 | Footwork | 160 | 50 | D | minorPent | i | 4 | `K..K..K.S.K..K..` | noFourOnFloor, noReverbTails |
| 15 | Boom Bap | 80 | 60 | D | dorian | i7 IV7 | 4 | `K...S..KK...S...` | requireSwing |
| 16 | Gabber | 180 | 50 | A | minorPent | i | 8 | `K...K...K...K...` | keepKick |
| 17 | Punk | 170 | 50 | E | mixolydian | I IV V | 4 | `K.K.S.K.K.K.S.K.` | noReverbTails |
| 18 | Thrash | 190 | 50 | E | phrygian | i bII | 4 | `KK.KS.KKKK.KS.KK` | onGridOnly |
| 19 | Glitch / IDM | 110 | 50 | C | chromatic | i | 8 | `K..S.K..S..K.K..` | |
| 20 | Dub | 85 | 58 | G | minorPent | i iv | 8 | `........X.......` | noBusyMix |
| 21 | Krautrock | 125 | 50 | E | mixolydian | I bVII | 16 | `K...S.K.K...S.K.` | noInterruptions |
| 22 | Minimalism | 120 | 50 | C | majorPent | I | 16 | `K.......K.......` | noInterruptions |
| 23 | Ambient | 40 | 50 | C | majorPent | I IV | 16 | `................` | noSuddenEvents |

**Scales:** major, naturalMinor, dorian, phrygian, mixolydian, lydian, majorPent, minorPent, chromatic.

**Grid** is 1/16 for all Styles in v1. **Epoch type** is set by family ([23](23-music-and-audio-spec.md)). **Healing rate** is normal, except Glitch / IDM (a quarter) and Ambient (a tenth). A Style uses its chip's default kit. Each chip also has 2 variant kits, for the Dice and Threshold to use.

## World values

| # | Style | Gravity | Edges | Reflect | Visc. | Elast. | Heat | Leash | Crunch | Strange | Max Corruption | Likely Visitors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 01 | Chiptune | None | Reflect | 0 | .05 | .9 | .5 | .25 | .6 | .1 | 3 | Surveyor, Hive |
| 02 | 16-Bit FM | Well .2 | Reflect | 2 | .15 | .7 | .55 | .3 | .45 | .15 | 5 | Saucer, Surveyor, Mimic |
| 03 | Tracker | Down .3 | Wrap | 0 | .05 | .6 | .5 | .15 | .7 | .15 | 4 | Hive, Surveyor |
| 04 | Synthwave | Well .1 | Reflect | 2 | .5 | .4 | .35 | .3 | .25 | .1 | 2 | Saucer |
| 05 | House | Well .2 | Reflect | 1 | .35 | .5 | .5 | .33 | .3 | .05 | 2 | Mimic |
| 06 | Techno | Well .5 | Reflect | 1 | .2 | .5 | .45 | .3 | .35 | .1 | 3 | Hive, Surveyor |
| 07 | Acid | Well .4 | Reflect | 0 | .3 | .6 | .6 | .4 | .4 | .2 | 4 | Oracle, Parasite |
| 08 | Trance | Well .1 | Reflect | 3 | .3 | .5 | .6 | .2 | .2 | .1 | 3 | Swarm |
| 09 | Electro | None | Reflect | 1 | .1 | .8 | .5 | .3 | .4 | .15 | 3 | Saucer, Surveyor |
| 10 | Jungle | Down .6 | Reflect | 1 | .1 | .85 | .7 | .4 | .6 | .2 | 4 | Oracle, Swarm |
| 11 | UK Garage | Down .2 | Reflect | 1 | .25 | .6 | .5 | .35 | .35 | .1 | 2 | Mimic |
| 12 | Dubstep | Well .6 | Reflect | 2 | .6 | .3 | .45 | .3 | .45 | .15 | 4 | Parasite, Saucer |
| 13 | Trap | Down .2 | Reflect | 0 | .4 | .5 | .4 | .25 | .35 | .1 | 3 | Surveyor, Hive |
| 14 | Footwork | None | Absorb | 0 | .05 | .7 | .65 | .4 | .55 | .15 | 3 | Mimic |
| 15 | Boom Bap | Down .3 | Reflect | 1 | .4 | .35 | .35 | .45 | .65 | .1 | 2 | Mimic |
| 16 | Gabber | Well .7 | Reflect | 0 | .05 | .8 | .95 | .35 | .9 | .5 | 5 | Parasite |
| 17 | Punk | Down .5 | Reflect | 0 | .05 | .8 | .9 | .55 | .8 | .35 | 5 | Parasite |
| 18 | Thrash | Well .6 | Reflect | 0 | .05 | .9 | .8 | .1 | .6 | .15 | 3 | Surveyor |
| 19 | Glitch / IDM | None | Wrap | 1 | .2 | .6 | .5 | .75 | .7 | .7 | 5 | All |
| 20 | Dub | Well .2 | Reflect | 6 | .45 | .5 | .35 | .45 | .3 | .1 | 3 | Saucer |
| 21 | Krautrock | Wind | Wrap | 0 | .2 | .5 | .55 | .4 | .3 | .1 | 2 | Gardener, Swarm |
| 22 | Minimalism | None | Absorb | 0 | .1 | .5 | .4 | .2 | .1 | .05 | 1 | Surveyor, Hive |
| 23 | Ambient | None | Wrap | 0 | .9 | .3 | .2 | .95 | .15 | .15 | 2 | Gardener, Oracle |

**Well** values are the pull strength in su/s² at the edge of the screen. **Down** values are multiples of the default −0.5 su/s².

## Palettes

Matter keeps its home hues ([07](07-visual-language.md)), blended 30% toward the **accent**. The **tint** colours the empty void. These are starting values, and Crunch and each video chip reduce them further.

| # | Style | Tint | Accent | | # | Style | Tint | Accent |
|---|---|---|---|---|---|---|---|---|
| 01 | Chiptune | `#06080f` | `#6cf08a` | | 13 | Trap | `#0a0612` | `#b08cff` |
| 02 | 16-Bit FM | `#090616` | `#39c8ff` | | 14 | Footwork | `#0c0806` | `#ffcf5c` |
| 03 | Tracker | `#040a12` | `#ff9ad5` | | 15 | Boom Bap | `#0d0a06` | `#d9a066` |
| 04 | Synthwave | `#100618` | `#ff5ec4` | | 16 | Gabber | `#120404` | `#ff3b30` |
| 05 | House | `#0c0810` | `#ffb36b` | | 17 | Punk | `#0a0a0a` | `#f2f2f2` |
| 06 | Techno | `#050608` | `#9fb4c7` | | 18 | Thrash | `#0a0606` | `#c7c7c7` |
| 07 | Acid | `#0a0b02` | `#e6f23c` | | 19 | Glitch / IDM | `#04060a` | `#5cffd6` |
| 08 | Trance | `#04061a` | `#7ad7ff` | | 20 | Dub | `#040a06` | `#52d273` |
| 09 | Electro | `#060a12` | `#d6e2ff` | | 21 | Krautrock | `#0a0a06` | `#f2c14e` |
| 10 | Jungle | `#060c06` | `#a5e063` | | 22 | Minimalism | `#08080a` | `#ffffff` |
| 11 | UK Garage | `#0c0614` | `#ff8ad1` | | 23 | Ambient | `#03060c` | `#8fb8de` |
| 12 | Dubstep | `#06040c` | `#8a5cff` | | | | | |

## What each Taboo does

Enforced by the Governor at Groove or tighter, half the time at Drift and not at all at Feral ([23](23-music-and-audio-spec.md)).

| Taboo | Effect |
|---|---|
| `noSustain` | Bell and pad decays are limited to one beat |
| `noReverbTails` | Reflections forced to 0 and decays shortened |
| `maxVoices(n)` | At most n sounding voices |
| `keepKick` | The anchor's kick can't be muted by automatic behaviour, or by Epochs |
| `noDrop` | Epochs never fully remove a role |
| `noMelody` | Lead and bell lock to root and fifth |
| `noChords` | Tide is ignored, and only one pitch sounds at a time on pitched roles |
| `singleLead` | One lead or pluck at a time; a new one replaces the old |
| `requireSwing` | Swing is at least 56 |
| `forbidSwing` | Swing is exactly 50 |
| `onGridOnly` | Quantize strength stays at 1.0 |
| `noFourOnFloor` | The Dimension's anchor pattern can't be replaced by a straight quarter-note rate |
| `noBusyMix` | Density limits are halved |
| `noSuddenEvents` | Attacks are softened, and the Bang is reduced to a swell |
| `noInterruptions` | Epochs make only slow changes. Fills and breaks are off. |

Prose Taboos in the entries below that aren't in this table (such as "harsh noise" or "virtuosity") describe the character to aim for when tuning kits and defaults, not code to write.

---

# Machine: music shaped by hardware

## 01 Chiptune

*Home computers and handheld consoles, 1980s onward. Born from sound chips with only a few simple voices.*

**The Law: too few voices, so every note has to do two jobs.**

- **What forms it:** pulse and triangle waves, a noise channel, fast arpeggios, huge melodic hooks.
- **Pulse:** 120–180 BPM. Tick-locked timing. Short noise bursts for drums, often stolen from melody channels.
- **Harmony:** singable major and minor melodies; chords are faked by arpeggio.
- **Chip:** single-operator voices only, capped at 3 tones plus Noise. Sharing is constant, with no fades.
- **Laws:** hard reflecting edges, no viscosity, sharp bounces. Low-res visuals, few colours.
- **Form:** short sections and a seamless loop point, like a level theme.
- **Visitors:** Surveyor. The Hive as a sequencer.
- **Corruption:** welcome. Address Slip is the native dialect.
- **Taboo:** reverb, pads, more than four sounds at a time.

## 02 16-Bit FM

*The flagship. Arcade boards and 16-bit consoles, late 1980s and 90s. Yamaha-style FM pushed well past its limits by game composers.*

**The Law: metal out of math. Make a tiny chip sound like an entire arcade.**

- **What forms it:** slap bass, brassy leads, metallic bells, gritty DAC drums, fast tempo changes.
- **Pulse:** 90–170 BPM. Driving rock and funk patterns with busy syncopated bass.
- **Harmony:** dramatic minor keys, jazz-fusion chord substitutions, key changes at the big moment.
- **Chip:** the full 23, split as Halcyon 16 and Sparrow 7, with 4-operator FM voices. All of the Hack Library is live.
- **Laws:** moderate reflect edges, lively elasticity, medium Heat. Hard-panned stereo.
- **Form:** intro, A, B, loop. A short "boss fight" variation can arrive with an Epoch.
- **Visitors:** the Saucer, Surveyor and Mimic.
- **Corruption:** cartridge-style. Fake Crashes end with a boot chime.
- **Taboo:** soft, clean timbres.

## 03 Tracker

*The Amiga and demoscene, late 1980s onward. Music written as columns of numbers, played through a few sample channels.*

**The Law: the pattern is the program. Music is data, scrolling downward.**

- **What forms it:** four-channel playback of short crunchy samples; effect commands per row; breakbeats, chiptune-like hooks, showing off.
- **Pulse:** 100–170 BPM. Strict rows of 16ths with instant retriggers and rolls.
- **Harmony:** bright hooks and rave-like minor stabs; samples are repitched by math, with audible aliasing.
- **Chip:** DAC-forward. Void-captured sounds become the instruments, across four strict channels.
- **Laws:** a vertical gravity that "scrolls" matter downward like a pattern. Wrap at the edges, so everything loops.
- **Form:** an ordered list of patterns, often chained and revisited.
- **Visitors:** The Hive, Surveyor. Program Rot is the star.
- **Corruption:** Table Scramble works as a pattern-order shuffle.
- **Taboo:** anything off the row grid.

## 04 Synthwave

*Online retro-electronic scenes, 2000s onward. Borrowing 1980s film scores, arcades and neon.*

**The Law: nostalgia for a future that never arrived.**

- **What forms it:** arpeggiated bass, gated reverb snare, wide analog-style pads, heroic leads.
- **Pulse:** 80–118 BPM. Straight, steady, driving, with a big snare on 2 and 4.
- **Harmony:** minor keys with bright lifts; simple, cinematic chord loops.
- **Chip:** detuned stacked operators for pads, which is expensive. Few voices but huge ones.
- **Laws:** low gravity, smooth viscosity, long trails. Streams glow; a horizon grid is optional.
- **Form:** long verses and soaring lead sections.
- **Visitors:** the Saucer, gliding slowly and scenically.
- **Corruption:** like an old VHS tape: Stuck Bits and slow drift, rarely violent.
- **Taboo:** harsh noise, swing.

---

# Club: music shaped by the dance floor

## 05 House

*Chicago, early 1980s. Disco's machine-made descendant, built for all-night dancing.*

**The Law: the kick never stops, and everyone is welcome inside it.**

- **What forms it:** four-on-the-floor drum machines, off-beat open hats, soulful chords and piano stabs, filter sweeps.
- **Pulse:** 118–128 BPM. Kick on all four beats, clap on 2 and 4, open hat on the off-beat, a little swing.
- **Harmony:** warm 7ths and 9ths; a loop of two to four chords.
- **Chip:** Keeper guards the kick. Chord stabs share 2-operator voices; the bass is rounded FM.
- **Laws:** gentle gravity well, soft reflect, medium viscosity. Warm palette.
- **Form:** elements enter one by one, breaks remove the kick, and the return gets a cheer.
- **Visitors:** the Mimic, answering stabs with stabs.
- **Corruption:** Locked at first. It should only ever ruffle the groove.
- **Taboo:** stopping the kick except in a deliberate break; atonal stabs.

## 06 Techno

*Detroit in the 1980s, then Berlin and beyond. Machine soul; futurism in a factory city.*

**The Law: repetition is the journey. Change one thing, very slowly.**

- **What forms it:** relentless kick, hypnotic loops, metallic percussion, one idea stretched across ten minutes.
- **Pulse:** 125–145 BPM. Four-on-the-floor; layered percussion in polymeters.
- **Harmony:** sparse. Often a single note or an unresolved minor stab.
- **Chip:** few, carefully evolving voices. Slow changes in modulation index do what melody does elsewhere.
- **Laws:** a strong gravity well with stable orbits, which suit its long loops well. Dark palette.
- **Form:** long gradual layering, rare and huge drops. Epochs move at a glacial rate.
- **Visitors:** the Hive and the Surveyor, adding slow-evolving patterns.
- **Corruption:** Stuck Bits and Clock Slip. It enjoys a slowly decaying machine.
- **Taboo:** catchy melodies; sudden key changes.

## 07 Acid

*Chicago, mid 1980s. Producers abused a failed bass machine (Roland's TB-303) until it screamed.*

**The Law: one line and one knob. All of the drama is in the filter.**

- **What forms it:** a single looping 16th-note bassline, slides and accents, a resonant filter being twisted for minutes.
- **Pulse:** 120–135 BPM. Four-on-the-floor beneath a 16-step line.
- **Harmony:** one-chord minor; short chromatic riffs.
- **Chip:** one star voice, with feedback overdrive standing in for resonance. Heat and speed act as the knob.
- **Laws:** a **String** with sliding tension, or a Mass in a tight orbit. Viscosity handles the slides. Acid-yellow palette.
- **Form:** the same pattern for ages, with intensity from the filter alone.
- **Visitors:** the Oracle mutating the pattern a step at a time; the Parasite on the line.
- **Corruption:** Program Rot on the sequence is heaven. Nonsense patterns are how this style was born.
- **Taboo:** chord changes; more than one lead.

## 08 Trance

*Germany and beyond, early 1990s. Euphoric, long-form club music.*

**The Law: tension and release. Everything serves the moment after the breakdown.**

- **What forms it:** rolling off-beat bass, stacked saw leads, long breakdowns and rises, gated arpeggios.
- **Pulse:** 130–145 BPM. Four-on-the-floor; 16th-note gates and arps.
- **Harmony:** emotional minor progressions, long melodic arcs over 8 or 16 bars.
- **Chip:** stacked detuned operators for the lead, which starves the rest and forces thinning right at the climax.
- **Laws:** weak gravity, long reflections, luminous Streams. Maximum bloom.
- **Form:** build, breakdown, rise, drop. **The Big Crunch is this style's native gesture.**
- **Visitors:** the Swarm rising through the breakdown.
- **Corruption:** rare, and never at the wrong moment.
- **Taboo:** a drop with no build; rhythmic irregularity.

## 09 Electro

*New York and Detroit, early 1980s. Kraftwerk's machines meet funk and hip-hop.*

**The Law: the robot has funk. Machine stiffness and syncopation in one body.**

- **What forms it:** syncopated drum-machine kicks, snappy claps, vocoder voices, cold space-age synths.
- **Pulse:** 110–130 BPM. Broken, funky kick patterns; straight 16th hats.
- **Harmony:** minor modes, short melodic stabs, sci-fi intervals.
- **Chip:** tight percussive FM with a robotic formant-like voice from fast Tick Programs.
- **Laws:** sharp collisions, grid-aligned motion, chrome and neon palette.
- **Form:** verse-like loops with breakdown sections for machine "voices".
- **Visitors:** the Saucer feels right at home. So does the Surveyor.
- **Corruption:** robots glitching: Address Slip on the voice, in small stutters.
- **Taboo:** organic drift, four-on-the-floor kicks.

---

# Broken: music shaped by rhythm that won't sit still

## 10 Jungle

*UK, early 1990s. Rave meets sound-system culture; chopped-up funk breaks at impossible speed.*

**The Law: the break is the instrument. Chop it, reorder it, ride the bass underneath.**

- **What forms it:** fast chopped breakbeats, deep half-speed sub bass, reggae and sound-system influence.
- **Pulse:** 160–180 BPM. Drums at full speed while the bass moves at half.
- **Harmony:** minor, dub-influenced; bass melodies do most of the harmonic work.
- **Chip:** breaks built by the chip itself and chopped through the DAC. Reserved sub voice under the Keeper.
- **Laws:** down gravity, bouncy edges: rolls emerge by themselves. Two time scales: Sparks at speed, Masses at half.
- **Form:** intro for the DJ, then drop, then variations as chops rearrange.
- **Visitors:** the Oracle reshuffling chop order; the Swarm.
- **Corruption:** Table Scramble applied to slice order is simply the genre's normal technique.
- **Taboo:** a straight kick pattern; a weak sub.

## 11 UK Garage

*UK, mid to late 1990s. Sped-up, skippy cousin of American garage; a 2-step rhythm with pitched vocal chops.*

**The Law: the missing kick. The groove is defined by what's been left out.**

- **What forms it:** a skipping kick that drops beats, heavily swung hats, chopped and pitched vocals, warm bass.
- **Pulse:** 130–138 BPM. Kicks avoid the expected 2nd and 4th, with heavy shuffle on the 16ths.
- **Harmony:** soulful minor 7ths, organ-like stabs.
- **Chip:** chopped formant-like Tick Programs; a rounded, gliding bass.
- **Laws:** low gravity, a skip added to bounces, moderate viscosity. Masses seem to hop over beats.
- **Form:** verse-and-hook, with quick-witted drops and rewinds.
- **Visitors:** the Mimic, chopping your own lines back at you.
- **Corruption:** short, playful Slips that feel like vocal cuts.
- **Taboo:** a kick on every beat; straight, unswung hats.

## 12 Dubstep

*South London, early 2000s. Dub's weight and garage's skip, slowed into dark space. Later louder forms grew from the same root.*

**The Law: weight and space. What matters is the sub and the silence around it.**

- **What forms it:** half-time snare, enormous sub bass, a modulated "wobble", lots of empty room.
- **Pulse:** around 140 BPM, with the snare on beat 3 giving a half-time feel.
- **Harmony:** dark minor, often only two or three notes.
- **Chip:** a single vast bass voice, at its fullest, with everything else kept thin. LFO on modulation index makes the wobble. **Void pumping is core here.**
- **Laws:** heavy gravity, slow Masses, deep Voids. Kick shoves are at their strongest.
- **Form:** long intro, drop, half-section, second drop.
- **Visitors:** the Parasite on the bass; the Saucer abducting the sub for a moment of terrifying silence.
- **Corruption:** Clock Slip on the wobble LFO gives new bass sounds on demand.
- **Taboo:** a busy mix. Filling the space ruins it.

## 13 Trap

*Atlanta and the US South, 1990s and 2000s; now global. Rap music with drum-machine menace.*

**The Law: slow bass, fast hats. Two speeds, played against each other.**

- **What forms it:** long booming 808 subs with slides, stuttering hat rolls, sparse snare, dark melodic loops.
- **Pulse:** 130–170 BPM, felt at half time. Hats snap between 8ths, triplets and rapid rolls.
- **Harmony:** minor and Phrygian; bell or piano loops.
- **Chip:** a sub voice with long pitch glides; hats by Noise with fast Tick Program retriggers.
- **Laws:** low viscosity for Sparks, high for Masses. Bouncing objects naturally give the hat rolls.
- **Form:** hook and verse; drums drop out for impact.
- **Visitors:** the Surveyor for hat patterns; the Hive.
- **Corruption:** Clock Slip on hat rolls makes rate-shifting stutters.
- **Taboo:** a busy kick; overly bright harmony.

## 14 Footwork

*Chicago, 2000s. Grew from ghetto house for competitive dance battles.*

**The Law: rhythm for feet. Every hit gives a dancer something to answer.**

- **What forms it:** very fast syncopated kicks, triplet-feel patterns, repeating chopped vocal samples, gaps.
- **Pulse:** around 160 BPM. Kicks in irregular, triplet-tinged clusters, often felt at 80.
- **Harmony:** minimal; chopped snippets repeated until they turn into rhythm.
- **Chip:** tiny fragments in the DAC, retriggered hard. Short, dry kicks with a sub tail.
- **Laws:** absorb edges, dry sound, quick cooling. Small, rapid Masses.
- **Form:** constant re-chopping, with patterns turning over rather than building up.
- **Visitors:** the Mimic, in a call-and-response battle with the player.
- **Corruption:** Address Slip on the chops. Heavy, fast Bit Flips.
- **Taboo:** four-on-the-floor; long reverb tails.

## 15 Boom Bap

*New York, 1980s and 90s. Hip-hop built from samplers, drum machines and old records.*

**The Law: swing lives in the error. It feels human because it's wrong.**

- **What forms it:** dusty sampled loops, a hard kick and snare, off-grid micro-timing, vinyl grain.
- **Pulse:** 80–100 BPM. Heavy swing; drums deliberately loose against each other.
- **Harmony:** jazz and soul fragments, often minor 7ths and 9ths; looped.
- **Chip:** DAC-heavy, low-bitrate. Tick-level timing shifts per voice.
- **Laws:** medium gravity and a soft, sluggish bounce. Grainy film-like visuals.
- **Form:** a 2- or 4-bar loop with changes at the hook; space left for a voice.
- **Visitors:** the Mimic as the crate-digger, flipping your phrases back at you.
- **Corruption:** dust and warp. Slow Stuck Bits, like a warped record.
- **Taboo:** perfectly quantized drums.

---

# Extreme: music shaped by refusal

## 16 Gabber

*Rotterdam, early 1990s. Hardcore techno; a kick drum distorted until it became a melody.*

**The Law: the kick is everything: drum, bass, melody and threat.**

- **What forms it:** a massively distorted, pitched kick; screaming stabs; simple, relentless patterns; total commitment.
- **Pulse:** 160–200+ BPM. Four-on-the-floor, without mercy.
- **Harmony:** minor stabs. The kick's pitch carries the riff.
- **Chip:** the kick dominates everything, with feedback and output distortion maxed out.
- **Laws:** huge Heat, intense shoves on every kick, a violent well. Maximum Crunch visuals.
- **Form:** kick, pause, kick louder. Breaks exist only so the return hits harder.
- **Visitors:** the Parasite. It's a crowded, hot scene and it wants in.
- **Corruption:** welcome at any level.
- **Taboo:** subtlety; clean output. (The limiter still holds, always.)

## 17 Punk

*New York and London, mid 1970s. Rock stripped back and sped up, because anybody can do it.*

**The Law: three chords, no permission. If it falls apart, keep going.**

- **What forms it:** fast, simple power chords; shouted hooks; short songs; a do-it-yourself ethic; rawness over skill.
- **Pulse:** 150–200+ BPM. Driving 8ths with a snare on every backbeat, rushing a little.
- **Harmony:** I, IV, V. Maybe one more chord.
- **Chip:** FM "guitars" using feedback distortion on 2-operator voices; drums that bash and clip.
- **Laws:** short lifespan: everything burns out quickly. Hard collisions, rough edges, photocopy-like high-contrast visuals.
- **Form:** verse, chorus, verse, chorus, stop. Cartridges in this Style end abruptly.
- **Visitors:** none invited. The Parasite shows up anyway.
- **Corruption:** welcome. Mistakes stay. The Reseat gesture is frowned upon.
- **Taboo:** long intros; virtuosity; asking first. Even the Leash's "Locked" stage here allows some sloppiness.

## 18 Thrash

*California and elsewhere, 1980s. Heavy metal crossed with hardcore punk's speed.*

**The Law: precision at speed. The chaos is entirely under control.**

- **What forms it:** palm-muted riffs, fast double-kick drums, tremolo picking, sudden stops and tempo changes.
- **Pulse:** 160–220 BPM. Gallops and double-time; hard stops that land together.
- **Harmony:** low riffs in Phrygian and chromatic minor; tritones; few chords as such.
- **Chip:** FM guitars with a chugging tick-rate envelope. Fits the FM-era game-music tradition well.
- **Laws:** dense, heavy collisions and tight orbits. High elasticity and little viscosity.
- **Form:** riff, verse, riff, a faster section, a solo, the first riff returns.
- **Visitors:** the Surveyor, marking out the riff's accents.
- **Corruption:** short stabs only. Sudden Bit Flips land on the grid.
- **Taboo:** sloppy timing. Unlike Punk, the Leash here is extremely strict.

## 19 Glitch / IDM

*Germany, the UK and online, 1990s onward. Skipping CDs, crashed software and wildly detailed drum programming.*

**The Law: failure is the material. The error is the composition.**

- **What forms it:** clicks, skips and digital artefacts; microscopic edits; generative systems; complex programming that's still listenable.
- **Pulse:** any tempo. Fragmented, often with rhythms too fast or irregular to dance to.
- **Harmony:** either absent or unexpectedly tender melody under the wreckage.
- **Chip:** all Tick Programs writable, and encouraged to rewrite each other. Clock Slip takes macros up to audio rate.
- **Laws:** unstable. The Oracle keeps changing them, and sudden Time changes are native here.
- **Form:** no fixed form. Patterns mutate continuously.
- **Visitors:** every one of them, especially the Oracle and Fnord.
- **Corruption:** **this is its home.** Corruption is the main instrument, and healing is what's turned down.
- **Taboo:** only one: a clean, predictable loop.

---

# Space: music shaped by time and room

## 20 Dub

*Kingston, Jamaica, late 1960s and 70s. Engineers remixed reggae live, turning the studio into an instrument.*

**The Law: the mixing desk is the instrument. Taking things away is the performance.**

- **What forms it:** heavy bass and one-drop drums, echo and spring reverb, instruments dropping in and out, a track remade in real time.
- **Pulse:** 60–90 BPM. Weight on beat 3; skanks on the off-beat.
- **Harmony:** minor, simple, bass-led; riddims re-used and reinterpreted.
- **Chip:** **every echo is real**, spending operators as spare voices. Costs are high and that's what shapes the music.
- **Laws:** many reflections and very reflective walls. The Void is a mute switch; touching things sends them to echo.
- **Form:** a groove with parts appearing and vanishing. Epochs mute and return voices.
- **Visitors:** the Saucer as a roaming engineer, abducting instruments and returning them in echo.
- **Corruption:** Stuck Bits and Clock Slip on echo time: pitch-sweeping delays, a tape machine misbehaving.
- **Taboo:** a busy, dry, unbroken mix.

## 21 Krautrock

*West Germany, late 1960s and 70s. A new musical identity, drawing on psychedelia, electronics and endless pulse.*

**The Law: forward forever. A steady beat is a road that goes on.**

- **What forms it:** the steady "motorik" beat, droning harmony, long improvisation, early synths, tape experiments.
- **Pulse:** 110–140 BPM. Straight 8ths and an unchanging, undramatic kick and snare pattern.
- **Harmony:** one or two chords over long periods; drones.
- **Chip:** hypnotic bass line; evolving Streams as lead; operators drift between voices very slowly.
- **Laws:** a constant sideways wind; matter travels and wraps round. Long-lived Heat.
- **Form:** one groove for a very long time, developing almost imperceptibly.
- **Visitors:** the Gardener, growing long structures; the Swarm flying along the road.
- **Corruption:** long slow drift. Tape-like, more than digital.
- **Taboo:** fills, drops, anything that interrupts the road.

## 22 Minimalism

*New York and San Francisco, 1960s. Composers stripped music down to pulse, pattern and gradual process.*

**The Law: the process is the piece. Set it going, and listen to it unfold.**

- **What forms it:** repeated figures, phase shifting, additive patterns, a constant pulse with very gradual change.
- **Pulse:** a steady pulse at any tempo. **Two identical patterns at slightly different speeds drift apart.**
- **Harmony:** static modal fields, with slow and glowing changes.
- **Chip:** clean mallet-like FM with few effects. Patterns get handed from voice to voice.
- **Laws:** two Pulsars with almost equal rates (using rate trim), and space-time doing the phasing. Almost no drag or noise.
- **Form:** a single process, exposed and completed.
- **Visitors:** the Surveyor; the Hive. The Enigma Pulsar's 23-step drift belongs here.
- **Corruption:** one Bit Flip that remains, audibly altering the whole process for a while.
- **Taboo:** interrupting the process; hidden structure.

## 23 Ambient

*Brian Eno named it in the 1970s, with roots in earlier experiments. Music as a place you're in, rather than an event.*

**The Law: as ignorable as it is interesting. It doesn't ask for your attention.**

- **What forms it:** slow textures, long decays, no beat, loops of different lengths meeting by chance.
- **Pulse:** none. **The speed of light becomes very slow**, and Pulses become long swells that overlap unpredictably.
- **Harmony:** consonant fields, slow drift, no resolution needed.
- **Chip:** soft, few operators, long envelopes. Pressure rarely rises.
- **Laws:** no gravity, thick viscosity, long trails, Absorb or soft Wrap. Dim, slow palette.
- **Form:** none is required. It could run forever. Attract Mode's natural home.
- **Visitors:** the Gardener, and the Oracle, very rarely. The Saucer passes high overhead and doesn't stop.
- **Corruption:** slow decay, with very slow healing, like tape disintegrating gently.
- **Taboo:** sudden events; anything that demands attention.

---

## Entry 24

<!-- If you're reading this, you were looking. -->

*`[ TABLE FAULT AT $0018 ]`*

**The L█w: n█ise is ~~not~~ m█sic.**

- **What forms it:** ████████. Everything else in this book, at once.
- **Pulse:** `0xFF`
- **Harmony:** `0xFF`
- **Chip:** the 24th operator ████████████████
- **Taboo:** ████████

*There are only 23 entries.*
