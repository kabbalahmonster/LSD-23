/**
 * Safe Light state math (design/24-test-plan.md §Safe Light). The CPU reference of exactly what the
 * GPU state pass does per cell (src/safety/safelight-shaders.ts mirrors this line by line).
 *
 * SAFETY ISOLATION: this file imports nothing from chips or Working Memory (rule 10, 24 §Safety tests).
 *
 * Definition (WCAG 2.3.1): a flash is a pair of opposing changes in relative luminance of ≥ 10% of the
 * maximum, where the darker state is below 0.80. A saturated-red flash counts too.
 *
 * Per cell we run a hysteresis extreme tracker. `dir` is the direction of the excursion we are in:
 *  - dir = +1 (rising / bright side): `ext` follows the running maximum. A fall of ≥ 0.10 from it,
 *    with the darker state (now) < 0.80, is one transition; then dir = −1 and `ext` = now.
 *  - dir = −1 (falling / dark side): `ext` follows the running minimum. A rise of ≥ 0.10 from it,
 *    with the darker state (ext) < 0.80, is one transition; then dir = +1.
 * Redness runs the same tracker on its own value with a threshold of RED_DELTA.
 * Either tracker's transition records an age slot. A cell has "reached 3 flashes per second" when
 * 6 transitions (3 pairs) have ages ≤ 1 s. If more than 25% of cells have, the final pass blends with
 * the previous output so that the luminance change per frame stays under 10%.
 * Since Session 5 the blend is per cell and in linear light, and an output guard (below) holds any cell that is one
 * transition short of the limit while such cells are widespread, so the OUTPUT itself never goes over it.
 */

/** Analysis grid (24: "a 32 × 18 texture of luminance and redness"). */
export const SL_COLS = 32;
export const SL_ROWS = 18;
export const SL_CELLS = SL_COLS * SL_ROWS;

/** A change of 10% of maximum relative luminance. */
export const LUM_DELTA = 0.1;
/** The darker state must be under this. */
export const DARK_MAX = 0.8;
/** Red change counted as a transition: WCAG's (R − G − B) × 320 > 20, i.e. 20 / 320 in linear units. */
export const RED_DELTA = 20 / 320;
/** Transitions remembered per cell: 6 = 3 flashes. */
export const AGE_SLOTS = 6;
/** Ages saturate here (seconds); anything over WINDOW_S is not counted. */
export const AGE_MAX = 8;
export const WINDOW_S = 1;
/** Flashes per second that mark a cell as flashing. */
export const FLASHES_LIMIT = 3;
/** Fraction of cells that must be flashing before the limiter engages. */
export const AREA_LIMIT = 0.25;
/** Per-frame luminance change allowed while limiting (spec: under 10%). */
export const MAX_STEP = 0.08;

/** Reduced motion: stricter limits (fast flicker is calmed). */
export const RM_FLASHES_LIMIT = 2;
export const RM_AREA_LIMIT = 0.1;

/** sRGB-encoded channel (0..1) → linear. */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Relative luminance (WCAG) of an sRGB-encoded colour, channels 0..1. */
export function relLuminance(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

/**
 * Redness of an sRGB colour (0..~1): non-zero only for saturated red, where R / (R + G + B) ≥ 0.8
 * (linear). Value is (R − G − B) in linear units, so a full red is 1.0.
 */
export function redness(r: number, g: number, b: number): number {
  const R = srgbToLinear(r);
  const G = srgbToLinear(g);
  const B = srgbToLinear(b);
  const s = R + G + B;
  if (s <= 1e-6 || R / s < 0.8) return 0;
  return Math.max(0, R - G - B);
}

/** Per-cell state, same fields the GPU state textures hold. */
export interface CellState {
  /** Luminance tracker: extreme and direction. */
  lumExt: Float32Array;
  lumDir: Float32Array;
  redExt: Float32Array;
  redDir: Float32Array;
  /** Ages (s) of the last AGE_SLOTS transitions, newest first: [cell * AGE_SLOTS + k]. */
  ages: Float32Array;
}

export function newCellState(cells = SL_CELLS): CellState {
  const s: CellState = {
    lumExt: new Float32Array(cells),
    lumDir: new Float32Array(cells).fill(1),
    redExt: new Float32Array(cells),
    redDir: new Float32Array(cells).fill(1),
    ages: new Float32Array(cells * AGE_SLOTS).fill(AGE_MAX),
  };
  return s;
}

export function resetCellState(s: CellState): void {
  s.lumExt.fill(0);
  s.lumDir.fill(1);
  s.redExt.fill(0);
  s.redDir.fill(1);
  s.ages.fill(AGE_MAX);
}

/**
 * One step of the hysteresis tracker. Returns [newExt, newDir, transition(0/1)].
 * `darkCheck` applies the "darker state < 0.80" rule (luminance only).
 */
export function trackStep(ext: number, dir: number, v: number, delta: number, darkCheck: boolean, out: number[]): void {
  let t = 0;
  if (dir >= 0) {
    if (v > ext) ext = v;
    else if (ext - v >= delta && (!darkCheck || v < DARK_MAX)) {
      t = 1;
      dir = -1;
      ext = v;
    }
  } else {
    if (v < ext) ext = v;
    else if (v - ext >= delta && (!darkCheck || ext < DARK_MAX)) {
      t = 1;
      dir = 1;
      ext = v;
    }
  }
  out[0] = ext;
  out[1] = dir;
  out[2] = t;
}

const tmp = [0, 0, 0];

/**
 * Update every cell with this frame's luminance and redness (arrays of SL_CELLS) after `dt` seconds.
 * Returns the fraction of cells that have reached the flash limit.
 */
export function updateCells(s: CellState, lum: ArrayLike<number>, red: ArrayLike<number>, dt: number, flashesLimit = FLASHES_LIMIT): number {
  const cells = s.lumExt.length;
  const need = flashesLimit * 2;
  let flashing = 0;
  for (let c = 0; c < cells; c++) {
    const base = c * AGE_SLOTS;
    // Age every slot.
    for (let k = 0; k < AGE_SLOTS; k++) s.ages[base + k] = Math.min(AGE_MAX, s.ages[base + k] + dt);
    trackStep(s.lumExt[c], s.lumDir[c], lum[c], LUM_DELTA, true, tmp);
    s.lumExt[c] = tmp[0];
    s.lumDir[c] = tmp[1];
    let t = tmp[2];
    trackStep(s.redExt[c], s.redDir[c], red[c], RED_DELTA, false, tmp);
    s.redExt[c] = tmp[0];
    s.redDir[c] = tmp[1];
    t = Math.max(t, tmp[2]);
    if (t > 0) {
      // Shift ages down, newest first.
      for (let k = AGE_SLOTS - 1; k > 0; k--) s.ages[base + k] = s.ages[base + k - 1];
      s.ages[base] = 0;
    }
    let n = 0;
    for (let k = 0; k < AGE_SLOTS; k++) if (s.ages[base + k] <= WINDOW_S) n++;
    if (n >= need) flashing++;
  }
  return flashing / cells;
}

/**
 * TUNED (logged, Sessions 2 and 3): the limiter engages at 60% of the area limit (80% let a one-frame jump
 * past 25% through about 1 run in 45, on a Nebula strobe under Corruption). A scene hovering right at
 * 25% otherwise flips the limiter on and off and lets the odd frame through just over the limit
 * (seen on the Glyph fallback's strobe test). Engaging earlier is only ever stricter; the pass/fail
 * definition (24) stays at 25%.
 */
export const ENGAGE_MARGIN = 0.6;

/** Whether the limiter engages at this flashing fraction. */
export function limiterEngaged(fraction: number, areaLimit = AREA_LIMIT): boolean {
  return fraction > areaLimit * ENGAGE_MARGIN;
}

/**
 * While limiting, the output follows the input through a low-pass with this time constant (s).
 * TUNED (logged): "luminance change per frame under 10%" alone still lets a 5 Hz full-screen strobe
 * swing by ~0.5 (6 frames × 8%), which is still a flash. A 0.8 s low-pass keeps a 3 Hz square wave's
 * ripple under 0.1, so flashes really do turn into slower fades. The 10% per-frame cap still applies.
 */
export const LIMIT_TAU_S = 0.8;
/** Engagement ramps up fast and releases slowly, so leaving the limiter is itself a fade. */
export const ENGAGE_UP_PER_S = 12;
export const ENGAGE_DOWN_PER_S = 1.5;

/** Next engagement level (0..1). */
export function nextEngage(e: number, engaged: boolean, dt: number): number {
  return engaged ? Math.min(1, e + dt * ENGAGE_UP_PER_S) : Math.max(0, e - dt * ENGAGE_DOWN_PER_S);
}

/**
 * Blend weight for the current frame against the previous output at engagement `e`.
 * 1 = show the current frame unchanged. out = prev + (cur − prev) × weight.
 */
export function blendWeight(prevLum: number, curLum: number, dt: number, e: number, maxStep = MAX_STEP): number {
  const d = Math.abs(curLum - prevLum);
  const alpha = 1 - Math.exp(-Math.max(0, dt) / LIMIT_TAU_S);
  const k = Math.min(alpha, d > 1e-6 ? maxStep / d : 1);
  return 1 + (k - 1) * e;
}

// ── The output guard (Session 5: the root cause of the "one frame past 25%" excursions) ──
//
// TRACED (Session 5, src/safety/safelight-excursion.test.ts): the limiter above acts on the INPUT reaching the
// limit, so the frame where >25% of cells reach their 6th transition is shown at the strength of an engagement
// that only starts ramping on that same frame (12/s: 0.2 at 60 fps). The output therefore reaches 6 transitions
// in those cells too: a one-frame (often longer) excursion. It happens from cold (a strobe starting), and after
// a release: when an aliased or paused strobe lets the input count age out, the limiter releases, the output
// flashes again at full strength, and the re-engagement comes one transition too late. A second hole: the blend
// mixed sRGB-encoded values, so in linear light a fall from a bright level ran ~2× faster than the low-pass
// intended, and a 2.5–3.1 Hz square wave kept flashing at full engagement.
//
// The fix is closed-loop and in the same frame: Safe Light also tracks its own OUTPUT (the cells of what was
// actually shown, with the same tracker as the reference analyser), and before showing a frame it predicts each
// cell's next value. A cell one transition short of the limit ("at risk": need − 1 transitions within the window)
// may not make that transition while at-risk cells cover more than GUARD_AREA × the area limit. Because the blend
// is per cell and in linear light, a cell's mean moves on a straight line from the previous output to the chip's
// image, so the prediction is exact up to quantisation (GUARD_* margins cover that). Proof sketch: while the guard
// is off, at most GUARD_AREA × limit of cells can be at risk, so at most that many can become flashing; while it
// is on, no at-risk cell transitions, so no new cell becomes flashing. Either way flashing ≤ GUARD_AREA × limit.

/** The guard treats a change this large as a transition (prediction margin for 8-bit and half-float quantisation). */
export const GUARD_LUM = LUM_DELTA * 0.7;
export const GUARD_RED = RED_DELTA * 0.7;
/** …and the darker state as "dark" up to this (stricter than DARK_MAX). */
export const GUARD_DARK = DARK_MAX + 0.02;
/** Fraction of the area limit at which at-risk cells are held (the same margin as engagement). */
export const GUARD_AREA = ENGAGE_MARGIN;
/** Candidate weights tried for an at-risk cell: w, w/2, … (GUARD_STEPS of them), then 0 (hold). */
export const GUARD_STEPS = 4;

/** Redness of a mean linear colour (same formula as the analysis pass). */
export function rednessLinear(R: number, G: number, B: number): number {
  const s = R + G + B;
  return s > 1e-6 && R / s >= 0.8 ? Math.max(0, R - G - B) : 0;
}

/** Luminance of a mean linear colour. */
export function lumLinear(R: number, G: number, B: number): number {
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

/** Could moving the tracker (ext, dir) to `v` count as a transition, by the guard's stricter thresholds? */
export function guardSafe(ext: number, dir: number, v: number, delta: number, darkCheck: boolean): boolean {
  if (dir >= 0) return !(ext - v >= delta && (!darkCheck || v < GUARD_DARK));
  return !(v - ext >= delta && (!darkCheck || ext < GUARD_DARK));
}

/** Transitions within the window held by cell `c` (no aging applied). */
export function cellCount(s: CellState, c: number): number {
  let n = 0;
  const base = c * AGE_SLOTS;
  for (let k = 0; k < AGE_SLOTS; k++) if (s.ages[base + k] <= WINDOW_S) n++;
  return n;
}

/** Fraction of cells one transition (or less) from the flash limit. */
export function riskFraction(s: CellState, flashesLimit = FLASHES_LIMIT): number {
  const cells = s.lumExt.length;
  const need = flashesLimit * 2 - 1;
  let n = 0;
  for (let c = 0; c < cells; c++) if (cellCount(s, c) >= need) n++;
  return n / cells;
}

/**
 * The guard for one at-risk cell: the largest of w, w/2, … whose predicted cell (prev + (cur − prev) × w, mean linear
 * RGB) can't be a transition of the output tracker; 0 (hold: exactly the previous output) if none is.
 * `out` (output tracker) is read at cell `c`.
 */
export function guardWeight(w: number, pR: number, pG: number, pB: number, cR: number, cG: number, cB: number, out: CellState, c: number): number {
  let cand = w;
  for (let i = 0; i < GUARD_STEPS; i++) {
    const R = pR + (cR - pR) * cand;
    const G = pG + (cG - pG) * cand;
    const B = pB + (cB - pB) * cand;
    if (guardSafe(out.lumExt[c], out.lumDir[c], lumLinear(R, G, B), GUARD_LUM, true) && guardSafe(out.redExt[c], out.redDir[c], rednessLinear(R, G, B), GUARD_RED, false)) return cand;
    cand *= 0.5;
  }
  return 0;
}

/** Settings of the Safe Light stage. `enabled` is only ever changed from the settings screen. */
export interface SafeLightSettings {
  enabled: boolean;
  reducedMotion: boolean;
}

export function limitsFor(settings: SafeLightSettings): { flashes: number; area: number } {
  return settings.reducedMotion ? { flashes: RM_FLASHES_LIMIT, area: RM_AREA_LIMIT } : { flashes: FLASHES_LIMIT, area: AREA_LIMIT };
}
