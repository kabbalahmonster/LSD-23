# 06: Interface

**The interface is the universe.** At rest, the screen is 98% void. Controls are out of the way, and they never pause the world.

![Interface map](images/05-interface-map.svg)

## At rest: two things on screen

1. **The Operator Strip:** 23 tiny pips plus a Noise and a DAC pip, centred at the top. A dim pip is free, and a held pip glows in the colour of the matter holding it. It's a voice meter, a pressure gauge and a logo at the same time. Tapping a colour group mutes that kind of matter.
2. **Four corner glyphs:** tiny and dim, one per panel. They dim after a few seconds with no use, to a faint mark that never fully disappears (owner, 2026-12-11), and they appear only after the first ~45 seconds on a first visit.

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

Below them is the **Action Row**: Capture, Hold, **Pause**, Dice, Crunch, Reseat, Panic, the Stream energy and **MAP** ([02](02-interactions.md), [27](27-stream-energies.md), [26](26-navigable-space.md)). **Pause** (owner, 2026-12-11; **P** on desktop) stops the world, the clock and the sound together by the same suspend as a hidden tab ([20](20-system-spec.md) §4), under a light veil that leaves the frozen world visible; a tap resumes exactly where it stopped. Hold's full stop fades the sound over a bar instead. The SERVICE MENU has a **Full screen** switch and an always-present **INSTALL THIS UNIT** row (the browser's prompt where there is one, directions where there isn't).

On a phone in portrait, the Deck can take up to the top three-quarters of the screen, and the void stays playable below it.

**MAP and HOME** (Session 8, N1 of [26](26-navigable-space.md); **M** and **Home** on desktop). The **MAP** key (four-arrow art, after the energy key, before the One-Finger keys) toggles **Map mode**: while it's lit, one finger pans (sliding on after a flick), a pinch zooms (0.33× to 3×), a double-tap goes Home, and no press reaches the recogniser, so no matter is made. Turning it on blips like a toggle and closes the Deck. While it's lit, a lit **MAP** key sits at the bottom centre (tap to leave) and a faint 1 px cyan frame runs round the screen, so the mode is visible state. A **HOME** key shows at the bottom centre only while the camera is away from Home (centre, 1×); it goes back over half a second. Both hide under the open Deck. The Undo offer and the X-RAY tag move up over them. Nothing covers the world (D57). The first navigation opens the 3 × 3 field and sets Edges to Wrap ([26](26-navigable-space.md) status). Map mode survives Pause, but nothing navigates while paused.

## The corner panels

Each panel slides in from its own corner and is translucent. The world behind it keeps running and responds at once, so every control is learned by watching what it does.

| Corner | Panel | Contains |
|---|---|---|
| **Top left** | **Time** | Tempo (labelled as *speed of light*), swing, grid, Capture length and Ghost list, key and scale, Tides, Flight Plan |
| **Top right** | **Chip** | Hardware Bay for swapping sound and video chips ([15](15-hardware-bay.md)), **Mix** (levels and mutes), speaker voicing, patch per matter kind, kit, tick macros, Hack Library, the Stress button |
| **Bottom left** | **Laws** | Gravity, edges, reflections, viscosity, elasticity, time, interference |
| **Bottom right** | **Dimensions** | 23 slots and their Styles, Threshold pair, Visitor cast, save and load Cartridges, share, export |

On a phone in portrait mode, panels become bottom sheets occupying no more than the lower ~40%, so the void stays playable above them.

## The Inspector

Press and hold an object, and a **radial ring** opens around it, right where your finger is:

- Timbre family and patch
- Pitch lock (ignore height)
- Rate and rate trim (Pulsars); mute the anchor
- Tension (Strings)
- Immortal (never cools)
- Delete
- Undo the Oracle's last change, when opened on the Oracle

Everything here is optional. No object requires configuration in order to work.

## Control style

- **Physical controls.** Sliders have mass and overshoot slightly; knobs have inertia. The UI obeys the same universe.
- **Icons and motion over text.** Labels are small and appear when touched. A low-res pixel font suits the theme ([07](07-visual-language.md)).
- **Controls that sound.** Moving a control makes small chip sounds in key, like menu blips in an old game.
- **Self-demonstrating.** Changing Gravity sends one test Spark falling through the scene so you can see the new law at once.
- **Multi-touch friendly.** One finger can hold a slider while another keeps playing. Panels never capture the whole screen.

## Saving and sharing: Cartridges

Saved work is a **Cartridge**: a small file with laws, any patch edits, Ghosts and a seed. No audio, just the *recipe* for the universe. That makes it small enough to fit in a share link, unless it's large, in which case it's shared as a file.

- Each one gets a generated label art and a title.
- An open field (Session 8) is saved with the Cartridge, with where the camera was, and comes back open ([21](21-data-model.md)).
- Opening a shared link "inserts" the Cartridge and starts it playing, reflowed to fill your screen ([11](11-platform-strategy.md)). Each screen performs it a little differently.
- **Export** records audio of a performance, as a WAV file. Video and stem export are in the backlog.

## Modes of view

| View | Purpose |
|---|---|
| **Play** | Default state as described above |
| **Bare** | Everything hidden, for performance or as a screensaver |
| **X-Ray** | An overlay exposing the machine: rings, operators, Governor decisions, patch labels, Working Memory and its damage, Visitor process names, the boundary readout and the 24th pip ([18](18-lore.md)). Helps Chip Nerds and helps us debug. Toggled from the Chip panel, or with X on a keyboard. |

## Accessibility

Details on flash safety are in [07](07-visual-language.md). Interface-specific commitments:

- Everything can be played with one finger or one mouse. **One-Finger Mode** adds String and Void buttons for players who can't use two fingers ([22](22-input-and-physics-spec.md)).
- All panels are keyboard navigable with text labels available to screen readers.
- A setting to enlarge the glyphs and raise their contrast.
- A master volume with a safe limiter is always present.
