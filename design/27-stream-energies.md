# 27: Stream Energies

**Status: approved by the owner (2026-12-10), D60. E1 and E2 built and merged on build/s7 (2026-12-11); E3 (tuning) pending the owner's checkpoint.** The edits below are now applied to [21](21-data-model.md), [22](22-input-and-physics-spec.md), [23](23-music-and-audio-spec.md) and the Operator's Guide. Owner's request: "the trailing snakelike element on a swipe [the **Stream**] should have different configurable energy, for instance a fireball, or lightning, or acid. This should affect its movement and its interaction with any element it comes into contact with. It should affect the sound as well." This doc refines that into a spec. Where it changes [22](22-input-and-physics-spec.md) or [23](23-music-and-audio-spec.md), it says so; those docs get the edits when it's built.

## The idea in one line

A Stream is a ribbon of charged matter, and its **energy** decides how it moves, what it does to whatever it touches, and how it sounds. **Plasma** is today's Stream and stays the default (rule 12). **Fire**, **Lightning** and **Acid** are opt-in.

## The four energies

| | **Plasma** (default) | **Fire** | **Lightning** | **Acid** |
|---|---|---|---|---|
| **Character** | Smooth, glowing, polite | A fireball with a tail: momentum, heat, rising embers | Jagged, instant, rhythmic, jumps to things | Slow, heavy, dripping, eats through things |
| **Head movement** | Follows the finger (today) | Follows with **inertia**: overshoots and swings, keeps flying after release along its last heading, slowing over 1 s | **Snaps** in straight zigzag segments, one segment per grid step (16ths); between steps it holds | **Lags** the finger like syrup (a spring, ~0.15 s); after release it falls under Gravity |
| **Trail (64 points)** | Drifts with the Laws (today) | Points **rise** (−Gravity × 0.5) and shorten: 32 points | Points don't drift; the whole trail **fades in a beat** | Points **sag and drip**: every bar, the lowest point falls as a drop and leaves a **pool** where it lands |
| **Lifetime after release** | Cooling (4 s half-life) | Burns out: 1.5 s half-life | One bar | Cooling × 1.5; pools last 2 bars |
| **Sound (lead role)** | Today's lead patch | Lead with a **saturated, noisy attack**; pitch bends **up** with speed; crackle grains while moving | Lead switched to a **buzzy square through a ring modulator**, **gated to the grid**: one note per segment, staccato | Lead through a **resonant filter** sweeping slowly with a **bubbling** LFO; slight detune |

All sound changes are **patch and articulation data** (a recipe per energy per chip, in Working Memory). The Governor's rules (quantize, pitch mapping, density gate, Leash, Keeper, Taboos) apply exactly as for any Stream. No energy-specific code in chips (rule: put musical logic in the Governor, chip logic in chips; Styles and energies are data).

## Interactions

Today a Stream ignores everything except the sound it makes ([22](22-input-and-physics-spec.md) Collisions: "All others ignore each other"). With an energy other than Plasma, the **head** (and for Lightning, its arcs; for Acid, its pools) acts on what it touches. Every interaction makes sound through the normal Governor path, as a strike or couple on the **touched object's** voice, plus the energy's contact sound on the Stream's voice.

| Touches | **Fire** | **Lightning** | **Acid** |
|---|---|---|---|
| **Mass** | **Heats** it: cooling resets, it warms (brighter, pitch +1 semitone per 0.5 s of contact, up to +5) and is **pushed** along the head's motion. Held in the fire 1.5 s, it **ignites**: burns for a bar, then bursts into up to 3 audible Sparks (annihilation, units returned) | **Arc strike:** an arc jumps to it if within 0.15 su of the head, on the next grid step; full-impulse strike and a kick of 0.6 su/s away from the head | **Corrodes:** radius shrinks 0.01 su per beat in contact (pitch rises as it shrinks). Under the minimum radius it **dissolves** (annihilation, units returned) |
| **String** | **Burns through:** a hard pluck, then the String snaps (removed) after 0.5 s of contact | Arc **plucks** it on the grid, at full strength | **Detunes** it (tension −5 per beat of contact), then it snaps at tension 0 |
| **Spark** | **Ignites** it: speed ×1.5, it lives twice as long | Joins the arc chain (counts as a hop) | Dissolves it |
| **Pulsar** | Immune. Warmth only (visual) | **Charges** it: it fires one extra striking ring on the next beat (at most once per bar per Pulsar) | Immune |
| **Void** | Swallowed with a hiss; the head shrinks | Arc grounds into it; the Void's rim memory captures the zap | Feeds it: the Void grows by 0.005 su per beat of contact |
| **Another Stream** | Fire + Acid: the acid boils off (both lose half their points); Fire + Lightning: both get louder for a beat; Fire + Fire: merge heads | Arcs jump between Lightning Streams (a chain) | Acid + Acid: pools merge |
| **Visitor** | Visitors flee fire (they leave early) | Arcs strike Visitors like Masses | Visitors avoid pools |

**Lightning arcs chain** up to 3 hops (head → nearest target within 0.15 su → next within 0.15 su of it). At most **3 arc strikes per grid step** across all Lightning Streams. Arcs are quantized to the grid at Leash Locked to Drift, and free at Feral.

**Acid pools** are fixed circles (radius 0.03 su), at most 8 alive. Matter crossing one is slowed (×0.5 speed) and corroded as by the head.

**Never:** an energy can't damage Pulsars (they're the beat), can't touch anything during a Hold, and does nothing during the Big Crunch (the Crunch owns the world for those bars). A Panic clears pools and arcs with everything else.

## Picture

- The snapshot carries each Stream's **energy** (a small code). Every video chip draws it in its own style, and the energies differ **by shape, not just colour** (rule: never colour alone):
  - **Plasma:** today's ribbon.
  - **Fire:** a tapered trail, thick at the head, with rising ember motes (decorative, caused by the audible Stream).
  - **Lightning:** a jagged polyline with short branches; arcs are thin jagged lines to their targets.
  - **Acid:** a sagging ribbon with drops; pools are rippling circles.
- **Safe Light:** Lightning is the risk. It must read as lightning through **shape and motion**, not brightness: arcs are thin, each lasts at least 3 frames, and their brightness ramps rather than steps. Safe Light runs last as always and must stay at 0 excursions on a Lightning storm scene (add it to the PEAT capture set).
- **Reduced motion:** Fire's embers halve; Lightning's branches and jitter are reduced; Acid's ripples are stilled.

## Choosing an energy

Touch first (rule 11); desktop is faster, never more capable (D33).

| How | Touch | Desktop |
|---|---|---|
| **Pick the energy for new Streams** | An **ENERGY** key in the Action Row: tap to cycle Plasma → Fire → Lightning → Acid, with its icon and a blip | **V** cycles |
| **Change a live Stream** | Inspector on the Stream (hold it): **ENERGY** item | Same, or **I** over it |
| **Style default** | Each Style may name a default energy (data); the opening Dimension stays Plasma | |

The current energy is shown on the ENERGY key (icon plus a 3-letter label: PLS, FIR, BLT, ACD). It's saved in Cartridges and in the session autosave.

## Data

- **Working Memory:** an energy recipe table (per energy: inertia, trail drift, lifetime, interaction strengths, patch overrides per chip) read through safe decoders, so Corruption can garble an energy into something stranger, and it heals (rule 9). The Stream's energy code lives in its matter record.
- **Cartridges:** `energy` per Stream (optional; missing = Plasma), plus the selected energy for new Streams. Version bump with validation ([21](21-data-model.md)).
- **Contracts (additive):** an `energy` field in the Stream's snapshot record and the `beginStream` Intent; a `setEnergy` Intent op; event flags for arc, ignite, corrode and pool.
- **Units and limits:** unchanged. Streams stay 8 at most, lead role, Full tier. Pools, arcs and embers are not matter units; they're bounded as above.

## Build order

| Step | Scope | Gate |
|---|---|---|
| **E1** | World: movement, trails, lifetimes, all interactions, pools and arcs; Governor/audio: per-energy patch and articulation data on every sound chip; ENERGY key, V, Inspector item; Cartridge field | Unit tests per energy and per interaction; conservation; crawl clean |
| **E2** | Picture: every video chip draws the four energies by shape; Lightning storm scene in Safe Light tests and the PEAT kit | 0 excursions from frame 0; video crawl |
| **E3** | Tuning from the owner's checkpoint | Owner verdict |

**Checkpoint (owner):** draw each energy across a scene with Masses, Strings and a Pulsar. Does Fire feel like a fireball, Lightning like lightning, Acid like acid, in both sound and movement? Is any of them too destructive or too quiet?

## Open questions (sensible defaults chosen; change any)

1. A fifth energy later (**Frost**: freezes what it touches, slowing and sustaining it)? Not built now.
2. Should Fire and Acid be able to destroy matter at all at Locked? Default: yes, but slower (×0.5) at Locked.
3. Style defaults: none for now; all Styles start on Plasma.
