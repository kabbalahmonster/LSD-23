# 26: Navigable Space (proposal)

**Status: approved for v1.1 (owner, 2026-12-10; D58). N1 (pan and zoom) built in Session 8 on `build/s8`, 2026-12-12; owner checkpoint pending** (the owner asked for N1 to proceed as if N0 were approved; the N0 verdicts are still pending). N2 and N3 not started. Written 2026-12-10 at the owner's request. Numbers are starting points; the checkpoints decide the feel. What was built, and the decisions made where this page was silent, are under "N1 as built" at the end.

## The idea

Today the screen *is* the world: the short side is 1 su, the edges are the world's edges, and a stereo position is a screen position. The proposal splits the two. The **world** becomes a bounded field several screens wide. The screen becomes a **camera** onto it, which the player can pan, zoom and rotate. You could build a beat in one corner, drift across to a second cluster, zoom out until whole systems of Pulsars look like a map of stars, and fly back in.

## Is it too crazy?

No, as long as five things hold. It's a big change, but the architecture already helps: physics, Ghosts, Cartridges and wavefronts are all in su, not pixels, and the musical clock never looks at the screen.

| Must hold | How |
|---|---|
| **Rule 6, space is time** | Wavefronts stay at 0.5 su per bar in *world* units. Zoom doesn't change timing; it changes how many bars you can see at once. Zoomed right out, a Pulsar's rings are a ruler of bars. |
| **Rule 2, the finger is never late** | The camera is a main-thread transform; screen → world conversion happens before the Intent leaves the recogniser. Gesture thresholds stay in px, so touch feels the same at every zoom. |
| **Rule 1, everything audible is visible** | Sound from off-screen matter fades with distance from the camera, and anything still audible off-screen shows as a glint on the screen edge in its direction. A minimap (optional) shows the whole field. |
| **Rule 5, the Audible World doesn't depend on the GPU** | The camera lives on the main thread and in the snapshot, and is read by the renderer and the audio pan. Physics never reads it, except for the edge law (below), which uses the world bounds, not the view. |
| **Rule 11/12, touch first and good by default** | The camera starts locked at **Home** (one screen, exactly as today). Navigation is opt-in. A newcomer never meets it in the first minute. Every camera move has a touch path. |

## Proposed design

### The world

- **Size:** a bounded field of **3 × 3 home screens** (tunable, Style data). The home screen is the centre tile, so every existing Cartridge loads unchanged and sits in the middle.
- **Edges:** the Edges law (Reflect, Wrap, Absorb) applies at the *field's* bounds. Wrap makes a torus, which suits navigation well.
- **Population limits, units and the rule of 23 are unchanged.** A bigger field doesn't mean more matter; it means room to spread it out. This keeps CPU, audio and the musical density gate exactly as budgeted.
- **Reflow** ([22](22-input-and-physics-spec.md) §Screen changes) gets simpler: a screen-shape change moves the camera, not the matter.

### The camera

| Control | Range | Notes |
|---|---|---|
| **Pan** | Anywhere in the field | Momentum on release, then eases to a stop |
| **Zoom** | 0.33× (whole field) to 3× | Snaps gently to 1× near it. Pixel chips (Glyph, Prism, Silt) snap to whole-number scales so pixels stay square. |
| **Rotate** | Free, snaps to 0° within 5° | Phase 2. Gravity stays in world space, so "Down" visibly turns with the world. Tilt gravity stays tied to the real floor. |
| **Home** | One tap | Back to centre, 1×, 0° over half a second |
| **Follow** | Optional | Lock the camera to a Mass or the Swarm and ride along |

### Gestures (the hard part)

Every multi-finger gesture is already taken: two fingers make a String, a pinch makes a Void, three fingers is the Big Crunch. Navigation must not steal them. Three options:

| Option | How it works | Trade-off |
|---|---|---|
| **A. Map mode (recommended)** | A **MAP** key in the Action Row (and **M**). While it's lit, one finger pans, a pinch zooms, a two-finger twist rotates, a double-tap goes Home. Matter can't be made until you leave Map mode. | Clear and safe. One extra tap. |
| B. Edge drag | Drag from a screen edge to pan; pinch on empty space with a long press first to zoom | No mode, but slower and easy to trigger by mistake |
| C. Four fingers | Four-finger drag pans, four-finger pinch zooms | Hidden, and phones often claim four-finger gestures |

**Desktop:** right-drag or middle-drag on empty space pans; the wheel on empty space zooms (the wheel on an object keeps its current meaning); **,** and **.** rotate; **M** toggles Map mode; **Home** goes home. Desktop is faster, never more capable (D33): every one of these has a touch path through Map mode.

### Sound

- **The listener is the camera.** Pan comes from a sound's position relative to the camera, after rotation, not from its screen x. At zoom 1× and at Home, it's identical to today.
- **Distance:** full level inside the view, fading to −18 dB at two home-screen long sides beyond it (as built; orientation-free), then silent (but still simulated; Pulsars still fire, units are still claimed). Tunable.
- **Zooming out** narrows the stereo image slightly, so a whole-field view sounds like a whole field rather than everything hard left and right.
- The Governor, Leash, Keeper and density gate don't change. Only pan and a distance gain are added, after the Governor, in the socket request.

### Picture

- Every video chip gets a **camera transform** in its frame (centre, zoom, rotation) and draws the visible part of the field.
- **Chips declare what they support:** zoom range, whether zoom snaps, and whether they can rotate. Raster chips (Copper's per-line program, Silt's LCD) may refuse rotation and draw an unrotated view with a rotated overlay of Beat Rings instead, or rotate their output as a whole. That's each chip's character, and it's data.
- **Nebula's fluid** covers the view plus a margin, not the whole field, so its cost doesn't grow. Dye that leaves the margin fades.
- **Off-screen glints:** a small, colour-independent mark on the screen edge for each audible off-screen object, sized by loudness. Drawn by the host, so every chip gets it.
- **Safe Light** still runs last on the final image. A fast pan or zoom moves a lot of light at once, so the camera eases its motion and Safe Light judges the result as usual.

### Data

- The camera is **not** saved in Working Memory and can't be corrupted (rule 9: Corruption only reaches Working Memory; the camera is safety-adjacent because it decides what's visible).
- **Cartridges** gain an optional `camera` (centre, zoom, rotation) and a `fieldSize`. Old Cartridges load at Home in a 3 × 3 field. Version bump, with validation ([21](21-data-model.md)).
- **Ghosts** already record in su, so they replay correctly anywhere in the field.

## Phases

| Phase | Scope | Gate |
|---|---|---|
| **N0: Lab** | `experiments/N-camera/`: pan and zoom over the real World with Nebula and Glyph, Map mode, off-screen glints, camera-relative pan. Throwaway. | Owner checkpoint: does navigating feel good, and does off-screen sound make sense? |
| **N1: Pan and zoom** | Field, camera, Map mode, Home, audio listener, all 7 video chips with zoom (pixel chips snapping), Cartridge v-next | Crawl clean; Safe Light tests at 0 from frame 0 with camera motion; 60-second test still passes with the camera locked at Home |
| **N2: Rotate and Follow** | Rotation per chip capability, Follow | Owner checkpoint on rotation feel |
| **N3: Minimap** | Optional overlay of the whole field | Owner's call |

**Rough size:** N0 about one session; N1 one to two sessions with parallel agents (input, world bounds, audio pan, seven chips, UI, tests); N2 and N3 half a session each.

## Risks

1. **Gesture conflicts.** Mitigated by Map mode. The lab must prove nobody makes matter by accident while navigating.
2. **Rule 1 drift.** Sound you can't see is the biggest conceptual risk. Glints plus distance fade are the proposal; if the checkpoint finds it confusing, the fallback is that only on-screen matter sounds.
3. **Seven video chips.** Each needs a camera path. Copper and Silt are the awkward ones (raster and LCD). Budget for one chip specialist per two chips.
4. **Phone performance.** Zoomed out shows more matter at once; population limits keep the count fixed, but draw area grows for some chips. Adaptive quality covers it; the lab measures it.
5. **"Space is time" reads differently zoomed out.** Rings get dense. Possibly a feature: rings could thin out to whole bars when zoomed out (visual only).

## Owner decisions (2026-12-10)

1. **Field:** 3 × 3 home screens, **Wrap** as the default edge. Size is data; 5 × 5 later if it feels cramped.
2. **Gestures:** Option A, the **MAP** key (and **M**). Desktop right-drag and wheel pan and zoom without it.
3. **Off-screen sound:** keeps sounding, fading with distance, with edge glints. Fallback (only on-screen matter sounds) if the N0 checkpoint finds it confusing.
4. **Rotation:** later, in N2.
5. **Timing:** v1.1. The **N0 lab** is built in parallel with release prep, after the current Session 6 merge.

## N1 as built (Session 8, 2026-12-12)

Details in [BUILD-LOG](BUILD-LOG.md) (Session 8 entries), [20](20-system-spec.md), [21](21-data-model.md), [22](22-input-and-physics-spec.md) and [17](17-video-chips.md); the player's view in the [Operator's Guide](../docs/OPERATORS-GUIDE.md). Decisions where this page was silent, small and reversible, flagged to the owner:

| Decision | Why |
|---|---|
| **The field opens on the first navigation** (Map mode, a desktop pan or a wheel zoom on empty space, or loading a Cartridge saved open). Until then it's closed: one tile, camera fixed at Home, exactly the old world. Once open it stays open for the session and is saved (Cartridge format 3; a closed field is still written as format 2). | Rule 12 and the N1 gate: a newcomer's first throw mustn't fly off into a field they can't see |
| **Opening sets Edges to Wrap** (owner decision 1), as a normal Law change the Laws panel shows and the player can undo, **without** the Gravity test Spark | Opening is a camera act; a Spark at Home while the player looks elsewhere is noise |
| **Pitch stays with world height** (higher tiles are higher; with Wrap the top seam drops to the bottom). **Outside the home tile's height**, notes below E1 (41.2 Hz) or above C8 (4186 Hz) fold by whole scale periods into that band. Inside the home tile pitch is exactly as before. | Unfolded, a 3 × 3 field reaches the 27.5 Hz and 12 kHz clamps |
| **Bodiless voices are unplaced:** UI blips, the Wake Chord and the Bang's hits keep the Governor's pan and level wherever the camera is | They belong to the screen, not a place; the lab's "at Home" faded a UI blip |
| **The Bang, the Big Crunch, Visitors, Panic's sweep centre, the test Spark and the Dimension's anchor stay at Home** (the world's centre). The pixel chips first drew the Bang centred on the screen; the lead chose Home for every chip (being finished in Session 8). | They're whole-world events, and the World puts them there <!-- verify: s8-finish --> |
| **Off-screen glints**: a white arrowhead with a dark outline, 14 CSS px in from the edge, 5–16 CSS px by loudness, slewed (0.12 s up, 0.5 s down; 0.35 / 0.9 s with Reduced motion), only while the field is open, drawn before Safe Light. High contrast: opaque, thicker outline, at least 7 px. Pulses don't glint; a String glints from its middle. | Rule 1, without anything that can flash |
| **Desktop right-drag on empty space pans**, so it no longer makes a String there; from an object it still does, and W and two fingers still do anywhere | Owner decision 2 (right-drag pans without Map mode) |
| **Map mode swallows the matter keys** (A S D F G W E); strikes, Hold, Dice and the rest still work. Map mode survives Pause; nothing navigates while paused. | "Matter can't be made until you leave Map mode" |
| **Rings** reach and fade by the farthest corner of the home-sized tile they're in, so a ring lasts the same in every tile | Keeps rule 6 and ring cost as at Home |
| **Nebula's fluid** covers the view plus 0.1 of the view each side on the same grid, resampled each frame by pan and zoom; dye fades across the margin | Flat GPU cost at every zoom |
| **Cathode's** 23 screen-lengths are the view's long side; its afterglow moves with the world. **Copper** keeps 240 lines on the screen at every zoom. **Horizon's** horizon stays put while its floor grid scrolls and scales. **Prism's** sprite limit stays per picture line, so zoomed out a crowd takes turns sooner. **Silt** scrolls its crystal like a hardware scroll register, and new dots arrive through its 23-row refresh. | Each chip's character ([17](17-video-chips.md)) |
| **Distance fall-off is measured in home-screen long sides** (max of width and height), not widths (lead, Session 8) | Orientation-free: a portrait phone hears its field as a landscape screen does. In a 3 × 3 field nothing is ever silent: worst case about −10.3 dB at 1× and −13.8 dB at 3× on 16:9, −9.9 and −13.2 dB on 390 × 844 portrait, −17.0 dB at 3× on a square screen |
| **Zoom changes the view, not the instrument** (lead, Session 8). Only positions go through the camera: radii and throw and fling velocities are not divided by the zoom, so the same gesture makes the same-sized, same-speed matter in world su, with the same pitch, at 1/3× and 3×. On screen a Mass made at 3× looks three times the finger's circle; accepted. | The musical result of a gesture never depends on where the view is |
| **A desktop right or middle drag pans only once it has moved 12 px** (the recogniser's movement threshold), and only then opens the field. A plain right-click on empty space opens nothing (lead, Session 8). The wheel on empty space still zooms and opens the field. | A stray right-click mustn't change a Law (Edges → Wrap) |

**Note on the fall-off:** the first N1 build measured it in home-screen widths, so on a portrait phone the far corners of the field went silent at 1× (and about a quarter of it at 3×). Fixed in Session 8 by measuring in the long side (row above).

**For N2:** a **one-finger zoom** in Map mode (for example double-tap and drag up or down), so One-Finger Mode players can zoom as well as pan. Today zoom needs a pinch or a mouse wheel; HOME always returns to 1×.

