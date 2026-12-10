# Accessibility audit (Session 6, release readiness)

Every accessibility commitment in the design pack, checked against the code. Sources: [06 Interface](../design/06-interface.md) "Accessibility", [07 Visual language](../design/07-visual-language.md) "Never colour alone" and "Safe Light", [22](../design/22-input-and-physics-spec.md) One-Finger Mode, [24](../design/24-test-plan.md) "Reduced motion", and rules 2, 11 and 12 of the [Agent Guide](../design/AGENT-GUIDE.md). Also checked: the usual web baseline (names, focus, contrast, targets, Escape order).

**Method:** reading the code; unit tests; and a browser spec, `tests/e2e/a11y-interface.spec.ts`, run against the built app in headless Chromium (phone profile = Pixel 7, CDP touch). No axe-core run: it isn't a dependency and its licence (MPL-2.0) would need the owner's approval. The spec does the checks axe would do for names and target sizes.

**Status key:** PASS, FIXED (a gap fixed in this session), GAP (open), OWNER (needs the owner's call or a device), DESIGN (by design, outside the commitment).

## Summary

| # | Commitment | Status |
|---|---|---|
| 1 | Everything playable with one finger or one mouse; One-Finger Mode | PASS |
| 2 | Panels keyboard navigable | PASS (one fix: Escape order) |
| 3 | Text labels for screen readers | PASS (automated); OWNER (real screen reader) |
| 4 | Setting to enlarge glyphs and raise contrast | PASS |
| 5 | Master volume with a safe limiter, always present | PASS |
| 6 | Never colour alone: each matter kind has its own shape and motion | PASS (design and video crawl) |
| 7 | Safe Light on by default, WCAG 2.3.1, informed off switch | PASS (automated); OWNER (PEAT, open issue 1) |
| 8 | Reduced motion follows the OS | PASS |
| 9 | Touch targets big enough for a finger | PASS (156 controls, all ≥ 44 px on a phone) |
| 10 | Contrast of text | GAP (default `--faint` text is 2.6:1); OWNER |
| 11 | Focus visible and focus order | PASS |
| 12 | Escape closes the topmost layer | FIXED (datasheet) |
| 13 | A swipe never fires a press-and-hold key | FIXED (Stress, Big Crunch) |
| 14 | Layout fits narrow phones (320 px) | FIXED (Bay row, toggle notes) |
| 15 | No text or tutorial before the first touch | PASS |
| 16 | Playing the world without a pointer | DESIGN |

## Details

### 1. One finger, one mouse, One-Finger Mode — PASS
- Every gesture has a one-pointer form; two-finger results (String, pinch) are reachable through One-Finger Mode's String and Void keys in the Action Row (`src/ui/MacroDeck.svelte`, `ui.settings.oneFinger`), then one or two taps (`src/input/recognizer.ts`, `arm`).
- Tests: `src/input/recognizer.test.ts` "One-Finger Mode" (String from two taps, Void from a hold). Setting persists: `src/ui/ui.test.ts`.
- Gamepad sticks act as two fingers through the same recogniser (`src/input/gamepad.ts`): faster, never more capable.

### 2. Panels keyboard navigable — PASS
- Corner glyphs are real buttons in a `nav` labelled "Panels", with `aria-expanded` (`src/ui/CornerGlyphs.svelte`).
- Each panel is `role="dialog"` (non-modal, the world keeps running), takes focus on its shell when it opens and hands focus back to its opener on close (`src/ui/Panel.svelte`). Closed panels and the closed Deck are `inert`, so Tab never lands in something hidden.
- Sliders are `role="slider"` with arrow keys and value text (`PhysSlider.svelte`, `SplitControl.svelte`); toggles are `role="switch"`; momentary keys answer Enter and Space with press and release (`PadButton.svelte`, `ActionKey.svelte`).
- The Operator Strip has focusable keyboard equivalents for the Deck and the per-kind mutes, visible on focus (`OperatorStrip.svelte`).
- Desktop keys (`src/input/keys.ts` `KEY_MAP`): Backquote opens the Deck, X X-Ray, B Bare, etc.
- Escape order: see 12.

### 3. Screen-reader labels — PASS (automated), OWNER (real reader)
- Every pixel-font string is drawn to a canvas with a hidden real-text copy beside it, unless the parent already has a name (`src/ui/font/PixelText.svelte`, `decorative`).
- Browser check (`a11y-interface.spec.ts`, "every control has an accessible name"): opens Time, Laws, Chip and Dimensions on a phone and checks every visible button, slider, switch, radio and input. **Time 35, Laws 25, Chip 56, Dimensions 40: all named.** (The hidden file input in Dimensions is `aria-hidden` with `tabindex=-1`; correct.)
- Live regions: the Bay's chip detail is `aria-live="polite"`; notes and faults use `role="status"`/`alert`.
- **Not verified:** how TalkBack or VoiceOver actually read the panels (order, verbosity, whether the slider value text is useful). Needs a person with a reader on a device.

### 4. Glyph size and contrast setting — PASS
- `glyphScale` 1–2 and `highContrast` in `src/ui/settings.ts`, applied as CSS variables by `styleVars` (tested in `src/ui/inspector.test.ts`). Panels widen with the glyph scale (`Panel.svelte`). The datasheet mounts inside the UI layer so it inherits both.

### 5. Master volume and limiter — PASS
- "Master volume" slider in the Service Menu (`SettingsSheet.svelte`); first run at 70% (`DEFAULT_SETTINGS.volume`). The limiter sits after the sockets and can't be reached by any chip (rule 10; audio specialist's area, covered by its tests).

### 6. Never colour alone — PASS (by design and the video crawl)
- 07's shape-and-motion table is the contract for every video chip (17); the Combo Crawler's video pass renders every chip with the same world. The Operator Strip's pips are grouped by kind, and each group's mute button is named for its kind (`OperatorStrip.svelte`). Not re-judged by eye in this audit (owned by the video specialists); no regression reported.

### 7. Safe Light — PASS (automated), OWNER (independent analyser)
- On by default; off only in the Service Menu behind an explicit warning dialog ("Turn off Safe Light?", `SettingsSheet.svelte`); never changed by a Cartridge, Dimension or Dice (rule 10). Output guard and reference analyser: `src/safety/`, tests from frame 0.
- Reduced motion tightens the limits (`safelight-math.ts`, `RM_FLASHES_LIMIT`, `RM_AREA_LIMIT`).
- **Open issue 1 stands:** PEAT (or equal) on recorded worst-case scenes before public release.

### 8. Reduced motion — PASS
- Follows `prefers-reduced-motion` unless set explicitly, and updates live when the OS setting changes (`settings.ts` `effectiveReducedMotion`, `bridge.ts`).
- Calms: kick shoves halved in the world (`world.ts`), panel/Deck/Inspector springs stiffened and damped (no overshoot), blinking "pending" states stop (`.calm`), the boot card shows at once instead of typing, slider flings don't overshoot, every video chip damps its motion and glow (`f.reducedMotion` throughout `src/chips/video/`), and Safe Light's limits tighten.

### 9. Touch targets — PASS
- On a coarse pointer, buttons, toggles and keys have a 44 px minimum (`@media (pointer: coarse)` in `PadButton`, `Toggle`, `DatasheetButton`; `ActionKey` 48 px wide). Browser check on the phone profile: **all 156 panel controls are at least 44 × 44 px.** Desktop (fine pointer) uses smaller buttons by design; none are under WCAG 2.5.8's 24 px in the code read, not measured.

### 10. Contrast — GAP, OWNER
Measured against the panel background (`rgba(12,16,27,0.86)` over black ≈ `#0a0e17`):

| Token | Use | Default | High contrast |
|---|---|---|---|
| `--ink` | labels, values | 15.9 : 1 | — |
| `--gold` | section heads | 16.1 : 1 | — |
| `--focus` | focus rings | 15.7 : 1 | — |
| `--dim` | secondary labels | 5.3 : 1 | 13.2 : 1 |
| `--faint` | notes, sub-labels, "NOT FABRICATED" | **2.6 : 1** | 7.7 : 1 |
| `--line` | borders | 1.3 : 1 | 3.1 : 1 |

- `--faint` text fails WCAG 1.4.3 (4.5 : 1) by default; the High contrast setting fixes it. 06 commits to the setting, not to AA by default, so this meets the letter of the design. **Owner's call:** raising `--faint` to about 0.5 alpha (≈ 4.6 : 1) would pass AA everywhere but makes the quiet text noticeably brighter, which changes the look. Not changed here.
- Over the world (not a panel) contrast depends on what's playing; the panels' translucent backing keeps it near the figures above.

### 11. Focus visible and focus order — PASS
- Every control has a `:focus-visible` ring in `--focus` (dashed 1 px on keys and toggles, solid 2 px on the Datasheet button). The shell, not a control, takes focus on open, so touch users don't see a ring.
- DOM order follows the visual order within each panel; focus returns to the opener on close (panel, datasheet, Service Menu).

### 12. Escape closes the topmost layer — FIXED
- **Was:** with the datasheet open and focus in the Chip panel behind it, Escape closed the panel and left the sheet up.
- **Now:** while the sheet is open, a capture-phase `keydown` listener on `window` (`src/ui/datasheet/open.ts`) closes the sheet first, wherever focus is; the next Escape closes the panel. Order overall: datasheet → Inspector → Service Menu → panel → docked panel → Deck (`UIRoot.svelte`).
- Test: "Escape closes the datasheet first, wherever focus is, then the panel" (desktop).

### 13. Press-and-hold keys and swipes — FIXED
- **Was:** Stress (Chip panel) and Big Crunch (Action Row) used `touch-action: none` and fired on `pointerdown`, so a scroll that started on them pressed them. A Big Crunch pressed by accident schedules a Bang.
- **Approach** (`src/ui/controls/press-hold.ts`, used by `PadButton` and `ActionKey` for momentary keys):
  - The key goes down on screen the instant the finger lands (rule 2).
  - If nothing around the key can scroll, the action fires at once, as before.
  - In a panel that can scroll, the action commits once the finger has stayed within 8 px for **100 ms**, or on a lift inside that window (a quick tap still taps). Moving 8 px first, or the browser's `pointercancel` (it began scrolling), drops the press without the action ever firing.
  - Once committed, `touchmove` is blocked, so a drifting thumb can't turn into a scroll and end the hold.
  - Mouse, pen and keyboard fire at once.
  - `touch-action: pan-x pan-y` on momentary keys.
- **Why not fire at once and cancel?** Releasing Big Crunch is what schedules the Bang (`world.ts` `releaseCrunch`), and there's no way to abort a Crunch without one short of Panic. Cancelling wouldn't be clean. Both actions build up gradually (Crunch pulls in over a 1.5 s time constant; Stress damages at a rate), so a 100 ms commit on top of an instant visual press shouldn't feel late. **Owner to judge on the phone.**
- Tests: 7 unit tests (`press-hold.test.ts`); browser test "a vertical swipe that starts on Stress scrolls the Chip panel and never presses it; a held press does" (real CDP touch: the swipe scrolls 127 px and Stress is never seen on; a still press engages, survives a 14 px drift, and lets go on lift).

### 14. Narrow phones — FIXED
- **Was:** at 320 px the Bay's row (Pin, Swap, Eject, Datasheet) sat beside the chip's name and ran off the panel; the Bare toggle's long note pushed its rocker 26 px past the panel edge.
- **Now:** the row wraps under the chip's name, right-aligned (`ChipPanel.svelte` `.detail`, `.dr`, `flex: none` so the panel's flex column can't squeeze it back), and toggle notes wrap word by word (`Toggle.svelte`).
- Tests: "the Bay's button row fits a 320/360/390 px phone": every button inside the panel and ≥ 44 px tall, nothing in the panel body past its right edge. Screenshots checked at all three widths.

### 15. Nothing before the first touch — PASS
- No splash, tutorial or text before the first touch (rule 12); glyphs and the strip appear after it. Unchanged by this work.

### 16. Playing the world without a pointer — DESIGN
- Desktop keys say *what*, the mouse says *where* (11). A keyboard-only player can use every panel, the Deck and the Action Row, but can't place matter without a pointer or a gamepad. 06 commits to keyboard-navigable panels, not keyboard-only play.

## Browser-test notes (headless artefacts, not app bugs)
- Headless Chromium drops CDP touches below its 600 px window, so the touch tests use a 600 px tall phone.
- The first CDP touch gesture on a page doesn't scroll; the swipe test does a control swipe in the panel margin first (which also proves the panel scrolls there).
- On a loaded machine the renderer's ack of a CDP `touchStart` can take most of a second, so the swipe test sends the start and the first move together. The commit window is wall-clock time, so a 900 ms gap would (correctly) count as a hold.

## Still to verify on a device (owner)
- How the 100 ms commit feels on Stress and Big Crunch; whether a scroll starting on them ever presses them.
- A real screen reader (TalkBack, VoiceOver) through the four panels, the Deck and the datasheet.
- PEAT on worst-case scenes (open issue 1).
- Whether to raise `--faint` for AA by default (10).
