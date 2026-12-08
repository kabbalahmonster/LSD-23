# 06: Interface

**The interface is the universe.** At rest, the screen is 98% void. Controls are out of the way, and they never pause the world.

![Interface map](images/05-interface-map.svg)

## At rest: two things on screen

1. **The Operator Strip:** 23 tiny pips plus a Noise and a DAC pip, centred at the top. A dim pip is free, and a held pip glows in the colour of the matter holding it. It's a voice meter, a pressure gauge and a logo at the same time.
2. **Four corner glyphs:** tiny and dim, one per panel. They fade away after a few seconds with no use, and they appear only after the first ~45 seconds on a first visit.

Controls live in the corners and not along the edges because phones reserve the edges for system gestures.

## The Macro Deck: the Big Five

Pull down the Operator Strip to reveal five oversized controls. These can do almost everything a casual player would need.

| Macro | From / to | Affects |
|---|---|---|
| **Leash** | Locked to Feral | Musical strictness |
| **Crunch** | Studio to Blown Cartridge | Audio **and** visual fidelity |
| **Heat** | Cold to Molten | Matter lifespan, activity, energy |
| **Threshold** | Dimension A to Dimension B | Morphs laws, kit and palette |
| **Strangeness** | Alone to Invaded | Visitors and Corruption ([12](12-visitors.md), [13](13-corruption.md)) |

## The corner panels

Each panel slides in from its own corner and is translucent. The world behind it keeps running and responds at once, so every control is learned by watching what it does.

| Corner | Panel | Contains |
|---|---|---|
| **Top left** | **Time** | Tempo (labelled as *speed of light*), swing, grid, Ghost capture and Ghost list, key and scale, Tides |
| **Top right** | **Chip** | Hardware Bay for swapping sound and video chips ([15](15-hardware-bay.md)), patch per matter kind, kit, tick macros, Hack Library, output stage |
| **Bottom left** | **Laws** | Gravity, edges, reflections, viscosity, elasticity, time |
| **Bottom right** | **Dimensions** | 23 slots and their Styles, Threshold pair, Visitor cast, save and load Cartridges, share, export |

On a phone in portrait mode, panels become bottom sheets occupying no more than the lower ~40%, so the void stays playable above them.

## The Inspector

Press and hold an object, and a **radial ring** opens around it, right where your finger is:

- Timbre family and patch
- Pitch lock (ignore height)
- Rate (Pulsars) or division
- Immortal (never cools)
- Delete

Everything here is optional. No object requires configuration in order to work.

## Control style

- **Physical controls.** Sliders have mass and overshoot slightly; knobs have inertia. The UI obeys the same universe.
- **Icons and motion over text.** Labels are small and appear when touched. A low-res pixel font suits the theme ([07](07-visual-language.md)).
- **Controls that sound.** Moving a control makes small chip sounds in key, like menu blips in an old game.
- **Self-demonstrating.** Changing Gravity sends one test Spark falling through the scene so you can see the new law at once.
- **Multi-touch friendly.** One finger can hold a slider while another keeps playing. Panels never capture the whole screen.

## Saving and sharing: Cartridges

Saved work is a **Cartridge**: a small file with laws, patches, Ghosts and a seed. No audio, just the *recipe* for the universe. That makes it small enough to fit in a share link.

- Each one gets a generated label art and a title.
- Opening a shared link "inserts" the Cartridge and starts it playing, reflowed to fill your screen ([11](11-platform-strategy.md)). Each screen performs it a little differently.
- **Export** records audio (and optionally video) of a performance.
- *Stretch:* retro **password codes**, like old games, for short Cartridges.

## Modes of view

| View | Purpose |
|---|---|
| **Play** | Default state as described above |
| **Bare** | Everything hidden, for performance or as a screensaver |
| **X-Ray** | An overlay exposing the machine: rings, operators, Governor decisions, patch labels, Working Memory and its damage. Helps Chip Nerds and helps us debug. |

## Accessibility

Details on flash safety are in [07](07-visual-language.md). Interface-specific commitments:

- Everything can be played with one finger or one mouse.
- All panels are keyboard navigable with text labels available to screen readers.
- A setting to enlarge the glyphs and raise their contrast.
- A master volume with a safe limiter is always present.
