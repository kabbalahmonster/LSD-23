/**
 * Body: the World's internal Matter record. It IS a Matter (the contract struct) plus private
 * bookkeeping the World needs. Bodies are pooled and reset, never re-allocated per step.
 */
import type { Matter } from '../core/sim-contract';
import { Kind } from '../core/types';
import { LIMITS } from '../core/types';

export interface Body extends Matter {
  /** Position at the start of the current step (strike crossing solve, String crossing). */
  px: number;
  py: number;
  /** Removed from forEach / get after the Died event; still in the snapshot while fading. */
  gone: boolean;
  /** Sample time at which a fading body is finally removed. */
  removeAt: number;
  /** Pulse: strike bit per pulse slot this object has been struck by (slots 0..31, 32..63). */
  struckLo: number;
  struckHi: number;

  // ── Pulse internals ──
  pslot: number;
  /** Initial strength (strength falls linearly from s0 to 0.2·s0 at rMax). */
  s0: number;
  /** Distance from origin to the farthest screen corner (death radius). */
  rMax: number;
  /** Radius / time at the start of this step's strike pass. */
  rStart: number;
  tStart: number;
  /** Bitmask of edges already reflected (0 L, 1 R, 2 B, 3 T). */
  edgesDone: number;
  /** Real seconds alive (frozen during Hold). */
  age: number;

  // ── Pulsar internals ──
  /** Beat from which a trimmed rate counts its periods. */
  rateRef: number;
  /** No fires before this sample time (created mid-bar / heartbeat on downbeat). */
  activeFrom: number;
  /** Kind of the last fired step (1 K, 2 S, 3 X, 0 plain). */
  lastStep: number;

  // ── Mass internals ──
  /** Target park distance for the ring-capture spring. */
  parkTarget: number;
  /** Strike glow 0..1 (snapshot e5). */
  glow: number;
  /** Orbit tracking. */
  orbitAngle: number;
  orbitAccum: number;
  orbitStart: number;
  orbitGScale: number;
  orbitLocked: boolean;
  /** Beat steering: no more steering until this sample time. */
  steerUntil: number;
  /** Beat steering: cumulative speed factor for the current approach (kept within ±5 %). */
  steerScale: number;
  /** Crunch: positions of fixed objects are lerp(home, centre, crunchMix). */
  homeX2: number;
  homeY2: number;
  /** Bang: where fixed objects were when it landed; they spring from here back home over the bar. */
  bangX: number;
  bangY: number;
  bangX2: number;
  bangY2: number;

  // ── Stream internals ──
  pvel: Float32Array | null;
  releaseTime: number;

  // ── String internals ──
  lastPluck: number;
  vibPhase: number;

  // ── Void internals ──
  rimSlot: number;
  rimCursor: number;

  // ── Spark ──
  halfLife: number;

  /** Last moveObject time (sample) for velocity estimates while held. */
  moveTime: number;
  /** Panic: dies at this sample time (−1 none). */
  doomAt: number;

  // ── Visitors hook (src/visitors/types.ts VisitorBodyFields) ──
  visitorType: number;
  mood: number;
  vstate: number;
  vtarget: number;
  vaux: number;
  vaux2: number;
  abductedBy: number;
  /** The patch slot a Saucer's alteration heals back to (what a Cartridge saves while it's altered). */
  patchHealsTo: number;
  stepMask: number;
  trappable: boolean;
  /** Units a Parasite has drained from this matter, 0..4 (the Governor re-claims it a tier down). */
  drained: number;

  // ── Stream energies (27, D60) ──
  energy: number;
  pitchSemis: number;
  boostUntil: number;
  /** Stream: finger target (su) the head moves toward by its energy's movement. */
  tx: number;
  ty: number;
  /** Stream: head velocity of its own (inertia / lag / coast), su/s. */
  hvx: number;
  hvy: number;
  /** Stream: sample time of the last Lightning segment / Acid drip; zigzag side. */
  eTime: number;
  eSide: number;
  /** Stream: birth sample time per trail point (Lightning fades its trail in a beat). */
  ptime: Float64Array | null;
  /** Touched by an energy: Fire contact seconds (heat), String burn seconds, burning-until (ignite), acid accumulator. */
  heatS: number;
  burnUntil: number;
  corrodeAcc: number;
  /** Spark ignited by Fire (once); Pulsar charged by Lightning (bar index); Visitor told to flee. */
  ignited: boolean;
  chargedBar: number;
  extraFireAt: number;
  /** Bitmask of the Acid pools this body is inside (slowed once on entry). */
  inPools: number;
  /** Sample time of the last energy contact sound for this body (one per beat while touching). */
  eContactAt: number;
  /** Lightning: the grid step (absolute index) of its last arc. */
  arcStep: number;
}

export function newBody(): Body {
  const b = {} as Body;
  b.points = null;
  b.pvel = null;
  b.ptime = null;
  resetBody(b, 0, Kind.Pulse);
  return b;
}

/** Reset every field to its default for a new object (allocation-free except Stream points on first use). */
export function resetBody(b: Body, id: number, kind: Kind): Body {
  b.id = id;
  b.kind = kind;
  b.x = b.y = b.vx = b.vy = 0;
  b.radius = 0;
  b.mass = 0;
  b.temperature = 1;
  b.spin = 0;
  b.units = 0;
  b.flags = 0;
  b.patchOverride = -1;
  b.patchHealsTo = -1;
  b.owner = 0;
  b.birthBeat = 0;
  b.birthTime = 0;
  b.strength = 0;
  b.reflectionsLeft = 0;
  b.sourceId = -1;
  b.ringKind = 0;
  b.life = 0;
  b.anchorId = -1;
  b.parkDist = 0;
  b.parkAngle = 0;
  b.homeX = b.homeY = 0;
  b.orbitParent = -1;
  b.orbitPeriod = 0;
  b.pointCount = 0;
  b.head = -1;
  b.width = 0;
  b.rate = 0;
  b.rateTrim = 0;
  b.phase = 0;
  b.lastFire = -1;
  b.x2 = b.y2 = 0;
  b.tension = 0.5;
  b.amp = 0;
  b.pullRadius = 0;
  b.coreRadius = 0;
  b.rimPageStart = 0;
  b.rimPageCount = 0;
  b.lastSwallow = 0;
  b.ghostHandle = -1;

  b.px = b.py = 0;
  b.gone = false;
  b.removeAt = -1;
  b.struckLo = 0;
  b.struckHi = 0;
  b.pslot = -1;
  b.s0 = 1;
  b.rMax = 1;
  b.rStart = 0;
  b.tStart = 0;
  b.edgesDone = 0;
  b.age = 0;
  b.rateRef = 0;
  b.activeFrom = 0;
  b.lastStep = 0;
  b.parkTarget = 0;
  b.glow = 0;
  b.orbitAngle = 0;
  b.orbitAccum = 0;
  b.orbitStart = 0;
  b.orbitGScale = 1;
  b.orbitLocked = false;
  b.steerUntil = -1;
  b.steerScale = 1;
  b.homeX2 = b.homeY2 = 0;
  b.bangX = b.bangY = b.bangX2 = b.bangY2 = 0;
  b.releaseTime = -1;
  b.lastPluck = -1;
  b.vibPhase = 0;
  b.rimSlot = -1;
  b.rimCursor = 0;
  b.halfLife = 0;
  b.moveTime = -1;
  b.doomAt = -1;
  // Visitors hook
  b.visitorType = -1;
  b.mood = 0;
  b.vstate = 0;
  b.vtarget = -1;
  b.vaux = 0;
  b.vaux2 = 0;
  b.abductedBy = -1;
  b.stepMask = 0;
  b.trappable = false;
  b.drained = 0;
  // Stream energies
  b.energy = 0;
  b.pitchSemis = 0;
  b.boostUntil = -1;
  b.tx = b.ty = 0;
  b.hvx = b.hvy = 0;
  b.eTime = -1;
  b.eSide = 1;
  b.heatS = 0;
  b.burnUntil = -1;
  b.corrodeAcc = 0;
  b.ignited = false;
  b.chargedBar = -1;
  b.extraFireAt = -1;
  b.inPools = 0;
  b.eContactAt = -1e18;
  b.arcStep = -1;
  if (kind === Kind.Stream) {
    if (!b.points) b.points = new Float32Array(LIMITS.streamPoints * 2);
    if (!b.pvel) b.pvel = new Float32Array(LIMITS.streamPoints * 2);
    if (!b.ptime) b.ptime = new Float64Array(LIMITS.streamPoints);
    b.points.fill(0);
    b.pvel.fill(0);
    b.ptime.fill(0);
  }
  return b;
}
