# 17: Video Chips

Seven fictional graphics chips for the [Hardware Bay](15-hardware-bay.md), each rendering the same world a completely different way. Numbers are starting values, to be tuned by eye.

![The same scene on seven video chips](images/07-video-chips.svg)

**All of them fill the screen on any device.** Resolution is defined along the screen's short side, and the long side simply extends as far as it needs ([11](11-platform-strategy.md)).

## Comparison

| Chip | Method | The 23 | Resolution (short side) | Colour | Character | Relative GPU* |
|---|---|---|---|---|---|---|
| **Nebula** | Fluid simulation | Fluid injectors | Adaptive, up to native | Full colour, additive | Luminous, liquid | High |
| **Prism** | Tiles and sprites | Sprites per scanline | About 224 pixels | 64 colours from a 9-bit range | Arcade, punchy | Low |
| **Cathode** | Vector beam | Screen-lengths of beam per frame | Native, lines only | 1 or 2 phosphor colours | Glowing, ghostly | Low to medium |
| **Glyph** | Character cells | Cells across short side | 23 cells | 2 colours per cell | Textual, cryptic | Very low |
| **Copper** | Per-line programs | Register writes per line | About 240 lines | Large, per line | Rainbow, hypnotic | Low |
| **Horizon** | Low-poly 3D | Polygons per object | About 240 pixels | Flat shading and fog | Wobbly, early-3D | Medium |
| **Silt** | Slow LCD | Rows refreshed per tick | About 144 pixels | 4 shades | Smeary, gentle | Very low |

*\*These are expectations, not measurements.*

## How each chip shows the sound

Every chip gets the same report from the sound chip. Each one has to answer the same question: how do you show this?

| | **Pitch** | **Loudness** | **Harshness** | **Kick** | **Over budget** |
|---|---|---|---|---|---|
| **Nebula** | Ripple wavelength | Glow | Chromatic fringe | Shoves the fluid | Injectors merge, colour goes muddy |
| **Prism** | Sprite wobble rate | Palette brightness | Palette cycling speed | Per-line scroll shock | Sprites flicker and vanish |
| **Cathode** | Wave drawn on the line | Beam intensity | Jagged line | Whole picture jumps | Refresh falls, image dims and flickers |
| **Glyph** | Which character is shown | Colour intensity | Characters get denser | Whole rows shift | Colours clash between neighbouring objects |
| **Copper** | Bar spacing | Bar brightness | Bar noise | Bars jump | Lines fall back to the previous colour |
| **Horizon** | Ripple height across the floor | Glow and fog | Polygon jitter | Floor heaves | Objects lose polygons |
| **Silt** | Dither pattern | Darkness | Dither roughness | Smear jolt | Refresh falls behind and motion tears |

---

## Nebula: fluid

*The default, and the closest to the project's original inspiration. Liquid light from a processor that shouldn't exist.*

**Its 23:** fluid injectors: points where matter pours light into the fluid. Each object that's visibly active holds one. Beyond 23, objects share injectors and their light merges.

| Parameter | Range |
|---|---|
| Fluid resolution | Adaptive, based on what the device can sustain |
| Viscosity and dissipation | Taken from the Laws |
| Curl | How much it swirls |
| Bloom and phosphor trails | Tied to audio decay |
| Colour | Full, or dropped by Crunch to 9-bit style |

**Corruption:** velocity data leaks into colour and vice versa, so light flows in impossible ways.

**Best for:** House, Trance, UK Garage, Dub, Dubstep, Ambient.

**Risk:** the most demanding chip, and the one most likely to heat a phone. This is experiment E's subject.

---

## Prism: tiles and sprites

*The classic 16-bit picture processor. Everything is made from small stamped pieces.*

**Its 23:** sprites per scanline. Put too many objects on one horizontal line and some disappear or flicker, exactly as they did on old consoles. Stack things side by side and you can watch it happen.

| Parameter | Range |
|---|---|
| Layers | 2 scrolling tile layers plus sprites |
| Palettes | 4 palettes of 16 colours, from a 9-bit range |
| Per-line scroll | Each line can scroll separately, for wobble and parallax |
| Shadow and highlight | Darkens and brightens using sprites |
| Sprite size | Stepped sizes, so Masses snap between them as they grow |

**Signature tricks:** palette cycling makes Streams flow without moving a pixel. Bass drives a per-line wobble. The Fake Crash's garbage tiles are completely native here.

**Corruption:** wrong tiles and swapped palettes. The classic cartridge-tilt look.

**Best for:** 16-Bit FM, Thrash, Jungle.

---

## Cathode: vector beam

*Inspired by vector arcade machines and oscilloscopes. A single electron beam traces lines on phosphor, with nothing filled in.*

**Its 23:** screen-lengths of beam per frame. Long, complicated scenes take longer to draw, so the picture dims and flickers. Scarcity becomes visible as the light itself weakening.

| Parameter | Range |
|---|---|
| Beam travel | 23 screen-lengths per frame |
| Phosphor colour | Green, amber, white or two-colour overlay |
| Phosphor decay | Tied to audio decay |
| Beam speed | Faster lines are dimmer |
| Scope mode | Left and right audio steer the beam directly |

**Signature tricks:**

- **Scope mode.** The beam is driven by the stereo signal, so **the sound literally draws itself**, in an image made entirely of audio. It's the purest form of "one world, two senses" in the whole design.
- **Matter drawn as its own waveform.** A String's line is its actual wave.

**Corruption:** the beam's coordinates are damaged, so it shoots off across the screen, drawing long stray lines.

**Best for:** Techno, Acid, Electro, Minimalism.

**Risk:** a flickering beam needs special care under Safe Light. Sparse line drawings also need thought to be readable on small screens.

---

## Glyph: character cells

*Inspired by teletext and early home-computer text modes. There are no pixels, only a grid of symbols.*

**Its 23:** cells across the short side, so a portrait phone gets 23 columns and many more rows. Each cell holds one symbol, with **just two colours**. When two objects overlap in the same cell, they have to share colours. Old-computer users called this attribute clash, and here it's a law.

| Parameter | Range |
|---|---|
| Grid | 23 cells across the short side |
| Character ROM | 256 symbols, stored in Working Memory |
| Colour | 2 per cell, from a palette of 8 to 16 |
| Blink | A slow, Safe Light-compliant attribute blink |
| Cell update | Each cell updates at tick rate |

**Signature tricks:**

- Masses are made from symbols that get denser toward the centre. Streams are lines of punctuation.
- **Words appear,** especially under Corruption, and they might be messages. Fnord belongs here.
- The whole picture is a small amount of data, so this chip costs almost nothing to run.

**Corruption:** the character ROM itself decays. Everything starts turning into the wrong symbols.

**Best for:** Footwork, Glitch / IDM.

---

## Copper: per-line programs

*Inspired by the demoscene's raster-bar tricks. There's no picture stored at all. A tiny program changes the colour registers as the beam crosses each line.*

**Its 23:** register writes per scanline. Each line can have only 23 changes, so anything crossing it has to fit. The **Copper program** (bar registers, profile, sine, per-kind table, line waits, colour masks, wire mask) is a table in Working Memory ([13](13-corruption.md)) that heals like any other; each frame the renderer expands it, in its own memory, into the per-line list of writes, the **Copper List**. The list can't live in Working Memory: Mnemosyne and Dust read video memory, so the picture would feed back into sound (rule 5; Session 5). It has its own simple format, and isn't a Tick Program.

| Parameter | Range |
|---|---|
| Lines | About 240 along the short side |
| Writes per line | 23 |
| Raster bars | Count, speed and gradient |
| Line offset | Sideways shift per line, for wobble |
| Plasma | Sine-based colour fields |

**Signature tricks:** rainbow bars and plasma that follow the beat; Masses appear as bulges in the bars, Pulses as ripples through them.

**Corruption:** the picture *is* a list of instructions, so damage makes it run differently. Bars roll, split and tear into new patterns.

**Best for:** Tracker, Gabber.

**Risks:** the most abstract chip, so finding things to touch could be hard, and it may need faint touch guides. It's also the likeliest to strobe, so Safe Light needs testing here first.

---

## Horizon: low-poly 3D

*Inspired by early 3D arcade boards and consoles: wobbly textures, flat polygons and dense fog hiding the fact that nothing could be drawn far away.*

**Its 23:** polygons per object. Big, complicated objects are stuck with the same count, so they look crude. They lose polygons as Pressure rises.

| Parameter | Range |
|---|---|
| Camera tilt | Fixed by default, so touch stays predictable |
| Vertex snap | Positions jump to a coarse grid, making things wobble |
| Texture warp | No perspective correction, on purpose |
| Fog | Depth, hides distant things |
| Floor | A grid plane where Pulses ripple like water |

**Signature tricks:** the void tilts into a landscape: Pulses are ripples rolling toward a horizon, and Masses are faceted planets floating over them. Mid-air collisions throw shards.

**Corruption:** vertices fly off to wild coordinates, producing the classic exploding-polygon glitch.

**Best for:** Synthwave, Krautrock, Trap.

**Risks:**

- **Height is pitch** becomes "further away is higher". This breaks the most intuitive mapping, so it needs testing.
- **Touch** has to land on a tilted plane.
- **Motion sickness:** keep the camera gentle, respect reduced-motion settings.

---

## Silt: slow LCD

*The handheld's screen. Four shades of olive, a slow crystal and a refresh you can see.*

**Its 23:** rows refreshed per tick. The screen is redrawn in a slow rolling band, so fast movement tears and smears. Whole-screen flashes get spread out into a rolling band.

| Parameter | Range |
|---|---|
| Resolution | About 144 pixels on the short side |
| Shades | 4, with dithering for in-between tones |
| Ghosting | How long old pixels linger, tied to audio decay |
| Refresh | 23 rows per tick, rolling |
| Tint | Olive, grey, or a sickly backlight blue |

**Signature tricks:** motion leaves long ghost trails, and rapid action turns into a soft smear of echoes.

**Corruption:** dead rows, stuck pixels, and bands of inverted shades.

**Best for:** Chiptune, Punk, Boom Bap.

**A hidden strength:** Silt softens flashes by design and should use very little power, and its high-contrast look may hold up well in sunlight. **It's the natural low-stimulation and battery-saver option,** and it's offered as one in the Operator's Guide (D56). Safe Light still applies, since a full redraw could still roll across the screen about 10 times a second.

---

## Building the chips

Each is a separate WebGL2 pipeline. They all take the same inputs ([21](21-data-model.md)), draw the same objects at the same positions, and return one image to Safe Light. **Low-resolution chips render to a small buffer, then scale up without smoothing.**

| Chip | Core method | Decorative particles |
|---|---|---|
| **Nebula** | Stable-fluids solver in fragment shaders: advect, diffuse, project. Dye and velocity textures. Injectors add both. Bloom and phosphor trail passes. | Yes, on the GPU |
| **Prism** | Build a tile layer and sprite list from the world each frame. A shader draws them from a tile atlas in Working Memory, line by line, with the sprite limit and per-line scroll. | Sprites, within the limit |
| **Cathode** | Turn the world into a line list. Draw additive lines as thin quads, over a fading phosphor buffer. Scope mode draws a line strip from recent audio samples. | Short strokes, costing beam |
| **Glyph** | Rasterize the world to a cell grid of symbols and colours, then draw from a font texture stored in Working Memory. Fallback renderer in Canvas 2D. | Punctuation |
| **Copper** | A shader reads a per-line table (colour, offset, up to 23 spans) built from the Copper List. | None |
| **Horizon** | A small 3D pass with a fixed tilt. Vertex positions snap to a coarse grid, and it uses no perspective correction. Fog from depth. | Shards |
| **Silt** | Render to a small buffer in 4 shades with ordered dither. Each tick, copy only the next 23 rows to the display buffer, blended with the old for ghosting. | Small dither specks |

### Annihilation (D59, [22](22-input-and-physics-spec.md) §Collisions)

A Mass–Mass annihilation reaches the renderer as the World's collision event with `b = 1`, fired when its contact sample becomes audible: the same event whose sound is the full-impulse hit and the noise crack. On top of its biggest collision burst, every chip draws **a shock ring** from the impact, in its own idiom and recognisable by shape:

| Chip | Shock ring |
|---|---|
| **Nebula** | A radial shove of the fluid and a glowing double-lined ring with a fringe |
| **Prism** | A ring of star sprites round a thin ring-layer line (the sprites claim line slots like any sprite) |
| **Cathode** | A bright beam circle crowned with 12 radial ticks, a fainter echo inside |
| **Glyph** | A ring of `*` characters (no other ring uses them) with a dotted wake; the Canvas 2D fallback shares the rasteriser |
| **Copper** | A band disturbance: the ring traced line by line, the lines at its top and bottom torn sideways across a wider band |
| **Horizon** | A floor shockwave with a trough behind it, and 12 shards thrown in an even ring |
| **Silt** | A rough, thick dithered ring with a dotted smear inside it |

Shared timing in `src/chips/video/shock.ts`: 0.42 s to 0.17 su (reduced motion 0.6 s to 0.08 su); the level climbs over 60 ms, then fades squared. An outline, never a fill, so Safe Light sees no full-screen flash. The PEAT kit's `annihilate` scene and the Safe Light excursion tests run one every half beat.

### The camera on pixel chips (N1, [26](26-navigable-space.md))

Glyph, Prism and Silt declare `zoomSteps` 1/3, 1/2, 1, 2, 3 and no rotation. Their logical pixel is 1, 2 or 3 times its Home size: zoomed in (2×, 3×) the pixels grow; zoomed out (1/2, 1/3) they keep their Home size and objects get smaller in pixels instead. Mid-pinch the pixel size is the nearest step's and positions stay continuous. Every buffer sits on a lattice fixed to the world, drawn at a sub-pixel offset, so a pan moves the picture smoothly and dither and tiles scroll with the world. Shared code: `src/chips/video/pixel-camera.ts`.

| Chip | Logical pixel | Follows the world | Stays on the screen |
|---|---|---|---|
| **Glyph** | The character cell (23 across the short side at 1× and below, 11½ at 2×, 7⅔ at 3×) | Phosphor trails, punctuation particles, the panic sweep, shock rings | Row shifts (kick, bass), the clipping split, scanlines |
| **Prism** | The picture pixel (224 lines at 1× and below, 112 at 2×, about 75 at 3×). The 23-sprites-a-line limit is per picture line, so zoomed out a crowd shares fewer lines and more sprites take turns | Ring-layer trails, field tiles (shifted a tile at a time), the ring layer's dither, particles, the panic sweep, shock rings | Per-line scroll (kick, bass), tearing, scanlines, the aperture grille |
| **Silt** | The LCD dot (144 at 1× and below, 72 at 2×, 48 at 3×) | The dither, the controller's latch and the crystal (the LCD's hardware scroll: a pan doesn't smear the glass; newly uncovered dots arrive through the 23-rows-a-tick refresh), specks, the panic sweep, shock rings | Row drivers, the refresh scan, stuck pixels, the pixel grid |

The Bang's shockwave centres on the world's centre (Home), seen through the camera, at its world size, as on every chip (below). Boot screens are drawn in the Home layout. At Home every chip runs its original layout code, so the picture is unchanged.

### The camera in the host, and on Nebula (N1, [26](26-navigable-space.md))

**The render host** reads the camera every frame. While the field is open it moves the world into the view before any chip sees it: the snapshot (interpolated in world su first, the short way round the seam), the fired events, and the fingers (screen su ÷ zoom). The screen info then says how much world is visible, so a chip that ignores the camera still draws the view. While the field is closed nothing is touched. The host also draws the **off-screen glints** into every chip's picture, before Safe Light: a white arrowhead with a dark outline on the screen edge, pointing at each audible object outside the view, sized by its loudness (5 to 16 CSS px), growing over about 0.1 s and shrinking over 0.5 s (slower with Reduced motion; opaque with a thicker outline in High contrast). Wavefronts aren't places, so Pulses don't glint.

**Nebula's fluid** covers the view plus a margin of a tenth of the view on each side, on the same grid as before, so its cost doesn't grow. Each frame the velocity, the dye and the phosphor trails are resampled from where that point of the world was last frame: light stays on the world when the camera pans, and dye that leaves the margin fades out. Zooming resamples the same way: zooming in magnifies the dye; zooming out shrinks it to the middle with fresh dark round it. Particles, lingering glows, the kick's origin, the panic sweep and the shock rings stay where they happened in the world. The Bang and the Crunch centre on the world's centre (Home), where the World puts them. Beat Rings and Pulses near the seam also show across it, each copy only where it's the nearest one, so rings never cross.

**For chips** (`src/chips/video/view-anchor.ts`): `ViewAnchor` keeps a remembered position in world su (`toWorld*` when it's captured, `toView*` when it's drawn); `seamImages` lists the copies of a ring that reach the view; `seamCell` is the clip for each copy; `homeInView` is where the world's centre is in the view. `ShockRings.update` takes the frame's screen info as an optional fourth argument and then keeps its rings in the world itself.

**Every chip, the seam and the Bang.** Beat Rings and Pulses (not echoes, whose origin is a mirror image outside the world) near the field's seam are drawn again across it, each copy clipped to the cell where it's the nearest one, so copies never cross. A copy costs like any ring: Cathode's beam strikes it from its 23 screen-lengths, Copper's spans count against a line's 23 writes, Prism's are ring-layer pixels and take no sprite slot. Horizon draws Beat Ring copies in the floor shader (each clipped to its cell) and copies a Pulse's floor ripple (unclipped); its crest keeps its 23 facets, each standing at the one copy nearest the screen. The Bang's ring (and its burst) centres on the world's centre (Home), where the World throws matter from and the Crunch pulls it to, seen through the camera at its world size: when Home is off screen, the part that reaches the view comes in from its direction. Screen-wide flashes that aren't a place (Glyph's paper flood, Prism's field flood, Silt's bloom, Copper's line flash, Horizon's and Nebula's bloom and split) stay screen-wide. Cathode, Copper and Horizon share `src/chips/video/chip-camera.ts` (the camera's step, anchored and screen frames).

### Rules for all video chips

- **The same position must always mean the same place.** A touch lands where the world says it did, which is why Horizon needs an inverse mapping from touch to floor, and Copper and Horizon show faint touch guides.
- **Every matter kind has to be recognisable** on each chip by shape or motion, not just colour ([07](07-visual-language.md)).
- **Interface panels stay readable** on all chips. They aren't drawn by the video chip, and Corruption can only change their styling.

## Adding another chip

The same tests apply as for [sound chips](16-sound-chips.md):

1. **What are its 23?** The answer has to create a limit you can watch it run into.
2. **How does it show sound?** It has to fill in all five columns of the table above.
3. **Is it more than a filter?** If it's just a colour treatment on another chip, make it a palette instead.

There's also one chip that isn't in this catalogue. It has no budget or resolution, and it only shows its own previous frame.
