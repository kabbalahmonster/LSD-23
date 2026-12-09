/**
 * Visitors (design/12-visitors.md): shared codes, tuning and the per-Visitor context.
 *
 * A Visitor is an actor, not matter (21 §Visitor). It shows up in the World as one body of
 * Kind.Visitor (so the snapshot, the hit test and the Governor's claim see it), and it acts only
 * through the Intents a player uses, with source = Source.VisitorBase + n.
 *
 * Imported by src/governor/visitors.ts too (state codes for the Saucer's sweep), so it holds no
 * World code.
 */
import { Visitor } from '../governor/vocab';

export { Visitor };

/** Visitor types this build implements (the other seven are Phase 4). */
export const IMPLEMENTED_MASK = (1 << Visitor.Saucer) | (1 << Visitor.Surveyor);

/**
 * Snapshot `OE.visitor.state` codes (requested as a protocol comment):
 * what the renderer, X-Ray and the Governor's sound read the Visitor to be doing.
 */
export const VState = {
  Arriving: 0,
  Hovering: 1,
  Darting: 2,
  /** Saucer: beam on a target (OE e4 = sweep 0..1, e3 = target id). */
  Scanning: 3,
  /** Saucer: holding an abductee (e3 = its id). */
  Carrying: 4,
  /** Saucer: on its way to put the abductee down. */
  Returning: 5,
  /** Held by the player's finger, protesting. */
  Dragged: 6,
  Startled: 7,
  Leaving: 8,
  /** Surveyor: tending its Pulsar (e3 = Pulsar id, e4 = step mask, e5 = player-placed markers). */
  Surveying: 9,
  /** Flung off-screen by the player. */
  Flung: 10,
} as const;
export type VState = (typeof VState)[keyof typeof VState];

/**
 * Body fields the Visitor module uses (added to src/world/body.ts, reset on alloc). The Governor
 * reads `visitorType`, `mood`, `vstate`, `vaux` and `abductedBy` as optional Matter extras.
 */
export interface VisitorBodyFields {
  visitorType: number;
  /** 0..1 activity. */
  mood: number;
  vstate: number;
  /** Target / abductee / planted Pulsar id (−1). */
  vtarget: number;
  /** Saucer: beam sweep 0..1. Surveyor: Euclidean step mask. */
  vaux: number;
  /** Surveyor: player-placed marker mask. */
  vaux2: number;
  /** Any matter: id of the Visitor body carrying it (−1). */
  abductedBy: number;
  /** Pulsar: 16-step fire mask (0 = normal rate rules). Set with setObjectValue field 7. */
  stepMask: number;
  /** Visitor: a Void core can swallow it now (not while darting, arriving or leaving). */
  trappable: boolean;
}

/** Strangeness bands (12 §Strangeness). */
export interface Band {
  name: string;
  maxVisitors: number;
  /** Arrival chance per 8 bars. */
  arrival: number;
}
export const BANDS: readonly (Band & { below: number })[] = [
  { name: 'Alone', below: 0.1, maxVisitors: 0, arrival: 0 },
  { name: 'Sightings', below: 0.3, maxVisitors: 1, arrival: 0.1 },
  { name: 'Residents', below: 0.55, maxVisitors: 3, arrival: 0.5 },
  { name: 'Contact', below: 0.8, maxVisitors: 5, arrival: 0.8 },
  { name: 'Invaded', below: Infinity, maxVisitors: 7, arrival: 1 },
];
export function bandOf(strangeness: number): Band {
  const s = Number.isFinite(strangeness) ? strangeness : 0;
  for (const b of BANDS) if (s < b.below) return b;
  return BANDS[BANDS.length - 1];
}

/** Tuning (starting points; log changes in BUILD-LOG). Distances in su, times in beats/bars/seconds as named. */
export const VT = {
  /** Arrival rolls happen every this many bars. */
  arrivalEveryBars: 8,
  /** First visit: one Saucer after this much total play (s), once. */
  firstVisitS: 300,
  firstVisitStayBars: 4,
  /** Off-screen margin for arrivals and departures. */
  offscreen: 0.1,
  /** Visitors keep their hover points this far inside the walls. */
  inset: 0.08,
  /** "A large Mass left alone" draws a Saucer: radius ≥ this, untouched for `lonelyBars`. */
  bigMass: 0.07,
  lonelyBars: 8,
  lonelyBonus: 0.25,
  /** Touch: a contact this close to a Visitor (beyond its radius) startles it. */
  startleSu: 0.06,
  /** One tap's contact and strike count as one startle (a tap lifts within 180 ms). */
  startleCooldownS: 0.25,
  /** Thrown matter feeds it: speed ≥ this (su/s); cooldown (s); mood gain; extra stay bars. */
  feedSpeed: 0.25,
  feedCooldownS: 0.5,
  feedMood: 0.2,
  feedStayBars: 2,
  /** A release faster than this (su/s) is a fling. */
  flingSpeed: 1.2,
  flingMinSpeed: 1.5,
  dragMoodLoss: 0.15,
  protestSu: 0.006,
  /** Mood: random walk per bar of the target, and the follow rate. */
  moodWalk: 0.15,
  moodFollow: 0.3,
  /** Leaves early when the mood falls below this (after half its stay). */
  moodLeave: 0.08,
  arriveBeats: 1.5,
  leaveBeats: 1,

  // ── Saucer ──
  saucerRadius: 0.035,
  saucerStay: [4, 16] as const,
  /** Lévy flight: jump = min · u^(−1/α), capped. */
  levyAlpha: 1.5,
  levyMin: 0.05,
  levyMax: 0.6,
  /** Hover between darts (beats), shortened by mood. */
  hoverBeats: [0.4, 1.6] as const,
  /** Dart duration: base + per su (s). */
  dartBaseS: 0.1,
  dartPerSuS: 0.25,
  /** Abduction chance per hover decision: base + mood ×. */
  abductBase: 0.15,
  abductMood: 0.5,
  scanBars: 1,
  holdBars: [1, 4] as const,
  /** The abductee comes back at least this far from where it was taken. */
  returnMinDist: 0.3,
  /** Altered patch heals after this many bars. */
  healBars: 8,
  /** The abductee hangs this far under the Saucer. */
  carryDrop: 0.02,
  hoverWobbleSu: 0.004,

  // ── Surveyor ──
  surveyorRadius: 0.025,
  surveyorStay: [8, 16] as const,
  cycleBars: 4,
  kMin: 3,
  kMax: 7,
  /** Marker ring radius around its Pulsar. */
  markerSu: 0.085,
  /** A Surveyor dropped this near its Pulsar places a marker. */
  markerGrabSu: 0.17,
  hopS: 0.06,
  /** Keep its Pulsar this far from other Pulsars. */
  plantClear: 0.15,
} as const;
