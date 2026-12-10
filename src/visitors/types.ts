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

/** Visitor types this build implements: the whole cast (12). */
export const IMPLEMENTED_MASK = (1 << 9) - 1;
/**
 * Types that arrive through the normal 8-bar roll. Fnord doesn't: it has no body and no arrival, it
 * just happens (12 §Starting parameters), so the director handles it on its own.
 */
export const ARRIVING_MASK = IMPLEMENTED_MASK & ~(1 << Visitor.Fnord);
/** Attract Mode's cast: no Parasite (it drains a scene nobody is watching) and no Fnord. */
export const ATTRACT_MASK = ARRIVING_MASK & ~(1 << Visitor.Parasite);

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
  /** Swarm: flocking (e4 = flock size, e5 = audible Sparks). */
  Flocking: 11,
  /** Mimic: listening (e4 = notes it remembers, e5 = error rate 0..1). */
  Listening: 12,
  /** Mimic: answering (e3 = −1, e4 = notes left in the reply). */
  Answering: 13,
  /** Gardener: growing (e3 = newest String, e4 = Strings grown, e5 = Strings planned). */
  Growing: 14,
  /** Hive: cells on three Beat Rings (e3 = centre Pulsar, or its own id when there's none: it then sits on its spot, e4 = cells, 48 bits: ring r step s = bit 16r + s, e5 = sweep step). */
  Colonising: 15,
  /** Oracle: waiting for the reading (e4 = bars to the next one). */
  Waiting: 16,
  /** Oracle: the bell has rung; the change lands on the next downbeat. */
  Casting: 17,
  /** Parasite: looking for a host (e3 = the one it's creeping to, −1). */
  Seeking: 18,
  /** Parasite: attached (e3 = host id, e4 = units drained 0..4). */
  Attached: 19,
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
  /** Any matter: units a Parasite has drained from it (0..4). */
  drained: number;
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
  /** A dragged marker dropped within this of the ring snaps to its nearest step there; farther out (or in) removes it. */
  markerBandSu: 0.055,
  /** A marker's touch target: this visible radius plus the hit pad (22), never reaching the next marker. */
  markerVisSu: 0.01,
  hopS: 0.06,
  /** Keep its Pulsar this far from other Pulsars. */
  plantClear: 0.15,

  // ── Swarm ──
  swarmRadius: 0.03,
  swarmStay: [6, 16] as const,
  flockMin: 23,
  flockMax: 64,
  /** Audible Sparks it keeps (Visible-World boids beyond these are silent). */
  audibleMax: 8,
  /** Boid rules (su, su/s, per-second weights). */
  boidSee: 0.09,
  boidSep: 0.022,
  boidSpeed: 0.32,
  boidSpeedMood: 0.2,
  boidCohesion: 1.4,
  boidAlign: 1.2,
  boidSeparate: 4,
  boidLead: 2.2,
  boidAvoid: 6,
  /** A finger is followed for this long after its last movement (s). */
  fingerS: 1.5,
  /** Hat cloud: chance per 16th = flock fraction × (base + mood ×). */
  hatBase: 0.3,
  hatMood: 0.6,
  hatStrength: [0.2, 0.5] as const,
  feedBoids: 6,
  /** Its Sparks follow their boid with this spring (1/s). */
  sparkFollow: 12,

  // ── Mimic ──
  mimicRadius: 0.028,
  mimicStay: [8, 16] as const,
  /** Learns from the last this many bars, and forgets over `forgetBars`. */
  listenBars: 8,
  forgetBars: 32,
  /** Answers after this much player silence (bars). */
  silenceBars: 1,
  errorStart: 0.05,
  errorStep: 0.05,
  errorMax: 0.3,
  phraseMin: 2,
  phraseMax: 8,
  /** Height per scale degree (matches the Governor: degree = round(y / 0.1)). */
  degreeSu: 0.1,
  /** Bars without a note before it starts to lose interest. */
  boredBars: 16,

  // ── Gardener ──
  gardenerRadius: 0.026,
  gardenerStayBars: 32,
  maxStrings: 8,
  /** Turtle: branch angle (rad) ± jitter, segment length (su). */
  branchAngle: 0.45,
  branchJitter: 0.15,
  segment: [0.07, 0.11] as const,
  /** Arpeggio notes per string on each bar, at eighths. */
  arpStrength: [0.35, 0.6] as const,

  // ── Hive ──
  hiveRadius: 0.024,
  hiveStay: [8, 16] as const,
  hiveRings: 3,
  /** A tap this close to a cell toggles it (su). */
  cellTapSu: 0.035,
  /** Generations per bar by Heat: below 0.5 one, below 0.8 two, else four. */
  heatTwo: 0.5,
  heatFour: 0.8,
  /** A ring that dies is reseeded after this many generations. */
  reseedAfter: 2,

  // ── Oracle ──
  oracleRadius: 0.02,
  /** Readings land on bars that are multiples of this. */
  oracleBars: 23,
  /** It stays for 1 to 3 readings (bars, rolled to land just after one). */
  oracleReadings: [1, 3] as const,
  /** Keeps this many changes to undo, even after it has gone. */
  undoDepth: 8,

  // ── Parasite ──
  parasiteRadius: 0.016,
  /** Gives up looking after this many bars without a host. */
  parasiteSeekBars: 16,
  parasiteCreep: 0.06,
  /** One unit drained per this many bars attached, up to `drainMax`. */
  drainBars: 4,
  drainMax: 4,
  /** A host moving at least this fast (su/s) shakes it off. */
  shakeSpeed: 1.1,
  /** Near this (su) to the player's matter, Corruption rises by one. */
  nearSu: 0.25,
  /** A host's touch infects what it hits, at most once per this many bars. */
  spreadBars: 2,
  /** Sound of a drained host: × (1 − this per unit). */
  drainGain: 0.15,

  // ── Fnord ──
  /** Chance per bar at Contact or above (about once in 230 bars). */
  fnordChance: 1 / 230,
  fnordFrom: 0.55,
  fnordNudge: [0.006, 0.018] as const,

  // ── Attract Mode ──
  /** Idle this long (s) and Visitors take over. */
  attractIdleS: 138,
  /** The Strangeness they act on: from this, rising by `attractRise` per 8 bars, to `attractTop`. */
  attractFrom: 0.35,
  attractRise: 0.05,
  attractTop: 0.75,
} as const;
