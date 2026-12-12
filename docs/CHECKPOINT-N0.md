# Checkpoint N0: navigable space (lab)

**This one is yours to judge. Nothing here is marked as passed.** It's the gate for phase N0 in [26 Navigable Space](../design/26-navigable-space.md) (decision D58): *does navigating feel good, and does off-screen sound make sense?*

The lab is **throwaway**. It runs the real World, Governor, audio engine, recogniser, Nebula, Glyph and Safe Light, but the camera is bolted on from outside (all of it in `experiments/N-camera/`, nothing in `src/` changed). Judge the **feel**, not the polish. Rough edges that come from the bolting are listed at the end, so they don't colour your verdict.

**Checked here:** it builds, it loads headless with no console errors, the screen → world maths has unit tests, and screenshots at 0.33×, 1× and 3× look right for both chips. **Not checked:** how it feels, how it sounds, or how it runs on your phone. Nobody has heard it or touched it yet.

## Setup

- **Computer:** `npm run dev`, then open **`https://localhost:5223/experiments/N-camera/`**.
- **Phone:** `npm run dev:lan` (setup in [PHONE-TESTING.md](PHONE-TESTING.md)), then open **`https://<YOUR-COMPUTER-LAN-IP>:5223/experiments/N-camera/`**.
- Headphones first (the stereo position is half of the question), then the phone speaker.

The first touch starts the sound, as in the app. Two clusters of Pulsars and Masses are waiting at **opposite corners of the field** (top-left and bottom-right tiles); Home, the middle tile, starts empty.

**Controls:**

| Do | Touch | Desktop |
|---|---|---|
| Map mode on / off | **MAP** key (bottom centre) | **M** |
| Pan | Map mode: one finger drag (it slides on when you let go) | Right-drag or middle-drag on empty space (no Map mode needed) |
| Zoom (0.33× to 3×) | Map mode: pinch | Wheel on empty space (no Map mode needed) |
| Home (centre, 1×, half a second) | Map mode: double-tap, or the **HOME** key | **Home**, or the HOME key |
| Make matter | Map mode **off**: every normal gesture, anywhere in the field | Same as the app |

The panel at the top shows the camera **x, y, zoom**, what the top-left cluster sounds like from where you are (level and pan), how many **off-screen glints** are showing, and a counter for **matter made while Map mode was lit** (it should stay at 0).

**Lab options** (add to the URL): `?chip=glyph` (or use the panel), `?scene=seam` (a cluster across the wrap seam), `?scene=home` (adds a cluster at Home), `?scene=empty`, `?fall=1` (−18 dB at one screen-width beyond the view instead of two), `?ui=0` (hide the panel).

**Recording verdicts:** write **keep**, **tune: <what>** or **rework: <what>**, plus a few words, in the Verdict column. A blank row stays pending.

## What to try

1. **Listen at Home first.** Touch once to start. You're in the empty middle tile, and both clusters are off screen: you should hear them faintly, one from each side, and see **small white triangles on the screen edges** pointing at them, bigger when louder.
2. **Fly to the top-left cluster.** Tap **MAP**, drag the world down and to the right with one finger, and flick to let it slide. As the cluster comes on screen, its sound should come up to full and move towards the centre of the stereo image; its glints should disappear as it comes into view, and the other cluster's should appear.
3. **Zoom right out.** Still in Map mode, pinch in (or wheel down on desktop) until the panel says **0.33×**: the whole field on one screen, both clusters visible, the stereo image a little narrower. Then pinch out to **3×** on one cluster: Pulsar rings should spread out (space is time: the same rings, fewer per screen).
4. **Feel the 1× snap.** Zoom slowly past 1×. Near it, when you let go, the zoom should settle gently on exactly 1×.
5. **Go Home.** Double-tap in Map mode (or press HOME). It should glide back to the centre at 1× in half a second, not jump.
6. **Make matter away from Home.** Turn Map mode **off**, fly somewhere with the desktop right-drag (or turn Map on, pan, turn it off), and play normally: tap, hold for a Mass, double-tap for a Pulsar, two-finger drag for a String. Everything should appear **under your finger**, at every zoom, and the gestures should feel the same size as at 1×.
7. **Try to make matter by accident.** In Map mode, pan, pinch and double-tap hard for a minute. Nothing should appear, and the panel's **matter in Map mode** counter should stay at **0**.
8. **Cross the seam.** Keep panning one way: the field wraps (a torus), so you come back round to where you started after three screens. With `?scene=seam`, a cluster sits across the seam; Masses and Strings should cross it without jumping.
9. **Try Glyph.** Switch the chip to Glyph in the panel and repeat 2 to 4. Glyph's characters stay the same size at every zoom (it's a pixel chip); only the distances change.
10. **Leave it running** with the camera far from both clusters for a minute. Is the faint off-screen sound pleasant, confusing, or just noise you can't place?

## The questions

| # | Question | What would make it a "keep" | Verdict |
|---|---|---|---|
| N0-1 | **Does navigating feel good?** Pan, momentum, zoom, the 1× snap, Home. | You'd fly around for fun; nothing feels sticky, floaty or seasick | |
| N0-2 | **Is off-screen sound clear or confusing?** Fading with distance, panned from the camera. | You can tell roughly where an off-screen sound is, and it never feels like sound with no source | |
| N0-3 | **Are the glints clear or confusing?** Small white edge triangles, sized by loudness. | You notice them when you want to and ignore them when you don't; they point the right way | |
| N0-4 | **Is the zoom range right?** 0.33× (whole field) to 3×. | 0.33× shows enough to navigate by; 3× is close enough; neither end feels pointless | |
| N0-5 | **Map mode vs accidental matter.** One extra tap to navigate, and no matter while it's lit. | You never made matter by accident, and the extra tap doesn't annoy you | |
| N0-6 | **Is a 3 × 3 field the right size?** (Owner decision 1: 5 × 5 later if it feels cramped.) | It feels like room to spread out, not a maze and not a box | |
| N0-7 | Anything else? (Performance on your phone, the fallback "only on-screen matter sounds", rotation for N2.) | | |

If N0-2 or N0-3 comes back confusing, the fallback in 26 is that **only on-screen matter sounds**. Say so and N1 builds that instead.

## What's lab-only (don't judge these)

- **Nebula's fluid doesn't follow the camera.** Dye stays where it was on the glass when you pan, and smears off slowly. In N1 the fluid covers the view plus a margin and moves with it.
- **Glyph doesn't zoom its characters** (they stay 1/23 of the short side); only positions and distances zoom, and its beat-timed effects don't zoom at all. In N1, pixel chips snap to whole-number scales.
- **Wavefront rings don't wrap.** A ring near the seam is drawn on one side only, though the physics wraps it.
- **Held sounds** (Masses' drones) follow the camera as it moves; **struck sounds** take the camera's position at the moment they're struck. The distance gain scales each strike's strength, which is close to, but not exactly, a level in dB.
- **The glints are drawn into the chip's picture, before Safe Light,** so Safe Light judges the final image (`experiments/N-camera/glint-layer.ts`; in N1 the host does the same). They're small, steady and slew-limited (they grow over about a tenth of a second and shrink over half a second), so they can't flash anyway. Without WebGL2 the lab shows no glints.
- **Desktop right-drag pans on empty space**, so right-drag can't make a String there in the lab (it still can when it starts on an object, and two-finger drag on touch still makes one).
- **With Wrap on a 3 × 3 field, nothing is ever more than about one and a half screen-widths away,** so nothing is ever silent at the default fall-off (−18 dB at two widths). Try `?fall=1` to hear it go quiet.
- The panel, the HOME key and the glint shape are lab furniture, not designs.
