# 07: Visual Language

**Cosmic physics rendered through arcade hardware.** The space between a nebula photo and a 16-bit title screen.

*This page describes the default look, from the **Nebula** video chip. Other chips render the same world very differently ([17](17-video-chips.md)), and Safe Light applies to all of them.*

## Look at the two ends of Crunch

| | **Studio** (low Crunch) | **Blown Cartridge** (high Crunch) |
|---|---|---|
| **Light** | Soft additive glow, smooth fluid, deep bloom | Hard-edged pixels, dithered gradients |
| **Colour** | Full, luminous range | Limited palette, down to 9-bit-style colour and a few colours per object |
| **Resolution** | Native | Chunky low-res buffer, scaled up without smoothing |
| **Motion** | Smooth at display rate | Steps at the chip's tick rate, then at half of it |
| **Artefacts** | None | Scanlines, palette cycling, sprite-style flicker |

Default sits somewhere in between: **luminous, slightly gritty**.

The point is that this is one dial. Audio bit depth and visual colour depth drop together. Sample rate and pixel resolution drop together. You're degrading the whole imaginary machine.

## Colour as role

Each matter kind has a home hue, and every Dimension can re-theme it with its own palette.

| Matter | Default colour | Character |
|---|---|---|
| **Pulse** | Cyan | Clean, glassy rings |
| **Spark** | White-gold | Pinpoints with short trails |
| **Mass** | Ember orange | Heavy, hot core, with orbiting motes |
| **Stream** | Magenta | Silky plasma |
| **Pulsar** | Amber | Steady beacon, breathing on the beat |
| **String** | Acid green | Taut, vibrating line |
| **Void** | Ultraviolet rim | True black centre, warped surroundings |

**Mixing rule:** colours add on collision, matching the voices' cross-modulation. If sounds are mixing, you can see it.

**Visitors** are always mint (`#7dffcf`), and they move strangely, so that you can always tell what's yours.

### Never colour alone

Hue can't be the only way to tell matter kinds apart, or colour-blind players lose the design's language. Each kind has its own **shape and motion**:

| Matter | Shape and motion |
|---|---|
| **Pulse** | An expanding ring |
| **Spark** | A short streak |
| **Mass** | A round body with orbiting motes |
| **Stream** | A long flowing line |
| **Pulsar** | A fixed core, with pulses leaving it |
| **String** | A straight line between two points, vibrating |
| **Void** | A black disc with a warped rim |

Every video chip has to keep these distinct ([17](17-video-chips.md)).

## Background

Pure black at rest. Silence looks like nothing. (One owner-approved exception, Session 7: the four corner glyphs keep a faint mark when idle, so there's always a corner to find.) Light lingers on the void a little like phosphor, and how long it lingers corresponds to the current audio decay. A loud, reverberant scene looks hazy, and a dry scene looks crisp.

## Typography and iconography

- Bitmap-style pixel face for labels and numbers. Monospaced everywhere else.
- Glyphs are small, geometric and built on a pixel grid, like an unusual console's boot screen.
- Very little text at all. The title card reads: **LIMINAL SONIC DIMENSION — 23**.

## Motion

Motion is always physically caused. Nothing just animates. Interface elements obey the universe: panels slide with weight, pips drift, labels spring.

The **Bang** is the show-off moment and gets the biggest effect budget, including shockwave distortion, a full bloom and a palette invert, subject to the safety limits below.

## Safe Light: a hard requirement

This app, by design, wants to strobe. **That can harm people with photosensitive epilepsy, so safety is part of the core design, not a settings footnote.**

- **Safe Light is on by default.** Large-area flashes stay within the WCAG 2.3.1 guideline of no more than three per second. Beyond the limit, flashes turn into slower fades. The exact method is in [24](24-test-plan.md).
- **Red is treated with extra care**, because saturated red flashes carry extra risk.
- **Time-sharing flicker** is limited to small objects. It's slowed visually, even while the audio continues at full tick rate.
- **The Bang** is a bloom, not a white-out, under Safe Light.
- **Reduced motion:** the app respects the OS preference, by calming screen shake, field shoves and fast flicker.
- Turning off Safe Light requires an explicit, informed choice, and is never turned off by a preset or shared Cartridge.

## Audio safety

The FM feedback and collisions can create sudden peaks. A master limiter is always on, and first-run volume starts conservatively. **Blown Cartridge should sound damaged but never actually hurt.**
