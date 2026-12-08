# 04: Sound Mapping

The Rosetta Stone. **If you learn one page, learn this one.** Mapping should feel so natural that players work it out without being told.

*These tables are a menu of mappings. [23](23-music-and-audio-spec.md) lists the ones that must ship. Keep the others only if they can be perceived. "FM index" and "modulation index" here become the chip-neutral **harshness** on other chips.*

## One world, two renderings

![One world, two senses](images/03-one-world-loop.svg)

Sound is not triggered by visuals, and visuals are not a visualizer of sound. **Both are read from one simulation**, and the chip's state then flows back into the light, so the two are always in step.

## The primary axes

These four rules should explain most of what a player hears.

| You see | You hear | Intuition |
|---|---|---|
| **Height** on screen | **Pitch** (scale degree) | High is high |
| **Size or mass** | **Register** (octave) | Big things are low |
| **Left and right** | **Pan** | It's where it is |
| **Distance from a Pulsar** | **Time** within the bar | Far is later |

## World to sound

### Per object

| Physical property | Sound parameter |
|---|---|
| Matter kind | Instrument role and timbre family |
| Hue | Patch within the family, set by Dimension |
| Speed | Brightness (FM index), and feedback when very fast |
| Glow or temperature | Volume |
| Spin | Vibrato or LFO rate |
| Surface roughness (jagged vs. smooth light) | Operator ratio: harmonic vs. inharmonic |
| Operators held (motes) | Timbral richness |

### Per event

| Event | Sound result |
|---|---|
| Pulse strikes object | Note-on, with volume from wave strength |
| Collision, impact force | Attack loudness and modulation depth |
| Collision, kinds involved | Which drum recipe or clang plays |
| Bounce off an edge | Tom or tap, pitched by height |
| Merge | Rising two-note glide, then a richer timbre |
| Split | Falling two-note glide, then two thin voices |
| Swallowed by a Void | Pitch falls away; the sound gets captured |
| Big Crunch | Rising buzz, as operators strip away |
| Bang | Full-spectrum hit, every operator at once |

### Per stream or field

| Field property | Sound parameter |
|---|---|
| Stream height | Lead pitch, glided under viscosity |
| Stream curvature | Vibrato depth |
| Stream thickness | Filter openness and loudness |
| Total scene energy | Master drive and saturation |
| Crowding | Pressure stage ([03](03-sound-engine.md)) |
| Distance from a Void | Ducking depth and low-pass |

### World laws

| Law | Sound |
|---|---|
| Reflect edges | Real echoes, one per bounce |
| Wrap edges | Seamless loops and sudden pan jumps |
| Absorb edges | Tight, dry, no tails |
| Viscosity | Portamento amount |
| Elasticity | Decay time |
| Tempo | **The speed of light** |

## Sound back to world

The return path is what makes this feel like one thing and not a game with a soundtrack. The sound *reshapes* the world, in real time.

| Chip state | Visual result |
|---|---|
| Operator amplitude | Object brightness |
| Note pitch | Wavelength of its ripples: low notes make long, slow rings |
| Modulation index | Chromatic fringe and shimmer on its edge |
| Timbre-flip recipe stepping | Object's colour steps tick by tick |
| Time-sharing in Pressure stage 3 | Objects take turns flickering in step with the arpeggio |
| Kick transient | Whole-field shove, like a speaker cone pushing the fluid |
| Bass energy | Fluid agitation and low-frequency wobble |
| Master clipping | RGB split at screen edges |
| Echo tail | Fading ghost copies of the original ring |
| Silence | Light slowly settling into darkness |

**This also goes physical:** a kick shoves free matter as well as the fluid, so Sparks get pushed and hit things. Sound can start physical events, which then make sound, which closes a true feedback loop. The Leash and cooling keep it from running away.

## Worked example: one collision, frame by frame

A small Mass, thrown fast, hits a large slow one with the Leash set to *Groove*.

1. **Contact.** The simulation detects the impact, and its force, kinds and position go to the Governor.
2. **Before the beat.** A tiny contact glow and tick play at once: the world feels responsive.
3. **The Governor decides.** The next 16th is 40 ms away; the pitch snaps to the scale's nearest degree from the impact's height.
4. **On the 16th.** The chip plays the snare recipe, chosen by the impact's strength, and the small Mass's voice modulates the large one's for ~100 ms.
5. **The flash.** Brightness peaks at that exact instant, with chromatic fringe from the modulation index.
6. **Aftermath.** Sparks are thrown off. They share a small group of operators, and rattle out a short hat figure. The rings left behind have a long wavelength, since the larger Mass is low.
7. **Cooling.** Operators drift back to the pool as motes you can see, and their pips in the top strip go dim again.

## Mapping rules to protect

- **No arbitrary mappings.** If it needs a tooltip to explain, change the mapping.
- **Physical over decorative.** Prefer mappings with a real-world logic behind them.
- **Fewer, stronger links.** Once a mapping is hard to perceive, cut it. These tables are a starting menu, and playtesting should shorten them.
- **Dimensions can bend mappings, never break the primary four.** Except Feral ones, where anything goes.
