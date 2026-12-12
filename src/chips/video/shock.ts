/**
 * Annihilation shock rings (22 §Collisions, D59; 17 "Annihilation"). A Mass–Mass annihilation reaches the
 * renderer as the World's collision event with `b = 1` (EF.b), fired when its contact sample becomes audible,
 * the same event whose sound is the full-impulse hit and the noise crack (rule 1: caused by the audible event).
 * Every video chip draws one ring per annihilation in its own idiom; this keeps the shared facts in one place:
 * which events are annihilations, how long the ring lives, how far it reaches, and how bright it is at each
 * moment.
 *
 * Safe Light: the level ramps up over SHOCK_RISE_S and fades out (never a step to full, never full screen),
 * the ring is a thin outline of at most SHOCK_R su, and reduced motion makes it smaller and slower.
 *
 * Camera (26, N1): pass the frame's screen info to `update` and the rings stay where they happened in the world while
 * the camera pans or zooms (they're kept in world su and handed back in this frame's view). Without it, positions are
 * kept as given (today's behaviour, and exact while the field is closed).
 *
 * Pure TypeScript, allocation-free in steady state. No chip reaches Safe Light from here (rule 10).
 */
import { EF, Evt, EVT_SLOT } from '../../core/protocol';
import type { FiredEvents, ScreenInfo } from './types';
import { ViewAnchor } from './view-anchor';

/** Seconds a ring takes to reach full size and fade (reduced motion: SHOCK_S_RM). */
export const SHOCK_S = 0.42;
export const SHOCK_S_RM = 0.6;
/** Largest radius, su (reduced motion: SHOCK_R_RM). */
export const SHOCK_R = 0.17;
export const SHOCK_R_RM = 0.08;
/** The level climbs over this long before it fades (no step to full brightness). */
export const SHOCK_RISE_S = 0.06;
/** Rings remembered at once (more annihilations in the window reuse the oldest slot). */
export const SHOCK_CAP = 8;

/** True when the fired record at offset `o` is an annihilation (a collision with b = 1). */
export function isAnnihilation(d: Float64Array, o: number): boolean {
  return d[o + EF.type] === Evt.collision && d[o + EF.b] >= 0.5;
}

/** One live ring this frame, as a chip draws it. */
export interface Shock {
  x: number;
  y: number;
  /** Radius now, su. */
  r: number;
  /** Largest radius it will reach, su. */
  rMax: number;
  /** Level 0..1: ramps up, then fades. */
  level: number;
  /** Progress 0..1 through its life. */
  p: number;
  /** Seconds since it started. */
  age: number;
  /** Slot (stable while the ring lives: per-ring variation). */
  slot: number;
}

export class ShockRings {
  private readonly xs = new Float64Array(SHOCK_CAP);
  private readonly ys = new Float64Array(SHOCK_CAP);
  private readonly at = new Float64Array(SHOCK_CAP).fill(-99);
  private cursor = 0;
  private wall = 0;
  private dur = SHOCK_S;
  private rMax = SHOCK_R;
  private n = 0;
  private readonly anchor = new ViewAnchor();
  /** The live rings after `update`: entries 0 .. count − 1 (reused objects; copy what you keep). */
  readonly list: Shock[] = Array.from({ length: SHOCK_CAP }, () => ({ x: 0, y: 0, r: 0, rMax: 0, level: 0, p: 0, age: 0, slot: 0 }));

  /**
   * Read this frame's fired events (call once per frame, before drawing). `screen` (the frame's screen info): rings
   * are anchored in the world, so they don't stick to the glass when the camera moves.
   */
  update(fired: FiredEvents, wall: number, reducedMotion: boolean, screen?: ScreenInfo): void {
    if (screen) this.anchor.update(screen);
    this.wall = wall;
    this.dur = reducedMotion ? SHOCK_S_RM : SHOCK_S;
    this.rMax = reducedMotion ? SHOCK_R_RM : SHOCK_R;
    const d = fired.data;
    for (let e = 0; e < fired.count; e++) {
      const o = e * EVT_SLOT;
      if (isAnnihilation(d, o)) this.add(d[o + EF.x], d[o + EF.y], wall);
    }
    this.layout();
  }

  /** Start a ring at (x, y) (this frame's view su) at wall time `wall`. */
  add(x: number, y: number, wall: number): void {
    const k = this.cursor;
    this.cursor = (k + 1) % SHOCK_CAP;
    this.xs[k] = this.anchor.toWorldX(Number.isFinite(x) ? x : 0);
    this.ys[k] = this.anchor.toWorldY(Number.isFinite(y) ? y : 0);
    this.at[k] = wall;
    this.layout();
  }

  /** Rings alive now (as of the last update). */
  get count(): number {
    return this.n;
  }

  private layout(): void {
    let n = 0;
    for (let k = 0; k < SHOCK_CAP; k++) {
      const age = this.wall - this.at[k];
      if (!(age >= 0 && age < this.dur)) continue;
      const p = age / this.dur;
      const c = this.list[n++];
      c.x = this.anchor.toViewX(this.xs[k]);
      c.y = this.anchor.toViewY(this.ys[k]);
      c.age = age;
      c.p = p;
      c.rMax = this.rMax;
      // Fast out, easing in: a shock leaves quickly and slows as it spreads.
      c.r = this.rMax * (1 - (1 - p) * (1 - p) * (1 - p)) + 0.004;
      c.level = shockLevel(age, this.dur);
      c.slot = k;
    }
    this.n = n;
  }

  clear(): void {
    this.at.fill(-99);
    this.n = 0;
  }
}

/** Ring level at `age` of a ring that lives `dur` s: a ramp up over SHOCK_RISE_S, then a squared fade to 0. */
export function shockLevel(age: number, dur: number): number {
  if (!(age >= 0 && age < dur)) return 0;
  const up = Math.min(1, age / SHOCK_RISE_S);
  const f = 1 - age / dur;
  return up * f * f;
}
