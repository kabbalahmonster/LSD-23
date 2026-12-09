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
import type { StyleChips } from '../data/styles';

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

/** Which sockets hold what, and how many of the 23 socket A has. */
export type Seats = Pick<StyleChips, 'soundA' | 'soundB' | 'splitA'>;

/** How much of the 23 a side of the pair gives a chip. */
function weight(c: Seats, chip: number): number {
  if (c.soundB < 0) return c.soundA === chip ? 23 : 0;
  return c.soundA === chip ? c.splitA : c.soundB === chip ? 23 - c.splitA : 0;
}

/**
 * Crossing Threshold (15, 23): the sound chips can't blend as numbers, so the units migrate. Each chip's share moves
 * linearly between what the two sides give it; at the ends a chip has all or nothing, and halfway both are on half a budget.
 *
 * Both chips stay seated at the ends (the far one with no units), so moving back and forth is only ever pips moving.
 * Two sockets can hold two chips: a pair that names three or more seats the two first chips while Threshold is between
 * the ends (the same first chip on both sides keeps its seat, and the second is the dominant side's), and each side's
 * own chips at its end. `cur` keeps a chip that's already seated in its socket, so nothing moves that needn't.
 *
 * `pinB`: socket B is pinned, so `from` and `to` name the same B (its chip, or empty) and it isn't anyone's to take. With
 * no room for a third chip, socket A changes chip at the flip, on the same pips, and B's stay where they are. A pinned A
 * needs nothing here: both sides name it, so only B's chip can differ.
 */
export function crossingSeats(from: Seats, to: Seats, t: number, cur?: Seats, pinB = false): Seats {
  const x = clamp01(t);
  const fb = from.soundB;
  const tb = to.soundB;
  if (pinB && from.soundA !== to.soundA && from.soundA !== fb && to.soundA !== fb) {
    const a = x >= THRESHOLD_FLIP ? to.soundA : from.soundA;
    return fb < 0 ? { soundA: a, soundB: -1, splitA: 23 } : { soundA: a, soundB: fb, splitA: from.splitA };
  }
  const distinct = new Set([from.soundA, to.soundA, ...(fb >= 0 ? [fb] : []), ...(tb >= 0 ? [tb] : [])]);
  let a: number;
  let b: number;
  if (distinct.size <= 2) {
    a = from.soundA;
    b = -1;
    for (const c of distinct) if (c !== a) b = c;
  } else if (x <= 0 || x >= 1) {
    const end = x <= 0 ? from : to;
    a = end.soundA;
    b = end.soundB;
  } else if (from.soundA !== to.soundA) {
    a = from.soundA;
    b = to.soundA;
  } else {
    a = from.soundA;
    b = x < THRESHOLD_FLIP ? (fb >= 0 ? fb : tb) : tb >= 0 ? tb : fb;
  }
  if (b < 0) return { soundA: a, soundB: -1, splitA: 23 };
  // A chip that's already in a socket stays in it.
  if (cur && ((cur.soundA === b && cur.soundA !== a) || (cur.soundB === a && cur.soundB !== b))) {
    const s = a;
    a = b;
    b = s;
  }
  const wa = weight(from, a) + (weight(to, a) - weight(from, a)) * x;
  const wb = weight(from, b) + (weight(to, b) - weight(from, b)) * x;
  // A third chip's weight has nowhere to go: the two seated share the 23 in proportion.
  const sum = wa + wb;
  let split = sum > 0 ? Math.round((23 * wa) / sum) : 23;
  // When only the far first chip has weight at this end (three chips), the shares follow t instead.
  if (distinct.size > 2 && x > 0 && x < 1 && from.soundA !== to.soundA) split = a === from.soundA ? Math.round(23 * (1 - x)) : Math.round(23 * x);
  return { soundA: a, soundB: b, splitA: split };
}
