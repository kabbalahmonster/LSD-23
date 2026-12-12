# Glossary

All the words we made up, plus the few audio terms the rest of the docs assume. Everything here is provisional.

## The world

| Term | Meaning |
|---|---|
| **The Void** *(the space)* | The dark full-screen playfield. Not to be confused with a Void object. |
| **Matter** | Anything in the world: the seven kinds below |
| **Pulse** | Expanding ring of light that strikes what it crosses. Made by a tap. |
| **Spark** | Small, fast, short-lived particle. Made by a flick. |
| **Mass** | Heavy body with gravity. Bass and low drums. Made by a hold. |
| **Stream** | Flowing ribbon of charged matter, Plasma by default (see Energy). Sustained tones. Made by a drag. |
| **Pulsar** | Fixed beacon emitting rhythmic Pulses. Made by a double-tap. |
| **String** | Line between two points that vibrates when struck. Made with two fingers. |
| **Void** *(the object)* | Black hole that absorbs matter and ducks sound. Made with a pinch. |
| **Laws** | The bendable physics settings: gravity, edges, viscosity, etc. |
| **Beat Rings** | Faint circles around a Pulsar showing where each beat falls |
| **Big Crunch / Bang** | Pull all matter to the centre, then detonate on the next downbeat |
| **Dimension** | Preset bundling laws, kit, palette and Leash. 23 slots. |
| **Energy** | What a Stream is charged with: Plasma (default), Fire, Lightning or Acid. Decides how it moves, what it does to what it touches, and how it sounds. Chosen with the ENERGY key (labelled PLS, FIR, BLT, ACD) or V, or per Stream in the Inspector. See [27](27-stream-energies.md). |
| **Arc** | Lightning's jump from a Stream's head to the nearest target within 0.15 su, chaining up to 3 hops, on the grid (free at Feral). Not matter. |
| **Pool** *(Acid)* | A fixed circle (0.03 su) an Acid Stream drips; at most 8, each for two bars. Slows and corrodes what crosses it. Not matter. Not the voice pool (see Pressure). |
| **Field** | The world once the player has navigated: 3 × 3 home screens, the home screen in the middle. **Closed** (one tile, today's world) until the first navigation; then open for the session, and saved in Cartridges. See [26](26-navigable-space.md). |
| **Home** | The home screen (the centre tile), and the camera at its centre at 1×. The HOME key, the Home key and a Map-mode double-tap return there over half a second. |
| **Seam** | Where the field's edges meet when Edges is Wrap: matter, Strings, Streams, Voids and rings cross it, and distances are taken the short way round |

## The sound

| Term | Meaning |
|---|---|
| **The Chip** | Our fictional sound chip |
| **Operator** | The basic FM building block, an oscillator with an envelope. The universe has 23. |
| **Mote** | The visible form of an operator, orbiting the object that holds it |
| **Operator Strip** | The row of 23 pips (plus Noise and DAC) at the top of the screen |
| **Pause** | Stops the world, the clock and the sound together until a tap (Action Row, P). Not Hold, which keeps sustained voices sounding. |
| **Pressure** | How overloaded the pool is, in four stages: Abundant, Thin, Share, Crush |
| **Time-sharing** | One operator rapidly cycling between sounds to fake polyphony |
| **Tick** | The heartbeat at which a chip's tricks and macros update: 60 Hz on Halcyon, and per chip elsewhere |
| **Tick macro** | A short per-tick recipe for pitch, level or timbre |
| **Hack Library** | The collection of old-school chip tricks available to patches |
| **Crunch DAC** | The lo-fi sample channel |
| **Kit** | A set of drum recipes, usually tied to a Dimension |

## Music and control

| Term | Meaning |
|---|---|
| **Governor** | The invisible system that makes physics musical |
| **Leash** | The master control from strict to free: Locked, Groove, Drift, Feral |
| **Keeper** | Reserves operators so the groove's anchor always plays |
| **Tides** | Slow chord movement every few bars |
| **Epochs** | Slow evolution of a scene, on 23-bar arcs |
| **Deferred Flash** | Holding the big flash and sound until the next grid point |
| **Beat Steering** | Nudging physics so collisions truly land on the beat |
| **Ghost** | A recorded loop of gestures, replayed live in the world |

## The interface

| Term | Meaning |
|---|---|
| **Big Five / Macro Deck** | Leash, Crunch, Heat, Threshold and Strangeness, revealed by pulling down the Operator Strip |
| **Strangeness** | Macro controlling how many Visitors appear and how much Corruption they bring |
| **Crunch** | Macro controlling both audio and visual fidelity |
| **Heat** | Macro controlling matter lifespan and energy |
| **Threshold** | Macro morphing between two Dimensions |
| **Inspector** | Radial menu opened by holding an object |
| **Cartridge** | A saved universe: its recipe, not its audio |
| **Safe Light** | Flash-limiting system, on by default |
| **Intent** | A device-neutral instruction, such as "create a Mass here", produced by any input method |
| **Workbench** | Desktop layout with panels docked around the void |
| **Camera** | The screen's view onto the field: centre, zoom (1/3× to 3×), rotation (N2). Main thread only; not in Working Memory, can't be corrupted. The audio listener. |
| **Map mode** | The MAP key (M on desktop): while lit, one finger pans, a pinch zooms, a double-tap goes Home, and no matter is made |
| **Glint** | A small white arrowhead on the screen edge pointing at an audible object off screen, sized by loudness. Drawn by the render host before Safe Light. |

## Specs and engineering

| Term | Meaning |
|---|---|
| **su** | Short side: the world's unit of length. The screen's short side is always 1.0 su. |
| **Audible World** | The exact, CPU-side simulation of everything that makes sound |
| **Visible World** | The GPU-side picture. It only receives, and never feeds back. |
| **Socket agreement** | The requests and reports that every chip has to honour |
| **Unit** | A chip's generic term for one of its 23: operator, tone cell, time slot and so on |
| **Tier** | What a voice asks for: Thin, Medium, Full or Keeper. Each chip sets what they cost. |
| **Parked / free** | A parked object stays on its beat, ignoring gravity. A free one obeys all the laws. |
| **Normalised impulse** | Collision strength from 0 to 1, deciding between kick, snare and clang |
| **Working Memory** | The live, corruptible 64 KB that everything reads from |
| **Chip Report** | What a sound chip publishes each tick: voices, pitch, loudness, harshness, Pressure |
| **Role** | One of the ten musical jobs: kick, snare, hat, tom, clang, bass, lead, pad, pluck, bell |
| **Recipe** | A chip's Tick Program for playing a role |
| **Anchor** | The main Pulsar, playing the Style's rhythm. The Keeper protects it. |
| **Anchor pattern** | A 16-step kick and snare rhythm, defined per Style |
| **Contact Tick** | The instant, unquantized click that a direct touch makes |
| **Action Row** | Capture, Hold, Dice, Big Crunch, Reseat, Panic and ENERGY, in the Macro Deck |
| **Always-On Capture** | The rolling record of recent gestures, for turning into a Ghost after the fact |
| **Auto-Engineer** | The stage of the master bus that keeps the mix working |
| **Speaker voicing** | Master bus stage that makes bass audible on phone speakers |
| **The Dice** | Rolls a new, musically safe setup |
| **Flight Plan** | A simple chain of Dimensions that plays by itself |
| **Combo Crawler** | Automated tool that checks every Style and chip combination |
| **Build log** | `design/BUILD-LOG.md`, kept by the implementing agent |

## The strange

| Term | Meaning |
|---|---|
| **Style** | A musical genre translated into a set of universe rules; 23 of them seed the Dimensions |
| **Taboo** | What a Style's Governor blocks under a tight Leash |
| **Visitor** | An autonomous entity with its own algorithmic mind |
| **The Saucer** | The flagship Visitor: darts around, abducts objects and returns them altered |
| **Attract Mode** | Visitors take over when the app is left alone |
| **Corruption** | Temporary damage to the machine's data, which heals over time |
| **Master ROM** | The read-only original copy of all data |
| **Clean Image** | The ROM plus the player's legitimate changes: what healing restores |
| **Striking ring** | A Pulse that sounds objects as it crosses them. By default, a Pulsar fires one per bar. |
| **Working Memory** | The live, corruptible copy that everything actually reads from |
| **Tick Program** | A tiny program stored in Working Memory, which can be rewritten as it runs |
| **Reseat** | Full reset of Corruption: shake the phone or press R |
| **Fake Crash** | A staged lock-up with garbage tiles and a buzzing loop, followed by a reboot on the downbeat |

## The hardware

| Term | Meaning |
|---|---|
| **Hardware Bay** | Where sound and video chips get swapped, in the Chip panel |
| **Socket** | A slot for a chip. Any chip fits, because all of them honour the same agreement. |
| **The rule of 23** | Every chip has exactly 23 of something, and that's what it runs out of |
| **Console** | A named pairing of sound and video chips, with its own boot chime |
| **Daughterboard** | Two sound chips installed at once, splitting the same 23 |
| **Cross-Bus** | Shared memory that lets one chip's data leak into another |
| **Harshness** | A chip-neutral measure of how aggressive a voice currently sounds |
| **Silicon seed** | A per-install value that makes each Marrow chip's filter unique |
| **Sound chips** | Halcyon (FM), Sparrow (pulse), Tin Whisker (one-bit), Mnemosyne (samples), Marrow (subtractive), Psalm (speech), Dust (granular) |
| **Video chips** | Nebula (fluid), Prism (tiles), Cathode (vector), Glyph (text), Copper (scanlines), Horizon (low-poly), Silt (LCD) |

## The lore

| Term | Meaning |
|---|---|
| **Generated Experience Engine** | The fictional computer, which projects the holographic universe |
| **The Surface** | The two-dimensional boundary where the universe's information lives: the screen |
| **The Projection** | The apparent universe, with its depth, matter and sound |
| **The Observer** | The player, touching the Surface from outside |
| **Liminal Sonic Devices** | The fictional company that built the machines |
| **Field Technician 5 (FT5)** | The repair technician whose log tells the story |
| **Daemon** | What Visitors are: background processes nobody remembers starting |
| **Appendix Z** | The section of the Service Manual not included in all printings |

## Real audio terms

| Term | Meaning |
|---|---|
| **FM synthesis** | Making timbres by having one oscillator modulate another's frequency |
| **FM index** | How hard the modulation is; higher generally sounds brighter |
| **Algorithm** | The wiring pattern of operators within a voice |
| **Quantize** | Snapping events to a rhythmic grid |
| **Sidechain / ducking** | Lowering some sounds when another plays, for a pumping feel |
| **DAC** | Digital-to-analog converter; on old chips, used for playing raw samples |
| **Ladder effect** | A low-level output distortion of the YM2612, part of its character |
