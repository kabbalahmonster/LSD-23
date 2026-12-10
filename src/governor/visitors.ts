/**
 * The Visitors' sound policy (12, 23 "Visitor: lead, bell or hat, with its own patch"), kept out of
 * governor.ts, which calls these from a few marked lines. A Visitor's voice is one held claim (its
 * planted matter shares it). The Saucer is a gliding FM theremin on its lead claim, louder with
 * mood; its beam is a rising sweep while it scans. The Surveyor's claim only carries its Pulsar's
 * pings. Matter a Saucer is carrying is "paged out": almost silent until it's returned.
 *
 * The rest of the cast sound by striking their own body (the Swarm's hat cloud, the Mimic's answers,
 * the Hive's ticks, the Oracle's bell) or through what they planted (the Gardener's Strings share its
 * claim). They hold no sustain of their own. The Parasite holds no units: a host it's attached to
 * loses one unit per 4 bars (re-claimed a tier down) and its sound decays with what's been drained.
 */
import type { Matter } from '../core/sim-contract';
import { Kind, Tier } from '../core/types';
import { tierUnits } from './classify';
import { VState, Visitor } from '../visitors/types';

type VisitorMatter = Matter & { visitorType?: number; mood?: number; vstate?: number; vaux?: number; abductedBy?: number; drained?: number };

export const VISITOR_SOUND = {
  /** Saucer theremin level: base + mood ×. */
  saucerLevel: 0.16,
  saucerMood: 0.2,
  /** Quieter while leaving or flung, louder while scanning. */
  leavingMul: 0.5,
  scanMul: 1.25,
  /** Theremin glide (s), whatever the Viscosity. */
  glideS: 0.12,
  /** Beam sweep: up to this many octaves over the scan bar. */
  sweepOctaves: 1,
  /** A carried abductee's sound. */
  abducteeGain: 0.12,
  /** A Parasite's host: × (1 − this per unit drained), never below `drainFloor`. */
  drainGain: 0.15,
  drainFloor: 0.35,
} as const;

/** Units a Parasite has drained from this matter (0..4). */
export function drainedUnits(m: Matter): number {
  const d = (m as VisitorMatter).drained;
  return typeof d === 'number' && d > 0 && Number.isFinite(d) ? Math.min(4, Math.round(d)) : 0;
}

/** Gain on a Parasite host's sound (sustain and strikes): slowly decaying. */
export function drainGain(m: Matter | undefined): number {
  if (!m) return 1;
  const d = drainedUnits(m);
  return d ? Math.max(VISITOR_SOUND.drainFloor, 1 - VISITOR_SOUND.drainGain * d) : 1;
}

/**
 * The tier a host claims once `drained` units are gone from what `base` holds on `chip`: the highest
 * tier holding at most (base − drained) units, at least Thin, never above `base`.
 */
export function drainedTier(chip: number, base: Tier, drained: number): Tier {
  if (drained <= 0 || base <= Tier.Thin || base === Tier.Keeper) return base;
  const want = Math.max(1, tierUnits(chip, base) - drained);
  for (let t = base; t > Tier.Thin; t--) if (tierUnits(chip, t as Tier) <= want) return t as Tier;
  return Tier.Thin;
}

/** Sustain level of a Visitor body's own voice. */
export function visitorLevel(m: Matter): number {
  const v = m as VisitorMatter;
  if (v.visitorType !== Visitor.Saucer) return 0; // the Surveyor sounds through its Pulsar's pings
  const mood = typeof v.mood === 'number' && Number.isFinite(v.mood) ? Math.max(0, Math.min(1, v.mood)) : 0.3;
  let level = VISITOR_SOUND.saucerLevel + VISITOR_SOUND.saucerMood * mood;
  if (v.vstate === VState.Leaving || v.vstate === VState.Flung) level *= VISITOR_SOUND.leavingMul;
  else if (v.vstate === VState.Scanning) level *= VISITOR_SOUND.scanMul;
  return level;
}

/** Pitch multiplier: the beam's rising sweep while scanning. */
export function visitorPitchMul(m: Matter): number {
  const v = m as VisitorMatter;
  if (m.kind !== Kind.Visitor || v.vstate !== VState.Scanning) return 1;
  const u = typeof v.vaux === 'number' && Number.isFinite(v.vaux) ? Math.max(0, Math.min(1, v.vaux)) : 0;
  return Math.pow(2, u * VISITOR_SOUND.sweepOctaves);
}

/** Glide for a voice: the theremin always glides. */
export function visitorGlide(m: Matter | undefined, glide: number): number {
  return m && m.kind === Kind.Visitor ? Math.max(glide, VISITOR_SOUND.glideS) : glide;
}

/** Gain on any matter's sustain: a carried abductee is paged out; a Parasite's host decays. */
export function abducteeGain(m: Matter): number {
  const a = (m as VisitorMatter).abductedBy;
  return (typeof a === 'number' && a >= 0 ? VISITOR_SOUND.abducteeGain : 1) * drainGain(m);
}
