# 29: Matter Forms

**Status: approved by the owner (2026-12-12), D64, with every open question at its default. Not built yet; F1 starts after the second row's proving pair (Cantor, Marquee).** Written at the owner's request: "a greater variety of elements so it's not just the few types but subtypes as well." Numbers are starting points. Where it would change [22](22-input-and-physics-spec.md), [23](23-music-and-audio-spec.md) or [21](21-data-model.md), it says so; those docs get the edits when it's built.

## The idea in one line

Every kind of matter gets **forms**: subtypes that keep the kind's musical job but change **how it moves, what it does to what it touches, how it sounds and how it looks**. [Stream energies](27-stream-energies.md) were the first set of forms; this generalises them to all seven kinds.

A Mass is still the bass. A **Gong** Mass is bass that rings like struck metal and bounces; a **Glass** Mass shatters into hats when it's hit hard; a **Magnet** Mass pulls and pushes by polarity instead of gravity. Same job, different instrument, different physics.

## What must hold

| Must hold | How |
|---|---|
| **Seven kinds, seven jobs** ([01](01-world-and-behaviours.md)) | Forms never change a kind's role or its population limit. The groovebox's structure stays readable. |
| **Rule 12: good by default** | Every kind's **default form is today's behaviour**, and the opening Dimension uses defaults only. A newcomer never meets a form unless they choose one or a Style hands it to them. |
| **Rule 6: space is time** | No form changes the speed of light or the ring spacing. Forms that play with time do it *inside* the bar (Pulsar forms below). |
| **Rule 7: the 23** | Forms change *how many* units a sound claims (a Harp String claims three), never the pool. Claimed, shared, returned, conserved. |
| **Rule 8: everything is data** | A **form recipe table** in Working Memory per kind, read through safe decoders. Corruption can garble a Gong into something stranger, and it heals (rule 9). No form-specific code in chips; no Style- or form-specific Governor paths beyond the articulations listed here. |
| **Rule 1 and colour independence** | Every form reads **by shape and motion**, never colour alone. Everything a form makes audible is visible (a Hush ring is a visible dark ring with a lit edge). |
| **Rule 10: Safe Light** | Forms with fast light (Glass shatter, Lighthouse beam, Lightning) are shaped as thin lines and eased ramps; all are added to the Safe Light scenes and the PEAT kit. |

## The forms

Four forms per kind: the default plus three. Twenty-eight in all, including Stream's existing four, plus Frost as a proposed fifth energy.

### Pulse: the striking ring (bell, pad swell; triggers everything)

| Form | Physics | Interactions | Sound | Shape |
|---|---|---|---|---|
| **Ripple** (default) | Today | Strikes what it crosses | Today | Thin ring |
| **Shove** | A pressure wave: gives everything it crosses a small outward impulse (≤ 0.15 su/s, falling with distance) | Free matter is pushed outward on the beat: a Shove Pulse makes a groove *breathe*; parked matter wobbles and settles | Airy swell with a breath of noise on each strike | Thick soft-edged ring with a trailing haze |
| **Chord** | As Ripple | Each object it strikes plays a **rolled triad** (root, third, fifth from the scale, rolled over a 32nd) | Rolled chord; **costs 3 units per strike**, so a Chord Pulse runs into the 23 fast and the density gate thins it audibly | Three concentric hairline rings |
| **Hush** | A *dark* wavefront | Everything it crosses is **gated silent for a 16th** (voices ducked, not released): fire Hush Pulses through a groove to carve stutters and gaps into it, physically | No sound of its own; you hear what it removes | Dark ring with a faint lit rim |

### Spark: the small fast particle (hats, ticks, glitches)

| Form | Physics | Interactions | Sound | Shape |
|---|---|---|---|---|
| **Ember** (default) | Today | Today | Today | Dot with a short streak |
| **Seed** | Slows to a stop and **sticks** where it lands; lives 4 bars instead of moments | Ticks every time a ring crosses it: scatter Seeds and they become a **hi-hat pattern laid out in space** (distance from the Pulsar = position in the bar) | Closed hat, accented by ring strength | Small cross that sprouts when struck |
| **Rattle** | Super-elastic (elasticity 0.98), speeds up as it settles | Bounce rolls become **ratchets**: a Rattle dropped under gravity is a trap roll | Short metallic tick, pitch rising as it settles | Dot with motion-blur chevrons |
| **Swarm** | Flocks: Sparks of a Swarm flick steer together (separation, alignment, cohesion) | A Swarm drifting through a String strums it; through a Void it's swallowed as one | Granular shaker texture whose density is the swarm's size | Cloud of tiny triangles pointing their heading |

### Mass: the heavy body (bass and low drums)

| Form | Physics | Interactions | Sound | Shape |
|---|---|---|---|---|
| **Planet** (default) | Today | Today: fuse, fission, orbit, annihilation | Today | Glowing disc |
| **Gong** | Metal: dense, bouncy (elasticity 0.9), weak gravity | Rings for a long time when struck; two Gongs colliding **beat against each other** (detuned) instead of fusing | Inharmonic, long, low metallic tone: toms, gongs, low bells | Ring outline with a hub, vibrating on strikes |
| **Glass** | Brittle: never fuses; a hard hit (above 1.2 su/s) **shatters** it into up to 5 Sparks (units returned, Sparks claimed) | Shatter is a built-in fill: throw Glass at a Planet for a crash into hats | Pure, glassy low tone; the shatter is a bright splash | Faceted polygon; cracks show as it's struck |
| **Magnet** | Has **polarity** (+/−, set by the direction of the hold's last drag, or the Inspector): attracts opposite, repels same, *instead of* gravity between Masses | Two Magnets make tight figure-eight orbits or hold each other apart at a fixed distance, which with parking is a fixed interval in the bar | Reese-style bass whose detune follows the force on it: pulled tight, it growls | Split disc, two halves, poles marked by shape (a notch and a dot) |

### Stream: the ribbon (sustained lead or texture)

The four energies of [27](27-stream-energies.md) are Stream's forms: **Plasma** (default), **Fire**, **Lightning**, **Acid**. This doc proposes the fifth from 27's open question:

| Form | Physics | Interactions | Sound | Shape |
|---|---|---|---|---|
| **Frost** | Slow, stiff: the head lags less than Acid but the trail **freezes in place** point by point and stops drifting | **Freezes** what it touches for a bar: the object stops moving and its sound **sustains** at its current pitch (a held note), then thaws. Frozen Sparks hang as a chord of ticks. Can't freeze Pulsars | Glassy sustained lead with a slow shimmer | Crystalline segmented ribbon; frozen objects get a hexagonal rim |

### Pulsar: the beacon (the rhythm engine)

| Form | Physics | Interactions | Sound | Shape |
|---|---|---|---|---|
| **Beacon** (default) | Today: fixed, rings at its division | Today | Today | Today |
| **Lighthouse** | Fixed. Instead of rings, sweeps a **beam** once round per bar (or per its division) | Strikes what the beam passes. **Angle is time**: an object due north of a Lighthouse plays on beat 1, east on beat 2. A second, rotational step sequencer that sits beside distance-is-time without changing it (rule 6) | Its kick plays on the beam's start; strikes as normal | A line from the centre, rotating; faint tick marks for the beats |
| **Fountain** | Fixed. On each step of its 16-step mask it **launches a Spark** upward (or along gravity's opposite) instead of a ring | The Sparks fall back through the groove, striking and rolling: a hat engine you can aim by tilting gravity | Its own sound is a soft tick; the Sparks do the work | Beacon with a nozzle notch |
| **Wanderer** | **Free**: drifts under the laws like a Mass (it can orbit one) | Matter parked to it moves with it, so **the groove travels**: everything keeps its distance (its beat) while the whole pattern drifts across the field, through other grooves, into Voids | As Beacon | Beacon with a short wake trail |

### String: the line (plucks, arpeggios, chord tones)

| Form | Physics | Interactions | Sound | Shape |
|---|---|---|---|---|
| **Wire** (default) | Today | Today | Today | Line |
| **Bow** | As Wire | **Sustains** while anything moves along or across it (a Stream, a Swarm, a dragged finger): it's bowed, not plucked | Bowed tone, swelling with the speed of what bows it: cello, fiddle, drone | Line with a fine sawtooth texture |
| **Spring** | Elastic: matter that hits it is **launched back** (×1.4 speed) like a pinball flipper | Bounces Masses and Sparks around the groove: a Spring is an obstacle that makes rhythm out of what hits it | Twangy pluck with a downward pitch bend ("boing") | Coiled zigzag line |
| **Harp** | Three parallel strings, tuned to a chord at its length's pitch | Strummed when crossed, in the crossing direction (up or down the chord) | Strummed triad; **costs 3 units** | Three close parallel lines |

### Void: the black hole (ducking, filter, silence, pump)

| Form | Physics | Interactions | Sound | Shape |
|---|---|---|---|---|
| **Black hole** (default) | Today: pulls, swallows, dims | Today: ducking, rim memory | Today | Today |
| **White hole** | **Pushes** matter away instead of pulling; can't swallow | The inverse pump: things near it get **louder and brighter**, swelling on the downbeat. Keeps space clear around a groove | A rising swell, like a reversed cymbal, on each bar | Bright rim, empty centre, outward-pointing ticks |
| **Wormhole** | Made in **pairs** (the second pinch makes its twin; counts as two of the three Voids) | Matter that enters one **leaves the other** with its velocity; its sound jumps across the stereo field. A throw becomes a two-place rhythm | The crossing is a short tape-stop blip | Two rings linked by a faint dotted arc |
| **Sampler** | Pulls weakly; swallows | Records what falls in (the "black hole sampler", [wild ideas](wild-ideas.md)) and **spits slices back out on the grid** as glitch hits, timed to whatever orbits it | Crunchy stutter slices of the swallowed sounds (from rim memory) | Black hole with a segmented rim, like a tape reel |

## Material tags: how forms meet energies and each other

Twenty-eight forms can't each have a hand-written interaction with every other. Instead each form carries **material tags** (data), and the interaction rules are written once, against tags:

| Tag | Forms | Rules |
|---|---|---|
| **Metal** | Gong, Spring, Lighthouse | Fire heats it twice as fast; Lightning arcs prefer it (range ×1.5); Acid corrodes it at ×2 |
| **Brittle** | Glass, Frost-frozen objects | Fire shatters it; any hit above its threshold shatters it |
| **Magnetic** | Magnet | Lightning arcs to it from ×2 range; it bends Lightning arcs and Swarms |
| **Living** | Swarm, Seed | Visitors watch and follow it; Fire scatters it |
| **Dark** | Hush, Black hole, Sampler | Absorbs light: Nebula dye fades near it |

New forms, and the second row's chips, then get sensible behaviour without new code: a form names its tags; the rules apply.

## Choosing forms

Touch first (rule 11); desktop is faster, never more capable (D33).

| How | Touch | Desktop |
|---|---|---|
| **Pick the form for new matter** | The Action Row's **ENERGY** key becomes **FORM**: tap it for a small ring of the seven kinds, each showing its current form; tap a kind to cycle its form (with its icon and a blip). The ring closes on the next touch of the void | **V** cycles the form of the kind you last made (as it cycles Stream energy today); **Shift+V** opens the ring |
| **Change a live object** | Inspector on any object: **FORM** item (Streams' ENERGY item becomes this) | Same, or **I** over it |
| **Style defaults** | Each Style may name default forms (data): Dub's Voids could be Samplers, Gamelan-leaning Styles Gong Masses, Trap's Sparks Rattles. **The opening Dimension stays on defaults** (rule 12) | |
| **The Dice** | A new roll scope, **forms**: rolls a musically safe set of forms | |

The FORM key shows the form you'll get next for the kind you last made (icon plus a 3-letter label, like PLS/FIR/BLT/ACD today).

## Sound: how 14 chips (28 with the second row) play 28 forms

Writing a patch per form per chip doesn't scale. Each form's sound is three layers, all data:

1. **Governor articulation** (musical logic, in the Governor, generic): chord rolls (Chord Pulse, Harp), gating (Hush), sustain/hold (Bow, Frost), stutter scheduling (Sampler), retrigger rolls (Rattle). These are the same on every chip.
2. **Generic patch modifiers** every chip already understands through its socket: attack, decay, inharmonicity, noise, pitch bend, detune, brightness. Each form's recipe names a few (Gong: long decay, high inharmonicity; Glass: pure, bright, short).
3. **Optional per-chip overrides**, only where a chip has something better to say (Sinew's waveguides *are* a Bow; Spool's tape *is* a Sampler). Flagship chips (D62) should use these for the forms that suit them.

## Picture

Every form has a **shape grammar** entry (outline, fill, marks, motion: e.g. Gong = ring + hub, Glass = facets, Magnet = split disc), and the render host passes the form code with each object. Every video chip draws each form *in its own style* from the grammar, so a new chip gets a correct, readable default for every form and then improves on the ones that suit it. Safe Light last, as always.

## Data

- **Matter record:** a `form` code per object (Stream's `energy` becomes its form; Cartridges with `energy` load unchanged).
- **Working Memory:** a form recipe table per kind (physics numbers, tags, patch modifiers, shape grammar), read through safe decoders; Corruption reaches it like the energy table (stage 3+, heals).
- **Intents (additive):** a form on every create Intent; `setForm` (objectId, form), generalising `setEnergy`.
- **Snapshot:** the form code in each object's record (a contract change; the lead fits it into the layout).
- **Cartridges:** `form` per object, and the selected form per kind. Written at the lowest format that holds it: only a Cartridge using non-default forms needs the new format.
- **Limits:** unchanged. Wormholes count as two Voids; Chord and Harp claim 3 units per sound; Glass shatter and Fountain Sparks count against the Spark limit.

## Build order

| Step | Scope | Gate |
|---|---|---|
| **F1: framework** | Form code in matter, recipe tables, tags and rules engine, FORM key and ring, Inspector FORM item, V/Shift+V, Cartridges, snapshot, shape grammar with a default drawing on every video chip, Dice scope | Defaults bit-identical (goldens, crawl); conservation tests |
| **F2: Mass and String** | Gong, Glass, Magnet; Bow, Spring, Harp | Unit tests per form and interaction; crawl clean; owner checkpoint F2 |
| **F3: Pulsar and Pulse** | Lighthouse, Fountain, Wanderer; Shove, Chord, Hush | Rule 6 tests (rings unchanged); owner checkpoint F3 (Lighthouse is the big one) |
| **F4: Spark, Void, Frost** | Seed, Rattle, Swarm; White hole, Wormhole, Sampler; Frost | Owner checkpoint F4 |
| **F5: chips** | Per-chip overrides and best drawings on all chips, first and second row | Safe Light 0 from frame 0 on every form's worst scene; PEAT kit |

Forms and the second row grow together: each new chip ([28](28-second-row.md)) is built against the shape grammar and the patch modifiers, so it supports every form from the start, and its specialist adds overrides where the chip shines.

**Rough size:** F1 one session with parallel specialists; F2 to F4 about one session each; F5 rides along with the chips.

## Risks

1. **Too many choices** (against rule 12 and the mission). Mitigated: defaults everywhere, forms behind one key, Styles introduce them gently. If the ring of seven feels like a menu, fall back to forms only through the Inspector and Styles.
2. **Lighthouse muddles "space is time".** It adds a second spatial clock. The checkpoint decides whether it clarifies (angle = beat is very readable) or confuses.
3. **Wanderer and parking:** a moving reference frame for parked matter is new physics; it needs careful tests so grooves don't tear.
4. **Unit pressure:** Chord Pulses and Harps eat the 23 fast. That's the point, but the Governor's density gate must thin them musically, not randomly.
5. **Safe Light:** Glass shatter, Lighthouse sweep, White hole swell. Shaped and eased by design; tested from frame 0.
6. **Crawl time:** forms multiply scenes. The crawler plays one scene per kind with a random non-default form per combination, plus a full forms sweep on release gates.

## Open questions (owner: "yes to all", 2026-12-12: every default below is decided)

1. **How many forms?** Four per kind (default plus three), plus Frost. More can come later as data.
2. **FORM key vs separate keys:** one key with a ring (default), or forms only through the Inspector and Styles.
3. **Lighthouse:** build in F3 (default), or hold it back as a later experiment.
4. **Style defaults:** a handful of Styles get default forms in F5 (default), or none until the owner picks.
5. **Order relative to the second row:** F1 after the second row's proving pair (Cantor, Marquee), so the framework is shaped by two new chips (default).
