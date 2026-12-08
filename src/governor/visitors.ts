/**
 * The Visitors' sound policy (12, 23 "Visitor: lead, bell or hat, with its own patch"), kept out of
 * governor.ts, which calls these from a few marked lines. A Visitor's voice is one held claim (its
 * planted matter shares it). The Saucer is a gliding FM theremin on its lead claim, louder with
 * mood; its beam is a rising sweep while it scans. The Surveyor's claim only carries its Pulsar's
 * pings. Matter a Saucer is carrying is "paged out": almost silent until it's returned.
 */
import type { Matter } from '../core/sim-contract';
import { Kind } from '../core/types';
import { VState, Visitor } from '../visitors/types';

type VisitorMatter = Matter & { visitorType?: number; mood?: number; vstate?: number; vaux?: number; abductedBy?: number };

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
} as const;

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

/** Gain on any matter's sustain: a carried abductee is paged out. */
export function abducteeGain(m: Matter): number {
  const a = (m as VisitorMatter).abductedBy;
  return typeof a === 'number' && a >= 0 ? VISITOR_SOUND.abducteeGain : 1;
}
