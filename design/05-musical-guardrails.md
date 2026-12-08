# 05: Musical Guardrails

Physics doesn't care about bar lines. **The Governor** is the invisible layer between the simulation and the chip, and it turns physical events into musical ones. Its strength is controlled by a single, friendly control.

*The exact pipeline and values are in [23](23-music-and-audio-spec.md).*

## The Leash

One control, from strict to free. It's the most important control in the app.

| | **Locked** | **Groove** *(default)* | **Drift** | **Feral** |
|---|---|---|---|---|
| **Timing** | Hard snap to the grid | Snap with swing and human feel | Loose pull toward beats | Free |
| **Pitch** | Chord tones only | Scale tones | Scale tendency, with passing notes | Continuous, any frequency |
| **Density** | Tight, thinned to fit the pattern | Limited | Lightly limited | Only limited by the chip |
| **Keeper** | Strong | On | Light | Off |
| **Beat Rings** | Clearly visible, strong snap | Faint, soft snap | Barely visible | Gone |
| **Good for** | First-timers, solid techno | Most play | Evolving, broken grooves | Soundscapes, noise, drones |

The Leash is continuous, not four modes. These stages describe points along it.

**The Style chooses the rules, and the Leash sets how strictly they apply** ([14](14-style-encyclopedia.md)). Locked Techno and Locked Punk are strict about very different things.

## The tools the Governor uses

### Musical grid
Tempo, meter, swing and the Style's **anchor pattern**, the rhythm its main Pulsar plays. Each Dimension has defaults. All v1 Styles are in 4/4.

### Harmony
- **Key and scale:** set by the Style. Scales are chosen so that it's hard to go wrong.
- **Tides:** the slow harmonic motion. Every few bars, the "tide" moves the root along a chord progression, and pitches follow. The player gets chord changes without ever thinking about chords.

### The Keeper
Reserves units for the groove's **anchor**, the main Pulsar playing the Style's rhythm, so the downbeat survives even Pressure stage 4. Chaos can be wild on top of a steady pulse, which is how a track stays a track.

### Density control
Limits how many events can fire per beat and per role. When there are too many, it prefers the loudest and those closest to strong beats. Sparks are heavily thinned; deliberate touches are never thinned.

### Beat Rings and orbital tuning
Objects softly snap to Beat Rings. Orbits are quietly tuned so a period falls on a musical length such as 1, 2 or 4 bars. Gravity gets adjusted slightly and the player sees only a nice stable orbit.

### Song structure
Optional, and light. **Epochs** nudge the Dimension over long time scales, so that density, filter and tide all evolve over minutes and a left-alone universe has a shape. The Big Crunch is always available to force a section change.

## The central problem: collisions that land on the beat

Sound and light must fire together, yet physics collisions rarely coincide with a beat. Three ideas, used in layers:

| Technique | How it works | Trade-off |
|---|---|---|
| **1. Deferred flash** | Contact gives a small immediate glow. The *big* flash and sound wait for the next grid point (up to 125 ms for 16th notes at 120 BPM, and longer on coarser grids). | Simple and reliable. The disconnect is noticeable at the long end of that wait, which is why the first two layers exist. |
| **2. Beat steering** | The simulation predicts collisions a little ahead and nudges velocities, so the impact *really happens* on the beat. | Magical if it works, invisible when done right. Harder to build, and less reliable with crowded scenes. |
| **3. Time breathing** | The whole world subtly speeds up or slows down in the moments around a beat. | Experimental. Might feel organic, might feel seasick. |

**Plan:** start with 1, prototype 2 for Masses only, and leave 3 out of v1. This is the project's largest open design risk, so it gets its own experiment ([09](09-roadmap-and-experiments.md)).

## What the Governor never does

- **Never delays a direct touch's first response.** Even when the musical hit is quantized, a contact tick and light respond immediately.
- **Never silently removes something visible.** A thinned event still makes a visible, quiet flicker. "No sound with light" is still a violation of the first principle, so it plays faintly, not silently.
- **Never fights Feral.** At the far end of the Leash, the Governor gets out of the way. Only the chip's real limits remain.
