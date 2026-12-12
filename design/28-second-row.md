# 28: The Second Row

**Status: approved by the owner (2026-12-11), D61.** Seven more sound chips and seven more video chips, in a second row of the [Hardware Bay](15-hardware-bay.md) under the first. This page is the full spec for all fourteen, written to the same depth as [16](16-sound-chips.md) and [17](17-video-chips.md). When a chip is built, its entry moves into 16 or 17 and this page keeps only what's still to come. Numbers are starting values, to be tuned by ear and eye.

**Started 2026-12-12 alongside N1 (D62: every chip is a flagship; the owner's H15 verdicts come per chip as they're built).** Originally targeted v1.2, after Navigable Space (v1.1, [26](26-navigable-space.md)) so the new video chips are born with a camera, and **after the owner's H15 verdicts** on the first fourteen, which say what "earning a place" means in practice. Both are defaults the owner can change (open questions at the end).

*All fourteen are fictional. They borrow from real families of technology (physical modelling, additive organs, tape, thermal printers, vacuum fluorescent displays) without emulating any real product, circuit or source code, and without trademarks. Study behaviour, not source ([Agent Guide](AGENT-GUIDE.md)).*

## Why a second row, and the bar each chip must clear

The first row covers FM, pulse, one-bit, wavetable, subtractive, speech and granular sound, and fluid, sprites, vector, character cells, raster bars, low-poly 3D and LCD pictures. The second row adds **seven more families of each**, none of which is a variation on the first row.

Every chip below answers the three questions in 16 and 17 §Adding another chip:

1. **What are its 23?** A limit that's interesting to run into, and that you can hear or watch it run into.
2. **What does a collision do / how does it show sound?** Different from every other chip.
3. **Does it change how you play?** If it only sounds or looks different, it's a patch or a palette, not a chip.

And the 12 rules hold on every one: exactly 23 conserved units (rule 7), everything as data in Working Memory (rule 8), Corruption only in Working Memory (rule 9), Safe Light and the limiter after the sockets (rule 10). **No chip-specific code paths for Styles or combinations.**

## The Bay with two rows

Each socket's tray gets a second row of seven, under the first. Nothing else about the sockets changes: any sound chip with any video chip, Daughterboard pairs from either row, Threshold migration and hot-swap as in 15.

| | Sound, row 1 | Sound, row 2 | Video, row 1 | Video, row 2 |
|---|---|---|---|---|
| 1 | Halcyon | **Sinew** | Nebula | **Tally** |
| 2 | Sparrow | **Cantor** | Prism | **Filament** |
| 3 | Tin Whisker | **Moth** | Cathode | **Hall** |
| 4 | Mnemosyne | **Velvet** | Glyph | **Ridge** |
| 5 | Marrow | **Spool** | Copper | **Strata** |
| 6 | Psalm | **Sieve** | Horizon | **Press** |
| 7 | Dust | **Bramble** | Silt | **Marquee** |

**On a phone,** each row is one line of seven packages that scrolls sideways with snap, 44 px targets at least, the row label (I, II) at its left. The Bay fix for narrow phones from Session 6 is the starting point.

**Package labels** (the `abbr` in `src/ui/bay.ts`) where the first three letters would clash: Hall **HLL** (Halcyon is HAL), Marquee **MRQ** (Marrow is MAR), Press **PRS** (Prism is PRI), Sieve **SVE** (beside Sinew SIN and Silt SIL). The rest use their first three letters.

**Lore** ([18](18-lore.md)): the second row is in the drawer under the first. The catalogue page for it is a photocopy with the part numbers handwritten. Nobody says where the chips came from. The Intern found them. Never explain more than that in the app. (Socket 24 is untouched: still the third, unlabelled socket that nothing fits.)

---

# Sound chips

## Comparison

| Chip | Part | Synthesis | The 23 | Output | Character | Relative CPU* |
|---|---|---|---|---|---|---|
| **Sinew** | LSD-WG23 | Physical modelling (waveguides) | Delay lines | 16-bit, slightly soft | Plucked, struck, blown, acoustic | Medium |
| **Cantor** | LSD-AD23 | Additive (drawbar-style) | Partials | 12-bit | Organ, glass, pure | Low |
| **Moth** | LSD-LG23 | Wavefolder into light-cell gates | Light cells | Analog-style | Rubbery, wooden, alive | Low to medium |
| **Velvet** | LSD-DD23 | Divide-down ensemble | Divider stages | Chorused, 10-bit | Lush, breathing, nostalgic | Low to medium |
| **Spool** | LSD-TP23 | Simple voices onto a one-bar tape loop | Tape heads | Saturated tape, 24 kHz | Warm, wobbling, haunted by itself | Medium |
| **Sieve** | LSD-BK23 | Spectral filter bank | Frequency bands | 16-bit | Frozen, smeared, robotic | Low to medium |
| **Bramble** | LSD-CF23 | Coupled chaotic oscillators | Feedback nodes | Hard-clipped, 8-bit | Squealing, growling, untamed | Medium |

*\*Expectations, not measurements. Every chip must meet the budgets in [20](20-system-spec.md) §8, including 2× real time with 23 units.*

---

## Sinew: physical modelling

*Strings, skins and pipes, built out of delay lines. The most physical chip in the most physical app.*

**Its 23:** delay lines. A plucked or struck string is one line; a blown pipe is two (the bore and the reed); a bar or bell is up to four (one per strong mode); a drum skin is three. **When it runs out, lines get shared, shortened and coupled,** so sounds ring into each other.

| Parameter | Range |
|---|---|
| Excitation | Pluck, strike, bow, blow |
| Strike position | Where along the string it's hit, 0 to 0.5: from the edge (thin, nasal) to the middle (round) |
| Damping | How fast energy leaves per pass: nylon to steel to wire |
| Stiffness | Inharmonicity: string, then piano-like, then bar, then bell |
| Body | Box, bottle, plate or none (a small resonant filter after the lines) |
| Coupling | How much one line feeds its neighbours (sympathetic ringing) |

**What makes it special: the physics plays it directly.** A Mass hitting another Mass strikes it with the impact speed as strength and the **contact angle as strike position**, so a glancing hit sounds different from a head-on one. A String's tension is literally the string's pitch. A Stream bows: its speed is bow pressure, so slow drags sing and fast ones scratch.

**Signature tricks:** sympathetic ringing (hold a chord, strike one note, the others ring), harmonics (a light touch at a node), bowed Streams, the tension law as tuning.

| Law | On Sinew |
|---|---|
| **Collision** | The two lines couple: one excites the other, and they ring together |
| **Fusion** | Lines join into one longer, lower string |
| **Thin** | Lines shorten and damp, so notes lose sustain and harmonics |
| **Share** | Lines are retuned between notes, with a slide |
| **Echo** | A line is left ringing in sympathy, fainter |

**Crunch high:** frets buzz (a soft clip inside the loop), strings go metallic, the body rattles.

**Corruption:** damping tables scramble, so strings either never die or die instantly; stiffness goes wild, so plucks become clangs. Loop gain can't exceed 1 whatever the table says: the clamp is in chip code, not data, and the limiter sits after it anyway.

**Best for:** Krautrock, Dub, Boom Bap, Minimalism, Ambient.

**Risk:** tuning accuracy needs fractional delays, and a full chip of four-line bells is the CPU worst case. A string that never decays is a leak; the crawl's leak check covers it.

---

## Cantor: additive

*An organ that keeps its harmonics in a box, and has only 23 of them.*

**Its 23:** partials, sine oscillators at whole-number (or stretched) multiples of a voice's pitch. A pure tone is one partial; a full organ registration is six. **Brightness is the shared budget:** the busier the music, the fewer harmonics each voice keeps, so a crowded mix audibly darkens and thinning it brings the shimmer back.

| Parameter | Range |
|---|---|
| Registration | Which harmonics a voice uses (1, 2, 3, 4, 5, 6, 8, and a sub-octave), and how loud each is |
| Percussion | A fast-decaying 2nd or 3rd harmonic on the attack: the organ click |
| Stretch | Partials pushed off whole numbers: organ, then bell, then gamelan |
| Key click | A short broadband tick at note-on |
| Scanner | A slow vibrato and chorus that turns through the partials |
| Spin | A rotating spatial sweep (a fictional turning drum), slow or fast |

**What makes it special:** the only chip where you hear the 23 as *colour* rather than as voices. Pressure isn't stealing notes, it's stealing brightness. Its harmonics also make it the cleanest chip for chords.

**Signature tricks:** drawbar sweeps from a Stream's height, percussion-click drums, bell stretch on collisions, the spin speeding up with Heat.

| Law | On Cantor |
|---|---|
| **Collision** | The two voices swap their upper partials |
| **Fusion** | Both registrations merge into one rich organ chord |
| **Thin** | The highest partials go first, so voices turn hollow and sine-like |
| **Share** | Partials hop between voices, a shimmer |
| **Echo** | One high partial keeps sounding, a ghost overtone |

**Crunch high:** partials fold over the top of the spectrum on purpose (bright aliasing), the key click turns into hum.

**Corruption:** harmonic numbers scramble into inharmonic gamelan; amplitude tables invert so the fundamental vanishes.

**Best for:** Dub (the organ skank), House (organ stabs), Synthwave, Minimalism, Trance.

**Risk:** additive synthesis has no noise. Snares and hats come from the key click plus dense, short, stretched partial clusters. If H15 finds them too weak, Cantor gets a one-unit noise pip, as Sparrow does.

---

## Moth: wavefolder and light cells

*A pale, soft chip that wakes up when it's hit. Its gates are little cells that respond to light, and light fades slowly.*

**Its 23:** light cells. Each cell is a gate that controls loudness and brightness together, with an organic response: a fast glow on the attack and a slow, curved fade. A voice is an oscillator through a wavefolder into one or more cells. **When cells run out, voices share them,** so decays choke and blend.

| Parameter | Range |
|---|---|
| Fold | How hard the waveform folds back on itself: from a sine to a bright, buzzy wave |
| Symmetry | Even or odd harmonics from the fold |
| Cell memory | The cell's fade, 30 to 800 ms, and how much it remembers the last hit |
| Complex mode | One oscillator frequency-modulates another before the fold |
| Random source | A stepped random value per voice, ticked by the grid |

**What makes it special: strength is timbre.** A soft tap is round and dark; a hard hit folds into bright harmonics and opens the cell wider. The most expressive chip for finger drumming, and the one where a throw's speed is most audible.

**Signature tricks:** wooden "bongo" plucks, bouncing tones whose brightness follows impact, stepped random melodies at Feral, cells that glow on after a hit.

| Law | On Moth |
|---|---|
| **Collision** | One voice's oscillator drives the other's fold (complex mode) |
| **Fusion** | Folds stack, so the voice gets richer and harder |
| **Thin** | Voices share cells, so decays choke and shorten |
| **Share** | A cell passes between voices still glowing, so one note's tail colours the next |
| **Echo** | The cell's afterglow re-pings softly |

**Crunch high:** more fold stages, and sticky cells with long, smeared tails.

**Corruption:** fold tables invert into harsh buzz; a cell's response sticks, so a voice drones until healed.

**Best for:** Footwork, Electro, Minimalism, Glitch / IDM, Boom Bap.

**Risk:** a little too gentle at low strength for Styles that want punch. The kick recipe uses no fold and a fast cell.

---

## Velvet: divide-down ensemble

*Every note is free, as long as everyone breathes at once.*

**Its 23:** divider stages. One top-octave generator makes the twelve notes of the highest octave, and divider stages make every octave below. A sounding note costs one stage per octave layer: Thin is one layer, Medium two (8' and 4'), Full three (16', 8', 4'). **Chords cost almost nothing, but the whole section shares one envelope and one filter (paraphony),** so new notes swell the section and the section breathes as one.

| Parameter | Range |
|---|---|
| Section | Strings, brass or voices (each a fixed filter shape and envelope) |
| Registration | 16', 8', 4', and their mix |
| Section envelope | Attack and release, shared by every note in the section |
| Ensemble | Depth and rate of the three-line chorus that makes it lush |
| Legato | Whether new notes retrigger the shared envelope |
| Rhythm section | Three small dedicated drum circuits (below) |

**What makes it special:** the only chip where harmony is cheap and articulation is shared. It plays pads and chords that no other chip can afford, and its limit is that nothing in a section can move on its own.

**The rhythm section:** paraphony can't play drums, so Velvet keeps **3 permanent units** for a kick, snare and hat circuit (like Mnemosyne's permanent kit). The Keeper's kick lives there, untouched by the section.

**Signature tricks:** huge pads from a single Mass, section swells on every new note, brass stabs, the ensemble warble at high Heat.

| Law | On Velvet |
|---|---|
| **Collision** | The shared envelope retriggers: the whole section swells |
| **Fusion** | Octave layers stack into a thicker register |
| **Thin** | Octave layers drop away, 16' first |
| **Share** | Notes steal the section's envelope from each other |
| **Echo** | The ensemble lines hold a ghost of the last chord |

**Crunch high:** divider glitches put notes in the wrong octave; the ensemble goes seasick.

**Corruption:** divider ratios scramble into non-octave intervals, so chords become microtonal clusters; the top-octave tuning drifts.

**Best for:** Synthwave, Trance, Ambient, Krautrock, Dub.

**Risk:** shared envelopes can blur fast parts. The Governor's density gate and the Leash already thin fast parts; at Locked, Velvet's section uses legato so it stays tidy.

---

## Spool: tape loops

*A cheap little keyboard recording onto a loop of tape exactly one bar long, and playing it back through a row of heads.*

**Its 23:** tape heads on one loop. Spool's own voices are simple (two oscillators and noise, like a toy keyboard), and everything they play is recorded onto the tape and read back by heads. A dry note is one head; a note with an echo is two; a Full voice has three echoes. **When heads run out, echoes are lost first, then voices share heads,** which stutters.

| Parameter | Range |
|---|---|
| Head positions | Where each echo head sits around the loop, snapped to the grid (1/16 to 1 bar) |
| Regeneration | How much each pass feeds back, capped at 0.9 in chip code |
| Erase | How much old material each pass wipes |
| Wow and flutter | Slow and fast speed wobble |
| Saturation | Tape drive |
| Reverse | Heads that read backwards |

**What makes it special: space is time, on tape.** The loop is one bar long, the same bar a wavefront crosses in 0.5 su ([22](22-input-and-physics-spec.md)), so every echo lands on the grid and the tape always holds your last bar, fading pass by pass. It plays your own past back to you, a cousin of Ghosts. Hold stops the tape (with a pitch dive), and the full stop lets it wind down.

**Signature tricks:** grid-locked dub echoes, stutters, a reversed head under the beat, tape-stop drops, the loop remembering a phrase after you've stopped.

| Law | On Spool |
|---|---|
| **Collision** | A splice: the two recordings are cut together |
| **Fusion** | Heads gang into one thick multi-tap smear |
| **Thin** | Echo heads are taken back |
| **Share** | Heads hop between voices: stutter |
| **Echo** | Native: the chip's whole identity |

**Where the tape lives:** the tape is audio history (like Dust's), not Working Memory: it's state in the chip, preallocated at load (one bar at the slowest tempo, 24 kHz mono per lane). **Head positions, speeds, regeneration and erase tables are in Working Memory**, so Corruption can garble them, and they heal (rule 9). A Panic erases the tape.

**Crunch high:** heavy saturation, dropouts, oxide crackle.

**Corruption:** the speed table warps pitch; heads reverse or jump, so loops stutter and splice at random.

**Best for:** Dub, Boom Bap, Krautrock, Ambient, Echo Chamber.

**Risk:** echoes outliving a Panic or a Hold (the crawl's leak check, and a test that Panic erases the tape). Feedback runaway is prevented by the code cap, not by data.

---

## Sieve: spectral filter bank

*Holds a sound still. A bank of 23 tuned bands that can freeze, smear and rebuild anything.*

**Its 23:** frequency bands, a bank of resonant band filters across the spectrum, **tuned to the Style's key and scale**, so even noise through Sieve sounds like a chord. A voice is a spectral shape (a frame of band levels) applied to a carrier. Thin is one band (a whistle), Medium three, Full six. **When bands run out, they widen and merge,** so the mix blurs into a lo-fi wash.

| Parameter | Range |
|---|---|
| Carrier | Noise, pulse, or the chip's own output (feedback) |
| Frames | A table of spectral shapes; a voice moves through them |
| Freeze | Holds the current frame, stopping a sound in time |
| Smear | Blurs frames over time, from crisp to a long wash |
| Tilt | Dark to bright |
| Band spacing | Scale degrees (default), equal steps, or harmonic |

**What makes it special:** it works on *any* sound, not just voices. Psalm shapes speech from a phoneme table; Sieve has no speech at all and is about time: freeze, smear and rebuild. Because its bands sit on the scale, it's the chip that makes noise musical.

**Signature tricks:** freezing a chord with Viscosity at maximum, smearing a hit into a pad, vocoding a pulse carrier with a Stream's movement, bands lighting up in the key.

| Law | On Sieve |
|---|---|
| **Collision** | Spectra cross: one voice's shape filters the other's carrier |
| **Fusion** | Bands merge into one broad wash |
| **Thin** | Bands widen and merge, so voices blur |
| **Share** | Bands time-share: a spectral stutter |
| **Echo** | The last frame stays frozen, fading |

**Crunch high:** fewer, wider bands (telephone), and frames step instead of gliding.

**Corruption:** the band map shuffles so spectra turn upside down; frames scramble into robotic chimes.

**Best for:** Ambient, Glitch / IDM, Techno, Minimalism, Trance.

**Risk:** freezing and smearing can mush rhythm. The kick recipe is a dry low-band burst outside the smear.

---

## Bramble: chaotic feedback

*A tangle of oscillators wired into each other. It gets wilder as it fills, and the rules keep it in key.*

**Its 23:** feedback nodes: small oscillators and resonant filters wired into a coupling network. A voice is a cluster of nodes: Thin is one node (a self-oscillating filter, a pure tone that can squeal), Medium two, Full four. **Crowding couples clusters to each other, so the busier it gets, the more unstable it sounds.** It's the one chip whose Pressure adds rather than removes.

| Parameter | Range |
|---|---|
| Coupling | How strongly nodes feed each other |
| Lock | How hard each cluster is pulled to its requested pitch |
| Drive | The clip inside the loop |
| Node type | Oscillator, resonant filter or short delay |
| Damping | How fast chaos settles after a strike |

**What makes it special: chaos between the beats, pitch on them.** On every strike, the Governor's pitch wins: the cluster snaps into tune and onto the grid, then drifts, chirps and growls until the next one. The Leash sets Lock (Locked is tidy, Feral is feral).

**The Keeper:** the kick is an **isolated node pair outside the coupling network**, so the beat holds however tangled the rest gets.

**Signature tricks:** squealing leads that land in key, growl bass, chirp hats, a whole mix that blooms into noise as you crowd it and calms as you thin it.

| Law | On Bramble |
|---|---|
| **Collision** | The two clusters cross-couple, and the chaos spreads |
| **Fusion** | Clusters merge into one big unstable network |
| **Thin** | Nodes are lost, so tones get simpler and purer (emptier is calmer) |
| **Share** | Nodes are shared, so voices bleed into each other |
| **Echo** | A node keeps ringing as a decaying squeal |

**Crunch high:** more coupling and harder clipping.

**Corruption:** the coupling matrix fills with garbage and it screams. Each node's amplitude is normalised in chip code and the limiter sits after the socket, so it's loud but never unsafe.

**Best for:** Glitch / IDM, Gabber, Punk, Electro, Footwork.

**Risk:** the line between exciting chaos and fatiguing noise (Tin Whisker's risk, more so). Good by default (rule 12) means high Lock at the opening Leash; the owner's checkpoint decides how far Feral goes.

---

## Tiers and costs

Every chip makes Thin playable with a one-unit voice.

| Chip | Thin | Medium | Full | Keeper | `pressureFree` | Permanent |
|---|---|---|---|---|---|---|
| **Sinew** | 1 | 2 | 4 | 3 | 7 | |
| **Cantor** | 1 | 3 | 6 | 3 | 6 | |
| **Moth** | 1 | 2 | 3 | 2 | 5 | |
| **Velvet** | 1 | 2 | 3 | 3 (rhythm section) | 6 | 3 (the rhythm section) |
| **Spool** | 1 | 2 | 4 | 2 | 6 | |
| **Sieve** | 1 | 3 | 6 | 3 | 6 | |
| **Bramble** | 1 | 2 | 4 | 2 (isolated pair) | 7 | |

## Role recipes

| Chip | Kick | Snare | Hat | Bass | Lead |
|---|---|---|---|---|---|
| **Sinew** | Struck skin, low tension, falling pitch | Skin plus a rattle of snare wires | Stiff short bar, heavy damping | Plucked low string, thumb position | Bowed string or blown pipe, vibrato |
| **Cantor** | Sub partial with a fast pitch drop and click | Key click plus a stretched partial cluster | Short high stretched cluster | 16' and 8' registration | Full registration with percussion |
| **Moth** | Sine through a fast cell, no fold, falling pitch | Noise plus folded triangle, fast cell | Folded high sine, very short | Low triangle, light fold | Complex mode, fold from Stream speed |
| **Velvet** | Rhythm section kick circuit | Rhythm section snare | Rhythm section hat | 16' strings, legato | Brass section, or 4' strings |
| **Spool** | Sine thump driven into tape | Noise burst with a short flam echo | Noise blip | Square into saturated tape | Two detuned oscillators with wow, one echo head |
| **Sieve** | Dry low-band burst, pinging down | Mid-band noise burst | Top-band noise | Pulse carrier through the low bands | Pulse carrier through moving bands |
| **Bramble** | The isolated node pair, pinged low | Noise node burst with a coupling spike | High node chirp | Low node pair, locked hard | Coupled cluster, locked to pitch |

**Stream energies** ([27](27-stream-energies.md)) need a patch override per energy per chip, as on the first row: data, in each chip's table.

## Building the sound chips

Same rules as 16: AudioWorklet, socket agreement, **no allocation while running**, tables in Working Memory, audio state preallocated at load.

| Chip | Core method |
|---|---|
| **Sinew** | Digital waveguides: a delay line per string or mode with an all-pass for fractional tuning, a one-pole loss filter, a soft clip in the loop for Crunch, a small body filter after. Excitations are short tables in Working Memory. 23 lines preallocated at the longest length the lowest note needs. |
| **Cantor** | 23 phase accumulators reading a sine table, each with its own stepped envelope; registrations, stretch and percussion are tables. The spin is a pair of slowly modulated delays. The cheapest chip. |
| **Moth** | Triangle oscillators into a folding function (a table in Working Memory), then a combined one-pole low-pass and gain driven by each cell's asymmetric envelope (fast rise, curved fall). |
| **Velvet** | One top-octave set of 12 counters and binary dividers (stages are units); two section filters and envelopes; a three-line modulated delay for the ensemble; three small analog-style drum circuits. |
| **Spool** | Simple oscillators and noise write into a preallocated tape buffer (24 kHz, one bar at the slowest tempo); heads are read pointers with interpolation; wow and flutter modulate the read rate; saturation on write. Regeneration clamped at 0.9 in code. |
| **Sieve** | 23 band-pass biquads tuned from the scale table, each with an envelope follower and a target level from the current frame; freeze holds targets, smear slews them. |
| **Bramble** | 23 nodes (oscillator, filter or short delay) with a sparse coupling matrix in Working Memory; per-strike phase and pitch reset toward the requested note, weighted by Lock; per-node amplitude normalisation in code; the Keeper's pair outside the matrix. |

---

# Video chips

## Comparison

| Chip | Part | Method | The 23 | Resolution (short side) | Colour | Character | Relative GPU* |
|---|---|---|---|---|---|---|---|
| **Tally** | LSD-TH23 | Thermal print on a moving carbon roll | Heat banks per line | About 192 dots | Pale marks on charcoal | Quiet, archival, readable | Low |
| **Filament** | LSD-VF23 | Vacuum fluorescent segments | Grid drives per refresh | Segment cells, about 40 | Cyan-green (amber, red filters) | Crisp, retro-hi-fi | Low |
| **Hall** | LSD-FB23 | Video feedback | Feedback taps | Adaptive | Full, additive | Hypnotic, deep | Medium |
| **Ridge** | LSD-VX23 | Voxel terrain | Height bands | About 200 columns | Contour bands and fog | Landscape, epic | Medium |
| **Strata** | LSD-SS23 | Slit-scan | Slits | Native | Full | Time made visible | Low to medium |
| **Press** | LSD-HT23 | Risograph halftone | Ink loads per bar | About 180 dots | 2–3 spot inks on black | Printed, punchy | Low |
| **Marquee** | LSD-BL23 | Incandescent bulb board | Amps | About 36 bulbs | Warm white, amber, coloured caps | Fairground, warm | Low |

*\*Expectations, not measurements.*

## How each chip shows the sound

| | **Pitch** | **Loudness** | **Harshness** | **Kick** | **Over budget** |
|---|---|---|---|---|---|
| **Tally** | Hatch density of a mark | How pale the mark prints | Streaks and smudges | The roll jolts one line | Lines print faint and skip dots |
| **Filament** | Which segments light (bar height) | Segment glow | Filament flicker, ghost segments | Every grid pulses dim-bright, eased | Multiplexing dims everything; rows shimmer |
| **Hall** | Twist per frame | Brightness of the fresh layer | Colour fringe in the loop | The tunnel lurches (zoom pulse) | Taps drop; tunnels get shorter |
| **Ridge** | Ripple wavelength across the land | Glow of the peaks | Jagged terrain noise | The land heaves | Bands merge; the land flattens into terraces |
| **Strata** | Ribbon wave width | Ribbon brightness | Ribbon tearing | Every ribbon steps (a time jump) | Objects share slits; ribbons braid |
| **Press** | Halftone screen angle | Dot size | Registration error | Ink layers jolt out of register | The ink runs thin: pale, patchy prints |
| **Marquee** | Chase speed | Bulb brightness | Filament buzz and flicker | The board sags and recovers (a brownout pulse) | Brownout: every bulb dims, chases slow |

---

## Tally: thermal roll

*A till roll that never ends, printed pale on charcoal carbon. The past scrolls away as you play.*

**Its 23:** heat banks per line. The print head spans the paper, but it can only heat 23 groups of dots on any one line. **Busy lines print in several faint passes,** so crowded scenes go pale and streaky.

| Parameter | Range |
|---|---|
| Resolution | About 192 dots on the short side |
| Feed | Paper advance, locked to 0.5 su per bar (the wavefront speed) |
| Heat | Mark density, from pale grey to cream |
| Fade | How long old print stays legible |
| Tear lines | A perforation at each bar line |

**How it draws the world:** the present is printed at true positions every frame (so touch is exact), and the paper creeps upward at the wavefront speed, carrying the older print with it and fading. **The screen is a readable history: the last bars of play drift up and off, with a perforation at every bar.** Matter is drawn as print marks: Masses as filled discs with hatching, Pulses as dotted rings, Streams as continuous ink lines, Strings as ruled lines, Pulsars as a printed stamp, Beat Rings as faint dotted arcs.

**The void stays dark** (07: pure black at rest): the paper is charcoal carbon and the marks are pale, never the other way round.

**Signature tricks:** a printed score of your last few bars, Ghosts as a second, lighter ink, a kick that jolts the roll.

**Crunch high:** the head burns (marks bloom), the ink bleeds, the paper jams for a beat.

**Corruption:** misfeeds and skips; a stuck heat bank draws a streak down the roll; damaged memory prints as rows of dots like a hex dump receipt.

**Best for:** Minimalism, Techno, Boom Bap, Krautrock.

**Safe Light:** low risk; marks change slowly. Safe Light still runs last.

---

## Filament: vacuum fluorescent

*The display from a hi-fi that was never sold. Cyan-green segments glowing behind a fine mesh.*

**Its 23:** grid drives per refresh. The display lights its grids in turn; the more grids a frame needs, the shorter each one's turn, so **every segment dims as the scene fills** (as real multiplexed displays do), and rows begin to shimmer.

| Parameter | Range |
|---|---|
| Cells | Segment cells about 40 on the short side, plus free-form icon segments |
| Filter | Cyan-green, amber, or red glass |
| Mesh | Visibility of the grid mesh and the fine filament wires |
| Ghosting | Faint lighting of neighbouring segments |

**How it draws the world:** the screen is a field of segment cells (bars, arcs and dots), plus **icon segments** generated at each object's true position, like the custom icons on a stereo display: Masses as ring icons, Pulses as expanding arc segments, Streams as bar-graph trails, Strings as segment lines, Pulsars as a radar icon, Beat Rings as concentric segment bands. Everything is made from a fixed vocabulary of shapes, so it reads clearly at any size.

**Signature tricks:** bar-graph meters rising with each voice, the mesh and wires showing at high Crunch, a spectrum-analyser look with no extra rules.

**Crunch high:** filaments sag and glow visibly, ghost segments light.

**Corruption:** wrong segments light (nonsense digits); addresses from damaged memory scroll across in hex.

**Best for:** Electro, Synthwave, Techno, House.

**Safe Light:** the kick pulse is eased and capped; Safe Light runs last.

---

## Hall: video feedback

*A camera pointed at its own monitor, with the world drawn fresh on top.*

**Its 23:** feedback taps. Each frame is the fresh world plus up to 23 transformed copies of the last frame (zoomed, turned, shifted). **When the scene fills, objects share taps,** so tunnels get shorter and trails simpler.

| Parameter | Range |
|---|---|
| Zoom per tap | Slightly in (tunnel) or out (bloom) |
| Twist | Rotation per tap, from pitch |
| Decay | How much each copy fades: at most 0.92, **fixed in code, not data** |
| Fringe | Colour separation inside the loop |
| Mirror | Off, two-way or four-way |

**How it draws the world:** the fresh layer draws every object at its true position, crisp; the feedback copies are decoration caused by audible matter (rule 1), so touch is exact. Kicks pulse the zoom; pitch twists the tunnel; loudness lights the fresh layer.

**What separates it from Socket 24:** the unlabelled chip in the lore has no budget and shows only its own previous frame. Hall is the opposite: a budget of 23, the world always drawn fresh on top, and decay that always wins. That difference is intended, and nothing in the app explains it.

**Signature tricks:** endless tunnels, spiral trails, kaleidoscope mirrors at Feral, a tunnel that lurches on every kick.

**Crunch high:** more fringe, slower decay (within the code cap), smeared colour.

**Corruption:** the transform table flips, mirrors and stutters the tunnel.

**Best for:** Trance, Techno, Dubstep, Krautrock.

**Safe Light: the highest-risk chip.** Feedback can run to white and oscillate. So: decay is capped in code; the loop's luminance is normalised each frame; zoom and twist are eased, never stepped; reduced motion halves both, or stills them; and Safe Light judges the final image as always. **It must be in the PEAT capture set, with its own strobe and Bang scenes, before it ships.**

---

## Ridge: voxel terrain

*The world as land. Masses are mountains, Pulses ripple across water, and the Beat Rings are contour lines.*

**Its 23:** height bands. The land is quantised into 23 elevations, each with its own contour colour. **When the scene crowds, bands merge,** and the land flattens into terraces.

| Parameter | Range |
|---|---|
| Columns | About 200 on the short side, raycast |
| Tilt | Camera angle over the land |
| Sea level | Where water starts |
| Fog | Depth haze |
| Palette | Contour band colours (data) |

**How it draws the world:** one continuous surface. A Mass raises a mountain sized by its mass; a Void sinks a crater; Pulses are ripples across the water; Streams carve ridgelines; Strings are bridges or power lines; Pulsars are lighthouses; Beat Rings are contour lines spreading from each Pulsar. Unlike Horizon, which draws objects as models over a floor, Ridge has no separate objects: matter deforms the land.

**Touch:** like Horizon, an inverse mapping from the screen to the ground plane, and faint touch guides.

**Navigable Space:** Ridge is the natural partner of [26](26-navigable-space.md): zoomed out, a whole field of systems becomes a map; zoomed in, you fly over your music. It's built after N1, with the camera from the start.

**Signature tricks:** earthquakes on the kick, tides at sea level with the Tide, a mountain range from a crowd of Masses.

**Crunch high:** coarser columns, jagged noise on the land.

**Corruption:** height bands scramble into cliffs and spikes; the sea floods or drains.

**Best for:** Ambient, Dubstep, Krautrock, Trance.

**Risk:** the land must not hide matter (rule 1, D57). Anything audible stays visible: peaks never cover a Pulse, and a faint outline shows matter behind terrain.

---

## Strata: slit-scan

*Time on the screen. Everything that moves leaves a ribbon of its own past.*

**Its 23:** slits. Each audible object gets a slit that follows it and paints its recent past as a ribbon trailing in the direction of time. **When there are more objects than slits, objects share them,** and their ribbons braid together.

| Parameter | Range |
|---|---|
| Ribbon length | How much of the past each ribbon keeps (up to a bar) |
| Direction | Ribbons trail against motion, or along a fixed time axis |
| Stripe | Beat Rings recolour each beat, so rhythm shows as stripes in the ribbons |
| Outline | Strength of the live outline at true positions |

**How it draws the world:** every object is drawn as a crisp live outline at its true position (so touch is exact and rule 1 holds), with its ribbon behind. A Mass orbiting a Pulsar paints a spiral; a bouncing Spark paints a zigzag; a steady groove paints regular stripes. **It's the most literal picture of "space is time".**

**Signature tricks:** a groove you can read as stripes, orbit spirals, time jumps on the kick.

**Crunch high:** ribbons tear and stutter.

**Corruption:** slits swap owners, so ribbons jump between objects; time runs backwards in a ribbon.

**Best for:** Minimalism, Techno, Krautrock, Ambient, Trance.

**Risk:** 15 says to cut a chip that's merely a filter on another. Strata has to prove at H15 that it changes how you play (for instance, that people play *for* the ribbons).

---

## Press: risograph halftone

*Two or three spot inks on black paper, slightly out of register, printed fresh every frame.*

**Its 23:** ink loads per bar. The drums carry 23 loads of ink each bar, and every busy object uses some. **Busy scenes run the ink thin,** so prints go pale and patchy until the next bar refills the drums.

| Parameter | Range |
|---|---|
| Resolution | About 180 halftone dots on the short side |
| Inks | Two or three spot colours (fluorescent pink, teal, metallic gold by default; data) |
| Screen | Halftone angle and frequency per ink |
| Registration | How far each ink drifts off true |
| Dot gain | How much dots spread |

**How it draws the world:** each object prints as halftone dots in its ink, sized by loudness, with each ink layer slightly offset. The offset is decoration: the black key outline sits at the true position, so touch is exact.

**The void stays dark:** black paper, bright inks.

**Signature tricks:** inks jolting out of register on the kick, overprints where objects overlap (a third colour for free), ink starvation as a visible measure of how busy you are.

**Crunch high:** heavy dot gain, smudges, stripes of starved ink.

**Corruption:** drums swap inks; screens rotate; the whole print shifts.

**Best for:** Punk, Boom Bap, House, UK Garage, Footwork.

**Safe Light:** large flat ink areas are the risk on a Bang; dot size ramps, never steps.

---

## Marquee: bulb board

*A fairground sign made of warm incandescent bulbs that glow up and fade slowly.*

**Its 23:** amps. The board has a power budget: every lit bulb draws current, and **past 23 amps the whole board browns out,** dimming every bulb and slowing the chases. You can watch the budget run out.

| Parameter | Range |
|---|---|
| Bulbs | About 36 on the short side, round, with reflectors |
| Caps | Warm white, amber, or coloured caps (palette data) |
| Warm-up | Each bulb's heat lag, 60 to 120 ms |
| Chase | Speed and pattern of the chasing lights around objects |

**How it draws the world:** every object is outlined in bulbs at its true position, with chases running around it: Masses as rings of bulbs with a slow chase, Pulses as expanding bulb rings, Streams as running lines, Strings as bulb lines that blink when plucked, Pulsars as a starburst, Beat Rings as faint unlit-glass circles.

**What makes it special for safety:** a bulb can't switch faster than its filament heats and cools, so **the chip itself can't strobe much above about 8 Hz.** It's the friendliest chip for Safe Light, and a candidate low-stimulation option alongside Silt (D56). Safe Light still runs last.

**Signature tricks:** chases on the beat, a brownout sag on a huge Bang, the board glowing warm in an empty arcade (Attract Mode).

**Crunch high:** bulbs blow and stay dark; loose sockets flicker.

**Corruption:** chase patterns scramble; bulbs spell damaged memory as a scrolling ticker.

**Best for:** House, Synthwave, Chiptune, Jungle, Gabber.

---

## Building the video chips

Same rules as 17: a WebGL2 pipeline each, the same inputs ([21](21-data-model.md)), one image to Safe Light, low-resolution chips draw small and scale up without smoothing, and a **camera transform from the start** ([26](26-navigable-space.md) N1: each declares its zoom range, zoom snapping and whether it can rotate).

| Chip | Core method | Decorative particles | Camera |
|---|---|---|---|
| **Tally** | A paper texture scrolled each frame at the feed rate; new marks rasterised as dots with the heat-bank limit per line; fade by age | Ink specks | Zoom, snaps to whole scales; no rotation (the roll runs one way) |
| **Filament** | Segment-cell grid plus generated icon segments; per-grid duty from the drive count; glow and mesh passes | Spark segments | Zoom, snaps; rotation of the icons only |
| **Hall** | Ping-pong feedback texture; up to 23 transformed reads blended with fixed-in-code decay and luminance normalisation; fresh world layer on top | Trails (the feedback) | Zoom and rotation |
| **Ridge** | A heightmap built from matter; column raycast with fog; contour bands from the height table | Spray on the water | Zoom and rotation (it's made for it) |
| **Strata** | A ribbon history per slit (a small ring buffer of positions and colours); ribbons drawn as strips; live outlines on top | None | Zoom and rotation |
| **Press** | Per-ink halftone pass from a density buffer; per-ink offsets; paper grain | Ink specks | Zoom, snaps; rotation |
| **Marquee** | Matter rasterised to the bulb grid; per-bulb heat state with warm-up and cool-down; brownout from total current; bloom | Chase lights | Zoom, snaps to whole bulbs; no rotation |

**Every matter kind stays recognisable by shape or motion** on each chip, not colour alone ([07](07-visual-language.md)), and **interface panels stay readable** on all of them.

---

# Pairings

## Consoles

Seven new named machines, one per new pair, each with a boot chime and startup screen ([18](18-lore.md) voice).

| Console | Sound + Video | The fiction |
|---|---|---|
| **Hi-Fi** | Velvet + Filament | The stereo cabinet in the good room, with the doors that close over the display |
| **Rig** | Bramble + Hall | Something built in a bedroom from parts, which should have a fuse and doesn't |
| **Memo** | Spool + Tally | An office dictation machine that prints what it hears |
| **Carousel** | Sinew + Marquee | The organ on a fairground ride, still turning after closing |
| **Hymnal** | Cantor + Press | A parish organ, and the printed sheets nobody takes home |
| **Survey** | Sieve + Ridge | A ship mapping the sea floor by sound |
| **Lantern** | Moth + Strata | A light left on outside, and what gathers round it |

## Cross-Bus

New cross-talk pairings ([15](15-hardware-bay.md) §The Cross-Bus). **Sound may write into video memory or read Working Memory, as today; the picture never feeds back into the audio path in real time (rule 5).**

| Pairing | What crosses over |
|---|---|
| **Spool + Tally** | Tape and paper share one transport: the roll advances with the tape, and wow wobbles the print |
| **Velvet + Filament** | The section envelope drives the display's multiplex, so the whole display breathes with the chord |
| **Bramble + Hall** | The coupling level writes into Hall's twist table, so chaos turns the tunnel |
| **Moth + Marquee** | The light cells are the bulbs: each cell's envelope heats its bulbs |
| **Sinew + Ridge** | String vibration writes into the heightmap, so the land hums visibly where strings ring |
| **Sieve + any** | Bands can read the video chip's memory as spectral frames, so the picture becomes a timbre (like Mnemosyne's read) |

## Daughterboard

Any two chips from either row can share the 23 (15 §Daughterboard). Natural pairs: **Velvet + Sinew** (pads plus plucks), **Cantor + Spool** (organ through tape), **Bramble + Velvet** (chaos over a calm bed). Velvet's permanent rhythm section counts against its share; with a split below 4 it gives the kick to the other chip and keeps no permanent units.

## Dimension defaults

**The 23 Dimension defaults ([14](14-style-encyclopedia.md), D16) don't change.** The second row is there to be chosen, pinned, rolled by the Dice and used in Flight Plans. Each chip's "Best for" list is a suggestion for the Operator's Guide and the datasheets, not a new default.

---

# Architecture

| Area | Change |
|---|---|
| **Chip ids** | Sound 7–13 (Sinew 7, Cantor 8, Moth 9, Velvet 10, Spool 11, Sieve 12, Bramble 13); video 7–13 (Tally 7, Filament 8, Hall 9, Ridge 10, Strata 11, Press 12, Marquee 13). `SOUND_CHIP_KEYS`, `VIDEO_CHIP_KEYS`, `BUILT_CHIPS`, `src/ui/bay.ts` catalogue entries (part, units, note, boot line, abbr). |
| **Cartridges** | Validation ranges for chip ids widen to 0–13. **Format bump** so an older build refuses a Cartridge that names a chip it doesn't have ("from a newer machine"), instead of mis-loading it. Older Cartridges load unchanged. |
| **Working Memory: sound** | No change to the map: each socket already has its own patch region (`$2000–$3FFF`, halved for a Daughterboard), filled by whichever chip is seated. |
| **Working Memory: video** | **The video region (`$7000–$BFFF`, 20 KB) is full** with the first row's six resident tables. Change to **tables installed on seat**: the Master ROM keeps every chip's tables, but only the seated chip(s) occupy the region, in two 10 KB banks (`$7000–$97FF`, `$9800–$BFFF`) so a Threshold crossing can hold two. The Clean Image is rebuilt at seat time (the hot-swap path already does this). Each chip's tables must fit 10 KB (Copper's 8 KB does). `VIDEO_MEMORY` in `src/data/cross-bus.ts` becomes per bank, and `src/app/video-rom-ranges.test.ts` changes to test banks. **This lands first, on the first row, before any new video chip.** |
| **Corruption** | New zones only through the chips' own tables (rule 9). Stage reach as in 13. |
| **Hack Library and Chip panel** | Each chip's own controls (parameters above) and tricks, rule 11 touch paths. |
| **Datasheets** (D54) | One per chip, after its H15. |
| **Operator's Guide** | A section per chip in §9, Bay rows, Consoles, Cross-Bus, and coverage rows in [25](25-operators-guide-guide.md). |
| **Energies** ([27](27-stream-energies.md)) | Per-energy patch overrides per sound chip; every video chip draws the four energies by shape. |
| **Navigable Space** ([26](26-navigable-space.md)) | Every new video chip has the camera transform and declares its capabilities from the start. |

**Scaffold landed (Session 8, 2026-12-12).** Ids, keys, the Bay's two rows (row II drawn as outlines, NOT FABRICATED), Cartridge format 4 (written only when a second-row chip is named), Style-table chip bytes for 14 (Sound B keeps 7 as "none", so every first-row byte reads as before), Visitor tiers for all fourteen sound chips, the second row's energy patch bytes at `$10A0`, and a crawler that takes whatever is registered. A chip opens to players when its id goes into `SECOND_ROW_BUILT` (`src/data/dimensions/index.ts`). **Every chip specialist follows [SECOND-ROW-CHECKLIST.md](SECOND-ROW-CHECKLIST.md).**

## Testing

| Test | Change |
|---|---|
| **Combo Crawler** | 23 × 14 = **322 combinations**. With `--jobs` (Session 7) and on this dev machine, roughly an hour for the full crawl; `--quick` for day-to-day. |
| **Video crawl** | 14 chips × four shapes, Safe Light on each with and without Corruption. |
| **Safe Light** | Each new chip in `safelight-excursion.test.ts` from frame 0 (strobe, Bang, crowd, panic, garbage memory, Fake Crash). **Hall and Press** get extra scenes (feedback runaway, large ink areas). |
| **PEAT** | All 14 chips in `tools/peat/` before release; Hall first. |
| **Golden renders** | One per new sound chip. |
| **Limiter bypass** | All 14 sound chips at stages 4 and 5, plus Daughterboard pairs across the rows. |
| **Leaks** | Spool's tape erased by Panic; Sinew's loop gain clamp; Bramble's normalisation. |
| **Checkpoints** | **H15 for each new chip** (keep, tune or cut), and H14 spot checks of Styles on their "Best for" chips. |

## Build order

1. **Video memory banks** on the first row (above), with its tests. No change a player can see. **Built (Session 8, branch `s8-banks`):** home addresses unchanged, directory at `$0024–$0026`, see the build log and [21](21-data-model.md) §Working Memory: video banks.
2. **Proving pair: Cantor and Marquee.** The cheapest, most different two, as Sparrow and Glyph were for the first row: they prove the second row's Bay, ids, Cartridges and banks.
3. **Then one at a time, each to its H15:** Sinew, Velvet, Spool, Moth, Sieve, Bramble; Tally, Filament, Press, Ridge, Strata, Hall. Hall last, because of Safe Light.
4. **Consoles, Cross-Bus, datasheets** after the chips involved pass H15.

**Rough size:** two to three sessions with parallel specialists (one per two chips, as in Sessions 4 and 5), plus a short session for the memory banks and the proving pair.

## The flagship bar (owner, 2026-12-12, D62)

**Every chip is a flagship. No excuses.** A chip is done only when all of this is true, checked by its specialist and then the lead:

1. **It earns its place in the first minute.** Seated on a fresh session, a newcomer hears or sees what makes it unlike every other chip within 60 seconds, with no text (rule 12). Its three answers (above) are audible or visible, not just true in code.
2. **Complete, not a sketch.** Everything its section in this document specifies: its 23 (conserved, claimed and returned, rule 7), all five collision behaviours (Collision, Fusion, Thin, Share, Echo), its parameters as Chip panel controls with touch paths (rule 11), its kits (three, as the first row), recipes for all ten roles, Pressure 1–4, its Hack Library tricks, boot screen and boot line, Bay catalogue entry, datasheet, and its look or sound for all four Stream energies (27).
3. **Everything is data** (rule 8): patches, recipes and tables are ROM bytes in Working Memory read through safe decoders; its Corruption reaches only its own tables, heals, and sounds or looks like *this* chip breaking (13).
4. **Every Style sounds or looks good on it.** All 23 Styles played on it in the crawler, clean; no Style-specific code paths. Its "Best for" Styles are noticeably at home.
5. **Safety from frame 0:** limiter-bypass tests at Corruption stages 4 and 5 (sound), Safe Light 0 frames over in every scene including its own worst case (video), PEAT kit scene added (video).
6. **Within budget** on this low-spec laptop at every quality level, and degrading gracefully (adaptive quality for video; voice cost for sound). The audio thread never allocates (rule 4).
7. **Camera-born** (video): pans and zooms with the field from day one (26), declaring its capabilities.
8. **Proved to the owner:** a golden render and a set of offline WAV renders (sound) or contact sheets and a short capture (video) of its best moments, plus a "what to listen / look for" list for its H15. The specialist compares it side by side with its first-row neighbours and says honestly where it's weaker.
9. **The Operator's Guide** has its section (§9), Bay rows and coverage rows (25), in the guide's voice.

A chip that can't clear the bar is reworked, not shipped thin. Cutting one is the owner's call only.

## Risks

1. **Quality spread thin** (15's main risk, doubled). One wonderful chip beats seven adequate ones. Any chip that doesn't earn its place is cut, with the owner's approval.
2. **Safe Light on Hall.** Mitigated by code caps and eased motion; PEAT before release.
3. **"A filter on another chip"**: Strata and Hall must prove they change how you play.
4. **Touch accuracy** on Ridge, Strata and Hall: true-position outlines and touch guides.
5. **Art direction**: Tally and Press keep the void dark by using dark paper. If the owner prefers real paper looks, that's an exception to 07 to decide explicitly.
6. **Phone budgets**: Hall and Ridge are the GPU risks; adaptive quality must cover them on the owner's phone.
7. **Crawl time** doubles; covered by `--jobs` and `--quick`.

## Open questions (defaults chosen; change any)

1. **Target version:** v1.2, after Navigable Space. (Alternative: start the memory banks and the proving pair alongside N1.)
2. **H15 first:** finalise numbers after the owner's H15 verdicts on the first row. (Alternative: build the proving pair now.)
3. **Cantor's noise:** pure additive, with a one-unit noise pip only if H15 finds its drums too weak.
4. **Paper looks:** Tally and Press on dark paper (07 kept).
5. **Dimension defaults:** unchanged; no Style opens on a second-row chip.
6. **Consoles:** all seven, or only those whose pairs pass H15.
