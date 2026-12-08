/**
 * Threshold: blending two Styles (23 §Threshold, 14 §Mixing with Threshold). Pure.
 *  - Numbers interpolate (tempo, swing, density, viscosity, elasticity, reflections, gravity strength).
 *    Tempo is applied on bar lines by the Governor.
 *  - Choices (scale, key, progression, Tide, pattern, grid, meter, kit, form, gravity type, edges, time)
 *    flip at 0.5, applied on the next bar.
 *  - Taboos are off between 0.4 and 0.6; outside, they come from the dominant side.
 */
import type { LawsView } from '../memory/tables';
import type { MusicSettings, StyleRecord } from './tables';

export const THRESHOLD_FLIP = 0.5;
export const TABOO_FREE_LO = 0.4;
export const TABOO_FREE_HI = 0.6;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : Number.isFinite(t) ? t : 0);

/** Which side's choices apply at Threshold t: 0 = A, 1 = B. */
export function thresholdSide(t: number): 0 | 1 {
  return clamp01(t) >= THRESHOLD_FLIP ? 1 : 0;
}

/** Taboo mask at Threshold t (taken from the dominant side; none in the liminal band). */
export function thresholdTaboos(a: StyleRecord, b: StyleRecord, t: number): number {
  const x = clamp01(t);
  if (x > TABOO_FREE_LO && x < TABOO_FREE_HI) return 0;
  return x >= THRESHOLD_FLIP ? b.taboos : a.taboos;
}

/** Blended pulse and harmony. `side` is the choice side currently in force (flips on bar lines). */
export function blendMusic(a: StyleRecord, b: StyleRecord, t: number, side: 0 | 1 = thresholdSide(t)): MusicSettings {
  const x = clamp01(t);
  const c = side === 1 ? b : a;
  return {
    grid: c.grid,
    beatsPerBar: c.beatsPerBar,
    key: c.key,
    scale: c.scale,
    tideBars: c.tideBars,
    prog: c.prog.slice(),
    pattern: c.pattern.slice(),
    maxVoices: c.maxVoices,
    bpm: Math.round(lerp(a.bpm, b.bpm, x)),
    swing: Math.round(lerp(a.swing, b.swing, x)),
    density: a.density.map((d, i) => Math.max(1, Math.round(lerp(d, b.density[i], x)))),
    taboos: thresholdTaboos(a, b, x),
  };
}

/** Blended laws: numbers interpolate, choices from `side`. */
export function blendLaws(a: StyleRecord, b: StyleRecord, t: number, side: 0 | 1 = thresholdSide(t)): Partial<LawsView> {
  const x = clamp01(t);
  const c = side === 1 ? b : a;
  return {
    gravity: c.laws.gravity,
    edges: c.laws.edges,
    timeMul: c.laws.timeMul,
    gravityStrength: lerp(a.laws.gravityStrength, b.laws.gravityStrength, x),
    reflections: Math.round(lerp(a.laws.reflections, b.laws.reflections, x)),
    viscosity: lerp(a.laws.viscosity, b.laws.viscosity, x),
    elasticity: lerp(a.laws.elasticity, b.laws.elasticity, x),
  };
}
