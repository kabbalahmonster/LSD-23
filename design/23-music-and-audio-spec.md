# 23: Music and Audio Spec

**Normative.** Exactly how physical events become sound. Numbers are starting values, and all recipes are starting points to be tuned by ear. Units are in [20](20-system-spec.md), and data shapes in [21](21-data-model.md).

![From event to speaker](images/13-audio-pipeline.svg)

## Units: who holds what, and when

**Claims ask for a tier, not a number.** Each chip decides what a tier costs ([16](16-sound-chips.md)).

| Source | Role | Tier | Held |
|---|---|---|---|
| Anchor Pulsar | kick and snare, per its pattern | Keeper | Reserved for as long as the pattern has any steps |
| Other Pulsar firing | bell ping, tuned by height | Thin | While sounding |
| Tap Pulse | bell at birth, quantized. Pad instead when viscosity is over 0.5. | Medium | While sounding |
| Pulsar-born Pulse | Silent itself. The Pulsar's own sound covers it. | None | |
| Mass | bass: a quiet sustain scaled by temperature, and a strike retriggers it | Medium if radius is under 0.09 su, otherwise Full | **Birth to death** |
| Heavy Mass collision (normalised impulse ≥ 0.6) | kick | The larger Mass's voice | For the recipe |
| Medium Mass collision (0.2 to 0.6) | snare | The larger Mass's voice | For the recipe |
| Light Mass collision (under 0.2) | clang | Both voices | For the recipe |
| Mass hitting an edge | tom | The Mass's voice | For the recipe |
| Spark's birth, bounce or strike | hat. Impulse bands don't apply to Sparks. | One shared group: Medium, time-shared | While any audible Spark exists |
| Stream | lead, articulated by its energy ([27](27-stream-energies.md)): see below | Full | **Birth to death** |
| String | pluck | Medium | **Birth to death** |
| Void | Low hum | Thin | Birth to death |
| Visitor | Lead, bell or hat, with its own patch | Per [12](12-visitors.md) | While present |
| Contact Tick | Fixed click at socket level, not a chip voice | None | |

**Stream energies ([27](27-stream-energies.md), D60, Session 7).** A Stream's energy articulates its lead entirely through data: the energy recipe table in Working Memory at `$1020`–`$109F` (`src/memory/energies.ts`) gives a patch slot per sound chip (−1 keeps the lead's own), added harshness, harshness flicker while moving (crackle), a noisy attack fading over 0.25 s, a pitch bend up with speed, a pitch LFO (rate and depth), a fixed detune, and a sustain-level multiplier. The Governor applies it the same way on every chip; no chip has energy-specific code. An Inspector PATCH still overrides the energy's slot. A contact strikes the **touched object's** voice (as any strike) plus a contact sound on the **Stream's** voice. Lightning plays one staccato strike per snapped segment, on the grid. Fire + Lightning contact raises both Streams' level ×1.5 for a beat.

**Holding units from birth is what makes Pressure real.** A world full of Masses really does run out. Voices claim the richest tier that suits their role, and Pressure thins them when needed.

**Collision recipes on a held voice:** the recipe temporarily replaces the voice's program, then the voice re-enters its bass hold section. `END` releases only units borrowed for that recipe.

**The chip owns the truth about units.** The Sim Worker addresses voices by object id and mirrors unit ownership from the Chip Report.

**Register by radius** (for Masses):

| Radius | Octave |
|---|---|
| Under 0.03 su | +1 |
| 0.03 to 0.06 su | 0 |
| 0.06 to 0.1 su | −1 |
| Over 0.1 su | −2 |

**Base octaves by role:** bass 2, pluck 4, lead 4, bell 5, pad 4. Hat and clang are unpitched or high. Kick, snare and tom use recipe pitch, shifted slightly by height.

## Required mappings

[04](04-sound-mapping.md) offers a wide menu. **These are the mappings that must ship.** Others are optional and get kept only if they can be perceived.

| Input | Output |
|---|---|
| Height | Scale degree (except Strings: length) |
| Size | Register |
| x position | Pan |
| Distance from Pulsar | Time in bar |
| Temperature | Volume |
| Speed | Harshness |
| Normalised impulse | Attack strength and coupling depth |
| Elasticity | Decay time |
| Viscosity | Portamento |
| Amplitude (report) | Brightness |
| Pitch (report) | Ripple wavelength, or the video chip's equivalent |
| Harshness (report) | Edge fringe, or the video chip's equivalent |
| Kick | Field shove (see below) |

### Kick shove

Each anchor kick applies a brief outward impulse from the anchor to free matter (parked matter ignores it), at no more than **0.1 su/s**, falling with distance. **The Governor schedules it from the kick's own sample time,** so physics never depends on the audio thread's timing. The renderer shoves the fluid at the same moment. Cooling and density limits stop runaway feedback.

## The Governor pipeline

Each World Event goes through these stages, in order.

1. **Classify:** choose a role using the table above.
2. **Exempt:** direct touches and the anchor's pattern skip stage 3. They always play.

   **Finger drums:** the Contact Tick and glow are instant, and the musical strike follows the Leash. One exception: a touch up to **30 ms after** a grid point plays right away, so that a slightly late tap doesn't get pushed to the next step. Checkpoint H2 compares this with no quantizing at all.
3. **Density gate:** if this role has reached its limit for this beat, the event plays only as a quiet flicker, at −24 dB. It's never fully silent. Priorities favour louder events, and those nearest strong beats.
4. **Quantize time.**
5. **Map pitch.**
6. **Apply Taboos and Keeper.**
7. **Send** socket requests with exact sample times.
8. **Publish the flash:** tell the renderer the sample time of the sound, so that the big flash lands exactly with it (Deferred Flash).

### Leash values

The Leash `L` is a value from 0 to 1. The named stages are points along it, and numeric values interpolate.

| | Locked (0.0) | Groove (0.33) | Drift (0.66) | Feral (1.0) |
|---|---|---|---|---|
| **Quantize strength** | 1.0 | 0.9 | 0.4 | 0 |
| **Pitch rule** | Chord tones below 0.165 | Scale tones | Pull toward scale | Free frequency |
| **Density limit multiplier** | 1× | 1.5× | 3× | Off |
| **Keeper strength** | Full | Full | Half: can be preempted by Pressure stage 4 | Off |
| **Ring visibility** | 40% | 15% | 5% | 0% |
| **Style Taboos** | Enforced | Enforced | Each applies with 50% chance, re-rolled each bar | Off |

**Quantize:** `soundTime = contactTime + q × (nextGrid − contactTime)`, always using the next grid point, never an earlier one. With swing, every second 16th shifts later: the Style's swing is a percentage, where 50 means straight, and 66 means triplet feel.

### Pitch

1. **Key:** the Style's key and scale give a fixed set of allowed notes. It doesn't change with Tides.
2. **Degree from height:** `degree = round(y / 0.1)`, counted along the scale from the current Tide root. Add the role's base octave and the Mass register.
3. **Then, by Leash:**

| Leash | Result |
|---|---|
| Under 0.165 | Nearest chord tone |
| 0.165 to 0.33 | Nearest allowed note |
| 0.33 to 1.0 | `lerp(free, nearestAllowed, pull)`, with pull falling from 1 at 0.33, through 0.6 at 0.66, to 0 at 1.0 |

**Free** pitch is `rootHz × 2^(y / 0.1 / scaleLength)`, so that one full scale of height is an octave.

### Tides

Each Style has a progression: Roman numerals on its key. **Reading them:** if the first numeral is lowercase, all are measured from the natural minor. Otherwise, all are measured from the major. A `b` lowers a numeral by a semitone. Sevenths are minor unless marked. Every Tide length in bars, on a downbeat, the root moves to the next step. Sounding notes glide or retrigger, depending on viscosity. A Tide length of 0 means no chord changes.

**Chord tones** are the root, plus a 3rd and 5th, chosen by the numeral's case, and a 7th if marked. They're computed chromatically, so they may sit outside a pentatonic scale, which is fine.

### Keeper and the anchor

**The anchor** is the Pulsar that gives each Style its rhythm. It plays its Dimension's 16-step **anchor pattern** ([14](14-style-encyclopedia.md)), firing a ring on each active step. Kick and snare rings look different. **Only the ring on step 1 strikes matter** ([22](22-input-and-physics-spec.md)).

- The first player-made Pulsar in a world becomes the anchor. If it's deleted, the oldest remaining player Pulsar takes over. A Visitor's temporary Pulsars are never the anchor.
- **The Keeper** reserves the chip's `keeperUnits` for the anchor, which can't be taken by anything or time-shared. It's what prevents a total collapse at Pressure stage 4. An empty pattern reserves nothing. In Feral, it's released.
- **Both at once (X):** the kick uses the reserved units. The snare uses Noise, if the chip has it, plus one borrowed unit, which it can lose.
- **Its dial list:** Style pattern (the default), whole, half, quarter, 8th, 16th, triplet 8th, and **23 steps**, which drifts against the bar and realigns every 23 bars.
- **Other Pulsars** start at the whole rate, firing a striking ring once per bar, with a tuned bell ping. They use the same dial list. Their Inspector has a **rate trim** of ±1%, for phasing against another Pulsar.
- **Muting the anchor** in the Inspector passes the kick to the next Pulsar.

### Density limits

Maximum events per beat, per role, before the Leash multiplier. Styles may override these, and `noBusyMix` halves them.

| Kick | Snare | Hat | Tom | Clang | Bass | Lead | Pad | Pluck | Bell |
|---|---|---|---|---|---|---|---|---|---|
| 2 | 2 | 4 | 2 | 2 | 2 | 4 | 1 | 4 | 3 |

### Epochs

Each Style's Epoch type runs on a 23-bar arc. Off when the Leash is at Locked with no Ghosts.

| Type | Behaviour | Used by |
|---|---|---|
| **None** | No change | Extreme family |
| **Slow** | Very gradual filter and density drift | Space family; Techno |
| **Layered** | Roles enter and leave one at a time | Machine family; Club family, except Techno and Trance |
| **Drop** | A role drops out for 2 bars, and returns on a downbeat | Broken family; Trance |

`noDrop`, `noInterruptions` and `keepKick` limit what an Epoch may do.

### Threshold

Between two Dimensions, per [14](14-style-encyclopedia.md) and [15](15-hardware-bay.md):

- **Numbers** interpolate. Tempo changes on bar lines.
- **Choices** (scale, kit, form) flip at **0.5**, on the next bar.
- **Taboos** turn off between **0.4 and 0.6**.
- **Different chips:** units migrate one at a time as Threshold moves.

### The Dice

**Roll** picks new values from safe ranges, then applies them on the next downbeat. Scopes are all, scale, kit, laws or chip. Rolling all chooses a random Dimension's values as its starting point. It never touches the Leash, safety settings or saved Cartridges. It can be undone once.

### Capture and Ghosts

- **Always-On Capture:** the Sim Worker always keeps the last **16 bars** of player Intents in a rolling buffer.
- **Capture Past:** one touch makes a Ghost from the last 4 bars, or the length set in the Time panel. The window ends on the last bar line, or the next one if it's more than half a bar away.
- **Capture Next:** arm it, then record for 1, 2, 4 or 8 bars, starting on the next downbeat.
- **Replay:** starts on the next downbeat. Ghost Intents go through the same path as player Intents. Up to 23 Ghosts.
- **Object references:** Ghosts use local handles. A persistent object created by a Ghost is reused each cycle if it's still alive, and recreated if not. References to other objects are stored as a kind and normalised position, and match the nearest within 0.05 su, or are dropped.
- **Unmatched gestures:** a gesture whose start is outside the window is dropped, and one left open at loop end gets closed there.
- **Muting** is in the Time panel's Ghost list.
- **Macros:** v1 Ghosts record matter gestures only. Macro recording is in the backlog.

### Flight Plan

Plays through its steps, loading each Dimension on a bar line, with a one-bar crossfade.

## Pressure

Evaluated each chip tick, with 250 ms smoothing to stop flapping.

- **Pool:** the chip's 23, less any permanent cost, less the Keeper units actually reserved right now.
- **Free:** unclaimed units in the pool.
- **Waiting:** units that have been requested at Thin tier and couldn't be granted.

**Evaluate in this order,** so that exactly one stage always applies:

| Check | Stage | Condition | Behaviour |
|---|---|---|---|
| 1st | **4 Crush** | Waiting ≥ the pool size | The oldest, quietest voices are **suspended**. The object stays on screen, flickers and plays a quiet Noise or DAC cover, then gets back in the queue. Master gain drives the chip's Crush distortion. |
| 2nd | **3 Share** | Waiting ≥ 1, and all non-Keeper voices are at Thin | Each tick, the pool's units move on by one voice, round-robin, so each voice sounds in turn |
| 3rd | **1 Abundant** | Free ≥ the chip's `pressureFree`, and Waiting 0 | Grant all requests |
| 4th | **2 Thin** | Anything else | When Waiting is above 0 or Free is 0, voices drop one tier at a time. Visitors go first, then the player's quietest. |

**Recovery:** when smoothed Free reaches `pressureFree`, the loudest thinned voice regains one tier, at most once per tick.

**The whole in every piece.** A quality rule: **a voice at Thin must still be recognisably that voice.** A kick stays a kick. Test it with the Combo Crawler's Pressure run, and by ear.

**Every chip reports a stage,** whatever Pressure means to it ([15](15-hardware-bay.md)).

## The Tick Program machine

The tiny computer that makes recipes and self-modification real. **Programs live in Working Memory as bytes, and run on the audio thread, once per chip tick, per voice.**

### Rules

- **Instruction:** two bytes, opcode and operand. The opcode is `byte & 0x0F`, so **every byte value is a legal opcode.** Signed operands are two's-complement 8-bit.
- **Header:** the first byte of a program is its **release offset**. On Release, the program jumps there. If it's 0, the voice fades over 6 ticks.
- **Execution:** each voice has a program counter. Each tick, it runs until `WAIT` or `END`, to a maximum of **16 instructions**.
- **Slots:** `$4000–$5FFF` holds 32 program slots of 256 bytes. There's one per role per chip half, and the rest hold macros. A program's addresses wrap inside its own slot.
- **Values:** all fields are bytes that the chip maps to safe ranges. Nothing can produce NaN or infinity, and output is checked after the chip anyway.
- **Tick rate:** counts are in ticks, so the same recipe is a little slower on a slower chip. That's character.

### Instruction set

| Code | Name | Effect |
|---|---|---|
| 0 | `WAIT n` | Stop until n+1 ticks from now |
| 1 | `PITCH n` | Set pitch offset, in signed semitones |
| 2 | `SLIDE n` | Add n/4 semitones to pitch offset each tick (signed) |
| 3 | `LEVEL n` | Set program level, 0 to 255 |
| 4 | `FADE n` | Add n to program level each tick (signed) |
| 5 | `TIMBRE n` | Select an entry in the chip's timbre table (patch, wave or phoneme) |
| 6 | `HARSH n` | Set program harshness, 0 to 255 |
| 7 | `NOISE n` | Set noise level, 0 to 255 |
| 8 | `PAN n` | Set pan offset (signed) |
| 9 | `JUMP n` | Move by signed n instructions |
| A | `LOOP n` | Repeat the last jump, n times. One counter per voice, no nesting. |
| B | `RAND n` | Set the next instruction's operand to a random value from 0 to n |
| C | `PEEK n` | Read byte n of this slot into the voice's register |
| D | `POKE n` | Write the voice's register to byte n of this slot |
| E | `TRIG n` | Re-trigger the envelope, by amount n |
| F | `END n` | Silence the voice and release any recipe-only units |

### What the voice actually plays

- **Pitch** = Governor's pitch + program offset.
- **Level** = program level × the higher of the strike envelope and the sustain level. A Mass's sustain level is about −24 dB × its temperature: `0.063 × temperature`. Voices with no Sustain use 1.
- **Harshness** = the higher of the program's value and Sustain's value. This is how a lead's harshness follows speed.

**`POKE` is the self-modification.** A normal healthy program rarely uses it. A corrupted one might do anything, inside the sandbox. At Mutiny, `POKE` can reach neighbouring slots.

### Kit recipes

All recipes are Tick Programs, and they share the same shapes on all chips: chip-specific values go in each chip's tables ([16](16-sound-chips.md)). Starting recipes, in ticks:

| Role | Recipe |
|---|---|
| **Kick** | `PITCH +24`, `SLIDE −16` for 6 ticks (−4 semitones per tick), `HARSH` high for 1 tick then low, `LEVEL` full, `FADE` down over 10 ticks |
| **Snare** | Timbre flip: `TIMBRE` tone for 2 ticks, `NOISE` full, then `FADE` down over 12 ticks |
| **Hat** | `NOISE` high pitched, full for 1 tick, `FADE` down over 3 ticks |
| **Tom** | Kick with `PITCH +12`, and slower `SLIDE` |
| **Clang** | Inharmonic timbre, `HARSH` high, `FADE` over 16 ticks |
| **Bass** | Slap attack: `HARSH` high for 2 ticks, then medium. `LEVEL` holds until Release. |
| **Lead** | `LEVEL` holds until Release. Delayed vibrato using `SLIDE` and `JUMP`. |
| **Pad** | Slow `LEVEL` rise. Low `HARSH`. Holds until Release. |
| **Pluck** | Fast attack, `FADE` over 20 ticks |
| **Bell** | Clean timbre. `FADE` over 40 ticks, which elasticity lengthens. |

### Halcyon starting patches

Ratios are for operators 1 to 4. Tune everything by ear in experiment A, and **audition every role at every tier it can play at**, so that the kit that passes H1 is the kit the product really plays.

| Role | Algorithm | Ratios | Feedback | Character |
|---|---|---|---|---|
| Kick (Keeper: drop op 4) | Series | 1, 0.5, 2, 1 | Low | Sweep plus click |
| Snare (Keeper: drop op 4) | Parallel plus noise | 1, 1.4, 2, 3.5 | Medium | Tone and noise |
| Hat | One high-feedback operator, plus noise | 7 | High | Metallic tick |
| Tom | Series | 1, 0.5, 2, 1 | Low | A shorter kick |
| Bass | 2-into-1 | 1, 1, 2, 1 | Low | Slap |
| Lead | Series | 1, 2, 3, 1 | Medium | Brass |
| Pad | Paired | 1, 1.01, 2, 2.01 | None | Detuned warmth |
| Bell | Paired | 1, 3.5, 1, 7 | None | Glass |
| Pluck | Paired | 1, 2, 1, 4 | Low | Quick bright decay |
| Clang | Independent ratios | 1, 1.41, 2.76, 5.4 | High | Metallic |

**Under Pressure:** each patch lists its operators in drop order, removing the outermost modulators first. At 1 operator, the carrier plays the recipe's pitch and level, using feedback for harshness.

## The master bus

**How a chip connects:** each chip renders its voices into **ten stereo role buffers**, one per role. The socket sets a `subAllowed` flag on each bass voice, and the chip high-passes the others.

**Single-wire chips:** a chip whose sound can't be split by role (Tin Whisker) declares `singleWire`. Role levels and mutes then apply to its voices at source, and Auto-Engineer stages apply to the whole output.

| Order | Stage | Default |
|---|---|---|
| 1 | **Role buses** | One per role, with level and mute |
| 2 | **Ducking** | Void ducking, plus a −3 dB kick pump on bass and pads |
| 3 | **Auto-Engineer** | See below |
| 4 | **Speaker voicing** | See below |
| 5 | **Chip output stage** | Crunch-related bit reduction and distortion, per chip. With two chips, stages 1 to 5 run per chip, and they're then summed. |
| 6 | **Loudness trim** | Slow gain toward target |
| 7 | **Limiter** | Always on |
| 8 | **Master volume** | From settings |

**What Corruption can reach:** the bytes a chip's output stage reads. **It can't reach the code of any stage, or stages 6 to 8 in any way.**

### Auto-Engineer

Keeps the mix working, no matter what's happening in the world.

- **One sub at a time.** Only the loudest bass voice keeps frequencies below 120 Hz.
- **Mono low end.** Everything under 120 Hz is summed to mono.
- **Automatic gain.** Total voice gain scales down as more voices play, at the square root of the voice count, except for 0.6 s after the Bang (`Op.bangHold`), when it may rise but not fall. The host also passes the hold to the seated chips (optional `SoundChip.bang`), so a chip whose own level control would shrink the hit can let it go: Dust opens its grain level-follower and stops ducking clouds under the kick for that time.
- **Slotting.** Light per-role filtering keeps roles from masking each other: hats high-passed, pads with a dip in the mid-range when a lead is playing.

### Speaker voicing

Phone speakers can't play sub-bass, and they're often mono. **Everything has to work there.**

- **Kits must carry their identity above 200 Hz.** A kick has a click and upper harmonics, not just a sub.
- **Phone mode:** adds soft saturation to bass below 150 Hz, generating harmonics that a small speaker can reproduce, and reduces extreme stereo width.
- **Default:** on for devices with a coarse pointer, and off otherwise. A manual setting in the Chip panel overrides this. (Browsers can't reliably detect which output is active.)
- **Mono test:** the mix must be checked summed to mono, with no role disappearing.

### Loudness target

Aim for roughly **−16 LUFS** short-term, across all Styles and chips. The trim moves slowly, with a 3-second time constant, and doesn't flatten dynamics between sections. Switching from Ambient to Gabber shouldn't be a shock.

### Limiter

- Ceiling **−1 dBFS**. Lookahead no more than 3 ms.
- **Guards against invalid numbers:** any non-finite sample is replaced by silence, and the chip gets reset if that continues.
- **First-run master volume:** 70%.
- Blown Cartridge should sound damaged but never hurt.

## Mix controls

In the Chip panel, under **Mix**: a level and a mute for each role, plus each Ghost's level and mute. Tapping a colour group on the Operator Strip mutes that matter kind for quick drops. Mutes take effect on the next grid point. Muted matter still appears and still holds units, but its light dims.

## Contact Tick

A small fixed click generated by the socket, in `src/audio/`, using no units and no chip voice. It's shaped by one brightness byte that the chip supplies, so that it suits the chip. Quiet: about −18 dB. It doesn't go through the Governor. **Its only job is to make a touch feel instant.**

## Wake Chord

The first-touch sound: a warm chord in the current key, in the current chip's own voice, about 2 bars long, with a slow fade.

## Audio export

A real-time recording from after the limiter, in the Dimensions panel, with Start and Stop. Saves a WAV file. Capped at 23 minutes.
