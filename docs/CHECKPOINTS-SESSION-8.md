# Checkpoint Pack 8 (Session 8: navigable space N1, the second row's empty sockets)

Run `npm run dev:lan`, then open `https://<YOUR-COMPUTER-LAN-IP>:5223/` on your phone (setup in [PHONE-TESTING.md](PHONE-TESTING.md)); on the computer, `npm run dev` and `https://localhost:5223/`. Nothing here is marked as passed. **Nobody has seen or heard any of this on a real screen:** it was checked by unit tests, offline Safe Light runs and the crawl only.

**Recording verdicts:** write **keep**, **tune: what** or **rework: what** in the Verdict column. Blank rows stay pending. Packs [6](CHECKPOINTS-SESSION-6.md) and [7](CHECKPOINTS-SESSION-7.md) are still open too; the N0 lab verdict in Pack 7 is now answered by N1 itself (the lab is superseded; you can skip it).

## N1: moving around the field ([26](../design/26-navigable-space.md), D58, D63)

**Before you navigate, nothing has changed:** the world is one screen until you first use MAP (or a desktop right-drag or the wheel on empty space). Then it opens to 3 × 3 screens with Home in the middle, and Edges switches to Wrap.

| # | What to try | What to judge | Verdict |
|---|---|---|---|
| N1-1 | **First minute, untouched.** Fresh session; play for a minute without touching MAP. | Identical to before? (The 60-second test, H3, must still pass with the camera at Home.) | |
| N1-2 | **Map mode.** Open the Macro Deck, tap **MAP**. Drag one finger (flick and let go), pinch to zoom from 0.33× to 3×, double-tap to go Home. On desktop: **M**, left-drag, wheel. | Does navigating feel good: no stickiness, floatiness or seasickness? Does the zoom settle gently on 1×? Is the faint frame enough to tell you you're in Map mode? | |
| N1-3 | **No accidents.** In Map mode, pan and pinch hard for a minute. | Nothing should ever appear. Did anything? | |
| N1-4 | **Play away from Home.** Leave Map mode somewhere in an outer screen and play normally. Then zoom to 3× and to 0.33× and make the same things. | Things appear under your finger at every zoom; **the same gesture makes the same thing at any zoom** (a Mass made at 3× looks bigger than your finger; that's intended). Right or wrong? | |
| N1-5 | **Off-screen sound and glints.** Build a groove, fly away from it. | You hear it fade but never vanish (worst about −10 dB at 1×, −14 at 3×), panned from where you're looking; small white arrowheads on the edges point at it, bigger when louder. Clear, or confusing? | |
| N1-6 | **The seam.** Keep panning one way (it wraps after three screens); throw a Mass across the edge; put a Pulsar near it. | Matter crosses without jumping; rings carry on across. | |
| N1-7 | **HOME** key (bottom centre, shows when you're away) and the **Home** key on desktop. | Half a second back to the centre at 1×. Too slow, too fast? | |
| N1-8 | **Pitch out in the field.** Play Masses and Strings high up and low down in the outer screens. | Higher screens are higher notes, kept between E1 and C8. Musical, or odd? | |
| N1-9 | **Each video chip** (Bay → video socket), pan and zoom on each: Nebula, Prism, Cathode, Glyph, Copper, Horizon, Silt. | Nebula's light stays on the world. Glyph, Prism and Silt settle on 1/3, 1/2, 1, 2, 3× with square pixels. Cathode's beam stays fine; Copper keeps 240 lines; Horizon's floor slides. **Any flashing that bothers you, even slightly, tell me.** | |
| N1-10 | **Desktop right-click.** A plain right-click does nothing; right-drag on empty space pans after it moves a little; right-drag *from an object* still makes a String. | Is the trade (no String from empty space with the mouse) acceptable? | |
| N1-11 | **Save and reload** with the field open and the camera away from Home. | It comes back open, the camera where you left it, matter in the outer screens where it was. | |
| N1-12 | Performance on your phone at 0.33× with a busy field (Nebula first). | Smooth? | |

## The Bay's second row (D61, D62)

| # | What to try | What to judge | Verdict |
|---|---|---|---|
| B2-1 | Open the Bay. Under row I is **row II**: seven sound and seven video outlines (SIN, CAN, MOT, VEL, SPO, SVE, BRA; TAL, FIL, HLL, RID, STR, PRS, MRQ). Tap one. | It reads NOT FABRICATED and won't seat. On a narrow phone each row slides sideways. Does it look right in the Bay, and does it whet the appetite? | |

## Decisions made for you this session (say if any is wrong)

All in [10](../design/10-decisions.md) D62–D64 and the [build log](../design/BUILD-LOG.md):

1. The field opens on first navigation, then stays open and is saved.
2. Opening sets Edges to Wrap (no test Spark).
3. Pitch follows height across the field, folded into E1–C8 outside Home.
4. Bang, Crunch, Visitors stay centred on Home; UI blips and global sounds aren't placed by the camera.
5. Zoom changes the view, not the instrument.
6. Off-screen fall-off is measured in the screen's long side (same in portrait and landscape).
7. A plain right-click on empty space no longer plays a Contact Tick (it did before N1; restoring it is a one-line change in `src/input/pointer.ts` that an agent was refused permission to make: say if you want it).
