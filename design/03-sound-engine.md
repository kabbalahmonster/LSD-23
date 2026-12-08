# 03: Sound Engine

The flagship feature. It's a **fictional sound chip**: a piece of hardware from a console that never existed, designed around one constraint.

*This page describes **Halcyon**, the default chip and the one the rest of these documents assume. Other chips can be swapped in ([15](15-hardware-bay.md), [16](16-sound-chips.md)). Exact rules and starting patches are in [23](23-music-and-audio-spec.md).*

## Why not just emulate a Genesis?

The Mega Drive/Genesis YM2612 is the inspiration, and building its drum machine is a dream worth honouring. But emulating it exactly would tie us to its register quirks and its rigid channels. A made-up chip keeps the *character* (four-operator FM, grit, frame-rate tricks) while letting us redesign the limits around physical play.

## The chip at a glance

![The operator pool](images/04-operator-pool.svg)

| Part | Spec | Role |
|---|---|---|
| **Operator pool** | **23** FM operators | All tonal sound. Shared by all matter. |
| **Noise generator** | 1, with white and periodic modes | Snares, hats, and buzzy pitched bass |
| **Crunch DAC** | 1 low-bitrate sample channel | Sounds captured by Voids, heavy drum hits |
| **Driver tick** | 60 Hz (50 Hz "PAL" switch) | Heartbeat of every macro and trick |
| **Output stage** | Bit reduction, ladder-style distortion, lo-fi filter | The chip's fingerprint, controlled by Crunch |

### Why 23?

**The number comes from the 23 enigma**, the idea, popularised through William S. Burroughs and Robert Anton Wilson, that 23 turns up everywhere once you start looking for it. The app treats it the same way: 23 is quietly built into its structure and never explained ([wild ideas](wild-ideas.md)).

The chip is where it first shows. The YM2612 has six channels of four operators, for **24**. Our chip has **23**, and one operator is simply missing.

The practical result is a pool rather than fixed channels. Any object can hold from 1 to 4 operators, and the odd count means the pool can never divide neatly, so there's always one voice running a little short.

## Conservation of operators

**This is the central idea of the engine.** Operators behave like particles: they're never created or destroyed, only held, moved and shared. On screen, you see them as small motes orbiting the object holding them, and as the 23 pips in the top strip.

| Event | Operators | Sound |
|---|---|---|
| A new Mass forms | Grabs 2 to 4 from the pool | A new voice |
| Two Masses **fuse** | Combine into one body | One richer, more complex timbre |
| A Mass **splits** | Divide between the fragments | Two thinner voices |
| Objects **collide** | Briefly patch together | One modulates the other: a metallic clang |
| Matter **cools or dies** | Fly back to the pool | Note ends |

## Pressure: what happens when you run out

Rather than abruptly cutting notes, the universe adapts in stages, and each stage is audible and visible. This is the old-school ingenuity built into the engine.

| Stage | Trigger | Sound | Sight |
|---|---|---|---|
| **1. Abundant** | Pool has room | Full 4-operator voices | Rich, smooth light |
| **2. Thin** | Pool getting low | Quiet voices shed to 2 and then 1 operator, going hollow and square | Objects lose motes and simplify |
| **3. Share** | Pool empty | **One operator time-shares across several objects at tick rate**: instant chip arpeggios | Sharing objects take turns flickering |
| **4. Crush** | Far over budget | Oldest voices dropped; Noise and DAC take over; the mix buzzes and clips | Palette collapses and light gets chunky |

The **Keeper** ([05](05-musical-guardrails.md)) protects the groove's anchor, so stage 4 sounds ragged instead of falling apart.

## The Hack Library: old tricks, built in

These are the techniques that made old chips sound bigger than they were. Each one is a tick-rate behaviour that patches can use, and many emerge from physics on their own.

| Trick | Origin | How it appears in LSD-23 |
|---|---|---|
| **Timbre-flip drums** | Switching a voice's patch or waveform frame by frame to build a drum out of one voice (the classic C64 approach) | Core of the drum kit. A single struck object runs a tick-by-tick recipe: noise burst, then pitch-dropping tone. |
| **Fake chords** | Arpeggiating at frame rate | Happens by itself in Pressure stage 3, and is available as a patch |
| **Echo channel** | Spending a real voice to repeat a line later and quieter | **World reflections literally do this.** An echo is a bounced wave that borrows operators. Reverb has a cost. |
| **Periodic noise bass** | Pitching short-loop noise to act as buzzy bass | Noise generator's pitched mode, used by hot Masses |
| **Independent operator tuning** | YM2612 channel 3's special mode, used for clangs and inharmonic tones | Enabled during collisions, so impacts sound metallic |
| **Feedback overdrive** | Pushing operator feedback until tone turns to noise | Rises with an object's speed or Heat |
| **Looping envelopes** | The YM2612's SSG-EG modes, for repeating buzz and swell shapes | Used for Streams and shivering Strings |
| **DAC sacrifice** | Giving up channel 6 to play a sample | A Void capture occupying the DAC mutes one of the "voices"; here, it locks a few operators while playing |
| **Hard panning** | Left, centre or right only | Default stereo at high Crunch; smooth panning at low Crunch |
| **Ladder distortion** | The YM2612's low-level output distortion | Part of the output stage, and a source of its signature grit |

## The drum problem

A groovebox lives or dies on its drums, and pure FM drums often sound thin. The first thing to prove is a **kit we love**, made only from chip resources:

| Drum | Recipe sketch | Trigger |
|---|---|---|
| **Kick** | Fast pitch-drop tone with a click transient | Pulsar, or heavy Mass impact |
| **Snare** | Timbre flip: tone snap, then noise tail | Mid-size collisions |
| **Hat** | Noise, or a screaming high-feedback operator | Sparks |
| **Tom** | Pitched kick, height-dependent | Masses hitting edges |
| **Clang** | Inharmonic collision FM | Matter hitting matter |

Each dimension can ship its own kit, so a kit is just a set of recipes.

**It has to work on a phone speaker.** Touch-first means that most first listens happen on a tiny, often mono speaker that can't play sub-bass. A kick must carry its identity in its click and upper harmonics, and panning can't be essential. The master bus includes a voicing stage for this ([23](23-music-and-audio-spec.md)).

**The mix has to look after itself.** The Governor keeps things in time and in key, but a mix can still turn to mud. The **Auto-Engineer** manages the low end, the gain and the space between roles ([23](23-music-and-audio-spec.md)).

## Timbres: starter families

- **Glass:** bell-like, clean ratios. For Pulses.
- **Brass Buzz:** classic 16-bit lead. For Streams.
- **Slap:** the funky FM bass. For Masses.
- **Pluck:** quick, bright decay. For Strings.
- **Shatter:** noisy and metallic. For Sparks and collisions.

Chip Nerds can edit these in the Chip panel ([06](06-interface.md)): algorithm, ratios, envelope and tick macros. Everyone else never has to look.

## The Crunch macro

One control, from *Studio* (clean FM, smooth pan, full fidelity) to *Blown Cartridge* (crushed bits, audible ladder distortion, hard panning, low sample rate). Crunch also degrades **the visuals** in the same breath ([07](07-visual-language.md)), so you can't lower one fidelity without the other. They're the same dial.
