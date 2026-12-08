# 16: Sound Chips

Seven fictional sound chips for the [Hardware Bay](15-hardware-bay.md). Numbers are starting values, to be tuned by ear.

![Seven sound chips and how each spends its 23](images/08-sound-chips.svg)

## Comparison

| Chip | Synthesis | The 23 | Output | Tick | Character | Relative CPU* |
|---|---|---|---|---|---|---|
| **Halcyon** | 4-operator FM | Operators | 9-bit-style DAC | 60 Hz (50 alt) | Metal, slap, brass | Medium |
| **Sparrow** | Pulse and noise | Tone cells | 4-bit volume | 60 Hz | Bright, bouncy, plain | Low |
| **Tin Whisker** | One-bit pulses | Time slots | 1-bit | 60 Hz | Filthy, desperate, loud | Low |
| **Mnemosyne** | Wavetable and sample | Memory pages | 8-bit | 50 Hz | Crunchy, chopped, human | Low to medium |
| **Marrow** | Subtractive hybrid | Circuit units | Filtered analog-style | 50 Hz | Warm, unstable, liquid | Medium |
| **Psalm** | Speech synthesis | Formant resonators | Around 8 kHz | 40 Hz frames | Eerie, talkative | Medium |
| **Dust** | Granular | Grain generators | 16-bit | 60 Hz | Clouds, textures, debris | Medium to high |

*\*These are expectations, not measurements.*

---

## Halcyon: FM

*The flagship and the default. The chip that started all this, inspired by 16-bit-era four-operator FM.*

**Its 23:** operators, grouped into voices of 1 to 4, with an odd one always left over. Five full voices plus one three-operator voice is one way to spend them. Also has Noise and a Crunch DAC as auxiliary pips.

| Parameter | Range |
|---|---|
| Algorithm | 8 wiring patterns between operators |
| Operator ratio | Whole and fractional multiples of the base pitch |
| Operator envelope | Attack, decay, sustain, release, plus looping modes |
| Feedback | Self-modulation on the first operator, from none to noise |
| LFO | One shared by all voices; depth set per voice |
| Stereo | Smooth, or hard left, centre and right |

**Signature tricks:** timbre-flip drums, slap bass, independent operator tuning on collision, feedback-to-noise.

**Corruption:** ratios go inharmonic and algorithm numbers swap, so voices suddenly turn to bells or static.

**Best for:** 16-Bit FM, House, Techno, Thrash, Trance, Minimalism. Full details are in [03](03-sound-engine.md).

---

## Sparrow: pulse and noise

*The handheld's chip. So simple it's hard to break, and hard to make sound bad.*

**Its 23:** tone cells. A full pulse voice costs 6, and the Noise voice costs 5. **Three full voices plus Noise uses exactly 23.** Cells can also be spent thinly: 23 one-cell blips are possible, with crude sound.

| Cells in a voice | What they buy |
|---|---|
| **6** | Four pulse widths, 16 volume steps, pitch slides, envelope |
| **3** | Two pulse widths, 4 volume steps |
| **1** | One fixed square, on or off |

| Parameter | Range |
|---|---|
| Pulse width | 12.5%, 25%, 50%, 75% |
| Volume envelope | Stepped, up or down at tick rate |
| Noise | Long (hiss) and short (metallic, pitched) modes |
| Pitch sweep | Up or down, per tick |
| Stereo | Each voice hard left, right or both |

**Signature tricks:** fast arpeggio chords, duty-cycle warbles, noise pitched for bass, volume-step tremolo.

**Corruption:** wrong pitches and duty cycles. It stays cheerful even when ruined.

**Best for:** Chiptune, and as the Daughterboard partner to Halcyon.

---

## Tin Whisker: one-bit

*Inspired by beeper music on home computers that only had one speaker line, either on or off. Everything is made by switching it very fast.*

**Its 23:** time slots on a single wire. Each voice holds slots, and its loudness depends on how many it has. **Sharing never stops**, because that's the only way this chip can do polyphony.

| Parameter | Range |
|---|---|
| Slot length | Thin pulses mean more voices but quieter ones |
| Pulse width per voice | Sets timbre and apparent volume at once |
| Mixing mode | Interleaved pulses, or XOR between voices |
| Drum mode | All other voices pause for a noise burst, as beeper engines often did |
| Output | Strictly 1-bit, with an optional speaker-cone filter |

**Signature tricks:** the whole music cuts out for the duration of each drum hit, which gives this chip its rhythmic stagger. XOR collisions make a harsh ring-mod sound.

**Corruption:** barely distinguishable from normal operation.

**Best for:** Punk, Gabber.

**Risk:** one-bit output is harsh and full of alias noise. It needs careful limiter tuning and a volume check, so that it's exciting without being tiring.

---

## Mnemosyne: wavetable and sample

*Named for the goddess of memory. Inspired by computers that played short samples through a fixed number of channels.*

**Its 23:** memory pages, 256 bytes each. A page can hold one looped waveform, and several in a row form a sample. **Four read heads** can play at once. So there are two limits: four sounds at a time, and only so much memory to hold them.

| Parameter | Range |
|---|---|
| Read heads | 4, each with pitch and volume |
| Interpolation | None by default, for the aliased crunch |
| Bit depth | 8-bit, falling to 4 under Crunch |
| Loop points | Per sample, inside its pages |
| Wave writes | Pages can be written while being read |

**Signature tricks:**

- **Where the sound comes from:** captured by Voids, or written by the chip. There's no sample library, in keeping with the mission.
- **Wave tearing:** overwriting a page mid-playback produces audible tears.
- **Page sweeps:** stepping through neighbouring pages gives a wavetable-style timbre sweep.
- **Breakbeats:** the chip's own drums get captured and chopped.

**Corruption:** bytes change inside samples and the read heads jump. This is the classic glitching sound.

**Best for:** Tracker, Jungle, Boom Bap, Trap, Footwork.

---

## Marrow: subtractive hybrid

*Digital oscillators and a single analog-style filter, shared by all voices, and slightly different on every chip. Inspired by early-80s home-computer sound chips with analog filters.*

**Its 23:** circuit units. An oscillator costs 5, and **the one shared filter costs 8. Three oscillators plus the filter uses exactly 23.** Remove the filter and you can run four oscillators with some units left over, but you lose the warmth.

| Parameter | Range |
|---|---|
| Waveform | Saw, triangle, pulse, noise, and odd combinations |
| Pulse width | Continuous, and can be modulated |
| Ring modulation and hard sync | Between neighbouring oscillators |
| Filter | Low, band and high pass; resonance |
| Filter routing | Each voice chooses whether to go through the one filter |
| Silicon seed | Set once per installation |

**Signature tricks:**

- **The silicon lottery:** each installation generates its own filter curve, so **your Marrow is different from everyone else's**, and it stays that way.
- **Fighting over one filter:** every voice going through it responds to the same sweep. Acid lines and pads are naturally tied together.
- **Filter ping:** high resonance can turn the filter into a drum.

**Corruption:** the filter goes wild, self-oscillating and drifting. Wave combinations produce unexpected sounds.

**Best for:** Acid, Synthwave, Dubstep, Dub, Krautrock.

---

## Psalm: speech synthesis

*Inspired by talking toys and early speech chips, which rebuilt voices from frames of filter data. It doesn't know what it's saying.*

**Its 23:** formant resonators. A clear voice takes 5, and fewer means vaguer speech. It has a ROM of **23 phonemes**, such as vowels, hisses and plosives.

| Parameter | Range |
|---|---|
| Excitation | Buzz (vowels), or noise (hisses) |
| Formants per voice | 1 to 5 |
| Frame rate | Around 40 Hz, with deliberately audible steps |
| Phoneme | Selected from the 23-entry ROM |
| Output rate | Around 8 kHz, for the crunchy, tiny sound |

**Signature tricks:**

- **Height sings.** A Stream changes vowel as well as pitch, so drawing feels like singing.
- **A beatbox kit.** Kicks, snares and hats come from plosives and hisses: "b", "t", "ts".
- **Collision babble.** Colliding voices trade vowels, and everything starts muttering.
- **It never speaks real words.** Except, perhaps, for one. Fnord.

**Corruption:** phoneme tables scramble, and the chip starts speaking in tongues.

**Best for:** Electro, UK Garage.

**Risk:** this is the hardest chip to make musical, and speech-like sound can be tiring. Mainly useful as texture and for hooks.

---

## Dust: granular

*No real-world ancestor. A chip from a future that never happened, which thinks in tiny fragments of sound.*

**Its 23:** grain generators. Each plays one short fragment, then takes another. In this chip, **a Spark really is a grain**, with one object making one sound.

| Parameter | Range |
|---|---|
| Grain length | About 5 to 100 ms |
| Grain window | Smooth to hard-edged |
| Grain source | Audio history, DAC pages or any part of Working Memory |
| Pitch and pan spread | How far a cloud scatters |
| Density | Grains per second, from speed and Heat |

**Signature tricks:**

- **Clouds.** A Stream becomes a shimmering cloud of grains.
- **Freezing.** Viscosity set to maximum holds a grain source in place, stopping a sound in time.
- **Memory as sound.** Grains can read the machine's own memory, so you can hear the computer's insides.

**Corruption:** a Dust cloud playing corrupted memory might be the strangest sound in the app.

**Best for:** Ambient, Glitch / IDM.

**Risk:** without careful density control, grain clouds turn to mush. Rhythm isn't this chip's strength, so it needs another way to hold the Keeper's beat.

---

## Adding another chip

A new chip is justified when it passes all of these:

1. **What are its 23?** The answer must create a limit that's interesting to run into.
2. **What does a collision do?** It has to be different from every other chip's.
3. **Does it change how you play?** If it merely sounds different, it should be a patch instead.
