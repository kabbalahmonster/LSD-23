/**
 * The Audible World (22-input-and-physics-spec.md "World"): the exact CPU-side simulation everything
 * heard and seen comes from. Runs in the Sim Worker at 60 Hz (or lockstep offline).
 *
 * Rules kept here:
 *  - Physics never reads unit state or audio timing (rule 5). Time comes from the step's sample
 *    range, music from the Transport (which follows the audio sample counter).
 *  - Laws and Macros are decoded from Working Memory every step (rule 8).
 *  - Pulses are analytic rings; strikes are solved for the exact crossing time inside the step.
 *  - Steps are allocation-light: bodies, events, shoves and queued Intents are pooled.
 *
 * Event conventions (WorldEvent.a / .b where the contract leaves them open):
 *  - strike:      a = echo (0/1), b = 1 if a direct touch (strikeObject), 2 if a String crossing.
 *  - pulsarFire:  a = ring kind (0 plain, 1 K, 2 S, 3 X), b = step 0..15; strength = 1 striking, 0 sound-and-light only.
 *  - collision:   a = kind of B; strength = normalised impulse; b = 1 when it annihilated (1 if either died).
 *  - edgeHit:     a = edge (0 L, 1 R, 2 B, 3 T).
 *  - fuse:        id = result, other = absorbed.  split: id = original, other = new fragment.
 *  - swallow:     id = swallowed, other = Void; a = first DAC page, b = page count for this capture.
 *  - objectDied:  a = reason (DiedBy).
 *  - holdChanged: a = 0 running, 1 hold, 2 stopped.  refused: kind = refused kind.
 */
import type { Matter, WorldAccess, WorldEvent } from '../core/sim-contract';
import { SettingId, Source } from '../core/types';
import { Kind as KindNS, Flag as FlagNS, Gravity as GravityNS, Edges as EdgesNS, LIMITS as LIMITS_NS, PulsarRate as RateNS } from '../core/types';
import type { Kind as KindT } from '../core/types';
import type { Transport } from '../core/transport';
import { Evt as EvtNS, Intent, IF, OF, OE, OBJ_STRIDE, SNAP_HEADER, SNAP_MAX_OBJECTS, SNAP_POINTS_BASE, SNAP_MAX_STREAM_POINTS, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, UnitFlag, INTENT_SLOT } from '../core/protocol';
import { readLaws, readMacros, newLaws, newMacros, type LawsView, type MacrosView } from '../memory/tables';
import { lightSpeed, ringSpacing, heatHalfLifeScale, clamp, SU_PER_BAR, UNITS } from '../core/units';
import type { CartridgeObject } from '../storage/cartridge';
import { type Body, newBody, resetBody } from './body';
import { EventQueue } from './events';
import { Rng } from './rng';
import { T as TUNING } from './tuning';
import type { WorldHooks } from './governor-like';
import { NullGovernor } from './governor-like';
import { placeAnchored, newPlacement, farthestCorner, sizeFromShape } from './reflow';
import { toEnergy } from '../core/types';
import { EnergyField } from './energy';
import { Move } from '../memory/energies';

// Module-local aliases: one lookup at load instead of a live-binding read per access in hot loops.
const Kind = KindNS;
type Kind = KindT;
const Flag = FlagNS;
const Gravity = GravityNS;
const Edges = EdgesNS;
const LIMITS = LIMITS_NS;
const PulsarRate = RateNS;
const Evt = EvtNS;
const T = TUNING;

export const DiedBy = { cooled: 0, fused: 1, swallowed: 2, deleted: 3, evicted: 4, absorbed: 5, cancelled: 6, panic: 7, pulseEnd: 8, annihilated: 9, burnt: 10, dissolved: 11 } as const;
export const HoldState = { Running: 0, Hold: 1, Stopped: 2 } as const;
export const CrunchPhase = { None: 0, Crunching: 1, Released: 2, Bang: 3 } as const;
const crunchingNow = (p: number): boolean => p === CrunchPhase.Crunching || p === CrunchPhase.Released;

export interface WorldOptions {
  transport: Transport;
  /** Working Memory bytes (laws and macros are read from here every step). */
  mem: Uint8Array;
  /** World size in su (short side 1). */
  w?: number;
  h?: number;
  seed?: number;
  hooks?: WorldHooks;
}

const MAX_QUEUED = 128;
const ORBIT_BARS = [1, 2, 4, 8] as const;
/** Math.hypot is slow in V8; the hot paths use this. */
const hyp = (x: number, y: number): number => Math.sqrt(x * x + y * y);
const MAX_SHOVES = 32;
const TWO_PI = Math.PI * 2;
const STRIKEABLE = (k: number) => k === Kind.Mass || k === Kind.String || k === Kind.Spark || k === Kind.Stream || k === Kind.Visitor;
const GRABBABLE = (k: number) => k === Kind.Mass || k === Kind.Pulsar || k === Kind.String || k === Kind.Void;
const PERSISTENT = (k: number) => k === Kind.Mass || k === Kind.Pulsar || k === Kind.String || k === Kind.Void;

export class World implements WorldAccess {
  readonly transport: Transport;
  readonly laws: LawsView = newLaws();
  readonly macros: MacrosView = newMacros();
  /** The home screen in su (short side 1): what the player sees at Home, and "the screen" for everything that means it. */
  w: number;
  h: number;
  /**
   * Navigable space (26, N1): tiles per side of the field. 1 = closed (the field is the home screen: today's world).
   * Open, the field is tiles × the home screen, centred on it (the home screen is the centre tile).
   */
  tiles = 1;
  /** The field in su: where the Edges law applies. Equal to w × h while the field is closed. */
  fieldW: number;
  fieldH: number;
  hooks: WorldHooks;
  readonly events = new EventQueue();
  readonly rng: Rng;

  private mem: Uint8Array;
  private bodies: Body[] = [];
  private byId = new Map<number, Body>();
  private pool: Body[] = [];
  private nextId = 1;
  /** Pulse slot owners (for the per-object struck bitmask). */
  private pulseSlots: (Body | null)[] = new Array(LIMITS.pulse).fill(null);
  private pulses: Body[] = [];
  private anchor = -1;
  /** Gesture handle (source × 65536 + handle) → object id. */
  private gestures = new Map<number, number>();

  /** Step bounds (samples) and dt. */
  private t0 = 0;
  private t1 = 0;
  private dtReal = 0;
  private dt = 0;

  // Hold
  holdState: number = HoldState.Running;
  private holdPressTime = -1e18;
  /** Rings kept their place in the bar across a Hold: what they crossed before this time went by unheard. */
  private staleBefore = -Infinity;
  private resumeAt = -1;
  private queued: Float64Array[] = [];
  private queuedTimes = new Float64Array(MAX_QUEUED);
  private queuedCount = 0;
  /** Pulsars don't fire before this sample time (resume after interruption). */
  quietUntil = -1;

  // Crunch
  crunchPhase: number = CrunchPhase.None;
  crunchStart = -1;
  private crunchRelease = -1;
  bangTime = -1;
  private bangEnd = -1;

  // Panic
  private panicPulsarTime = -1;

  // Shoves
  private shoveT = new Float64Array(MAX_SHOVES);
  private shoveX = new Float64Array(MAX_SHOVES);
  private shoveY = new Float64Array(MAX_SHOVES);
  private shoveS = new Float64Array(MAX_SHOVES);
  private shoveCount = 0;

  // Heartbeat
  private hbTime = -1;
  private hbX = 0;
  private hbY = 0;
  private hbId = -1;

  /** Tilt gravity vector (Phase 4 fills it from device orientation; defaults to down). */
  tiltX = 0;
  tiltY = -1;
  /** Device tilt in g on screen (length ≤ 1); anything non-finite keeps plain Down. */
  setTilt(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      x = 0;
      y = -1;
    }
    const len = Math.hypot(x, y);
    const k = len > 1 ? 1 / len : 1;
    this.tiltX = x * k;
    this.tiltY = y * k;
  }
  /** Reduced motion: halves kick shoves. */
  reducedMotion = false;
  /**
   * Kind-group mutes (setMute target 200 + kind): bit k = kind k muted. Sound is the Governor's;
   * the World only shows it: the snapshot ORs Flag.Muted into those objects' flags so the renderer
   * can dim them. Body flags (and Cartridges) are untouched; muted matter keeps its units.
   */
  kindMuteMask = 0;
  /** Sample time of the last self-demonstrating test Spark (06: a Law change shows itself). */
  private lastDemo = -1e18;

  private voidSlots = [false, false, false];
  private place = newPlacement();
  /** Stream energies (27): recipes, pools, drops and arcs. */
  readonly energy: EnergyField = new EnergyField(this);
  /** @internal DiedBy codes, for the energy module. */
  readonly diedBy = DiedBy;

  constructor(o: WorldOptions) {
    this.transport = o.transport;
    this.mem = o.mem;
    this.w = o.w ?? 1;
    this.h = o.h ?? 1;
    this.fieldW = this.w;
    this.fieldH = this.h;
    this.rng = new Rng(o.seed ?? 23);
    this.hooks = o.hooks ?? new NullGovernor();
    for (let i = 0; i < MAX_QUEUED; i++) this.queued.push(new Float64Array(INTENT_SLOT));
    this.readTables();
  }

  /**
   * Decode Laws and Macros from Working Memory (rule 8). The light-trim byte has no exact 1.0
   * (bytes 127/128 decode to 0.9973/1.0027), which would put every strike ~0.3 % late and break
   * "space is time"; the two bytes either side of centre are read as exactly 1.
   */
  private readTables(): void {
    readLaws(this.mem, this.laws);
    readMacros(this.mem, this.macros);
    if (Math.abs(this.laws.lightTrim - 1) < 0.003) this.laws.lightTrim = 1;
    this.energy.read(this.mem);
  }

  /** Re-read Laws and Macros now (after a legitimate write mid-step, e.g. a Cartridge restore). */
  refreshTables(): void {
    this.readTables();
  }

  // ───────────────────────────── WorldAccess ─────────────────────────────

  get(id: number): Body | undefined {
    return this.byId.get(id);
  }

  forEach(cb: (m: Matter) => void): void {
    const bs = this.bodies;
    for (let i = 0; i < bs.length; i++) if (!bs[i].gone) cb(bs[i]);
  }

  anchorId(): number {
    return this.anchor;
  }

  scheduleShove(time: number, x: number, y: number, strength: number): void {
    if (!(Number.isFinite(time) && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(strength))) return;
    let i = this.shoveCount;
    if (i >= MAX_SHOVES) {
      // Drop the oldest.
      for (let k = 1; k < MAX_SHOVES; k++) {
        this.shoveT[k - 1] = this.shoveT[k];
        this.shoveX[k - 1] = this.shoveX[k];
        this.shoveY[k - 1] = this.shoveY[k];
        this.shoveS[k - 1] = this.shoveS[k];
      }
      i = MAX_SHOVES - 1;
    } else this.shoveCount++;
    this.shoveT[i] = time;
    this.shoveX[i] = x;
    this.shoveY[i] = y;
    this.shoveS[i] = clamp(strength, 0, T.shoveMax);
  }

  warm(id: number, amount: number): void {
    const b = this.byId.get(id);
    if (b && !b.gone && Number.isFinite(amount)) b.temperature = clamp(b.temperature + amount, 0, 1);
  }

  // ───────────────────────────── Queries ─────────────────────────────

  /** Live (not gone) body count; optionally of one kind. */
  count(kind?: Kind): number {
    let n = 0;
    for (const b of this.bodies) if (!b.gone && (kind === undefined || b.kind === kind)) n++;
    return n;
  }

  /** Every body still in the snapshot (including fading ones). */
  allBodies(): readonly Body[] {
    return this.bodies;
  }

  /** Ring spacing in su (with the Time law). */
  spacing(): number {
    return ringSpacing(this.transport.beatsPerBar, this.laws.timeMul);
  }

  /** Wave speed in su per real second, with Time law and light trim. */
  lightSpeed(): number {
    return lightSpeed(this.transport.bpm, this.transport.beatsPerBar, this.laws.timeMul) * this.laws.lightTrim;
  }

  /** Void ducking at a point, in dB (≤ 0): up to −12 dB at a core, reaching radius × 4. */
  duckAt(x: number, y: number): number {
    let db = 0;
    for (const v of this.bodies) {
      if (v.gone || v.kind !== Kind.Void) continue;
      const reach = v.radius * T.voidDuckMul;
      const d = hyp(this.sdx(x - v.x), this.sdy(y - v.y));
      if (d >= reach) continue;
      const k = d <= v.coreRadius ? 1 : 1 - (d - v.coreRadius) / Math.max(1e-6, reach - v.coreRadius);
      db = Math.min(db, -T.voidDuckDb * k);
    }
    return db;
  }

  /**
   * Self-demonstrating Laws (06): one audible test Spark dropped from near the top of the scene so a
   * new Gravity or Edges law shows itself at once. It drifts sideways too, so None (nothing pulls)
   * and Edges (reflect / wrap / absorb at the side wall) are visible. At most one per
   * T.lawDemoMinS (a strength slider being dragged doesn't spray Sparks). Returns its id or −1.
   */
  demoSpark(time: number): number {
    const sr = this.transport.sampleRate;
    if (time - this.lastDemo < T.lawDemoMinS * sr) return -1;
    if (this.holdState !== HoldState.Running || this.crunchPhase !== CrunchPhase.None) return -1;
    const side = this.rng.next() < 0.5 ? -1 : 1;
    const x = -side * this.w * 0.25 * this.rng.next();
    const y = this.h / 2 - T.lawDemoInset;
    const before = this.bodies.length;
    if (this.createSparks(x, y, side * T.lawDemoVx, -T.lawDemoVy, 1, time) < 1) return -1;
    this.lastDemo = time;
    const b = this.bodies[this.bodies.length - 1];
    if (this.bodies.length <= before || b.kind !== Kind.Spark) return -1;
    // Exactly the demo direction (no flick spread), so the law alone decides the path.
    b.vx = side * T.lawDemoVx;
    b.vy = -T.lawDemoVy;
    return b.id;
  }

  /** Cancel a scheduled anchor Pulsar (a Dimension restored before the first touch asks again at start). */
  cancelPendingAnchor(): boolean {
    if (this.hbTime < 0) return false;
    this.hbTime = -1;
    return true;
  }

  /** Emit objectBorn for every live object (a restored world announcing itself at the first touch). */
  reannounce(time: number): void {
    for (const b of this.bodies) if (!b.gone) this.events.push(Evt.objectBorn, time, b.id, b.sourceId, b.x, b.y, b.strength, b.kind, b.ringKind, 0);
  }

  /** Reserve an id now for an object created later (heartbeat). */
  reserveId(): number {
    return this.nextId++;
  }

  // ───────────────────────────── Units mirror ─────────────────────────────

  /** Mirror unit ownership from a Chip Report frame (the chip owns the truth). Never used by physics. */
  mirrorUnits(report: Float64Array): void {
    const bs = this.bodies;
    for (let i = 0; i < bs.length; i++) {
      bs[i].units = 0;
      bs[i].flags &= ~Flag.Sharing;
    }
    for (let u = 0; u < UNITS; u++) {
      const owner = report[REPORT_UNITS_BASE + u];
      if (!(owner >= 0)) continue;
      const b = this.byId.get(owner);
      if (!b) continue;
      b.units++;
      if ((report[REPORT_UNIT_FLAGS_BASE + u] | 0) & UnitFlag.Sharing) b.flags |= Flag.Sharing;
    }
  }

  // ───────────────────────────── Creation ─────────────────────────────

  private alloc(kind: Kind, time: number, owner: number, id = -1): Body {
    const b = this.pool.pop() ?? newBody();
    resetBody(b, id >= 0 ? id : this.nextId++, kind);
    if (id >= this.nextId) this.nextId = id + 1;
    b.owner = owner;
    b.birthTime = time;
    b.birthBeat = this.transport.beatAt(time);
    if (owner >= 100) b.flags |= Flag.Temporary;
    this.bodies.push(b);
    this.byId.set(b.id, b);
    return b;
  }

  private born(b: Body, time: number): void {
    b.px = b.x;
    b.py = b.y;
    this.events.push(Evt.objectBorn, time, b.id, b.sourceId, b.x, b.y, b.strength, b.kind, b.ringKind, 0);
  }

  /**
   * Population limits (22): temporary matter first, then the oldest coldest non-persistent of that
   * kind. Pulsars and Voids with no temporaries are refused. Pulses evict the lowest strength.
   * Returns false (and emits `refused`) if the new object can't be admitted.
   */
  private admit(kind: Kind, x: number, y: number, owner: number, time: number, newStrength = 1): boolean {
    const limit = this.limitOf(kind);
    let n = 0;
    for (const b of this.bodies) if (!b.gone && b.kind === kind && (kind !== Kind.Spark || b.flags & Flag.Audible)) n++;
    if (n < limit) return true;
    const visitor = owner >= 100;
    let victim: Body | null = null;
    for (const b of this.bodies) {
      if (b.gone || b.kind !== kind || !(b.flags & Flag.Temporary)) continue;
      if (kind === Kind.Spark && !(b.flags & Flag.Audible)) continue;
      if (!victim || b.birthTime < victim.birthTime) victim = b;
    }
    if (!victim && !visitor) {
      if (kind === Kind.Pulse) {
        for (const b of this.bodies) if (!b.gone && b.kind === Kind.Pulse && (!victim || b.strength < victim.strength)) victim = b;
        if (victim && victim.strength > newStrength) victim = null;
        if (!victim) return false; // silently: a weaker ring isn't worth a refusal tick
      } else if (kind !== Kind.Pulsar && kind !== Kind.Void) {
        for (const b of this.bodies) {
          if (b.gone || b.kind !== kind || b.flags & (Flag.Immortal | Flag.Anchor | Flag.Held)) continue;
          if (kind === Kind.Spark && !(b.flags & Flag.Audible)) continue;
          if (!victim || b.temperature < victim.temperature - 1e-9 || (Math.abs(b.temperature - victim.temperature) <= 1e-9 && b.birthTime < victim.birthTime)) victim = b;
        }
      }
    }
    if (!victim) {
      if (kind !== Kind.Pulse) this.events.push(Evt.refused, time, -1, -1, x, y, 0, kind);
      return false;
    }
    this.kill(victim, time, DiedBy.evicted, 0);
    return true;
  }

  private limitOf(kind: Kind): number {
    switch (kind) {
      case Kind.Pulse:
        return LIMITS.pulse;
      case Kind.Spark:
        return LIMITS.audibleSpark;
      case Kind.Mass:
        return LIMITS.mass;
      case Kind.Stream:
        return LIMITS.stream;
      case Kind.Pulsar:
        return LIMITS.pulsar;
      case Kind.String:
        return LIMITS.string;
      case Kind.Void:
        return LIMITS.void;
      default:
        return 0;
    }
  }

  private takePulseSlot(): number {
    for (let s = 0; s < this.pulseSlots.length; s++) {
      if (!this.pulseSlots[s]) {
        // Clear this slot's struck bit on every body.
        const lo = s < 32;
        const mask = ~(1 << (s & 31));
        for (const b of this.bodies) {
          if (lo) b.struckLo &= mask;
          else b.struckHi &= mask;
        }
        return s;
      }
    }
    return -1;
  }

  /** Spawn a Pulse ring (tap or Pulsar). Returns the body or null if refused. */
  spawnPulse(x: number, y: number, s0: number, time: number, owner: number, sourceId: number, ringKind: number, strikes: boolean, eventTime = time): Body | null {
    s0 = clamp(Number.isFinite(s0) ? s0 : 1, T.pulseMinStrength, 1);
    if (!this.admit(Kind.Pulse, x, y, owner, time, s0)) return null;
    const slot = this.takePulseSlot();
    if (slot < 0) return null;
    const b = this.alloc(Kind.Pulse, time, owner);
    b.x = x;
    b.y = y;
    b.s0 = s0;
    b.strength = s0;
    b.sourceId = sourceId;
    b.ringKind = ringKind;
    b.reflectionsLeft = this.laws.reflections;
    b.rMax = Math.max(1e-3, this.reach(x, y));
    b.rStart = 0;
    b.tStart = time;
    b.pslot = slot;
    if (strikes) b.flags |= Flag.Strikes;
    this.pulseSlots[slot] = b;
    this.pulses.push(b);
    this.born(b, eventTime);
    return b;
  }

  createPulse(x: number, y: number, strength: number, time: number, owner = 0, eventTime = time): Body | null {
    return this.spawnPulse(x, y, strength > 0 ? strength : 1, time, owner, -1, 4, true, eventTime);
  }

  createSparks(x: number, y: number, vx: number, vy: number, count: number, time: number, owner = 0, eventTime = time): number {
    const n = clamp(Math.floor(count), 1, T.sparkAudiblePerFlick);
    const speed = hyp(vx, vy);
    const ang = Math.atan2(vy, vx);
    let made = 0;
    for (let i = 0; i < n; i++) {
      if (!this.admit(Kind.Spark, x, y, owner, time)) break;
      const b = this.alloc(Kind.Spark, time, owner);
      const a = ang + this.rng.range(-T.sparkSpread, T.sparkSpread);
      const s = speed * (1 + this.rng.range(-T.sparkSpeedJitter, T.sparkSpeedJitter));
      b.x = x;
      b.y = y;
      b.vx = Math.cos(a) * s;
      b.vy = Math.sin(a) * s;
      b.radius = T.sparkRadius;
      b.mass = b.radius * b.radius;
      b.flags |= Flag.Audible | Flag.Free;
      b.halfLife = T.hlSpark;
      this.born(b, eventTime);
      made++;
    }
    return made;
  }

  createMass(x: number, y: number, radius: number, time: number, owner = 0, held = true, eventTime = time): Body | null {
    if (!this.admit(Kind.Mass, x, y, owner, time)) return null;
    const b = this.alloc(Kind.Mass, time, owner);
    b.x = x;
    b.y = y;
    this.setRadius(b, clamp(radius, T.massMinR, T.massMaxR));
    if (held) {
      b.flags |= Flag.Held;
      b.moveTime = time;
    }
    this.born(b, eventTime);
    return b;
  }

  createPulsar(x: number, y: number, rateIndex: number, time: number, owner = 0, id = -1, eventTime = time): Body | null {
    if (!this.admit(Kind.Pulsar, x, y, owner, time)) return null;
    const b = this.alloc(Kind.Pulsar, time, owner, id);
    b.x = x;
    b.y = y;
    b.radius = T.pulsarCore;
    b.rate = rateIndex >= 0 && rateIndex < 8 ? Math.floor(rateIndex) : PulsarRate.Whole;
    b.activeFrom = time;
    b.rateRef = 0;
    this.born(b, eventTime);
    this.electAnchor();
    // Parked objects that had no Pulsar anchor to this one at their current distance.
    for (const o of this.bodies) {
      if (o.gone || o === b || !(o.flags & Flag.Parked) || o.anchorId >= 0) continue;
      this.anchorTo(o, b, false);
    }
    return b;
  }

  createString(x1: number, y1: number, x2: number, y2: number, time: number, owner = 0, eventTime = time): Body | null {
    if (!this.admit(Kind.String, x1, y1, owner, time)) return null;
    const b = this.alloc(Kind.String, time, owner);
    b.x = x1;
    b.y = y1;
    b.x2 = x2;
    b.y2 = y2;
    if (this.seam) this.wrapString(b); // drawn across the seam: the short way round, not across the whole field
    b.radius = 0.004;
    b.tension = 0.5;
    b.lastPluck = time;
    this.park(b, false);
    this.born(b, eventTime);
    return b;
  }

  createStream(x: number, y: number, time: number, owner = 0, eventTime = time, energy = 0): Body | null {
    if (!this.admit(Kind.Stream, x, y, owner, time)) return null;
    const b = this.alloc(Kind.Stream, time, owner);
    b.flags |= Flag.Drawing;
    b.width = T.streamWidth;
    b.radius = T.streamWidth;
    b.energy = toEnergy(energy);
    b.halfLife = this.energy.recipe(b).halfLife;
    b.tx = x;
    b.ty = y;
    b.eTime = time;
    this.addStreamPoint(b, x, y, time, true);
    this.born(b, eventTime);
    return b;
  }

  // ── Visitors hook (src/visitors): step 3 callback and the Visitor body ──
  /** 22 step 3 "Update Visitors": called after forces, before integration (set by SimCore). */
  onVisitors: ((t0: number, t1: number) => void) | null = null;

  /** A Visitor's body (Kind.Visitor, owner = its source): not matter, but snapshotted, grabbable and claimed. */
  createVisitor(x: number, y: number, owner: number, type: number, time: number): Body {
    const b = this.alloc(Kind.Visitor, time, owner);
    b.x = x;
    b.y = y;
    b.radius = 0.03;
    b.visitorType = type;
    this.born(b, time);
    return b;
  }

  createVoid(x: number, y: number, radius: number, time: number, owner = 0, eventTime = time): Body | null {
    if (!this.admit(Kind.Void, x, y, owner, time)) return null;
    const b = this.alloc(Kind.Void, time, owner);
    b.x = x;
    b.y = y;
    this.setVoidRadius(b, radius);
    b.lastSwallow = time;
    const slot = this.voidSlots.indexOf(false);
    b.rimSlot = slot;
    if (slot >= 0) this.voidSlots[slot] = true;
    b.rimPageStart = Math.max(0, slot) * T.rimPages;
    b.rimPageCount = 0;
    this.park(b, true);
    this.born(b, eventTime);
    return b;
  }

  private setRadius(b: Body, r: number): void {
    b.radius = r;
    b.mass = r * r;
  }

  private setVoidRadius(b: Body, r: number): void {
    r = clamp(Number.isFinite(r) ? r : T.voidMinR, T.voidMinR, T.voidMaxR);
    b.radius = r;
    b.mass = r * r;
    b.pullRadius = r * T.voidPullMul;
    b.coreRadius = r * T.voidCore;
  }

  private addStreamPoint(b: Body, x: number, y: number, time: number, force = false): void {
    const pts = b.points!;
    if (!force && b.pointCount > 0) {
      const hx = pts[b.head * 2];
      const hy = pts[b.head * 2 + 1];
      if (hyp(this.sdx(x - hx), this.sdy(y - hy)) < T.streamMinStep) {
        pts[b.head * 2] = x;
        pts[b.head * 2 + 1] = y;
        this.setHead(b, x, y, time);
        return;
      }
    }
    this.pushPoint(b, x, y, time);
    this.setHead(b, x, y, time);
  }

  /** A new trail point at the head; the energy's trail length caps how many are kept (the oldest go). */
  private pushPoint(b: Body, x: number, y: number, time: number): void {
    const pts = b.points!;
    b.head = (b.head + 1) % LIMITS.streamPoints;
    pts[b.head * 2] = x;
    pts[b.head * 2 + 1] = y;
    b.pvel![b.head * 2] = 0;
    b.pvel![b.head * 2 + 1] = 0;
    if (b.ptime) b.ptime[b.head] = time;
    b.pointCount = Math.min(LIMITS.streamPoints, this.energy.recipe(b).trailPoints, b.pointCount + 1);
  }

  /**
   * @internal Energy heads (27): lay a trail point at (x, y) without touching the head's own position or
   * velocity (the energy moved it). Closer than the minimum step to the last point, it moves that point instead.
   */
  layPoint(b: Body, x: number, y: number, time: number): void {
    const pts = b.points!;
    if (b.pointCount > 0 && hyp(this.sdx(x - pts[b.head * 2]), this.sdy(y - pts[b.head * 2 + 1])) < T.streamMinStep) {
      pts[b.head * 2] = x;
      pts[b.head * 2 + 1] = y;
      return;
    }
    this.pushPoint(b, x, y, time);
  }

  /** @internal Fire meets Acid: the oldest half of a trail boils off (at least the head stays). */
  halveTrail(b: Body): void {
    b.pointCount = Math.max(1, Math.ceil(b.pointCount / 2));
  }

  private setHead(b: Body, x: number, y: number, time: number): void {
    const dts = b.moveTime >= 0 ? (time - b.moveTime) / this.transport.sampleRate : 0;
    if (dts > 1e-4) {
      b.vx = this.sdx(x - b.x) / dts;
      b.vy = this.sdy(y - b.y) / dts;
    }
    b.moveTime = time;
    b.x = x;
    b.y = y;
  }

  // ───────────────────────────── Anchors & parking ─────────────────────────────

  private electAnchor(): void {
    let best: Body | null = null;
    for (const b of this.bodies) {
      if (b.gone || b.kind !== Kind.Pulsar || b.flags & (Flag.Temporary | Flag.Muted | Flag.Dying) || b.owner >= 100) continue;
      if (!best || b.birthTime < best.birthTime || (b.birthTime === best.birthTime && b.id < best.id)) best = b;
    }
    const prev = this.anchor;
    const next = best ? best.id : -1;
    if (prev === next) return;
    const old = this.byId.get(prev);
    if (old) {
      old.flags &= ~Flag.Anchor;
      if (old.rate === PulsarRate.Pattern) old.rate = PulsarRate.Whole;
    }
    if (best) {
      best.flags |= Flag.Anchor;
      if (best.rate === PulsarRate.Whole) best.rate = PulsarRate.Pattern;
    }
    this.anchor = next;
  }

  /** Anchor point of a parked body (Strings anchor by their midpoint). */
  private anchorPoint(b: Body, out: { x: number; y: number }): void {
    if (b.kind === Kind.String) {
      out.x = (b.x + b.x2) / 2;
      out.y = (b.y + b.y2) / 2;
    } else {
      out.x = b.x;
      out.y = b.y;
    }
  }
  private tmp = { x: 0, y: 0 };

  private nearestPulsar(x: number, y: number, except: Body | null): Body | null {
    let best: Body | null = null;
    let bd = Infinity;
    for (const p of this.bodies) {
      if (p.gone || p.kind !== Kind.Pulsar || p === except || p.flags & Flag.Dying) continue;
      const d = this.sdx(p.x - x) ** 2 + this.sdy(p.y - y) ** 2;
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  private anchorTo(b: Body, p: Body | null, capture: boolean): void {
    this.anchorPoint(b, this.tmp);
    if (!p) {
      b.anchorId = -1;
      b.parkDist = 0;
      b.parkTarget = 0;
      return;
    }
    const dx = this.sdx(this.tmp.x - p.x);
    const dy = this.sdy(this.tmp.y - p.y);
    const d = hyp(dx, dy);
    b.anchorId = p.id;
    b.parkDist = d;
    b.parkAngle = d > 1e-9 ? Math.atan2(dy, dx) : 0;
    b.parkTarget = capture ? this.captureDist(d) : d;
  }

  /** Ring capture (22 §Parking): within the Leash's band of a Beat Ring → that ring's distance. */
  captureDist(d: number): number {
    const band = this.hooks.captureBand();
    if (!(band > 0)) return d;
    const sp = this.spacing();
    const k = Math.round(d / sp);
    if (k < 1) return d;
    const target = k * sp;
    return Math.abs(d - target) <= band / 2 ? target : d;
  }

  /** Park a body at its current position: anchored to the nearest Pulsar at a fixed distance. */
  park(b: Body, noSnap: boolean): void {
    b.flags |= Flag.Parked;
    b.flags &= ~(Flag.Free | Flag.Held);
    b.vx = b.vy = 0;
    this.anchorPoint(b, this.tmp);
    const p = this.nearestPulsar(this.tmp.x, this.tmp.y, b);
    const capture = !noSnap && !(b.flags & Flag.NoSnap) && (b.kind === Kind.Mass || b.kind === Kind.String);
    this.anchorTo(b, p, capture);
  }

  private free(b: Body, vx: number, vy: number): void {
    b.flags &= ~(Flag.Parked | Flag.Held);
    b.flags |= Flag.Free;
    b.anchorId = -1;
    b.vx = Number.isFinite(vx) ? vx : 0;
    b.vy = Number.isFinite(vy) ? vy : 0;
  }

  /** Re-anchor everything that was anchored to `p` to the nearest other Pulsar, at its new distance. */
  private reanchorFrom(p: Body): void {
    for (const o of this.bodies) {
      if (o.gone || o.anchorId !== p.id) continue;
      this.anchorPoint(o, this.tmp);
      this.anchorTo(o, this.nearestPulsar(this.tmp.x, this.tmp.y, p), false);
    }
  }

  // ───────────────────────────── Death ─────────────────────────────

  /** Remove from play: emits objectDied now; a fading body stays in the snapshot for `fadeS`. */
  kill(b: Body, time: number, reason: number, fadeS: number): void {
    if (b.gone) return;
    b.gone = true;
    b.flags &= ~Flag.Held;
    if (fadeS > 0) b.flags |= Flag.Dying;
    b.removeAt = time + fadeS * this.transport.sampleRate;
    this.events.push(Evt.objectDied, time, b.id, -1, b.x, b.y, b.temperature, b.kind, reason, 0);
    if (b.kind === Kind.Pulse && b.pslot >= 0) {
      this.pulseSlots[b.pslot] = null;
      b.pslot = -1;
    }
    if (b.kind === Kind.Void && b.rimSlot >= 0) {
      this.voidSlots[b.rimSlot] = false;
      b.rimSlot = -1;
    }
    if (b.kind === Kind.Pulsar) {
      this.reanchorFrom(b);
      if (this.anchor === b.id) {
        b.flags &= ~Flag.Anchor;
        this.anchor = -1;
      }
      this.electAnchor();
    }
    for (const [k, id] of this.gestures) if (id === b.id) this.gestures.delete(k);
  }

  /** Remove bodies whose time has come (after events are dispatched). */
  flushDead(now: number): void {
    const bs = this.bodies;
    let j = 0;
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (b.gone && b.removeAt <= now) {
        if (this.byId.get(b.id) === b) this.byId.delete(b.id);
        this.pool.push(b);
      } else bs[j++] = b;
    }
    bs.length = j;
    const ps = this.pulses;
    j = 0;
    for (let i = 0; i < ps.length; i++) if (!ps[i].gone) ps[j++] = ps[i];
    ps.length = j;
  }

  /** Remove everything at once (used before restoring a Cartridge). No events. */
  clear(): void {
    for (const b of this.bodies) this.pool.push(b);
    this.bodies.length = 0;
    this.pulses.length = 0;
    this.byId.clear();
    this.pulseSlots.fill(null);
    this.voidSlots.fill(false);
    this.gestures.clear();
    this.anchor = -1;
    this.crunchPhase = CrunchPhase.None;
    this.holdState = HoldState.Running;
    this.queuedCount = 0;
    this.shoveCount = 0;
    this.hbTime = -1;
    this.energy.clear();
  }

  // ───────────────────────────── Heartbeat ─────────────────────────────

  /** Schedule the heartbeat anchor Pulsar at `time` (the next downbeat after the first touch). */
  scheduleHeartbeat(time: number, x: number, y: number, id: number): void {
    this.hbTime = time;
    this.hbX = x;
    this.hbY = y;
    this.hbId = id;
  }

  /** An anchor Pulsar at (x, y) at `time` if no Pulsar exists then (Dimension load, 22 §Loading). */
  requestAnchor(time: number, x: number, y: number): void {
    if (this.hbTime >= 0) return;
    this.scheduleHeartbeat(time, clamp(x, -this.w / 2, this.w / 2), clamp(y, -this.h / 2, this.h / 2), this.reserveId());
  }

  // ───────────────────────────── Intents ─────────────────────────────

  /**
   * Apply one matter/world Intent. `rec[off..off+16]` is an Intent record (protocol.ts IF / Intent).
   * `time` is the Intent's contact time (sample); the physical effect happens inside the current step.
   * Returns true if the World handled the code.
   */
  applyIntent(code: number, rec: Float64Array, off: number, time: number): boolean {
    const p = off + IF.p0;
    const source = rec[off + IF.source] | 0;
    const handle = rec[off + IF.handle] | 0;
    const key = source * 65536 + (handle & 0xffff);
    const tp = Math.min(this.t1, Math.max(this.t0, time));
    const sr = this.transport.sampleRate;
    const te = Number.isFinite(time) && time >= this.t0 - T.maxLateS * sr ? Math.min(time, this.t1) : tp;
    const f = (i: number) => {
      const v = rec[p + i];
      return Number.isFinite(v) ? v : 0;
    };
    // Positions are world su anywhere in the field (the main thread moved them through the camera).
    const fx = (i: number) => clamp(f(i), -this.fieldW, this.fieldW);
    const fy = (i: number) => clamp(f(i), -this.fieldH, this.fieldH);
    const fv = (i: number) => clamp(f(i), -T.maxSpeed, T.maxSpeed);

    // Global controls (always handled, even in Hold or Crunch).
    switch (code) {
      case Intent.beginCrunch:
        this.beginCrunch(tp);
        return true;
      case Intent.releaseCrunch:
        this.releaseCrunch(tp);
        return true;
      case Intent.hold:
        this.hold(tp);
        return true;
      case Intent.releaseHold:
        this.releaseHold(tp);
        return true;
      case Intent.stopAll:
        this.setHold(HoldState.Stopped, tp);
        return true;
      case Intent.panic:
        this.panic(tp);
        return true;
      case Intent.contact:
        this.events.push(Evt.contact, te, -1, -1, fx(0), fy(1), 1, 0, f(2), f(3));
        return true;
      case Intent.cancelGesture: {
        const id = this.gestures.get(source * 65536 + (f(0) & 0xffff));
        const b = id !== undefined ? this.byId.get(id) : undefined;
        if (b && (b.flags & (Flag.Held | Flag.Drawing) || b.kind === Kind.Void)) this.kill(b, tp, DiedBy.cancelled, 0);
        this.gestures.delete(source * 65536 + (f(0) & 0xffff));
        return true;
      }
      case Intent.setSetting:
        if ((f(0) | 0) === SettingId.reducedMotion) this.reducedMotion = f(1) > 0;
        else if ((f(0) | 0) === SettingId.tilt) this.setTilt(f(1), f(2)); // Input hook: device tilt (src/input/tilt.ts)
        return false; // the Governor may want it too
    }

    if (!this.isMatterIntent(code)) return false;

    // Any gesture that arrives during Crunch is ignored until it ends (22).
    if (this.crunchPhase === CrunchPhase.Crunching || this.crunchPhase === CrunchPhase.Released) return true;

    // Hold: new touches queue and fire on release. A touch resumes from a full stop.
    if (this.holdState !== HoldState.Running) {
      if (this.holdState === HoldState.Stopped && this.resumeAt < 0) this.resumeAt = this.transport.nextBeat(tp);
      this.enqueue(rec, off, time);
      return true;
    }

    switch (code) {
      case Intent.createPulse:
        this.createPulse(fx(0), fy(1), f(2), tp, source, te);
        return true;
      case Intent.createSparks:
        this.createSparks(fx(0), fy(1), fv(2), fv(3), f(4), tp, source, te);
        return true;
      case Intent.beginMass: {
        const b = this.createMass(fx(0), fy(1), f(2), tp, source, true, te);
        if (b) this.gestures.set(key, b.id);
        return true;
      }
      case Intent.growMass: {
        const b = this.gestureBody(key, Kind.Mass);
        if (b) {
          this.moveHeld(b, fx(0), fy(1), 0, tp);
          this.setRadius(b, clamp(f(2), T.massMinR, T.massMaxR));
        }
        return true;
      }
      case Intent.releaseMass: {
        const b = this.gestureBody(key, Kind.Mass);
        if (b) {
          this.moveHeld(b, fx(0), fy(1), 0, tp);
          this.setRadius(b, clamp(f(2), T.massMinR, T.massMaxR));
          this.releaseBody(b, fv(3), fv(4), f(5) > 0);
          this.gestures.delete(key);
        }
        return true;
      }
      case Intent.beginStream: {
        const b = this.createStream(fx(0), fy(1), tp, source, te, f(2));
        if (b) this.gestures.set(key, b.id);
        return true;
      }
      case Intent.extendStream:
      case Intent.endStream: {
        const b = this.gestureBody(key, Kind.Stream);
        if (b && b.flags & Flag.Drawing) {
          // Plasma follows the finger; the other energies chase it with their own movement (27).
          if (this.energy.recipe(b).move === Move.Follow) this.addStreamPoint(b, fx(0), fy(1), tp);
          else {
            // Round the seam the short way (an open field with Wrap; plain otherwise).
            b.tx = b.x + this.sdx(fx(0) - b.x);
            b.ty = b.y + this.sdy(fy(1) - b.y);
          }
          if (code === Intent.endStream) {
            b.flags &= ~Flag.Drawing;
            b.releaseTime = tp;
            this.gestures.delete(key);
          }
        }
        return true;
      }
      case Intent.createPulsar:
        this.createPulsar(fx(0), fy(1), f(2), tp, source, -1, te);
        return true;
      case Intent.createString:
        this.createString(fx(0), fy(1), fx(2), fy(3), tp, source, te);
        return true;
      case Intent.beginVoid: {
        const b = this.createVoid(fx(0), fy(1), f(2), tp, source, te);
        if (b) this.gestures.set(key, b.id);
        return true;
      }
      case Intent.growVoid:
      case Intent.endVoid: {
        const b = this.gestureBody(key, Kind.Void);
        if (b) {
          b.x = fx(0);
          b.y = fy(1);
          this.setVoidRadius(b, f(2));
          if (code === Intent.endVoid) {
            this.park(b, true);
            this.gestures.delete(key);
          }
        }
        return true;
      }
      case Intent.strikeObject: {
        const b = this.byId.get(f(0));
        if (b && !b.gone) this.strike(b, -1, clamp(f(1) > 0 ? f(1) : 1, 0, 1), te, 0, source === 0 ? 1 : 3, b.x, b.y); // b: 1 direct touch, 3 Ghost/Visitor replay
        return true;
      }
      case Intent.moveObject: {
        const b = this.byId.get(f(0));
        if (b && !b.gone && GRABBABLE(b.kind)) this.moveHeld(b, fx(1), fy(2), f(3) | 0, tp);
        return true;
      }
      case Intent.releaseObject: {
        const b = this.byId.get(f(0));
        if (b && !b.gone && GRABBABLE(b.kind)) this.releaseBody(b, fv(3), fv(4), f(5) > 0);
        return true;
      }
      case Intent.setObjectValue: {
        const b = this.byId.get(f(0));
        if (b && !b.gone) this.setObjectValue(b, f(1) | 0, f(2), tp);
        return true;
      }
      case Intent.deleteObject: {
        const b = this.byId.get(f(0));
        if (b && !b.gone && (GRABBABLE(b.kind) || b.kind === Kind.Stream)) {
          b.flags &= ~(Flag.Parked | Flag.Held);
          b.vx = fv(1);
          b.vy = fv(2);
          this.kill(b, te, DiedBy.deleted, T.fadeS);
        }
        return true;
      }
      case Intent.dialPulsar: {
        const b = this.byId.get(f(0));
        if (b && !b.gone && b.kind === Kind.Pulsar) {
          b.rate = (((b.rate + Math.round(f(1))) % 8) + 8) % 8;
          b.rateRef = this.alignedRef(b, tp);
        }
        return true;
      }
      case Intent.setEnergy: {
        // Inspector ENERGY on a live Stream (27): its movement, touch and sound change from now.
        const b = this.byId.get(f(0));
        if (b && !b.gone && b.kind === Kind.Stream) {
          b.energy = toEnergy(f(1));
          b.halfLife = this.energy.recipe(b).halfLife;
          b.tx = b.x;
          b.ty = b.y;
          b.hvx = b.vx;
          b.hvy = b.vy;
        }
        return true;
      }
    }
    return false;
  }

  private isMatterIntent(code: number): boolean {
    return (code >= Intent.createPulse && code <= Intent.deleteObject) || code === Intent.dialPulsar || code === Intent.setEnergy;
  }

  private gestureBody(key: number, kind: Kind): Body | undefined {
    const id = this.gestures.get(key);
    const b = id !== undefined ? this.byId.get(id) : undefined;
    return b && !b.gone && b.kind === kind ? b : undefined;
  }

  private enqueue(rec: Float64Array, off: number, time: number): void {
    if (this.queuedCount >= MAX_QUEUED) return;
    this.queued[this.queuedCount].set(rec.subarray(off, off + INTENT_SLOT));
    this.queuedTimes[this.queuedCount] = time;
    this.queuedCount++;
  }

  /** The beat a rate's periods count from, chosen so a rate/trim change keeps phase continuity. */
  private alignedRef(b: Body, time: number): number {
    if (b.rateTrim === 0) return 0;
    return b.lastFire >= 0 ? this.transport.beatAt(b.lastFire) : this.transport.beatAt(time);
  }

  private setObjectValue(b: Body, field: number, value: number, time: number): void {
    if (!Number.isFinite(value)) return;
    switch (field) {
      case 0:
        if (b.kind === Kind.Pulsar) {
          b.rate = clamp(Math.round(value), 0, 7);
          b.rateRef = this.alignedRef(b, time);
        }
        break;
      case 1:
        if (b.kind === Kind.Pulsar) {
          b.rateTrim = clamp(value, -0.01, 0.01);
          b.rateRef = b.rateTrim === 0 ? 0 : b.lastFire >= 0 ? this.transport.beatAt(b.lastFire) : this.transport.beatAt(time);
        }
        break;
      case 2:
        if (b.kind === Kind.Mass) this.setRadius(b, clamp(value, T.massMinR, T.fuseMaxR));
        else if (b.kind === Kind.Void) this.setVoidRadius(b, value);
        break;
      case 3:
        if (b.kind === Kind.String) b.tension = clamp(value, 0, 1);
        break;
      case 4:
        b.flags |= value & (Flag.Immortal | Flag.PitchLocked | Flag.Muted | (b.kind === Kind.Mass || b.kind === Kind.String ? Flag.NoSnap : 0));
        if (b.kind === Kind.Pulsar) this.electAnchor();
        break;
      case 5:
        b.flags &= ~(value & (Flag.Immortal | Flag.PitchLocked | Flag.Muted | Flag.NoSnap));
        if (b.kind === Kind.Pulsar) this.electAnchor();
        break;
      case 6:
        b.patchOverride = clamp(Math.round(value), -1, 7);
        break;
      case 7: // Visitors hook: Pulsar 16-step fire mask (the Surveyor's Euclidean rhythm); 0 = normal
        if (b.kind === Kind.Pulsar) b.stepMask = Math.round(value) & 0xffff;
        break;
    }
  }

  /** Hold a grabbable object under the finger. Physically held: gravity and collisions don't move it. */
  private moveHeld(b: Body, x: number, y: number, part: number, time: number): void {
    const sr = this.transport.sampleRate;
    const dts = b.moveTime >= 0 ? (time - b.moveTime) / sr : 0;
    let cx = b.x;
    let cy = b.y;
    if (b.kind === Kind.String) {
      if (part === 1) {
        b.x = x;
        b.y = y;
      } else if (part === 2) {
        b.x2 = x;
        b.y2 = y;
      } else {
        cx = (b.x + b.x2) / 2;
        cy = (b.y + b.y2) / 2;
        const dx = this.sdx(x - cx);
        const dy = this.sdy(y - cy);
        b.x += dx;
        b.y += dy;
        b.x2 += dx;
        b.y2 += dy;
      }
      if (this.seam) this.wrapString(b);
    } else {
      b.x = x;
      b.y = y;
    }
    if (dts > 1e-4 && part === 0) {
      // Dragged across the seam: the speed is the short way round, not a leap across the field.
      b.vx = this.sdx(x - cx) / dts;
      b.vy = this.sdy(y - cy) / dts;
    }
    b.moveTime = time;
    b.flags |= Flag.Held;
    b.flags &= ~Flag.Parked;
  }

  /** Release a held object: parks if slow (or always, for Strings/Voids/Pulsars), else thrown free. */
  private releaseBody(b: Body, vx: number, vy: number, noSnap: boolean): void {
    b.flags &= ~Flag.Held;
    b.moveTime = -1;
    if (b.kind === Kind.Pulsar) {
      b.vx = b.vy = 0;
      return;
    }
    if (b.kind === Kind.Mass) {
      const speed = hyp(vx, vy);
      if (speed < T.parkSpeed && this.parkingOn()) this.park(b, noSnap);
      else this.free(b, vx, vy);
      return;
    }
    this.park(b, noSnap || b.kind === Kind.Void);
  }

  // ───────────────────────────── Hold, Crunch, Panic ─────────────────────────────

  private setHold(state: number, time: number): void {
    if (this.holdState === state) return;
    if (state === HoldState.Running) this.staleBefore = time;
    this.holdState = state;
    this.resumeAt = -1;
    this.events.push(Evt.holdChanged, time, -1, -1, 0, 0, 0, 0, state, 0);
  }

  hold(time: number): void {
    const sr = this.transport.sampleRate;
    if (this.holdState === HoldState.Hold && time - this.holdPressTime <= T.holdDouble * sr) {
      this.setHold(HoldState.Stopped, time);
    } else if (this.holdState === HoldState.Running) {
      this.setHold(HoldState.Hold, time);
    } else if (this.holdState === HoldState.Hold && this.resumeAt >= 0) {
      this.resumeAt = -1; // pressed again while waiting for the beat: stay held
    }
    this.holdPressTime = time;
  }

  /** Release resumes on the next beat (22). A full stop waits for a touch instead. */
  releaseHold(time: number): void {
    if (this.holdState === HoldState.Hold) this.resumeAt = this.transport.nextBeat(time);
  }

  beginCrunch(time: number): void {
    if (this.crunchPhase === CrunchPhase.Crunching || this.crunchPhase === CrunchPhase.Released) return;
    this.crunchPhase = CrunchPhase.Crunching;
    this.crunchStart = time;
    this.crunchRelease = -1;
    this.bangTime = -1;
    for (const b of this.bodies) {
      if (b.gone || b.kind === Kind.Pulse) continue;
      b.homeX = b.x;
      b.homeY = b.y;
      b.homeX2 = b.x2;
      b.homeY2 = b.y2;
    }
    this.events.push(Evt.crunchStart, time, -1, -1, 0, 0, this.macros.crunch, 0);
  }

  /** Release: matter keeps falling until the next downbeat, at least one beat after the Crunch began. */
  releaseCrunch(time: number): void {
    if (this.crunchPhase !== CrunchPhase.Crunching) return;
    this.crunchPhase = CrunchPhase.Released;
    this.crunchRelease = time;
    const earliest = Math.max(time, this.crunchStart + this.transport.samplesPerBeat);
    this.bangTime = this.transport.nextDownbeat(earliest, true);
  }

  private crunchMix(t: number): number {
    const sr = this.transport.sampleRate;
    return T.crunchMixMax * (1 - Math.exp(-((t - this.crunchStart) / sr) / T.crunchMixTau));
  }

  /**
   * The Bang's spring for fixed matter: 1 at the Bang (where it was), 0 at home; it crosses home at
   * bangHomeAt of the bar, overshoots outward, rings back and is exactly home at the bar's end.
   */
  private bangSpring(t: number): number {
    const k = clamp((t - this.bangTime) / Math.max(1, this.bangEnd - this.bangTime), 0, 1);
    const zeta = T.bangZeta0 - T.bangZetaCrunch * clamp(this.macros.crunch, 0, 1);
    const w = Math.PI / (2 * T.bangHomeAt);
    const u = clamp((k - 0.75) / 0.25, 0, 1);
    return Math.exp(-zeta * k) * Math.cos(w * k) * (1 - u * u * (3 - 2 * u));
  }

  /** While crunching, parked Masses fall with free matter (and collide), keeping their parking for the Bang. */
  private crunchLoose(b: Body): boolean {
    return (
      b.kind === Kind.Mass &&
      (b.flags & (Flag.Parked | Flag.Held)) === Flag.Parked &&
      (this.crunchPhase === CrunchPhase.Crunching || this.crunchPhase === CrunchPhase.Released) &&
      b.birthTime <= this.crunchStart
    );
  }

  panic(time: number): void {
    const sr = this.transport.sampleRate;
    this.events.push(Evt.panicSweep, time, -1, -1, 0, 0, 1, 0);
    for (const b of this.bodies) {
      if (b.gone) continue;
      if (b.kind === Kind.Pulsar) b.doomAt = time + this.transport.samplesPerBar;
      else b.doomAt = time + (hyp(b.x, b.y) / T.panicSpeed) * sr;
    }
    this.panicPulsarTime = time + this.transport.samplesPerBar;
    this.gestures.clear();
    // Pools, drops and arcs go with everything else (27).
    this.energy.clear();
    // Clean slate: queued touches are dropped and a Hold or full stop is released.
    this.queuedCount = 0;
    if (this.holdState !== HoldState.Running) this.setHold(HoldState.Running, time);
    this.hbTime = -1;
    if (this.crunchPhase !== CrunchPhase.None) {
      this.crunchPhase = CrunchPhase.None;
      this.bangTime = -1;
    }
  }

  // ───────────────────────────── Screen ─────────────────────────────

  /**
   * Rotate/resize (22 §Screen changes): new walls apply now; free matter outside is pushed in with a
   * soft edge hit; parked objects keep their beat distance (rotate, then whole-bar reductions).
   * Nothing is destroyed.
   */
  setScreen(w: number, h: number, time = this.t1): void {
    if (!(w > 0 && h > 0) || !Number.isFinite(w + h)) return;
    this.w = w;
    this.h = h;
    // The home screen changed shape: the field is tiles × the new home, and today's reflow applies at its bounds.
    this.fieldW = w * this.tiles;
    this.fieldH = h * this.tiles;
    this.reflow(time);
  }

  /**
   * Navigable space (26, N1): open (tiles > 1) or close (1) the field. Its bounds become tiles × the home screen,
   * centred on it; matter isn't moved, except that closing pushes what's outside back in (the resize reflow).
   * Tiles are odd (the home screen is the centre tile), 1 to 5. Returns true if the field changed.
   */
  setField(tiles: number, time = this.t1): boolean {
    let t = Number.isFinite(tiles) ? Math.round(tiles) : 1;
    t = clamp(t, 1, 5);
    if (t % 2 === 0) t -= 1;
    if (t === this.tiles) return false;
    const shrink = t < this.tiles;
    this.tiles = t;
    this.fieldW = this.w * t;
    this.fieldH = this.h * t;
    if (shrink) this.reflow(time);
    return true;
  }

  /** True while the field is open with Wrap on: distances between things are taken the short way round the seam. */
  get seam(): boolean {
    return this.tiles > 1 && this.laws.edges === Edges.Wrap;
  }
  /** A difference in x (y) the short way round the field's seam when it wraps; plain otherwise (today). */
  sdx(dx: number): number {
    return this.tiles > 1 && this.laws.edges === Edges.Wrap ? dx - this.fieldW * Math.round(dx / this.fieldW) : dx;
  }
  sdy(dy: number): number {
    return this.tiles > 1 && this.laws.edges === Edges.Wrap ? dy - this.fieldH * Math.round(dy / this.fieldH) : dy;
  }

  /**
   * How far a ring from (x, y) reaches before it's spent: the farthest corner of the screen (22). In an open field,
   * the farthest corner of the home-sized tile it's in, so a ring sounds and lasts the same in every tile as at Home
   * (a bigger field doesn't make rings louder or longer; 26 "The world").
   */
  private reach(x: number, y: number): number {
    if (this.tiles === 1) return farthestCorner(x, y, this.w, this.h);
    return farthestCorner(x - this.w * Math.round(x / this.w), y - this.h * Math.round(y / this.h), this.w, this.h);
  }

  /** The resize reflow (22 §Screen changes) at the field's bounds. */
  private reflow(time: number): void {
    const w = this.fieldW;
    const h = this.fieldH;
    const hx = w / 2;
    const hy = h / 2;
    // Pulsars first (anchored objects depend on them).
    for (const b of this.bodies) {
      if (b.gone || b.kind !== Kind.Pulsar) continue;
      b.x = clamp(b.x, -hx + b.radius, hx - b.radius);
      b.y = clamp(b.y, -hy + b.radius, hy - b.radius);
    }
    for (const b of this.bodies) {
      if (b.gone) continue;
      if (b.kind === Kind.Pulse) {
        b.rMax = Math.max(b.rMax, this.reach(b.x, b.y));
        continue;
      }
      if (b.kind === Kind.Pulsar) continue;
      if (b.kind === Kind.Stream) {
        const pts = b.points!;
        for (let i = 0; i < LIMITS.streamPoints; i++) {
          pts[i * 2] = clamp(pts[i * 2], -hx, hx);
          pts[i * 2 + 1] = clamp(pts[i * 2 + 1], -hy, hy);
        }
        b.x = clamp(b.x, -hx, hx);
        b.y = clamp(b.y, -hy, hy);
        continue;
      }
      const anchor = b.flags & Flag.Parked && b.anchorId >= 0 ? this.byId.get(b.anchorId) : undefined;
      if (anchor && !anchor.gone) {
        this.reflowAnchored(b, anchor, b.parkDist, b.parkAngle);
        continue;
      }
      if (b.kind === Kind.String) {
        this.clampString(b);
        continue;
      }
      const r = b.radius;
      const nx = clamp(b.x, -hx + r, hx - r);
      const ny = clamp(b.y, -hy + r, hy - r);
      if (nx !== b.x || ny !== b.y) {
        if (b.flags & Flag.Free) {
          if (nx !== b.x) b.vx = 0;
          if (ny !== b.y) b.vy = 0;
          const edge = nx > b.x ? 0 : nx < b.x ? 1 : ny > b.y ? 2 : 3;
          this.events.push(Evt.edgeHit, time, b.id, -1, nx, ny, T.resizeHit, b.kind, edge, 0);
        }
        b.x = nx;
        b.y = ny;
      }
    }
  }

  private clampString(b: Body): void {
    const hx = this.fieldW / 2;
    const hy = this.fieldH / 2;
    if (this.seam) {
      // Wrap in an open field: a String may lie across the seam (one end past the edge); keep its middle inside.
      this.wrapString(b);
      return;
    }
    b.x = clamp(b.x, -hx, hx);
    b.y = clamp(b.y, -hy, hy);
    b.x2 = clamp(b.x2, -hx, hx);
    b.y2 = clamp(b.y2, -hy, hy);
  }

  /** Seam: the far end the short way round from the near one, then the whole String shifted so its middle is in the field. */
  private wrapString(b: Body): void {
    b.x2 = b.x + this.sdx(b.x2 - b.x);
    b.y2 = b.y + this.sdy(b.y2 - b.y);
    const mx = (b.x + b.x2) / 2;
    const my = (b.y + b.y2) / 2;
    const sx = mx - this.sdx(mx);
    const sy = my - this.sdy(my);
    if (sx !== 0) {
      b.x -= sx;
      b.x2 -= sx;
    }
    if (sy !== 0) {
      b.y -= sy;
      b.y2 -= sy;
    }
  }

  /** Place a parked body at (dist, angle) from its anchor using the reflow steps. */
  private reflowAnchored(b: Body, anchor: Body, dist: number, angle: number): void {
    const margin = b.kind === Kind.String ? 0 : b.radius;
    const pl = placeAnchored(anchor.x, anchor.y, dist, angle, this.fieldW, this.fieldH, margin, this.place);
    const changed = pl.dist !== b.parkDist;
    b.parkDist = pl.dist;
    b.parkAngle = pl.angle;
    if (changed || b.parkTarget > pl.dist) b.parkTarget = pl.dist;
    this.placeParked(b, anchor);
    if (b.kind === Kind.String) this.clampString(b);
  }

  private placeParked(b: Body, anchor: Body): void {
    let nx = anchor.x + Math.cos(b.parkAngle) * b.parkDist;
    let ny = anchor.y + Math.sin(b.parkAngle) * b.parkDist;
    const seam = this.seam;
    if (seam) {
      // Parked across the seam: the place, wrapped into the field.
      nx = this.sdx(nx);
      ny = this.sdy(ny);
    }
    if (b.kind === Kind.String) {
      const mx = (b.x + b.x2) / 2;
      const my = (b.y + b.y2) / 2;
      const dx = seam ? this.sdx(nx - mx) : nx - mx;
      const dy = seam ? this.sdy(ny - my) : ny - my;
      b.x += dx;
      b.y += dy;
      b.x2 += dx;
      b.y2 += dy;
      if (seam) this.wrapString(b);
    } else {
      b.x = nx;
      b.y = ny;
    }
  }

  // ───────────────────────────── Step ─────────────────────────────

  /**
   * One sim step over [t0, t1) samples (22 "Step order" 2–8; Intents are applied by the caller first
   * via `beginStep` + `applyIntent`). Events are left in `events` for the caller to sort and dispatch.
   */
  beginStep(t0: number, t1: number): void {
    this.t0 = t0;
    this.t1 = t1;
    this.readTables();
    const sr = this.transport.sampleRate;
    this.dtReal = (t1 - t0) / sr;
    this.dt = this.dtReal * this.laws.timeMul;
    this.events.clear();
    for (const b of this.bodies) {
      b.px = b.x;
      b.py = b.y;
    }
    // Heartbeat Pulsar on its downbeat.
    if (this.hbTime >= 0 && this.hbTime < t1) {
      const at = Math.max(t0, this.hbTime);
      if (this.count(Kind.Pulsar) === 0) this.createPulsar(this.hbX, this.hbY, PulsarRate.Pattern, at, 0, this.hbId);
      this.hbTime = -1;
    }
    // Hold resume on the beat: queued touches fire at the resume time.
    if (this.holdState !== HoldState.Running && this.resumeAt >= 0 && this.resumeAt < t1) {
      const at = Math.max(t0, this.resumeAt);
      this.setHold(HoldState.Running, at);
      const n = this.queuedCount;
      this.queuedCount = 0;
      for (let i = 0; i < n; i++) {
        const rec = this.queued[i];
        this.applyIntent(rec[IF.type] | 0, rec, 0, at);
      }
    }
  }

  step(): void {
    const t0 = this.t0;
    const t1 = this.t1;
    // Panic sweep.
    if (this.panicPulsarTime >= 0 || this.anyDoomed()) this.panicStep(t0, t1);
    // Feral: nothing parks.
    if (!this.parkingOn()) for (const b of this.bodies) if (!b.gone && b.kind === Kind.Mass && b.flags & Flag.Parked) this.free(b, 0, 0);

    if (this.holdState !== HoldState.Running) {
      // Physics freezes; Pulses stop; Pulsars stop firing. Parked bodies still follow held Pulsars.
      this.followAnchors(0);
      return;
    }
    this.crunchTimers(t0, t1);
    this.forces();
    this.energy.moveHeads(t0, t1, this.dt); // Stream energies (27): heads move by their energy
    if (this.onVisitors) this.onVisitors(t0, t1); // Visitors hook: 22 step 3
    if (this.hooks.orbitTuningEnabled()) this.orbitTuning();
    if (this.hooks.beatSteeringEnabled()) this.beatSteering();
    this.integrate();
    this.pulseStep();
    this.collisions();
    this.stringCrossings();
    this.energy.interact(t0, t1, this.dtReal); // Stream energies (27): what heads, arcs and pools do
    this.edges();
    this.cooling();
  }

  private anyDoomed(): boolean {
    for (const b of this.bodies) if (b.doomAt >= 0 && !b.gone) return true;
    return false;
  }

  private panicStep(_t0: number, t1: number): void {
    for (const b of this.bodies) {
      if (b.gone || b.doomAt < 0 || b.doomAt >= t1) continue;
      b.temperature = 0;
      this.kill(b, Math.max(this.t0, b.doomAt), DiedBy.panic, T.fadeS);
    }
    if (this.panicPulsarTime >= 0 && this.panicPulsarTime < t1) this.panicPulsarTime = -1;
  }

  private crunchTimers(t0: number, t1: number): void {
    if (this.crunchPhase === CrunchPhase.Released && this.bangTime < t1) {
      const tb = Math.max(t0, this.bangTime);
      this.crunchPhase = CrunchPhase.Bang;
      this.bangEnd = tb + this.transport.samplesPerBar;
      this.bangTime = tb;
      const k = T.bangSpeed * (0.5 + clamp(this.macros.crunch, 0, 1));
      for (const b of this.bodies) {
        if (b.gone || b.kind === Kind.Pulse || b.kind === Kind.Stream) continue;
        // Fixed matter from before the Crunch springs home from where it is now.
        b.bangX = b.x;
        b.bangY = b.y;
        b.bangX2 = b.x2;
        b.bangY2 = b.y2;
        if (b.flags & Flag.Parked && !(b.flags & Flag.Held)) {
          b.vx = 0;
          b.vy = 0;
          continue;
        }
        if (!this.isMovable(b)) continue;
        // Free matter: a blast outward from the centre (a little spread so a pile bursts apart).
        const d = hyp(b.x, b.y);
        const a = (d > 1e-6 ? Math.atan2(b.y, b.x) : this.rng.range(0, TWO_PI)) + this.rng.range(-0.25, 0.25);
        const s = k * (0.8 + 0.4 * this.rng.next());
        b.vx = Math.cos(a) * s;
        b.vy = Math.sin(a) * s;
      }
      this.events.push(Evt.bang, tb, -1, -1, 0, 0, 1, 0);
    } else if (this.crunchPhase === CrunchPhase.Bang && this.bangEnd <= t0) {
      this.crunchPhase = CrunchPhase.None;
    }
  }

  /** Free matter that Laws move: free Masses and Sparks (not held, not parked, not fading). */
  private isMovable(b: Body): boolean {
    if (b.flags & Flag.Held) return false;
    if (b.flags & Flag.Parked) return this.crunchLoose(b);
    return b.kind === Kind.Mass || b.kind === Kind.Spark;
  }

  /** @internal The Laws' acceleration at a point (a shared scratch vector: copy it before the next call). */
  lawAccelAt(x: number, y: number): { x: number; y: number } {
    this.lawAccel(x, y, this.acc2);
    return this.acc2;
  }
  private acc2 = { x: 0, y: 0 };
  /** @internal */
  isMovableBody(b: Body): boolean {
    return this.isMovable(b);
  }
  /** @internal */
  freeBody(b: Body, vx: number, vy: number): void {
    this.free(b, vx, vy);
  }
  /** @internal */
  setMassRadius(b: Body, r: number): void {
    this.setRadius(b, r);
  }
  /** @internal */
  setVoidSize(b: Body, r: number): void {
    this.setVoidRadius(b, r);
  }

  /** @internal Rim memory: claim the next `pages` of a Void's DAC ring for a capture; returns the first page. */
  rimCaptureStart(v: Body, pages: number, time: number): number {
    const base = Math.max(0, v.rimSlot) * T.rimPages;
    const start = base + v.rimCursor;
    v.rimCursor = (v.rimCursor + pages) % T.rimPages;
    v.rimPageStart = base;
    v.rimPageCount = Math.min(T.rimPages, v.rimPageCount + pages);
    v.lastSwallow = time;
    v.temperature = 1;
    return start;
  }

  /** @internal A body swallowed by a Void now (its sound captured into rim memory), through the normal path. */
  swallowInto(b: Body, v: Body): void {
    if (b.gone) return;
    const start = this.rimCaptureStart(v, T.rimPagesPerSwallow, this.t1);
    this.events.push(Evt.swallow, this.t1, b.id, v.id, b.x, b.y, b.temperature, b.kind, start, T.rimPagesPerSwallow);
    this.kill(b, this.t1, DiedBy.swallowed, 0);
  }

  private lawAccel(x: number, y: number, out: { x: number; y: number }): void {
    const L = this.laws;
    out.x = 0;
    out.y = 0;
    switch (L.gravity) {
      case Gravity.Down:
        out.y = -0.5 * L.gravityStrength;
        break;
      case Gravity.Well: {
        // a = s × d / 0.5 toward the centre.
        const k = L.gravityStrength / 0.5;
        out.x = -x * k;
        out.y = -y * k;
        break;
      }
      case Gravity.Wind:
        out.x = Math.cos(L.windAngle) * L.windStrength;
        out.y = Math.sin(L.windAngle) * L.windStrength;
        break;
      case Gravity.Tilt:
        out.x = this.tiltX * 0.5 * L.gravityStrength;
        out.y = this.tiltY * 0.5 * L.gravityStrength;
        break;
    }
  }
  private acc = { x: 0, y: 0 };

  private forces(): void {
    const dt = this.dt;
    const L = this.laws;
    const bs = this.bodies;
    const G = L.massG;
    const soft = T.soften;
    const crunching = this.crunchPhase === CrunchPhase.Crunching || this.crunchPhase === CrunchPhase.Released;
    const crunchT = crunching ? (this.t1 - this.crunchStart) / this.transport.sampleRate : 0;
    const crunchA = (T.crunchA0 + T.crunchA1 * crunchT) * (0.5 + this.macros.crunch);
    const damp = Math.exp(-T.viscosityK * L.viscosity * dt);
    const bangDrag = this.crunchPhase === CrunchPhase.Bang ? Math.exp(-T.bangDrag * dt) : 1;

    // Due kick shoves.
    let shoves = 0;
    for (let i = 0; i < this.shoveCount; i++) if (this.shoveT[i] < this.t1) shoves++;

    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (b.gone || !this.isMovable(b)) continue;
      this.lawAccel(b.x, b.y, this.acc);
      let ax = this.acc.x;
      let ay = this.acc.y;
      // Mass gravity (G, softened).
      for (let j = 0; j < bs.length; j++) {
        const m = bs[j];
        if (m === b || m.gone || m.kind !== Kind.Mass) continue;
        const dx = this.sdx(m.x - b.x);
        const dy = this.sdy(m.y - b.y);
        const d = Math.max(soft, hyp(dx, dy));
        const g = G * m.mass * (b.orbitParent === m.id ? b.orbitGScale : 1);
        const k = g / (d * d * d);
        ax += dx * k;
        ay += dy * k;
      }
      // Void pull: inverse square inside radius × 3.
      for (let j = 0; j < bs.length; j++) {
        const v = bs[j];
        if (v.gone || v.kind !== Kind.Void) continue;
        const dx = this.sdx(v.x - b.x);
        const dy = this.sdy(v.y - b.y);
        const d = hyp(dx, dy);
        if (d >= v.pullRadius || d < 1e-9) continue;
        const dd = Math.max(v.coreRadius, d);
        const a = (T.voidK * v.mass) / (dd * dd);
        ax += (dx / d) * a;
        ay += (dy / d) * a;
      }
      if (crunching) {
        const d = hyp(b.x, b.y);
        if (d > 1e-6) {
          const k = crunchA * Math.min(1, d / 0.1);
          ax -= (b.x / d) * k;
          ay -= (b.y / d) * k;
        }
      }
      b.vx += ax * dt;
      b.vy += ay * dt;
      if (crunching) {
        const cd = Math.exp(-T.crunchDamp * dt);
        b.vx *= cd;
        b.vy *= cd;
      }
      b.vx *= damp * bangDrag;
      b.vy *= damp * bangDrag;
      if (shoves) this.applyShoves(b);
    }
    // Streams drift with the Laws.
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (b.gone || b.kind !== Kind.Stream) continue;
      this.streamDrift(b, damp, shoves > 0);
    }
    if (shoves) {
      // Emit and drop applied shoves.
      let j = 0;
      for (let i = 0; i < this.shoveCount; i++) {
        if (this.shoveT[i] < this.t1) {
          this.events.push(Evt.kickShove, Math.max(this.t0, this.shoveT[i]), -1, -1, this.shoveX[i], this.shoveY[i], this.shoveS[i], 0);
        } else {
          this.shoveT[j] = this.shoveT[i];
          this.shoveX[j] = this.shoveX[i];
          this.shoveY[j] = this.shoveY[i];
          this.shoveS[j] = this.shoveS[i];
          j++;
        }
      }
      this.shoveCount = j;
    }
  }

  private shoveDv(x: number, y: number, i: number, out: { x: number; y: number }): void {
    const dx = this.sdx(x - this.shoveX[i]);
    const dy = this.sdy(y - this.shoveY[i]);
    const d = hyp(dx, dy);
    out.x = 0;
    out.y = 0;
    if (d < 1e-6) return;
    const s = (this.shoveS[i] * (this.reducedMotion ? 0.5 : 1)) / (1 + (d / T.shoveFalloff) ** 2);
    out.x = (dx / d) * s;
    out.y = (dy / d) * s;
  }

  private applyShoves(b: Body): void {
    for (let i = 0; i < this.shoveCount; i++) {
      if (this.shoveT[i] >= this.t1) continue;
      this.shoveDv(b.x, b.y, i, this.acc);
      b.vx += this.acc.x;
      b.vy += this.acc.y;
    }
  }

  private streamDrift(b: Body, damp: number, shoves: boolean): void {
    const pts = b.points!;
    const pv = b.pvel!;
    const dt = this.dt;
    const dk = Math.exp(-T.streamDamp * dt) * damp;
    const drawing = (b.flags & Flag.Drawing) !== 0;
    // The energy's trail (27): Plasma drifts with the Laws (×1); Fire rises, Lightning holds, Acid sags.
    const r = this.energy.recipe(b);
    const ownHead = r.move !== Move.Follow;
    const law = r.trailLaw;
    const shoveK = Math.min(1, Math.abs(law));
    if (r.fadeBeats > 0 && b.ptime) {
      // The trail fades: points older than fadeBeats beats go (the head stays).
      const cut = this.t1 - r.fadeBeats * this.transport.samplesPerBeat;
      while (b.pointCount > 1) {
        const tail = (b.head - b.pointCount + 1 + LIMITS.streamPoints) % LIMITS.streamPoints;
        if (b.ptime[tail] >= cut) break;
        b.pointCount--;
      }
    }
    for (let k = 0; k < b.pointCount; k++) {
      const i = (b.head - k + LIMITS.streamPoints) % LIMITS.streamPoints;
      if ((drawing || ownHead) && k === 0) continue; // the head follows the finger (or its energy)
      const x = pts[i * 2];
      const y = pts[i * 2 + 1];
      this.lawAccel(x, y, this.acc);
      let vx = pv[i * 2] + (this.acc.x * law) * dt;
      let vy = pv[i * 2 + 1] + (this.acc.y * law + r.buoy) * dt;
      if (shoves && shoveK > 0) {
        for (let s = 0; s < this.shoveCount; s++) {
          if (this.shoveT[s] >= this.t1) continue;
          this.shoveDv(x, y, s, this.acc);
          vx += this.acc.x * shoveK;
          vy += this.acc.y * shoveK;
        }
      }
      vx *= dk;
      vy *= dk;
      pv[i * 2] = vx;
      pv[i * 2 + 1] = vy;
    }
  }

  private integrate(): void {
    const dt = this.dt;
    const crunchFixed = this.crunchPhase !== CrunchPhase.None;
    const banging = this.crunchPhase === CrunchPhase.Bang;
    const mix = crunchFixed && !banging ? this.crunchMix(this.t1) : 0;
    const spring = banging ? this.bangSpring(this.t1) : 0;
    for (const b of this.bodies) {
      if (b.gone && !(b.flags & Flag.Dying)) continue;
      if (b.kind === Kind.Pulse) continue;
      if (b.flags & Flag.Held) continue;
      if (b.kind === Kind.Stream) {
        const pts = b.points!;
        const pv = b.pvel!;
        for (let k = 0; k < b.pointCount; k++) {
          const i = (b.head - k + LIMITS.streamPoints) % LIMITS.streamPoints;
          pts[i * 2] += pv[i * 2] * dt;
          pts[i * 2 + 1] += pv[i * 2 + 1] * dt;
        }
        if (this.energy.recipe(b).move !== Move.Follow) {
          // The energy moves the head itself (EnergyField.moveHeads): its point stays on it.
          if (b.pointCount > 0) {
            pts[b.head * 2] = b.x;
            pts[b.head * 2 + 1] = b.y;
          }
        } else if (b.pointCount > 0 && !(b.flags & Flag.Drawing)) {
          b.x = pts[b.head * 2];
          b.y = pts[b.head * 2 + 1];
          b.vx = pv[b.head * 2];
          b.vy = pv[b.head * 2 + 1];
        }
        continue;
      }
      if (b.gone || this.isMovable(b)) {
        const sp2 = b.vx * b.vx + b.vy * b.vy;
        if (!(sp2 <= T.maxSpeed * T.maxSpeed)) {
          const k = sp2 > 0 && Number.isFinite(sp2) ? T.maxSpeed / Math.sqrt(sp2) : 0;
          b.vx = Number.isFinite(b.vx) ? b.vx * k : 0;
          b.vy = Number.isFinite(b.vy) ? b.vy * k : 0;
        }
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if (b.kind === Kind.String) {
          b.x2 += b.vx * dt;
          b.y2 += b.vy * dt;
        }
        continue;
      }
      // Fixed matter: Pulsars, Strings, Voids, parked Masses.
      if (b.kind === Kind.String) {
        const tau = T.stringTauA + T.stringTauB * this.laws.elasticity;
        b.amp *= Math.exp(-dt / tau);
        b.vibPhase = (b.vibPhase + TWO_PI * T.stringVisHz * dt) % TWO_PI;
      }
      if (banging && b.birthTime <= this.crunchStart) {
        // The Bang blasts fixed matter out past home and springs it back, home exactly at the bar's end.
        b.x = b.homeX + (b.bangX - b.homeX) * spring;
        b.y = b.homeY + (b.bangY - b.homeY) * spring;
        if (b.kind === Kind.String) {
          b.x2 = b.homeX2 + (b.bangX2 - b.homeX2) * spring;
          b.y2 = b.homeY2 + (b.bangY2 - b.homeY2) * spring;
        }
      } else if (crunchFixed && b.birthTime <= this.crunchStart) {
        // Crunch pulls everything toward the centre (parked Masses fall freely instead: crunchLoose).
        b.x = b.homeX * (1 - mix);
        b.y = b.homeY * (1 - mix);
        if (b.kind === Kind.String) {
          b.x2 = b.homeX2 * (1 - mix);
          b.y2 = b.homeY2 * (1 - mix);
        }
      }
    }
    if (!crunchFixed) this.followAnchors(dt);
    for (const b of this.bodies) if (b.kind === Kind.Mass && b.glow > 0) b.glow *= Math.exp(-this.dtReal / T.glowTau);
  }

  /** Parked bodies stay at their distance from their Pulsar (rigid follow) and spring onto a captured ring. */
  private followAnchors(dt: number): void {
    const k = dt > 0 ? 1 - Math.exp(-dt / T.captureTau) : 0;
    for (const b of this.bodies) {
      if (b.gone || !(b.flags & Flag.Parked) || b.flags & Flag.Held) continue;
      if (b.anchorId < 0) continue;
      const a = this.byId.get(b.anchorId);
      if (!a || a.gone) {
        this.anchorPoint(b, this.tmp);
        this.anchorTo(b, this.nearestPulsar(this.tmp.x, this.tmp.y, null), false);
        continue;
      }
      if (k > 0 && b.parkDist !== b.parkTarget) {
        b.parkDist += (b.parkTarget - b.parkDist) * k;
        if (Math.abs(b.parkDist - b.parkTarget) < 1e-7) b.parkDist = b.parkTarget;
      }
      this.placeParked(b, a);
    }
  }

  // ───────────────────────────── Orbit tuning & beat steering ─────────────────────────────

  /** Nearest of 1, 2, 4 or 8 bars to a period, compared logarithmically. */
  private orbitTarget(period: number, barS: number): number {
    let best = barS;
    let bd = Infinity;
    for (const n of ORBIT_BARS) {
      const d = Math.abs(Math.log(period / (n * barS)));
      if (d < bd) {
        bd = d;
        best = n * barS;
      }
    }
    return best;
  }

  /**
   * Orbit tuning (Drift or tighter): once a free Mass completes a revolution around a heavier one,
   * nudge its speed (≤ 2 % per bar) toward the nearest 1/2/4/8-bar period; scale the parent's pull on
   * it by up to ±50 % (adjusted once per orbit) to bring far targets within reach.
   */
  private orbitTuning(): void {
    const sr = this.transport.sampleRate;
    const barS = this.transport.samplesPerBar / sr;
    if (!(this.laws.massG > 0)) return;
    for (const b of this.bodies) {
      if (b.gone || b.kind !== Kind.Mass || !this.isMovable(b)) continue;
      let parent: Body | null = null;
      let best = 0;
      for (const m of this.bodies) {
        if (m === b || m.gone || m.kind !== Kind.Mass || m.mass <= b.mass) continue;
        const d2 = this.sdx(m.x - b.x) ** 2 + this.sdy(m.y - b.y) ** 2;
        const g = m.mass / Math.max(T.soften * T.soften, d2);
        if (g > best) {
          best = g;
          parent = m;
        }
      }
      if (!parent) {
        b.orbitParent = -1;
        b.orbitPeriod = 0;
        b.orbitGScale = 1;
        continue;
      }
      const ang = Math.atan2(this.sdy(b.y - parent.y), this.sdx(b.x - parent.x));
      if (b.orbitParent !== parent.id) {
        b.orbitParent = parent.id;
        b.orbitAngle = ang;
        b.orbitAccum = 0;
        b.orbitStart = this.t1;
        b.orbitPeriod = 0;
        b.orbitGScale = 1;
        b.orbitLocked = false;
        continue;
      }
      let da = ang - b.orbitAngle;
      if (da > Math.PI) da -= TWO_PI;
      else if (da < -Math.PI) da += TWO_PI;
      b.orbitAngle = ang;
      b.orbitAccum += da;
      if (Math.abs(b.orbitAccum) >= TWO_PI) {
        const period = (this.t1 - b.orbitStart) / sr;
        b.orbitPeriod = period;
        b.orbitStart = this.t1;
        b.orbitAccum -= Math.sign(b.orbitAccum) * TWO_PI;
        const ratio = period / this.orbitTarget(period, barS);
        const l2 = Math.abs(Math.log2(ratio));
        // T ∝ (G·M)^−½: multiplying the pull by ratio² moves T onto the target.
        if (l2 > 0.1) b.orbitGScale = clamp(b.orbitGScale * clamp(ratio * ratio, 0.67, 1.5), T.orbitGMin, T.orbitGMax);
        b.orbitLocked = l2 < T.orbitLockLog2;
      }
      if (b.orbitPeriod > 0 && !b.orbitLocked) {
        const lr = Math.log2(b.orbitPeriod / this.orbitTarget(b.orbitPeriod, barS));
        // Slower relative speed → lower orbital energy → shorter period.
        const k = T.orbitRatePerBar * (this.dtReal / barS) * clamp(Math.abs(lr) * 10, 0, 1);
        const f = lr > 0 ? 1 - k : 1 + k;
        b.vx = parent.vx + (b.vx - parent.vx) * f;
        b.vy = parent.vy + (b.vy - parent.vy) * f;
      }
    }
  }

  /** Time (physics s) until two circles touch on their current straight paths, or −1. */
  private contactTime(b: Body, m: Body): number {
    const mvx = this.isMovable(m) ? m.vx : 0;
    const mvy = this.isMovable(m) ? m.vy : 0;
    const px = this.sdx(m.x - b.x);
    const py = this.sdy(m.y - b.y);
    const vx = mvx - b.vx;
    const vy = mvy - b.vy;
    const R = b.radius + m.radius;
    const a = vx * vx + vy * vy;
    const bq = 2 * (px * vx + py * vy);
    const c = px * px + py * py - R * R;
    if (c <= 0 || a < 1e-12) return -1;
    const disc = bq * bq - 4 * a * c;
    if (disc < 0) return -1;
    const t = (-bq - Math.sqrt(disc)) / (2 * a);
    return t > 0 ? t : -1;
  }

  /**
   * Beat steering (Groove or tighter; free Masses only): predict the next collision up to 120 ms
   * ahead; if it lands within 40 ms of a grid point, scale speed by ≤ 5 % so it lands on the grid.
   */
  private beatSteering(): void {
    const tr = this.transport;
    const sr = tr.sampleRate;
    const tm = Math.max(1e-6, this.laws.timeMul);
    const look = T.steerLookahead * tm;
    const reflect = this.laws.edges !== Edges.Wrap;
    const hw = this.fieldW / 2;
    const hh = this.fieldH / 2;
    for (const b of this.bodies) {
      if (b.gone || b.kind !== Kind.Mass || !this.isMovable(b)) continue;
      if (b.steerUntil < this.t0) b.steerScale = 1; // previous approach is over
      let best = Infinity;
      for (const m of this.bodies) {
        if (m === b || m.gone || (m.kind !== Kind.Mass && m.kind !== Kind.Pulsar)) continue;
        const tc = this.contactTime(b, m);
        if (tc > 0 && tc < best) best = tc;
      }
      if (reflect) {
        const r = b.radius;
        if (b.vx > 1e-9) best = Math.min(best, (hw - r - b.x) / b.vx);
        if (b.vx < -1e-9) best = Math.min(best, (-hw + r - b.x) / b.vx);
        if (b.vy > 1e-9) best = Math.min(best, (hh - r - b.y) / b.vy);
        if (b.vy < -1e-9) best = Math.min(best, (-hh + r - b.y) / b.vy);
      }
      if (!(best > 0 && best <= look)) continue;
      // Positions are at the start of the step, so the prediction counts from t0.
      const tcS = this.t0 + (best / tm) * sr;
      const gp = tr.prevGrid(tcS);
      const gn = tr.nextGrid(tcS);
      const g = tcS - gp < gn - tcS ? gp : gn;
      const off = g - tcS;
      if (Math.abs(off) > T.steerWindow * sr || Math.abs(off) < 1) continue;
      const want = ((g - this.t0) / sr) * tm;
      if (want <= 1e-4) continue;
      // Re-solved every step; the cumulative change for one approach stays within ±5 %.
      const next = clamp(b.steerScale * (best / want), 1 - T.steerMax, 1 + T.steerMax);
      const k = next / b.steerScale;
      b.vx *= k;
      b.vy *= k;
      b.steerScale = next;
      b.steerUntil = Math.max(g, tcS);
    }
  }

  // ───────────────────────────── Pulses ─────────────────────────────

  private pulseStep(): void {
    const t0 = this.t0;
    const t1 = this.t1;
    const sr = this.transport.sampleRate;
    const c = this.lightSpeed();
    this.firePulsars(t0, t1);
    const reflect = this.laws.edges === Edges.Reflect;
    const wrap = this.laws.edges === Edges.Wrap;
    const maxAge = T.pulseMaxBars * (this.transport.samplesPerBar / sr);
    // Iterate by index: reflections append mirror Pulses which are processed in this same pass.
    for (let i = 0; i < this.pulses.length; i++) {
      const p = this.pulses[i];
      if (p.gone) continue;
      const ts = p.tStart;
      if (ts >= t1) continue; // born after this step
      const r0 = p.rStart;
      const span = t1 - ts;
      const r1 = r0 + (c * span) / sr;
      p.radius = r1;
      p.age += span / sr;
      if (reflect && p.reflectionsLeft > 0 && r1 > r0) this.reflectPulse(p, r0, r1, ts, t1);
      if (p.flags & Flag.Strikes && r1 > r0) this.strikePass(p, r0, r1, ts, t1, wrap);
      p.strength = this.pulseStrengthAt(p, r1);
      p.rStart = r1;
      p.tStart = t1;
      if (r1 > p.rMax || p.strength < T.pulseMinStrength || p.age > maxAge) this.kill(p, t1, DiedBy.pulseEnd, 0);
    }
  }

  private pulseStrengthAt(p: Body, r: number): number {
    return p.s0 * Math.max(0, 1 - (1 - T.pulseFarStrength) * (r / p.rMax));
  }

  /** Image-source reflection: one mirror Pulse per edge per Pulse, at strength × 0.6. */
  private reflectPulse(p: Body, r0: number, r1: number, ts: number, t1: number): void {
    const hw = this.fieldW / 2;
    const hh = this.fieldH / 2;
    for (let e = 0; e < 4; e++) {
      if (p.edgesDone & (1 << e) || p.reflectionsLeft <= 0) continue;
      const de = e === 0 ? p.x + hw : e === 1 ? hw - p.x : e === 2 ? p.y + hh : hh - p.y;
      if (!(de > r0 && de <= r1)) continue;
      p.edgesDone |= 1 << e;
      const tc = ts + ((de - r0) / (r1 - r0)) * (t1 - ts);
      const sNow = this.pulseStrengthAt(p, de) * T.reflectGain;
      if (sNow < T.pulseMinStrength) continue;
      const mx = e === 0 ? -this.fieldW - p.x : e === 1 ? this.fieldW - p.x : p.x;
      const my = e === 2 ? -this.fieldH - p.y : e === 3 ? this.fieldH - p.y : p.y;
      if (!this.admit(Kind.Pulse, mx, my, p.owner, tc, sNow)) continue;
      const slot = this.takePulseSlot();
      if (slot < 0) continue;
      const m = this.alloc(Kind.Pulse, tc, p.owner);
      m.x = mx;
      m.y = my;
      m.rMax = Math.max(de + 1e-3, this.mirrorReach(mx, my, e, p));
      const fall = Math.max(1e-3, 1 - (1 - T.pulseFarStrength) * (de / m.rMax));
      m.s0 = sNow / fall;
      m.strength = sNow;
      m.sourceId = p.sourceId;
      m.ringKind = p.ringKind;
      m.reflectionsLeft = p.reflectionsLeft - 1;
      m.edgesDone = 1 << e;
      m.flags |= Flag.Echo | (p.flags & Flag.Strikes);
      m.rStart = de;
      m.tStart = tc;
      m.radius = de;
      m.age = p.age - (t1 - tc) / this.transport.sampleRate;
      m.pslot = slot;
      this.pulseSlots[slot] = m;
      this.pulses.push(m);
      this.born(m, tc);
    }
  }

  /**
   * A mirror Pulse's reach: today, the farthest corner of the screen seen from the mirror point. In an open field,
   * of the home-sized tile at the wall it was reflected from, so an echo carries as it does at Home.
   */
  private mirrorReach(mx: number, my: number, e: number, p: Body): number {
    if (this.tiles === 1) return farthestCorner(mx, my, this.w, this.h);
    const ex = (this.fieldW - this.w) / 2;
    const ey = (this.fieldH - this.h) / 2;
    const cx = e === 0 ? -ex : e === 1 ? ex : clamp(this.w * Math.round(p.x / this.w), -ex, ex);
    const cy = e === 2 ? -ey : e === 3 ? ey : clamp(this.h * Math.round(p.y / this.h), -ey, ey);
    return farthestCorner(mx - cx, my - cy, this.w, this.h);
  }

  /** Toroidal distance when Wrap is on (strike calcs include the wrapped images): round the field. */
  private dist(ox: number, oy: number, x: number, y: number, wrap: boolean): number {
    let dx = x - ox;
    let dy = y - oy;
    if (wrap) {
      dx -= this.fieldW * Math.round(dx / this.fieldW);
      dy -= this.fieldH * Math.round(dy / this.fieldH);
    }
    return hyp(dx, dy);
  }

  private strikePass(p: Body, r0: number, r1: number, ts: number, t1: number, wrap: boolean): void {
    const bs = this.bodies;
    const slot = p.pslot;
    const bit = 1 << (slot & 31);
    const lo = slot < 32;
    const echo = p.flags & Flag.Echo ? 1 : 0;
    // A mirror Pulse's origin is outside the screen: wrap makes no sense for it.
    const useWrap = wrap && !echo;
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (b.gone || !STRIKEABLE(b.kind) || b.id === p.sourceId) continue;
      if (b.kind === Kind.Spark && !(b.flags & Flag.Audible)) continue;
      if (b.kind === Kind.Visitor && b.owner === p.owner) continue; // not by its own Pulsar's rings: those are its rhythm
      if ((lo ? b.struckLo : b.struckHi) & bit) continue;
      let x0 = b.px;
      let y0 = b.py;
      let x1 = b.x;
      let y1 = b.y;
      if (b.kind === Kind.String) {
        // Plucked where the ring crosses its midpoint.
        x1 = (b.x + b.x2) / 2;
        y1 = (b.y + b.y2) / 2;
        x0 = x1;
        y0 = y1;
      }
      const d0 = b.birthTime >= ts ? this.dist(p.x, p.y, x1, y1, useWrap) : this.dist(p.x, p.y, x0, y0, useWrap);
      const d1 = this.dist(p.x, p.y, x1, y1, useWrap);
      if (!(d0 > r0 && d1 <= r1)) continue;
      const g0 = d0 - r0;
      const g1 = d1 - r1;
      const f = g0 - g1 > 1e-15 ? g0 / (g0 - g1) : 1;
      const tt = ts + f * (t1 - ts);
      const rr = r0 + f * (r1 - r0);
      if (lo) b.struckLo |= bit;
      else b.struckHi |= bit;
      if (tt < this.staleBefore) continue; // crossed during a Hold: never played late (marked struck above)
      let s = this.pulseStrengthAt(p, rr);
      if (this.laws.interference && p.sourceId >= 0) s *= this.interference(p.sourceId, x1, y1);
      this.strike(b, p.id, s, tt, echo, 0, x1, y1);
    }
  }

  /** |cos(π Δd / spacing)| against the nearest other Pulsar at the same rate (22 §Interference). */
  private interference(sourceId: number, x: number, y: number): number {
    const src = this.byId.get(sourceId);
    if (!src || src.kind !== Kind.Pulsar) return 1;
    const rate = this.strikeRate(src);
    const d1 = hyp(this.sdx(x - src.x), this.sdy(y - src.y));
    let best: Body | null = null;
    let bd = Infinity;
    for (const q of this.bodies) {
      if (q === src || q.gone || q.kind !== Kind.Pulsar || this.strikeRate(q) !== rate) continue;
      const d = hyp(this.sdx(x - q.x), this.sdy(y - q.y));
      if (d < bd) {
        bd = d;
        best = q;
      }
    }
    if (!best) return 1;
    return Math.abs(Math.cos((Math.PI * (d1 - bd)) / this.spacing()));
  }

  /** Emit a strike and re-energise (Strings pluck; Masses glow). */
  /** @internal (also the energy module's contacts and arcs). */
  strike(b: Body, other: number, s: number, time: number, echo: number, direct: number, x: number, y: number): void {
    s = clamp(s, 0, 1);
    this.events.push(Evt.strike, time, b.id, other, x, y, s, b.kind, echo, direct);
    if (b.kind !== Kind.Spark && b.kind !== Kind.Pulsar && b.kind !== Kind.Void) b.temperature = Math.min(1, b.temperature + T.strikeWarm);
    if (b.kind === Kind.String) {
      b.amp = Math.max(b.amp, s);
      b.lastPluck = time;
    } else if (b.kind === Kind.Mass) b.glow = Math.max(b.glow, s);
  }

  /** Rate of striking rings: an anchor's pattern strikes once per bar, like the whole rate. */
  private strikeRate(p: Body): number {
    return p.rate === PulsarRate.Pattern ? PulsarRate.Whole : p.rate;
  }

  private effectiveRate(p: Body): number {
    return p.rate === PulsarRate.Pattern && !(p.flags & Flag.Anchor) && !p.stepMask ? PulsarRate.Whole : p.rate; // Visitors hook: stepMask
  }

  private rateBeats(rate: number): number {
    const bpb = this.transport.beatsPerBar;
    switch (rate) {
      case PulsarRate.Whole:
        return bpb;
      case PulsarRate.Half:
        return bpb / 2;
      case PulsarRate.Quarter:
        return 1;
      case PulsarRate.Eighth:
        return 0.5;
      case PulsarRate.Sixteenth:
        return 0.25;
      case PulsarRate.TripletEighth:
        return 1 / 3;
      case PulsarRate.TwentyThree:
        return (23 * bpb) / 16;
      default:
        return bpb;
    }
  }

  /** Beat of pattern step n (16 steps per bar), with swing on every second step. */
  private patternBeat(n: number): number {
    const step = this.transport.beatsPerBar / 16;
    let b = n * step;
    const sw = this.transport.swing;
    if (sw !== 50 && (n & 1) === 1) b += 2 * step * (sw / 100) - step;
    return b;
  }

  /**
   * Fire due Pulsars (22 "Which rings strike"): the default rate fires one striking ring per bar on
   * the downbeat; an anchor playing its pattern fires a striking ring only on step 1, and
   * sound-and-light-only rings on its other active steps; faster rates strike on every period.
   * Firing follows the musical clock (not the Time law).
   */
  private firePulsars(t0: number, t1: number): void {
    const tr = this.transport;
    const bs = this.bodies;
    const n = bs.length;
    for (let i = 0; i < n; i++) {
      const p = bs[i];
      if (p.gone || p.kind !== Kind.Pulsar) continue;
      const from = Math.max(t0, p.activeFrom, this.quietUntil, this.staleBefore);
      if (p.extraFireAt >= 0 && p.extraFireAt < t1) {
        // Charged by Lightning (27): one extra striking ring on the beat.
        const at = p.extraFireAt;
        p.extraFireAt = -1;
        if (at >= from) this.fire(p, at, 0, Math.floor(tr.beatAt(at) * 4 + 1e-6) & 15, true);
      }
      if (from >= t1) continue;
      const b0 = tr.beatAt(from);
      const b1 = tr.beatAt(t1);
      const rate = this.effectiveRate(p);
      if (rate === PulsarRate.Pattern) {
        const stepB = tr.beatsPerBar / 16;
        const nLo = Math.floor(b0 / stepB) - 1;
        const nHi = Math.floor(b1 / stepB) + 1;
        for (let k = nLo; k <= nHi; k++) {
          const sb = this.patternBeat(k);
          if (sb < b0 - 1e-9 || sb >= b1 - 1e-9) continue;
          const s16 = ((k % 16) + 16) % 16;
          if (p.stepMask) {
            // Visitors hook: a step-mask Pulsar fires plain rings on its steps; only its first onset strikes.
            if (!((p.stepMask >> s16) & 1)) continue;
            this.fire(p, Math.max(from, tr.sampleAtBeat(sb)), 0, s16, s16 === 31 - Math.clz32(p.stepMask & -p.stepMask));
            continue;
          }
          const pk = this.hooks.patternStep(s16);
          if (s16 !== 0 && pk === 0) continue;
          this.fire(p, Math.max(from, tr.sampleAtBeat(sb)), pk, s16, s16 === 0);
        }
        p.phase = ((((b1 / tr.beatsPerBar) % 1) + 1) % 1);
      } else {
        const P = this.rateBeats(rate) * (1 + p.rateTrim);
        const ref = p.rateRef;
        let k = Math.ceil((b0 - ref) / P - 1e-9);
        for (let guard = 0; guard < 64; guard++, k++) {
          const fb = ref + k * P;
          if (fb >= b1 - 1e-9) break;
          if (fb < b0 - 1e-9) continue;
          this.fire(p, Math.max(from, tr.sampleAtBeat(fb)), 0, ((k % 16) + 16) % 16, true);
        }
        p.phase = (((b1 - ref) / P) % 1 + 1) % 1;
      }
    }
  }

  private fire(p: Body, time: number, ringKind: number, step: number, strikes: boolean): void {
    p.lastFire = time;
    p.lastStep = ringKind;
    this.events.push(Evt.pulsarFire, time, p.id, -1, p.x, p.y, strikes ? 1 : 0, Kind.Pulsar, ringKind, step);
    this.spawnPulse(p.x, p.y, 1, time, p.owner, p.id, ringKind, strikes);
  }

  // ───────────────────────────── Collisions ─────────────────────────────

  private invMass(b: Body): number {
    if (b.kind === Kind.Pulsar) return 0;
    if (b.flags & Flag.Held) return 0; // held: infinite mass
    if (b.flags & Flag.Parked && !this.crunchLoose(b)) return 0; // parked: infinite mass (not while crunching)
    return b.mass > 0 ? 1 / b.mass : 0;
  }

  private collisions(): void {
    const bs = this.bodies;
    const n = bs.length;
    for (let i = 0; i < n; i++) {
      const a = bs[i];
      if (a.gone || a.kind !== Kind.Mass) continue;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const b = bs[j];
        if (b.gone || a.gone) continue;
        // Mass–Mass once per pair; Mass–Spark; Mass–Pulsar.
        if (b.kind === Kind.Mass) {
          if (j < i) continue;
        } else if (b.kind !== Kind.Spark && b.kind !== Kind.Pulsar) continue;
        this.collide(a, b);
      }
    }
    this.swallows();
  }

  private collide(a: Body, b: Body): void {
    const dx = this.sdx(b.x - a.x);
    const dy = this.sdy(b.y - a.y);
    const rs = a.radius + b.radius;
    const d2 = dx * dx + dy * dy;
    if (d2 >= rs * rs) return;
    let invA = this.invMass(a);
    let invB = this.invMass(b);
    if (invA + invB === 0) return;
    const d = Math.sqrt(d2);
    const nx = d > 1e-9 ? dx / d : 1;
    const ny = d > 1e-9 ? dy / d : 0;
    const rvx = b.vx - a.vx;
    const rvy = b.vy - a.vy;
    const vn = rvx * nx + rvy * ny;
    const overlap = rs - d;
    if (vn < 0) {
      const e = Math.max(this.laws.elasticity, this.laws.restitutionFloor);
      let J = (-(1 + e) * vn) / (invA + invB);
      let jn = clamp(J / T.impulseNorm, 0, 1);
      // Knocked loose: impulse ≥ 0.6 frees a parked Mass; recompute with finite mass.
      let loosened = false;
      if (jn >= T.knockLoose) {
        for (const m of [a, b]) {
          if (m.kind === Kind.Mass && m.flags & Flag.Parked && !(m.flags & Flag.Held) && !this.crunchLoose(m)) {
            this.free(m, m.vx, m.vy);
            loosened = true;
          }
        }
        if (loosened) {
          invA = this.invMass(a);
          invB = this.invMass(b);
          J = (-(1 + e) * vn) / (invA + invB);
          jn = clamp(J / T.impulseNorm, 0, 1);
        }
      }
      const relSpeed = hyp(rvx, rvy);
      const noFuseSplit = this.crunchPhase !== CrunchPhase.None;
      // Fuse: two Masses meeting slowly.
      if (!noFuseSplit && b.kind === Kind.Mass && relSpeed < T.fuseSpeed && !((a.flags | b.flags) & Flag.Held)) {
        this.fuse(a, b);
        return;
      }
      // Annihilation (owner, 2026-12-10): a Mass–Mass impact this fast destroys the smaller (both, if
      // they're close in size and it's faster still). The survivor recoils; the wreck becomes Sparks.
      const thr = noFuseSplit || b.kind !== Kind.Mass || (a.flags | b.flags) & Flag.Held ? Infinity : this.annihilateSpeed();
      const annihilate = relSpeed >= thr;
      a.vx -= J * invA * nx;
      a.vy -= J * invA * ny;
      b.vx += J * invB * nx;
      b.vy += J * invB * ny;
      if (annihilate) {
        const back = (overlap / Math.max(1e-6, -vn)) / Math.max(1e-6, this.laws.timeMul);
        const tc = clamp(this.t1 - back * this.transport.sampleRate, this.t0, this.t1);
        const small = a.mass <= b.mass ? a : b;
        const other = small === a ? b : a;
        const both = other.mass <= small.mass * T.annihilateBothRatio && relSpeed >= thr * T.annihilateBothMul;
        this.events.push(Evt.collision, tc, a.id, b.id, a.x + nx * a.radius, a.y + ny * a.radius, 1, a.kind, b.kind, 1);
        this.annihilate(small, relSpeed, tc);
        if (both) this.annihilate(other, relSpeed, tc);
        return;
      }
      // Spin from the tangential component (visual / vibrato).
      const vt = -rvx * ny + rvy * nx;
      if (a.kind === Kind.Mass && invA > 0) a.spin = clamp(a.spin + vt * 2, -20, 20);
      // Contact time: back off the penetration at the closing speed.
      const back = (overlap / Math.max(1e-6, -vn)) / Math.max(1e-6, this.laws.timeMul);
      const tc = clamp(this.t1 - back * this.transport.sampleRate, this.t0, this.t1);
      const cx = a.x + nx * a.radius;
      const cy = a.y + ny * a.radius;
      // A resting pile at the centre of a Crunch resolves silently; real meetings sound.
      if (!(crunchingNow(this.crunchPhase) && -vn < T.crunchContactMin)) this.events.push(Evt.collision, tc, a.id, b.id, cx, cy, jn, a.kind, b.kind, 0);
      // Split: a big Mass hit hard.
      if (!noFuseSplit && relSpeed > T.splitSpeed) {
        let target: Body | null = null;
        for (const m of [a, b]) if (m.kind === Kind.Mass && m.radius > T.splitMinR && !(m.flags & Flag.Held) && (!target || m.radius > target.radius)) target = m;
        if (target) this.split(target, nx, ny, tc);
      }
    }
    // Positional correction.
    const sum = invA + invB;
    if (sum > 0 && overlap > 0) {
      a.x -= nx * overlap * (invA / sum);
      a.y -= ny * overlap * (invA / sum);
      b.x += nx * overlap * (invB / sum);
      b.y += ny * overlap * (invB / sum);
    }
  }

  /** Masses park only with the PARK law on and below Feral (owner, 2026-12-10; 22 §Parking). */
  private parkingOn(): boolean {
    return this.laws.park && this.hooks.parkingEnabled();
  }

  /** Annihilation threshold (su/s relative speed): higher at Locked, lowest at Feral (owner, 2026-12-10). */
  private annihilateSpeed(): number {
    const k = !this.hooks.parkingEnabled() ? T.annihilateFeral : this.hooks.captureBand() >= 0.06 - 1e-9 ? T.annihilateLocked : 1;
    return T.annihilateSpeed * k;
  }

  /**
   * Destroy a Mass in an impact: it dies at once (its units return to the pool through the Governor's
   * release) and throws up to annihilateSparks audible Sparks, only into free population room (nothing
   * else is evicted), radiating at a fraction of the impact speed.
   */
  /** @internal (also the energy module: ignite bursts, acid dissolving). */
  annihilate(m: Body, relSpeed: number, time: number): void {
    if (m.gone) return;
    let audible = 0;
    for (const b of this.bodies) if (!b.gone && b.kind === Kind.Spark && b.flags & Flag.Audible) audible++;
    const n = Math.max(0, Math.min(T.annihilateSparks, this.limitOf(Kind.Spark) - audible));
    const a0 = this.rng.range(0, TWO_PI);
    for (let i = 0; i < n; i++) {
      const sp = this.alloc(Kind.Spark, time, m.owner);
      const ang = a0 + (TWO_PI * i) / n + this.rng.range(-0.3, 0.3);
      const v = relSpeed * T.annihilateSparkSpeed * (1 + this.rng.range(-T.sparkSpeedJitter, T.sparkSpeedJitter));
      sp.x = m.x + Math.cos(ang) * m.radius;
      sp.y = m.y + Math.sin(ang) * m.radius;
      sp.vx = m.vx * 0.3 + Math.cos(ang) * v;
      sp.vy = m.vy * 0.3 + Math.sin(ang) * v;
      sp.px = sp.x;
      sp.py = sp.y;
      sp.radius = T.sparkRadius;
      sp.mass = sp.radius * sp.radius;
      sp.flags |= Flag.Audible | Flag.Free | (m.flags & (Flag.Temporary | Flag.GhostMade));
      sp.halfLife = T.hlSpark;
      sp.temperature = Math.max(sp.temperature, m.temperature);
      this.born(sp, time);
    }
    // Dies at the step's end, not the contact time: a Pulse strike computed earlier in this step may land
    // after the contact, and must reach the Governor before the death (else it would claim a dead voice).
    this.kill(m, this.t1, DiedBy.annihilated, T.fadeS);
  }

  private fuse(a: Body, b: Body): void {
    const big = a.radius >= b.radius ? a : b;
    const small = big === a ? b : a;
    const M = big.mass + small.mass;
    if (!(big.flags & Flag.Parked)) {
      big.vx = (big.vx * big.mass + small.vx * small.mass) / M;
      big.vy = (big.vy * big.mass + small.vy * small.mass) / M;
    }
    this.setRadius(big, Math.min(T.fuseMaxR, Math.sqrt(big.radius * big.radius + small.radius * small.radius)));
    big.temperature = Math.max(big.temperature, small.temperature);
    const t = this.t1;
    this.events.push(Evt.fuse, t, big.id, small.id, big.x, big.y, 1, Kind.Mass);
    this.kill(small, t, DiedBy.fused, 0);
  }

  private split(m: Body, nx: number, ny: number, time: number): void {
    if (this.count(Kind.Mass) >= LIMITS.mass) return;
    const total = m.mass;
    const ra = Math.sqrt(total * T.splitA);
    const rb = Math.sqrt(total * (1 - T.splitA));
    if (m.flags & Flag.Parked) this.free(m, m.vx, m.vy);
    const px = -ny;
    const py = nx;
    const frag = this.alloc(Kind.Mass, time, m.owner);
    this.setRadius(m, ra);
    this.setRadius(frag, rb);
    frag.x = m.x + px * (ra + rb) * 1.01;
    frag.y = m.y + py * (ra + rb) * 1.01;
    m.x -= px * 0.001;
    m.y -= py * 0.001;
    const sp = hyp(m.vx, m.vy) * 0.3 + 0.1;
    frag.vx = m.vx + px * sp;
    frag.vy = m.vy + py * sp;
    m.vx -= px * sp * ((1 - T.splitA) / T.splitA);
    m.vy -= py * sp * ((1 - T.splitA) / T.splitA);
    frag.temperature = m.temperature;
    frag.flags |= Flag.Free | (m.flags & (Flag.Temporary | Flag.GhostMade));
    frag.px = frag.x;
    frag.py = frag.y;
    this.events.push(Evt.split, time, m.id, frag.id, m.x, m.y, 1, Kind.Mass);
    this.born(frag, time);
  }

  /**
   * Rim memory bookkeeping (22 §Voids). Each Void owns DAC pages [slot × 6, slot × 6 + 6). A swallow
   * writes the next 2 pages in that ring (overwriting the oldest): the swallow event carries them
   * (WorldEvent.a = first page, .b = page count; Evt.swallow b = first page on the flash ring).
   * `rimPageStart` is the Void's base page and `rimPageCount` how many of its pages hold audio.
   * Fragments leak back for up to 2 bars after the last swallow, then the rim is spent (count 0).
   * Snapshot rim fill (OE.void.rim) = pages held / 6, fading linearly over those 2 bars.
   */
  private rimFill(v: Body): number {
    if (v.rimPageCount <= 0) return 0;
    const span = T.rimLeakBars * this.transport.samplesPerBar;
    const age = this.t1 - v.lastSwallow;
    return (v.rimPageCount / T.rimPages) * clamp(1 - age / span, 0, 1);
  }

  private swallows(): void {
    const span = T.rimLeakBars * this.transport.samplesPerBar;
    for (const v of this.bodies) {
      if (v.gone || v.kind !== Kind.Void) continue;
      if (v.rimPageCount > 0 && this.t1 - v.lastSwallow >= span) {
        v.rimPageCount = 0;
        v.rimCursor = 0;
      }
      for (const b of this.bodies) {
        if (b.gone || !((this.isMovable(b) && !this.crunchLoose(b)) || (b.kind === Kind.Visitor && b.trappable))) continue; // parked Masses aren't swallowed mid-Crunch; Visitors hook: a trapped Visitor's sound is captured
        const d = hyp(this.sdx(b.x - v.x), this.sdy(b.y - v.y));
        if (d > v.coreRadius + b.radius * 0.5) continue;
        const start = this.rimCaptureStart(v, T.rimPagesPerSwallow, this.t1);
        this.events.push(Evt.swallow, this.t1, b.id, v.id, b.x, b.y, b.temperature, b.kind, start, T.rimPagesPerSwallow);
        this.kill(b, this.t1, DiedBy.swallowed, 0);
      }
    }
  }

  /** Spark or Mass crossing a String's line plucks it (and passes through). */
  private stringCrossings(): void {
    for (const s of this.bodies) {
      if (s.gone || s.kind !== Kind.String) continue;
      const ax = s.x;
      const ay = s.y;
      const ex = s.x2 - ax;
      const ey = s.y2 - ay;
      const len2 = ex * ex + ey * ey;
      if (len2 < 1e-12) continue;
      for (const b of this.bodies) {
        if (b.gone || !(b.kind === Kind.Mass || (b.kind === Kind.Spark && b.flags & Flag.Audible))) continue;
        if (b.flags & Flag.Parked && b.px === b.x && b.py === b.y) continue;
        // Relative to the String's first end (the short way round the seam in an open field with Wrap).
        const seam = this.seam;
        const qx = seam ? this.sdx(b.px - ax) : b.px - ax;
        const qy = seam ? this.sdy(b.py - ay) : b.py - ay;
        const rx = seam ? qx + this.sdx(b.x - b.px) : b.x - ax;
        const ry = seam ? qy + this.sdy(b.y - b.py) : b.y - ay;
        const s0 = ex * qy - ey * qx;
        const s1 = ex * ry - ey * rx;
        if (!(s0 * s1 < 0)) continue;
        const f = s0 / (s0 - s1);
        const ix = seam ? ax + qx + (rx - qx) * f : b.px + (b.x - b.px) * f;
        const iy = seam ? ay + qy + (ry - qy) * f : b.py + (b.y - b.py) * f;
        const u = ((ix - ax) * ex + (iy - ay) * ey) / len2;
        if (u < 0 || u > 1) continue;
        const speed = hyp(b.vx, b.vy);
        const str = clamp((b.kind === Kind.Mass ? 0.2 : 0.1) + speed * (b.kind === Kind.Mass ? 0.5 : 0.25), 0, 1);
        const tt = this.t0 + f * (this.t1 - this.t0);
        this.strike(s, b.id, str, tt, 0, 2, ix, iy);
      }
    }
  }

  // ───────────────────────────── Edges ─────────────────────────────

  private edges(): void {
    const mode = this.laws.edges;
    // The Edges law applies at the field's bounds (the home screen while the field is closed).
    const hw = this.fieldW / 2;
    const hh = this.fieldH / 2;
    // Walls are lively (owner, 2026-12-10: thrown matter keeps moving): at least edgeRestitution, whatever the Elasticity.
    const e = Math.max(this.laws.elasticity, this.laws.restitutionFloor, T.edgeRestitution);
    for (const b of this.bodies) {
      if (b.gone) continue;
      if (b.kind === Kind.Stream) {
        this.streamEdges(b, mode, hw, hh);
        continue;
      }
      if (!this.isMovable(b)) continue;
      const r = b.radius;
      if (mode === Edges.Wrap) {
        if (b.x > hw) b.x -= this.fieldW;
        else if (b.x < -hw) b.x += this.fieldW;
        if (b.y > hh) b.y -= this.fieldH;
        else if (b.y < -hh) b.y += this.fieldH;
        // Re-base the previous position so crossing tests don't see a jump.
        if (Math.abs(b.x - b.px) > hw || Math.abs(b.y - b.py) > hh) {
          b.px = b.x;
          b.py = b.y;
        }
        continue;
      }
      for (let edge = 0; edge < 4; edge++) {
        const axis = edge < 2 ? 0 : 1;
        const sign = edge === 0 || edge === 2 ? -1 : 1;
        const lim = (axis === 0 ? hw : hh) - r;
        const pos = axis === 0 ? b.x : b.y;
        const vel = axis === 0 ? b.vx : b.vy;
        if (sign * pos <= lim) continue;
        const pen = sign * pos - lim;
        if (sign * vel <= 0) {
          if (axis === 0) b.x = sign * lim;
          else b.y = sign * lim;
          continue;
        }
        const vn = Math.abs(vel);
        const back = pen / vn / Math.max(1e-6, this.laws.timeMul);
        const th = clamp(this.t1 - back * this.transport.sampleRate, this.t0, this.t1);
        if (mode === Edges.Absorb && b.kind === Kind.Spark) {
          this.events.push(Evt.edgeHit, th, b.id, -1, b.x, b.y, clamp(vn / 2, 0, 1), b.kind, edge, 0);
          this.kill(b, th, DiedBy.absorbed, 0);
          break;
        }
        const ee = mode === Edges.Absorb ? 0 : e;
        const J = (1 + ee) * vn * b.mass;
        const strength = b.kind === Kind.Spark ? clamp(vn / 2, 0, 1) : clamp(J / T.impulseNorm, 0, 1);
        if (axis === 0) {
          b.x = sign * lim - sign * pen * ee;
          b.vx = -vel * ee;
        } else {
          b.y = sign * lim - sign * pen * ee;
          b.vy = -vel * ee;
        }
        this.events.push(Evt.edgeHit, th, b.id, -1, b.x, b.y, strength, b.kind, edge, 0);
      }
    }
  }

  private streamEdges(b: Body, mode: number, hw: number, hh: number): void {
    const pts = b.points!;
    const pv = b.pvel!;
    for (let k = 0; k < b.pointCount; k++) {
      const i = (b.head - k + LIMITS.streamPoints) % LIMITS.streamPoints;
      let x = pts[i * 2];
      let y = pts[i * 2 + 1];
      if (mode === Edges.Wrap) {
        if (x > hw) x -= this.fieldW;
        else if (x < -hw) x += this.fieldW;
        if (y > hh) y -= this.fieldH;
        else if (y < -hh) y += this.fieldH;
      } else {
        if (x > hw || x < -hw) {
          x = clamp(x, -hw, hw);
          pv[i * 2] = 0;
        }
        if (y > hh || y < -hh) {
          y = clamp(y, -hh, hh);
          pv[i * 2 + 1] = 0;
        }
      }
      pts[i * 2] = x;
      pts[i * 2 + 1] = y;
    }
    if (this.energy.recipe(b).move !== Move.Follow) {
      // An energy head that flies on its own (Fire coasting, Acid falling) meets the walls like matter.
      let x = b.x;
      let y = b.y;
      if (mode === Edges.Wrap) {
        if (x > hw) x -= this.fieldW;
        else if (x < -hw) x += this.fieldW;
        if (y > hh) y -= this.fieldH;
        else if (y < -hh) y += this.fieldH;
        if (this.tiles > 1) {
          // Open field: the target the head chases crosses the seam with it (it may lie just past the edge).
          b.tx += x - b.x;
          b.ty += y - b.y;
        }
      } else {
        const e = mode === Edges.Absorb ? 0 : T.edgeRestitution;
        if (x > hw || x < -hw) {
          x = clamp(x, -hw, hw);
          b.hvx = -b.hvx * e;
        }
        if (y > hh || y < -hh) {
          y = clamp(y, -hh, hh);
          b.hvy = -b.hvy * e;
        }
      }
      b.x = x;
      b.y = y;
      if (!(mode === Edges.Wrap && this.tiles > 1)) {
        b.tx = clamp(b.tx, -hw, hw);
        b.ty = clamp(b.ty, -hh, hh);
      }
      if (b.pointCount > 0) {
        pts[b.head * 2] = x;
        pts[b.head * 2 + 1] = y;
      }
    } else if (b.pointCount > 0 && !(b.flags & Flag.Drawing)) {
      b.x = pts[b.head * 2];
      b.y = pts[b.head * 2 + 1];
    }
  }

  // ───────────────────────────── Cooling ─────────────────────────────

  private cooling(): void {
    const dt = this.dt;
    const hs = heatHalfLifeScale(this.macros.heat);
    const t1 = this.t1;
    const pluckWindow = T.stringPluckBars * this.transport.samplesPerBar;
    for (const b of this.bodies) {
      if (b.gone || b.flags & Flag.Immortal) continue;
      let hl = 0;
      switch (b.kind) {
        case Kind.Spark:
          hl = b.halfLife > 0 ? b.halfLife : T.hlSpark; // Fire makes an ignited Spark live twice as long (27)
          break;
        case Kind.Stream: {
          // The energy's lifetime (27): its half-life, and Lightning's hard bar after release.
          const r = this.energy.recipe(b);
          hl = b.flags & Flag.Drawing ? 0 : r.halfLife;
          if (r.lifeBars > 0 && !(b.flags & Flag.Drawing) && b.releaseTime >= 0 && t1 - b.releaseTime >= r.lifeBars * this.transport.samplesPerBar) {
            this.kill(b, t1, DiedBy.cooled, 0);
            continue;
          }
          break;
        }
        case Kind.Mass:
          hl = b.flags & Flag.Held ? 0 : T.hlMass;
          break;
        case Kind.String:
          hl = t1 - b.lastPluck < pluckWindow ? 0 : T.hlString;
          break;
        case Kind.Void:
          hl = T.hlVoid;
          break;
        default:
          hl = 0; // Pulse uses strength; Pulsar never cools
      }
      if (hl <= 0) continue;
      const h = hl * hs;
      b.temperature *= Math.pow(0.5, dt / h);
      if (b.kind === Kind.Spark) b.life = b.temperature > T.deathTemp ? h * Math.log2(b.temperature / T.deathTemp) : 0;
      if (b.temperature < T.deathTemp) this.kill(b, t1, DiedBy.cooled, 0);
    }
  }

  // ───────────────────────────── Snapshot ─────────────────────────────

  /**
   * Write the object and stream-point sections of a snapshot frame (protocol.ts OF / OE).
   * Returns the object count; `pointCount` is left in `lastPointCount`.
   */
  writeObjects(f: Float64Array): number {
    let n = 0;
    let pt = 0;
    let streams = 0;
    for (const b of this.bodies) {
      if (n >= SNAP_MAX_OBJECTS) break;
      if (b.gone && !(b.flags & Flag.Dying)) continue;
      const o = SNAP_HEADER + n * OBJ_STRIDE;
      f[o + OF.id] = b.id;
      f[o + OF.kind] = b.kind;
      f[o + OF.x] = b.x;
      f[o + OF.y] = b.y;
      f[o + OF.vx] = b.vx;
      f[o + OF.vy] = b.vy;
      f[o + OF.radius] = b.radius;
      f[o + OF.temperature] = b.temperature;
      f[o + OF.flags] = (this.kindMuteMask >> b.kind) & 1 ? b.flags | Flag.Muted : b.flags;
      f[o + OF.owner] = b.owner;
      for (let e = 0; e < 6; e++) f[o + OF.e0 + e] = 0;
      switch (b.kind) {
        case Kind.Pulse:
          f[o + OE.pulse.strength] = b.strength;
          f[o + OE.pulse.source] = b.sourceId;
          f[o + OE.pulse.ringKind] = b.ringKind;
          f[o + OE.pulse.birth] = b.birthTime;
          f[o + OE.pulse.reflectionsLeft] = b.reflectionsLeft;
          break;
        case Kind.Spark:
          f[o + OE.spark.life] = b.life;
          break;
        case Kind.Mass:
          f[o + OE.mass.anchor] = b.flags & Flag.Parked ? b.anchorId : -1;
          f[o + OE.mass.parkDist] = b.parkDist;
          f[o + OE.mass.spin] = b.spin;
          f[o + OE.mass.orbitParent] = b.orbitParent;
          f[o + OE.mass.units] = b.units;
          f[o + OE.mass.glow] = b.glow;
          break;
        case Kind.Stream: {
          const first = pt;
          if (streams < 8) {
            const pts = b.points!;
            const start = (b.head - b.pointCount + 1 + LIMITS.streamPoints) % LIMITS.streamPoints;
            for (let k = 0; k < b.pointCount && pt < SNAP_MAX_STREAM_POINTS; k++) {
              const i = (start + k) % LIMITS.streamPoints;
              f[SNAP_POINTS_BASE + pt * 2] = pts[i * 2];
              f[SNAP_POINTS_BASE + pt * 2 + 1] = pts[i * 2 + 1];
              pt++;
            }
            streams++;
          }
          f[o + OE.stream.first] = first;
          f[o + OE.stream.count] = pt - first;
          f[o + OE.stream.width] = b.width;
          f[o + OE.stream.units] = b.units;
          f[o + OE.stream.energy] = b.energy;
          f[o + OE.stream.energyTime] = b.eTime;
          break;
        }
        case Kind.Pulsar:
          f[o + OE.pulsar.rate] = b.rate;
          f[o + OE.pulsar.trim] = b.rateTrim;
          f[o + OE.pulsar.phase] = b.phase;
          f[o + OE.pulsar.lastFire] = b.lastFire;
          f[o + OE.pulsar.lastStep] = b.lastStep;
          break;
        case Kind.String:
          f[o + OE.string.x2] = b.x2;
          f[o + OE.string.y2] = b.y2;
          f[o + OE.string.tension] = b.tension;
          f[o + OE.string.amp] = b.amp;
          f[o + OE.string.phase] = b.vibPhase;
          f[o + OE.string.units] = b.units;
          break;
        case Kind.Void:
          f[o + OE.void.core] = b.coreRadius;
          f[o + OE.void.pull] = b.pullRadius;
          f[o + OE.void.rim] = this.rimFill(b);
          f[o + OE.void.lastSwallow] = b.lastSwallow;
          break;
        case Kind.Visitor: // Visitors hook: e4 = Saucer sweep / Surveyor step mask, e5 = Surveyor's player-placed markers
          f[o + OE.visitor.type] = b.visitorType;
          f[o + OE.visitor.mood] = b.mood;
          f[o + OE.visitor.state] = b.vstate;
          f[o + OE.visitor.target] = b.vtarget;
          f[o + OF.e4] = b.vaux;
          f[o + OF.e5] = b.vaux2;
          break;
      }
      n++;
    }
    this.lastPointCount = pt;
    this.energy.writeFx(f, this.t1);
    return n;
  }
  lastPointCount = 0;

  // ───────────────────────────── Cartridge matter ─────────────────────────────

  /** Persistent objects (Pulsars, Masses, Strings, Voids) in Cartridge form, normalised to this screen. */
  toCartridgeMatter(): { matter: CartridgeObject[]; shape: number } {
    const list: Body[] = [];
    // Anchor first, so it stays the anchor (oldest) on load.
    const anchor = this.byId.get(this.anchor);
    // A Ghost's matter isn't saved: the Ghost is, and it recreates its matter on its next cycle (23).
    const saved = (b: Body): boolean => !b.gone && PERSISTENT(b.kind) && !(b.flags & Flag.Temporary) && !(b.owner >= Source.GhostBase && b.owner < Source.VisitorBase);
    if (anchor && saved(anchor)) list.push(anchor);
    for (const b of this.bodies) if (saved(b) && b !== anchor) list.push(b);
    const index = new Map<number, number>();
    list.forEach((b, i) => index.set(b.id, i));
    const w = this.w;
    const h = this.h;
    // Positions are fractions of the home screen; an open field reaches ±tiles / 2 of them (±0.5 closed, as today).
    const lim = this.tiles / 2;
    const matter: CartridgeObject[] = list.map((b) => {
      const anchored = b.flags & Flag.Parked && b.anchorId >= 0 && index.has(b.anchorId);
      return {
        kind: b.kind,
        nx: clamp(b.x / w, -lim, lim),
        ny: clamp(b.y / h, -lim, lim),
        anchor: anchored ? index.get(b.anchorId)! : -1,
        // Reflow always uses Normal-time distances: parkDist is stored in su, which is Normal-time space.
        dist: anchored ? b.parkTarget : 0,
        angle: anchored ? b.parkAngle : 0,
        radius: b.kind === Kind.String ? 0.004 : b.radius,
        rate: b.kind === Kind.Pulsar ? b.rate : 0,
        trim: b.kind === Kind.Pulsar ? b.rateTrim : 0,
        nx2: b.kind === Kind.String ? clamp(b.x2 / w, -lim, lim) : 0,
        ny2: b.kind === Kind.String ? clamp(b.y2 / h, -lim, lim) : 0,
        tension: b.kind === Kind.String ? b.tension : 0.5,
        flags: b.flags & (Flag.Immortal | Flag.PitchLocked | Flag.Muted | Flag.Parked | Flag.Free | Flag.Anchor),
        // Never the Saucer's altered slot: that's damage (rule 9), so the slot it heals back to.
        patch: b.flags & Flag.Corrupted ? b.patchHealsTo : b.patchOverride,
      };
    });
    return { matter, shape: w / h };
  }

  /**
   * Restore persistent matter from a Cartridge made on a screen of aspect `shape` (w / h), reflowed
   * onto this screen (22 §Screen changes, Cartridge steps 1–5). Replaces the current world.
   * Emits objectBorn for each restored object at `time`.
   */
  fromCartridgeMatter(list: readonly CartridgeObject[], shape: number, time = this.t1): void {
    this.clear();
    const src = sizeFromShape(shape);
    const w = this.w;
    const h = this.h;
    const lim = this.tiles / 2; // an open field (set before the restore) takes matter outside the home tile
    const made: (Body | null)[] = new Array(list.length).fill(null);
    // 1. Pulsars: scaled by x / width, y / height.
    list.forEach((o, i) => {
      if (o.kind !== Kind.Pulsar) return;
      const b = this.alloc(Kind.Pulsar, time + i * 1e-6, 0);
      b.x = clamp(o.nx, -lim, lim) * w;
      b.y = clamp(o.ny, -lim, lim) * h;
      b.radius = T.pulsarCore;
      b.rate = clamp(Math.round(o.rate), 0, 7);
      b.rateTrim = clamp(o.trim, -0.01, 0.01);
      b.flags |= o.flags & (Flag.Immortal | Flag.Muted);
      b.patchOverride = clamp(o.patch ?? -1, -1, 7);
      b.activeFrom = time;
      b.birthTime = time + i * 1e-6; // keeps list order as age order
      made[i] = b;
    });
    this.electAnchor();
    // 2–5. Everything else.
    list.forEach((o, i) => {
      if (o.kind === Kind.Pulsar || !PERSISTENT(o.kind)) return;
      const b = this.alloc(o.kind as Kind, time, 0);
      b.flags |= o.flags & (Flag.Immortal | Flag.PitchLocked | Flag.Muted);
      b.patchOverride = clamp(o.patch ?? -1, -1, 7);
      if (o.kind === Kind.Mass) this.setRadius(b, clamp(o.radius, T.massMinR, T.fuseMaxR));
      if (o.kind === Kind.Void) {
        this.setVoidRadius(b, o.radius);
        const slot = this.voidSlots.indexOf(false);
        b.rimSlot = slot;
        if (slot >= 0) this.voidSlots[slot] = true;
        b.rimPageStart = Math.max(0, slot) * T.rimPages;
        b.lastSwallow = time;
      }
      // String: keep its su length and orientation from the source shape; anchor by its midpoint.
      let hx = 0;
      let hy = 0;
      if (o.kind === Kind.String) {
        hx = ((o.nx2 - o.nx) * src.w) / 2;
        hy = ((o.ny2 - o.ny) * src.h) / 2;
        b.tension = clamp(o.tension, 0, 1);
        b.radius = 0.004;
        b.lastPluck = time;
      }
      const cx = o.kind === Kind.String ? ((o.nx + o.nx2) / 2) * w : o.nx * w;
      const cy = o.kind === Kind.String ? ((o.ny + o.ny2) / 2) * h : o.ny * h;
      const anchor = o.anchor >= 0 ? made[o.anchor] : null;
      const setCentre = (x: number, y: number) => {
        if (o.kind === Kind.String) {
          b.x = x - hx;
          b.y = y - hy;
          b.x2 = x + hx;
          b.y2 = y + hy;
        } else {
          b.x = x;
          b.y = y;
        }
      };
      if (anchor) {
        b.flags |= Flag.Parked;
        b.anchorId = anchor.id;
        setCentre(anchor.x, anchor.y);
        b.parkDist = o.dist;
        b.parkAngle = o.angle;
        b.parkTarget = o.dist;
        this.reflowAnchored(b, anchor, o.dist, o.angle);
      } else {
        setCentre(cx, cy);
        if (o.kind === Kind.String) this.clampString(b);
        if (o.kind === Kind.Mass && (o.flags & Flag.Free || !this.parkingOn())) this.free(b, 0, 0);
        else this.park(b, true);
      }
      made[i] = b;
    });
    for (const b of this.bodies) this.born(b, time);
  }
}

// ───────────────────────────── Helpers used by tests ─────────────────────────────

/** Strike radius for a beat count: distance an object must sit from a Pulsar to be hit `beats` after the downbeat. */
export function beatDistance(beats: number, beatsPerBar: number, timeMul = 1): number {
  return (SU_PER_BAR * timeMul * beats) / beatsPerBar;
}

export type { Body } from './body';
export type { WorldEvent };
