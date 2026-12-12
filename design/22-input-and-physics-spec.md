# 22: Input and Physics Spec

**Normative.** The exact behaviour of gestures and the Audible World. Numbers are starting values. Units are defined in [20](20-system-spec.md).

## Gesture recogniser

![Gesture recogniser](images/12-gesture-tree.svg)

### Rules that override everything else

1. **Instant response.** At pointer-down, show a touch glow on the next frame and play a Contact Tick. Never wait to know which gesture it is.
2. **One finger never blocks another.** Each pointer has its own recogniser state.
3. **Prevent browser defaults.** The canvas has `touch-action: none`. No text selection, context menus, pull-to-refresh or double-tap zoom on the void.
4. **Velocity** at release is measured over the last 80 ms.

### One finger on empty space

| Step | Condition | Result |
|---|---|---|
| 1 | Press | Enter **Pending** |
| 2a | Lift within **180 ms**, moved under **12 px** | **Tap:** Pulse at that point |
| 2b | Second Tap within **300 ms** and **40 px** of the first | **Double-tap:** Pulsar there. (The first Tap has already fired its Pulse. That's correct.) |
| 3a | Moved 12 px or more | Enter **Moving**, and draw a provisional Stream. It's visual only until it resolves. |
| 3b | Still at 180 ms | Enter **Charging:** Mass appears and grows |
| 4a | **Moving:** lifted within **250 ms** at **800 px/s** or more | **Flick:** provisional Stream collapses into a Spark spray along the path |
| 4b | **Moving:** still down after 250 ms, or slower | **Drag:** Stream sounds and continues until lift. Ghosts record gestures only once they resolve. |
| 5a | **Charging:** radius grows from 0.02 su to 0.14 su over 1.5 seconds, while held | Mass stays under the finger, following any drift |
| 5b | **Charging:** lifted at under 300 px/s | Mass is **parked** there (see [Parking](#parking)) |
| 5c | **Charging:** lifted at 300 px/s or more | **Throw:** Mass is launched at release velocity × max(0.002, 1 / short side in px) su per px (the finger's own speed on a phone), and is free |

### Two or more fingers

| Condition | Result |
|---|---|
| Second finger down within **120 ms** of the first | Enter **Two-finger**. Later fingers are independent gestures, so a Mass can be charged while a second finger taps. |
| Two-finger: distance between them shrinks by **30%** or more | **Pinch:** Void at the midpoint, growing with the pinch, up to radius 0.1 su |
| Two-finger: anything else at lift | **String** between the two last positions |
| Three fingers down within **150 ms**, all held for **300 ms** | **Big Crunch** until any finger lifts, then the Bang |

Any gesture that arrives during Crunch is ignored until it ends.

**One-Finger Mode** is a setting for players who can't use two fingers. It adds String and Void buttons to the Action Row. After pressing one, the next touch (or two touches, for a String) places it.

### Touching existing objects

**Grabbable:** Mass, Pulsar, String, Void and Visitors. Everything else is transparent to touch, except a let-go Stream's head ([27](27-stream-energies.md), Session 7).

**A let-go Stream's head is hittable for the Inspector only.** It loses to anything grabbable (its score is pushed past every real target's, `hittest.ts`), and a Stream still being drawn or dying isn't hit. A still press opens the Inspector after 500 ms, a tap strikes it, and a press that moves 12 px or more draws a new Stream, as on empty space. It's never moved or thrown.

**Hit area:** the object's visible radius plus **20 px**, shrinking to plus 8 px when more than 12 grabbable objects are on screen. A Pulsar's core radius is 0.025 su, and a String's hit area is 20 px from its line. The nearest object wins.

| Action | Condition | Result |
|---|---|---|
| **Strike** | Lift within 180 ms, moved under 12 px | Finger-drum strike at full touch priority. Timing follows [23](23-music-and-audio-spec.md). |
| **Move** | Moved 12 px or more | Object follows the finger |
| **Inspect** | Held still for **500 ms** | Inspector ring opens |
| **Delete** | Released at **1,200 px/s** or more, heading off-screen | Object leaves with a falling-pitch farewell |

**Pulsar dial:** a press landing in the band from a Pulsar's hit edge to 40 px beyond it is a Dial if it then moves mostly around the Pulsar. Each 45° steps through its rate list ([23](23-music-and-audio-spec.md)). A tap there is an ordinary Pulse, and moving mostly straight is an ordinary Stream.

**Strings:** grabbing within 20% of either end moves that end. Otherwise, the whole String moves.

**Surveyor markers** ([12](12-visitors.md)) are grabbable: a press within a marker's drawn radius plus the hit pad (capped at half the distance to the nearest other marker) picks it up at once. Dropped within 0.055 su of its ring, it moves to the nearest step and stays; dropped off the ring, it's removed and that step is kept clear. Objects win ties (Session 6).

An object being moved is **physically held**: gravity and collisions don't move it until it's released. It keeps sounding.

### Controller and key mapping

Canonical in [11](11-platform-strategy.md). All adapters produce Intents.

### Navigation (Session 8, N1 of [26](26-navigable-space.md))

Navigation sees each press before the recogniser (`src/input/navigation.ts`, `src/input/pointer.ts`). Thresholds are in px and ms, the same at every zoom.

- **Map mode** (the MAP key, **M**): every press is navigation's, so nothing reaches the recogniser: no matter, no Contact Tick (the world moving under the finger is the instant response). One finger pans the world with the finger. On release it slides on with the finger's velocity (measured over the last 90 ms, only if the last sample is under 60 ms old), capped at 3 visible widths a second, decaying as e^(−3.5 t) until under 1% of a visible width a second. Two fingers zoom about their midpoint by the ratio of their spacing (ignored under 10 px apart) and pan with the midpoint; lifting one carries on panning without a jump. A tap is a lift within 300 ms having moved under 12 px; a second tap within 350 ms and 40 px of the first goes Home. Map mode survives Pause; while paused nothing navigates and momentum stops (a Home ease already running finishes).
- **Desktop, without Map mode:** a right or middle press on **empty space** is navigation's, but nothing happens until it has moved 12 px (`NAV.dragPx`, the recogniser's `movePx`); then it opens the field (the first time) and pans from the press, with the same momentum on release. A plain right or middle click opens nothing and moves nothing. On an object (its hit area, including a Pulsar's dial) a right-drag still makes a String; **right-drag no longer makes a String from empty space** (trade logged in the build log). The plain wheel on empty space zooms about the cursor, factor e^(−0.0015 × deltaY px), about 14% a 100 px notch; on an object it keeps its meaning. Ctrl+wheel (a trackpad pinch) still grows a Void outside Map mode; in Map mode the wheel and ctrl+wheel zoom anywhere (ctrl+wheel at 6× the rate). In Map mode the matter keys A S D F G W E are swallowed; strikes, Hold, Dice and the rest work.
- **Zoom:** 1/3× to 3×. With continuous chips it eases to exactly 1× when let go within a ratio of 1.12 of it; pixel chips (Glyph, Prism, Silt) settle on 1/3, 1/2, 1, 2 or 3× ([17](17-video-chips.md)).
- **Home** (Home key, HOME key, Map-mode double-tap): centre, 1×, over 0.5 s, eased in and out, the zoom in log space.
- **Intents leave in world su:** every adapter's Intent has its **positions** converted through the live camera before it's written (exact identity while the field is closed). Radii and throw and fling velocities are **not** divided by the zoom (lead, Session 8): the same gesture makes the same-sized, same-speed matter in world su at every zoom. Hit tests run on the snapshot moved into the view; pads and reaches stay in px. The gamepad has no navigation and its fingers still play in Map mode; MIDI notes land relative to the camera.
- **The field opens on the first navigation** (Map mode on, a desktop drag past 12 px or a wheel zoom on empty space): `Intent.setField` (3) is written before the camera can move, so it always arrives ahead of any Intent in the new field's coordinates. A Cartridge saved with an open field opens it at load.

### Haptics

Using the Vibration API when available, and only if enabled in settings. All values are starting points.

| Event | Pattern |
|---|---|
| Contact | 5 ms |
| Kick | 15 ms |
| Heavy collision | 25 ms |
| Bang | 60 ms |
| Pressure stage 4 | 8 ms, on every beat |

No more than one pattern in any 50 ms window. Haptics are always a bonus, and no feature depends on them.

## World

### Step order, every 60 Hz sim step

1. Apply Intents due at this time.
2. Apply gravity, wind, Void pull, viscosity and any scheduled kick shove, to free matter.
3. Update Visitors.
4. Integrate motion (semi-implicit Euler). `dt` is multiplied by the Time law.
5. Advance Pulses, fire due Pulsars and detect strikes.
6. Resolve collisions, fuse and split.
7. Handle edges.
8. Apply cooling, and remove dead matter.
9. Emit Events to the Governor, each with an exact sample time, interpolated within the step.
10. Publish the snapshot.

### Population limits

**The player outranks Visitors.** Matter a Visitor planted is marked `temporary`. When a kind is at its limit, a new player object evicts temporary matter first. Next, it evicts the oldest, coldest non-persistent matter of that kind. Pulsars and Voids that hit the limit with no temporaries are refused, with a dull tick.

| Kind | Limit | | Kind | Limit |
|---|---|---|---|---|
| Pulsar | 8 | | Stream | 8 |
| Mass | 23 | | Void | 3 |
| String | 12 | | Pulse | 64 (evict lowest strength) |
| Audible Spark | 64 | | Visual-only Spark | Adaptive, Visible World only |

### Parking

**PARK law** (owner, 2026-12-10): Off by default. Off: nothing parks; every Mass is free. On: the rules below.

**This is what makes "space is time" hold up.** Without it, gravity would drag every placed object away from its beat.

- **A parked object stays put.** It's anchored to its nearest Pulsar at a fixed distance. It ignores Laws gravity, Void pull and kick shove. Other matter can still strike it.
- **What parks:** a Mass released under 300 px/s, and any moved object released at the same speed. Strings, Voids and Pulsars are always parked.
- **Ring capture:** on release, a parked object within the capture band of a Beat Ring moves to it on a spring. Band width follows the Leash: Locked 0.06 su, Groove 0.03, Drift 0.01. **Shift** disables it on desktop; the Inspector **SNAP** toggle does it by touch (rule 11, Session 6).
- **Feral:** nothing parks, whatever PARK says. All Masses are free.
- **Getting knocked loose:** a collision with normalised impulse of 0.6 or more frees a parked Mass. Until then, it counts as having infinite mass.
- **Its Pulsar moves:** anchored objects move with it, rigidly.
- **Its Pulsar is deleted:** each re-anchors to its nearest Pulsar, at its new distance.
- **With no Pulsars,** a parked object simply holds its position.

**Free** Masses (thrown or knocked loose) obey all the Laws.

Experiment B must confirm that this feels right.

### Pulses

Pulses are **analytic rings** (origin, radius and strength), not a simulated wave grid.

- **Radius** grows at the speed of light.
- **Strength** starts at 1 and falls linearly with radius to 0.2 at the farthest screen corner from its origin. A Pulse dies once its radius passes that corner, or strength is under 0.05, or after 4 bars.
- **Strike:** when a **striking** ring crosses an object's distance from the origin, emit `strike` at that exact time, with the current strength. A Pulse strikes each object once, and never its source.
- **Which rings strike:** **this is what makes distance into rhythm.** A Tap's Pulse always strikes. A Pulsar's rate sets when it fires a striking ring: at the default rate, once per bar, on the downbeat. An anchor playing its pattern fires a striking ring only on step 1. Its other steps fire rings that are sound and light only. So an object 0.125 su out is hit on beat 2, 0.25 su on beat 3, and so on. Setting a faster rate makes more rings strike, on purpose, which gives repeats and polyrhythm.
- **Strikeable:** Mass, String, audible Spark, Stream head and Visitor. Pulsars and Voids are never struck.
- **Reflect:** a Pulse hitting a Reflect edge spawns one mirror Pulse (image source method) at strength × 0.6, once per edge per Pulse, with `reflections remaining` reduced by 1. Its strikes carry the `echo` flag ([21](21-data-model.md)).
- **Wrap:** strike calculations include the world's wrapped images.
- **Absorb:** no reflection.

### Interference

When an object sits within range of two or more Pulsars at the same rate, its strike strength is multiplied by `|cos(π × Δd / spacing)|`, where `Δd` is the difference in distance to each Pulsar, and `spacing` is the Beat Ring spacing. Nodes are silent and dark, antinodes are full. Only active when the Interference law is on. Off by default.

### Sparks

Each flick creates **up to 3 audible Sparks** in the Audible World, plus decorative Sparks in the Visible World. Sparks bounce and lose energy according to Elasticity, and they cool like everything else (see [Cooling](#cooling)).

### Masses

- `mass = radius²`.
- **Gravity from a Mass** pulls free Masses and Sparks, with `G = 5`, softened with a minimum distance of 0.02 su. At that value, a full-size Mass (radius 0.14 su) gives a circular orbit at 0.2 su a period of about 1.8 s.
- **Size sets register** ([23](23-music-and-audio-spec.md)).

### Collisions

**Who collides with what:**

| Pair | Result |
|---|---|
| Mass with Mass, Mass with Spark | Physical collision |
| Mass with Pulsar | Mass bounces. The Pulsar doesn't move. |
| Spark or Mass crossing a String | Passes through, and plucks it |
| Stream head (non-Plasma), Lightning arcs, Acid pools | See [27](27-stream-energies.md) |
| All others | Ignore each other (except Stream energies, [27](27-stream-energies.md)) |

**Circle against circle,** with restitution set by Elasticity. For sound, use **normalised impulse** = `clamp(J / 0.03, 0, 1)`, where J is the physical impulse.

| Rule | Condition |
|---|---|
| **Fuse** | Both are Masses with relative speed under **0.1 su/s**. Disabled during Crunch. New radius is `√(r1² + r2²)`. Units combine up to the chip's Full tier, and any surplus flies home as visible motes. |
| **Split** | A Mass of radius over 0.05 su is hit with relative speed over **1.5 su/s**. Makes 2 fragments at 70% and 30% of the mass. Each fragment then claims its units as new matter, with Thin as the floor. Physics never reads unit state. |
| **Annihilate** | Mass with Mass at relative speed ≥ **2.5 su/s** (×1.3 Locked, ×0.7 Feral). The smaller dies (both if the bigger is within 1.5× its mass and speed ≥ 1.4 × threshold). The survivor recoils. Up to 3 audible Sparks at 0.35 × impact speed, only into free room. Sound: full-impulse hit plus a noise crack. Off during the Crunch and the Bang's bar. A parked Mass can be the victim (owner request, 2026-12-10). |
| **Couple** | Any other collision between sounding objects. Depth comes from normalised impulse. |

### Orbit tuning (Leash Drift or tighter)

A free Mass is in orbit when it has completed a full revolution around a heavier Mass. Measure its period, then find the nearest of 1, 2, 4 or 8 bars, comparing logarithmically. Adjust its speed by no more than **2% per bar** until it locks. The orbit parent's gravity may also be scaled by up to ±50%, per orbit, to bring far targets within reach.

### Beat steering

Free Masses only, and only when the Leash is Groove or tighter. Each step, predict collisions up to **120 ms** ahead. If one lies within 40 ms of a grid point, adjust speed by up to **5%** so that it lands on the grid. Don't steer anything being held. Experiment C decides whether this ships.

### Streams

The head moves by its energy's recipe ([27](27-stream-energies.md), `src/memory/energies.ts`): Plasma follows the finger; Fire follows with inertia (a damped spring, ζ 0.35) and coasts after release, slowing over 1 s; Lightning snaps one zigzag segment per grid step; Acid lags (0.15 s) and falls under the Laws after release. Up to 64 points are kept (Fire 32). Each point drifts with the Laws times the energy's trail factor: Plasma 1, Fire −0.5 (it rises, plus a small buoyancy), Lightning 0, Acid 1.5. After release, a Stream keeps sounding from its head with fading level, and it lasts as long as its energy's cooling allows (see [Cooling](#cooling)).

### Strings

- **Pitch comes from length, not height:** `f = 110 Hz × (0.5 su / length) × 2^(tension − 0.5)`, with length clamped to 0.05 su or more. Tension runs from 0 to 1. The Governor then snaps it as for any pitch.
- **Plucked by** a Pulse crossing its midpoint, any Spark or Mass crossing the line, or a tap.
- Vibration amplitude decays according to Elasticity. A String is visibly at rest when it isn't sounding.

### Voids

- **Pull:** inside radius × 3, force proportional to the inverse square of the distance. Free Masses and Sparks only.
- **Swallow:** matter reaching the core dies, and its sound is captured.
- **Rim memory:** the swallowed voice is captured from its role bus at **4 kHz, 8-bit**, up to 6 DAC pages per Void (about 0.38 seconds), overwriting the oldest. For up to 2 bars, fragments leak back one at a time, on grid points, through the Void's own voice.
- **Duck:** everything within radius × 4 is ducked, by up to 12 dB at the core.
- **Voice:** a low hum, tied to what it holds. It's at very low level when empty, so that the Void is never silent.

### Cooling

Temperature falls exponentially. Half-life depends on the kind and on Heat:

| Kind | Half-life at Heat 0.5 | Notes |
|---|---|---|
| Spark | 0.5 s | |
| Pulse | Uses strength instead | |
| Stream | 4 s after release (Plasma) | By energy ([27](27-stream-energies.md)): Fire 1.5 s, Acid 6 s, Lightning 4 s and at most one bar after release |
| Mass | 30 s | Each strike adds 0.2 temperature, so working matter stays alive |
| String | No cooling while plucked within 16 bars | Fades after that |
| Void | 60 s after last swallow | |
| Pulsar | Never | |

**Hot matter burns bright and brief.** Half-lives scale by `2^(−2 × (Heat − 0.5))`. So Heat 1 halves them and Heat 0 doubles them. Below temperature 0.05, matter dies and its units return as visible motes.

### Laws

| Law | Options and default | Effect |
|---|---|---|
| **Gravity** | None, Down, Well, Wind, Tilt | Down: −0.5 su/s² × Style multiplier. Well: toward centre, `a = s × d / 0.5`, where `s` is the Style's strength and `d` is the distance from centre. Wind: constant sideways 0.1 su/s². Tilt: from device orientation, in Phase 4. |
| **Edges** | Reflect, Wrap, Absorb | Applies to free matter and Pulses, at the field's bounds (the screen's while the field is closed). Opening the field sets it to Wrap. |
| **Reflections** | 0 to 8 | Pulse bounces permitted |
| **Viscosity** | 0 to 1 | Velocity damping, 0.6/s at 1; also sets portamento |
| **Park** | Off (default), On | See Parking. Reflect edges return at least 0.85 of the speed. |
| **Elasticity** | 0 to 1 | Collision restitution; also sets decay time |
| **Time** | Half, Normal, Double | See below |
| **Interference** | Off, On | See above |

**Heat is a macro, not a Law,** because it reaches further than physics.

**The Time law** multiplies wave speed and physics `dt`. **The musical clock doesn't change**: tempo, grid and Pulsar firing stay the same. Ring spacing becomes `0.5 × timeMultiplier / beatsPerBar`, and capture bands and Interference follow it. Reflow always uses Normal-time distances.

### Big Crunch and the Bang

1. **Crunch start:** each object's position is recorded as its home, and everything is pulled toward the centre with a force growing over time, including parked objects, which fall freely and collide (their parking is kept). Fixed objects are pulled 95% of the way in. Contacts closing under 0.08 su/s make no sound. Everything but the buzz ducks −12 dB (kick −6 dB) over 1.5 s, while the Crunch buzz (a Lead-role voice) rises from the key root at 0.75 octaves per second, up to 3 octaves, louder and harsher. Units are progressively stripped. Fuse, Split and annihilation are off.
2. **Release:** matter keeps falling until **the next downbeat**. Minimum duration is one beat.
3. **Bang:** on that downbeat, free matter is thrown outward at 4 × (0.5 + Crunch) su/s, with 2/s drag for the bar. Fixed matter springs from where it is to home, e(k) = e^(−ζk)·cos(ωk), crossing home at 0.2 bar, ζ = 3 − 1.5 × Crunch, exactly home at the end of the bar. Every unit fires at once for one tick. Plays a kick plus a full-spectrum hit (clang, snare and hat, each on its own claimed voice). The mix returns to full level on this sample, and the Auto-Engineer's voice-count gain may not fall for 0.6 s. Full flash budget, subject to Safe Light. (Owner request, 2026-12-10: it must read as an explosion.)
4. Pulses and Sparks don't return.

**Fallback:** a press-and-hold Crunch button in the Action Row, since system gestures may take three-finger touches on some phones.

### Hold

Physics freezes, and sustained voices keep sounding (decays still run). Pulses stop, and Pulsars stop firing. New touches queue visually and fire on release. **Release resumes on the next beat.** A double-press of Hold is a full stop: it fades all sound over one bar, and a touch resumes. (**Pause**, a separate Action Row key and P, stops the world, the clock and the sound instantly, with the frozen world visible under a veil; see [20](20-system-spec.md) §4.)

### Panic

All matter except Pulsars cools instantly with a sweep from the centre outward, and one bar later, Pulsars go too. Ghosts are muted but not deleted. There's no undo: it's a clean slate. Visitors leave at once and take their planted matter with them, their alterations heal, and until the sweep is done (one bar, or the time the sweep needs to cross the screen if that's longer) no Visitor arrives, plants, strikes or changes a Law.

### The field (Session 8, N1 of [26](26-navigable-space.md))

- **Closed** (from start until the first navigation): one tile, the home screen, exactly the world above. **Open:** `tiles` × `tiles` home screens (3, from `Intent.setField`; the World accepts odd 1 to 5), centred on the home screen. `World.w/h` stay the home screen; `fieldW/fieldH` carry the Edges law, ring wrap distance, reflections, beat-steering walls, reflow and Intent clamps. Opening doesn't move matter; closing reflows it back inside. The field stays open for the session and is saved.
- **Opening sets Edges to Wrap** through the player's own path (a Working Memory write the Laws panel shows; the player can change it back), **without** the Gravity test Spark. Closing leaves the law as it is.
- **The seam** (open, with Wrap): gravity, Void pull and swallow, collisions and contact prediction, kick shoves, orbit tuning, nearest Pulsar and parking, Interference and ducking take the short way round. Strings lie the short way (one end may sit past the edge) and are plucked there; Stream heads chase a finger the short way. Rings strike across the seam on time. With Reflect or Absorb, the camera still pans round the seam (the view wraps; matter doesn't).
- **Rings** in an open field reach and fade by the farthest corner of the home-sized tile they're in, so a ring lasts the same in every tile. Echoes likewise, from the tile at the wall.
- **Stays at Home:** the test Spark, the Dimension's anchor, the Big Crunch centre and the Bang, Visitors (entry, bounds, leaving), Panic's sweep centre and Visitor hush, Ghost normalisation. **Uses the field:** the first-touch clamp, Stream-energy drops and pools, Cartridge matter (±tiles/2 of the home screen).
- **Pitch stays with world height:** higher tiles are higher. Outside the home tile's height only, a note below E1 (41.2 Hz) or above C8 (4186 Hz) moves by whole scale periods into that band (`pitchInField`, `src/governor/pitch.ts`). With Wrap, crossing the top seam drops to the bottom.
- **The listener is the camera:** see [20](20-system-spec.md) §1 "Pitch, register and pan".

### Screen changes and reflow

**On rotate or resize:**

1. New boundaries apply immediately.
2. Matter outside them gets pushed in by the moving wall, and plays a soft edge hit.
3. Nothing is destroyed. Parked objects keep their beat distance if they can, using the reflow steps below.

**On opening a Cartridge on a differently shaped screen:**

1. Place each Pulsar at its position, scaled by `x / width` and `y / height`.
2. Keep each anchored object's **distance from its Pulsar**.
3. Keep its angle if that's on-screen. Otherwise rotate it by the smallest angle that puts it on screen.
4. If no angle fits, subtract whole bars from its distance (0.5 su per bar), which keeps its beat position.
5. Objects with no anchor Pulsar scale like Pulsars do.

Ghosts use normalised coordinates. **The result may sound different, but the Governor keeps it on the grid.**

## Startup state and loading

| Situation | What happens |
|---|---|
| **First ever visit** | Breathing point. First touch: Wake Chord and a Pulse. Bar 1 starts at that touch. The heartbeat Pulsar appears at the first touch position at the next downbeat, as the anchor, playing at −6 dB for its first 8 bars. Run the first-minute script ([02](02-interactions.md)). |
| **Returning, with an autosave** | Breathing point. First touch: Wake Chord, and the restored world resumes. No glyph delay. If the restored world has no Pulsar, the heartbeat Pulsar appears as on a first visit (at full level), so a tap is never only a click (owner, 2026-12-09). |
| **Opening a shared link** | Same, with the shared Cartridge loaded. It takes priority over the autosave, which is kept in one rollback slot. |

**Audio always needs a first touch,** because browsers require it, so "starts playing" always means "at the first touch".

Autosave uses the Cartridge format from Phase 1 onward.

### Loading a Dimension

Applied on the next downbeat:

- Existing matter stays.
- Macros and Laws go to the Dimension's defaults, unless pinned.
- Chips go to its defaults, unless pinned.
- If its anchor pattern isn't empty and no Pulsar exists, an anchor Pulsar appears at the centre.
- Flight Plan and the Dice use the same rules, except that the Dice never changes the Leash.
