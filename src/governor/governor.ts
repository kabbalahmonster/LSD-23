/**
 * The Governor (05-musical-guardrails.md, 23-music-and-audio-spec.md §The Governor pipeline).
 * Runs in the Sim Worker beside the World. Every World Event goes through:
 *   classify → exempt → density gate → quantize → pitch → Taboos & Keeper → send → Deferred Flash.
 * Everything musical is read from Working Memory through safe decoders at the moment it's used.
 * No Style-specific code: Styles only differ by their bytes.
 */
import { Evt, IF, Intent, Op } from '../core/protocol';
import type { FlashWriter, Matter, RequestWriter, WorldAccess, WorldEvent } from '../core/sim-contract';
import { Flag, Kind, PulsarRate, Role, ROLE_COUNT, SettingId, Source, Tier, Leash as LeashPoint } from '../core/types';
import { dbToGain, panFromX } from '../core/units';
import { decUnit } from '../memory/decode';
import { STYLE_A, STYLE_B } from '../memory/map';
import { L, encodeLaws, encodeMacros, LAWS_BASE } from '../memory/tables';
import type { WorkingMemory } from '../memory/working-memory';
import { STYLES } from '../data/styles';
import { DIMENSIONS, START_SLOT, chipAvailable, dimensionBySlot, resolveChips, type ChipAvailable } from '../data/dimensions';
import type { StyleChips } from '../data/styles';
import { claimFor, collisionRole, tierUnits, VISITOR_UNIT_CAP, isTapPulse, type ClaimSpec } from './classify';
import { DiceScope, rollDice, type DiceRoll } from './dice';
import { FlightPlanPlayer, type FlightPlan } from './flight-plan';
import { applyLoadPlan, noPins, planDimensionLoad, type Pins } from './load';
import { BASE_OCTAVE, PITCHED, chordAt, keyRootHz, massRegister, pitchFromHeight, recipeHz, snapHz, stringHz, type PitchOpts } from './pitch';
import {
  CHORD_MINOR,
  chordRoot,
  G,
  GOV_BASE,
  GOV_END,
  LP,
  SR,
  STYLE_RECORD_BYTES,
  decBeatsPerBar,
  decBpm,
  decDensity,
  decEpoch,
  decGrid,
  decKit,
  decKey,
  decScale,
  decMaxVoices,
  decProgLen,
  decSwing,
  decTaboos,
  decTideBars,
  decodeStyle,
  encodeMusic,
  encodeStyle,
  leashCurve,
  leashDensityMul,
  patternHasSteps,
  readMusic,
  readStep,
} from './tables';
import { blendLaws, blendMusic, thresholdSide } from './threshold';
import { Epoch, Taboo } from './vocab';
import { Rng, hash01 } from './rng';

/** Tuned starting values (list them in the build log when changed). */
export const TUNING = {
  /** A touch up to this long after a grid point plays immediately (23 §Exempt). */
  fingerDrumS: 0.03,
  /** Over the density limit: a −24 dB flicker, never silent. */
  flickerGain: dbToGain(-24),
  /** First-visit heartbeat anchor: −6 dB for its first 8 bars. */
  heartbeatGain: dbToGain(-6),
  heartbeatBars: 8,
  /** Mass sustain = 0.063 × temperature (23 §What the voice plays). */
  massSustain: 0.063,
  /** Stream lead sustain level × temperature. */
  leadSustain: 0.5,
  /** Void hum: base + k × temperature. */
  voidHumBase: 0.02,
  voidHumTemp: 0.08,
  /** Speed (su/s) that maps to full harshness. */
  harshSpeed: 1.5,
  /** Glide seconds at viscosity 1. */
  glideAtViscosity1: 0.25,
  /** Non-anchor Pulsar ping holds its Thin claim this many beats. */
  pingHoldBeats: 1,
  /** Tap bell holds its claim this long (× decayMul); tap pad holds a bar. */
  tapBellHoldS: 1.5,
  /** Collision Couple duration (s). */
  coupleS: 0.1,
  /** Kick shove (su/s) — 23 §Kick shove maximum. */
  shove: 0.1,
  anchorStrength: 1,
  /** noSuddenEvents attack softening. */
  softAttack: 0.8,
  /** Nominal bell decay (s) used to cap decays to one beat under noSustain. */
  nominalBellDecayS: 0.67,
  /** noReverbTails decay multiplier. */
  noReverbDecay: 0.6,
  epochArcBars: 23,
  /** Epochs are off below this Leash when no Ghosts play. */
  epochLockedBelow: 0.05,
  slowDensityDepth: 0.25,
  /** An Epoch "removes" a role by lowering it to this level (−12 dB), never to silence (05: never silently remove something visible). */
  epochOutLevel: 0.25,
  /** noDrop: an Epoch never fully removes a role; it only dips to this level. */
  epochNoDropLevel: 0.5,
  /** Epochs start after the first arc, so the first minute is never thinned. */
  epochFirstArc: 1,
  /** Keeper is full when its curve is ≥ this, else half. */
  keeperFullAt: 0.75,
  /** Parking is disabled from this Leash up (Feral: nothing parks). */
  parkOffAt: 0.95,
  wakeOctave: 3,
  wakeLevel: 0.5,
  /** Sustain resend thresholds. */
  sustainPitchEps: 0.001,
  sustainLevelEps: 0.002,
  defaultPriority: 0.5,
  visitorPriority: 0.25,
  /** Collision strike strength scale. */
  collisionStrength: 1,
} as const;

/** Voice id of the shared Spark hat group. */
export const SPARK_GROUP_ID = 0x7ffffff0;
const EPS = 0.5 / 255;
const DIRECT = 1;
const EXEMPT = 2;
const ECHO = 4;
const ON_TIME = 8;

class Voice {
  id = -1;
  role: Role = Role.Bass;
  tier: Tier = Tier.Thin;
  kind = 0;
  visitor = false;
  units = 0;
  sustained = false;
  releaseAt = Infinity;
  index = -1;
  pitch = 0;
  level = -1;
  harsh = -1;
  pan = 9;
  glide = -1;
}

const LAYER_ROLES: Role[] = [Role.Hat, Role.Pad, Role.Lead, Role.Pluck, Role.Bell, Role.Snare, Role.Clang, Role.Tom, Role.Bass];
const DROP_ROLES: Role[] = [Role.Kick, Role.Bass, Role.Hat, Role.Snare, Role.Lead];

export interface GovernorOptions {
  world: WorldAccess;
  wm: WorkingMemory;
  requests: RequestWriter;
  flash: FlashWriter;
  seed?: number;
  /** Loading a Dimension with a non-empty pattern and no Pulsar: the World should create an anchor Pulsar at (x, y). */
  onRequestAnchor?: (time: number, x: number, y: number) => void;
  /** Chip availability (defaults to the data/dimensions hook). */
  chipAvailable?: ChipAvailable;
}

export class Governor {
  private readonly world: WorldAccess;
  private readonly wm: WorkingMemory;
  private readonly mem: Uint8Array;
  private readonly req: RequestWriter;
  private readonly fx: FlashWriter;
  private readonly rng: Rng;
  private readonly seed: number;
  private readonly onRequestAnchor?: (time: number, x: number, y: number) => void;
  private readonly avail: ChipAvailable;
  private readonly legit = (a: number, b: number): void => this.wm.writeLegit(a, b);

  // Voices
  private readonly voices = new Map<number, Voice>();
  private readonly list: Voice[] = [];
  private readonly pool: Voice[] = [];
  private readonly spec: ClaimSpec = { role: Role.Bass, tier: Tier.Thin };
  private readonly sparkIds = new Set<number>();
  private visitorUnits = 0;
  private readonly visitorVoice = new Map<number, number>();

  // Anchor and Keeper
  private anchorId = -1;
  private keeperId = -1;
  private keeperStrength = 0;
  private heartbeatId = -1;
  private heartbeatUntil = -Infinity;
  private firstVisit = false;
  private firstAnchorId = -1;

  // Clock
  private started = false;
  private bar = 0;
  private nextBarTime = Infinity;
  private tideStep = 0;
  private barsSinceTide = 0;
  private sentBpm = -1;

  // Taboos
  private rolledTaboos = 0x7fff;

  // Density
  private readonly dBeat = new Float64Array(ROLE_COUNT * 2).fill(NaN);
  private readonly dCount = new Uint16Array(ROLE_COUNT * 2);
  private mvBeat = NaN;
  private mvCount = 0;
  private monoTime = NaN;
  private monoHz = 0;
  private currentLead = -1;

  // Levels
  private readonly roleLevel = new Float64Array(ROLE_COUNT).fill(1);
  private readonly roleMute = new Uint8Array(ROLE_COUNT);
  private readonly epochLevel = new Float64Array(ROLE_COUNT).fill(1);
  private readonly epochMute = new Uint8Array(ROLE_COUNT);
  private readonly sentLevel = new Float64Array(ROLE_COUNT).fill(1);
  private readonly sentMute = new Uint8Array(ROLE_COUNT);
  private readonly ghostLevel = new Float64Array(24).fill(1);
  private readonly ghostMute = new Uint8Array(24);
  private readonly kindMute = new Uint8Array(8);
  private epochDensity = 1;
  private readonly order = LAYER_ROLES.slice();

  // Pending downbeat actions
  private pendingLoad = -1;
  private pendingRoll: DiceRoll | null = null;
  private pendingReseat = false;
  private undo: { gov: Uint8Array; laws: Uint8Array; style: Uint8Array; chips: StyleChips } | null = null;
  private flight: FlightPlanPlayer | null = null;

  // Threshold
  private pairA = -1;
  private pairB = -1;
  private side: -1 | 0 | 1 = -1;
  private lastThreshold = NaN;

  // Hardware
  private chips: StyleChips;
  private _dimension = START_SLOT;
  /** Pinned groups (laws, macros, chips): loads and the Dice leave them alone. */
  readonly pins: Pins = noPins();
  /** Set when a load asked for an anchor Pulsar at the centre; the World clears it when it acts. */
  anchorRequested = false;

  private readonly po: PitchOpts = { leash: 0.33, tideStep: 0, noMelody: false, noChords: false };

  constructor(o: GovernorOptions) {
    this.world = o.world;
    this.wm = o.wm;
    this.mem = o.wm.mem;
    this.req = o.requests;
    this.fx = o.flash;
    this.seed = (o.seed ?? 23) >>> 0;
    this.rng = new Rng(this.seed);
    this.onRequestAnchor = o.onRequestAnchor;
    this.avail = o.chipAvailable ?? chipAvailable;
    this.chips = resolveChips(DIMENSIONS[START_SLOT - 1].chips, this.avail);
  }

  // ─────────────────────────── Public API ───────────────────────────

  get dimension(): number {
    return this._dimension;
  }
  /** The anchor Pulsar id (or −1). The World mirrors it into Flag.Anchor. */
  get anchor(): number {
    return this.anchorId;
  }
  /** Semitone offset of the current Tide root (for the snapshot). */
  get tideRoot(): number {
    return chordRoot(chordAt(this.mem, this.tideStep, this.tabooOn(Taboo.noChords)));
  }
  /** Key (pitch class) and scale index from WM, for the snapshot. */
  get key(): number {
    return decKey(this.mem[G.key]);
  }
  get scale(): number {
    return decScale(this.mem[G.scale]);
  }
  get soundChips(): StyleChips {
    return this.chips;
  }

  start(time: number, opts: { firstVisit: boolean; heartbeatId?: number }): void {
    const tr = this.world.transport;
    this.started = true;
    this.firstVisit = opts.firstVisit;
    this.heartbeatId = opts.heartbeatId ?? -1;
    this.syncTransport();
    tr.beatsPerBar = decBeatsPerBar(this.mem[G.beatsPerBar]);
    const bpm = decBpm(this.mem[G.bpm]);
    tr.start(time, bpm);
    this.bar = 0;
    this.nextBarTime = tr.nextDownbeat(time);
    this.tideStep = 0;
    this.barsSinceTide = 0;
    this.rollTaboos();
    this.sentBpm = bpm;
    this.req.system(time, Op.setTempoInfo, -1, bpm, tr.beatsPerBar);
    const chord = chordAt(this.mem, 0, false);
    this.req.system(time, Op.wake, -1, keyRootHz(this.mem, TUNING.wakeOctave), chord & CHORD_MINOR ? 1 : 0, TUNING.wakeLevel);
    this.heartbeatUntil = opts.firstVisit ? tr.sampleAtBeat(tr.beatAt(this.nextBarTime) + TUNING.heartbeatBars * tr.beatsPerBar) : -Infinity;
    this.world.forEach((m) => this.ensureVoice(m, time));
    this.updateAnchor(time);
    this.updateKeeper(time);
    this.updateEpoch(time);
  }

  onEvent(e: WorldEvent): void {
    if (!this.started) return;
    this.advance(e.time);
    switch (e.type) {
      case Evt.objectBorn:
        return this.onBorn(e);
      case Evt.objectDied:
        return this.onDied(e);
      case Evt.strike:
        return this.onStrike(e);
      case Evt.pulsarFire:
        return this.onPulsarFire(e);
      case Evt.collision:
        return this.onCollision(e);
      case Evt.edgeHit:
        return this.onEdge(e);
      case Evt.swallow:
        return this.onSwallow(e);
      case Evt.fuse:
        return this.onFuse(e);
      case Evt.split:
        return this.onSplit(e);
      case Evt.bang:
        return this.onBang(e);
      default:
        return;
    }
  }

  tick(time: number): void {
    if (!this.started) return;
    this.advance(time);
    this.syncTransport();
    this.updateThresholdNumbers();
    if (this.anchorId >= 0) {
      const m = this.world.get(this.anchorId);
      if (!m || !this.eligibleAnchor(m)) this.updateAnchor(time);
    }
    this.updateKeeper(time);
    this.updateSustains(time);
  }

  handleIntent(code: number, rec: Float64Array, off: number, time: number): boolean {
    const p = (n: number) => rec[off + IF.p0 + n];
    const tr = this.world.transport;
    switch (code) {
      case Intent.setSetting: {
        const id = Math.round(p(0));
        if (id === SettingId.volume) this.req.system(-1, Op.setVolume, -1, clamp01(p(1)));
        else if (id === SettingId.speakerVoicing) this.req.system(-1, Op.setSpeakerVoicing, -1, p(1) > 0 ? 1 : 0);
        return false; // others (reduced motion) are the World's
      }
      case Intent.setLevel:
      case Intent.setMute: {
        const target = Math.round(p(0));
        const v = p(1);
        if (target >= 0 && target < ROLE_COUNT) {
          if (code === Intent.setLevel) this.roleLevel[target] = clamp01(v);
          else this.roleMute[target] = v ? 1 : 0;
          this.applyLevels(tr.nextGrid(time));
        } else if (target >= Source.VisitorBase && target < Source.VisitorBase + 24) {
          const g = target - Source.VisitorBase;
          if (code === Intent.setLevel) this.ghostLevel[g] = clamp01(v);
          else this.ghostMute[g] = v ? 1 : 0;
        } else if (code === Intent.setMute && target >= 200 && target < 208) {
          this.kindMute[target - 200] = v ? 1 : 0;
        }
        return true;
      }
      case Intent.loadDimension:
        this.pendingLoad = Math.round(p(0));
        return true;
      case Intent.setThresholdPair:
        this.setThresholdPair(Math.round(p(0)), Math.round(p(1)));
        return true;
      case Intent.roll:
        if (Math.round(p(0)) === DiceScope.Undo) this.undoRoll(time);
        else
          this.pendingRoll = rollDice(Math.round(p(0)), this.rng.fn(), {
            music: readMusic(this.mem),
            kit: decKit(this.mem[STYLE_A + SR.kit]),
            chips: this.chips,
            avail: this.avail,
          });
        return true;
      case Intent.installChip: {
        const socket = Math.round(p(0));
        const id = Math.round(p(1));
        this.pins.chips = true;
        if (socket === 2) this.installChips({ ...this.chips, video: id }, time);
        else if (socket === 1) this.installChips({ ...this.chips, soundB: id, splitA: this.chips.soundB < 0 ? 16 : this.chips.splitA }, time);
        else this.installChips({ ...this.chips, soundA: id }, time);
        return true;
      }
      case Intent.setTempo:
        this.legit(G.bpm, Math.max(0, Math.min(255, Math.round(p(0)) - 30)));
        return true;
      case Intent.setSwing:
        this.legit(G.swing, Math.max(0, Math.min(20, Math.round(p(0)) - 50)));
        return true;
      case Intent.setKey:
        this.legit(G.key, ((Math.round(p(0)) % 12) + 12) % 12);
        if (rec.length > off + IF.p0 + 1 && Number.isFinite(p(1)) && p(1) >= 0) this.legit(G.scale, Math.round(p(1)) % 9);
        return true;
      case Intent.reseat:
        this.pendingReseat = true;
        return true;
      case Intent.captureBars: // stub: Ghost capture lands in Session 3
      case Intent.undoOracle: // stub: the Oracle lands with Visitors
        return true;
      default:
        return false;
    }
  }

  patternStep(step: number): 0 | 1 | 2 | 3 {
    return readStep(this.mem, G.pattern, step);
  }

  captureBand(): number {
    return leashCurve(this.mem, LP.band, this.leash());
  }
  ringAlpha(): number {
    return leashCurve(this.mem, LP.ring, this.leash());
  }
  parkingEnabled(): boolean {
    return this.leash() < TUNING.parkOffAt;
  }
  beatSteeringEnabled(): boolean {
    return this.leash() <= LeashPoint.Groove + EPS;
  }
  orbitTuningEnabled(): boolean {
    return this.leash() <= LeashPoint.Drift + EPS;
  }

  /** Whether a Taboo is in force right now (Leash, Threshold and the per-bar Drift roll applied). */
  tabooOn(bit: number): boolean {
    return ((this.effectiveTaboos() >> bit) & 1) === 1;
  }

  /** Start a Flight Plan on the next bar line (null stops it). */
  setFlightPlan(plan: FlightPlan | null): void {
    this.flight = plan ? new FlightPlanPlayer(plan) : null;
  }

  /** Undo the last Dice roll (once). */
  undoRoll(time: number): boolean {
    const u = this.undo;
    if (!u) return false;
    this.undo = null;
    for (let i = 0; i < u.gov.length; i++) this.legit(GOV_BASE + i, u.gov[i]);
    for (let i = 0; i < u.laws.length; i++) {
      const a = LAWS_BASE + i;
      if (a !== L.leash && a !== L.threshold) this.legit(a, u.laws[i]);
    }
    for (let i = 0; i < u.style.length; i++) this.legit(STYLE_A + i, u.style[i]);
    this.installChips(u.chips, time);
    return true;
  }

  // ─────────────────────────── Clock, bars, Tides, Epochs ───────────────────────────

  /** The Leash from WM, snapped to a named point when within half a byte step of it (0.33 isn't exact in a byte). */
  private leash(): number {
    const l = decUnit(this.mem[L.leash]);
    if (Math.abs(l - LeashPoint.Groove) <= EPS) return LeashPoint.Groove;
    if (Math.abs(l - LeashPoint.Drift) <= EPS) return LeashPoint.Drift;
    return l;
  }

  private advance(time: number): void {
    if (!this.started) return;
    let guard = 0;
    while (time >= this.nextBarTime && guard++ < 64) {
      const bt = this.nextBarTime;
      this.onBar(bt);
      this.nextBarTime = this.world.transport.nextDownbeat(bt);
    }
  }

  private onBar(t: number): void {
    this.bar++;
    if (this.pendingReseat) {
      this.pendingReseat = false;
      this.wm.reseat();
      this.req.system(t, Op.reset, -1);
      this.fx.event(Evt.boot, t, 0, 0, 0, -1, this.chips.soundA, 0);
      this.reclaimAll(t);
    }
    if (this.flight) {
      const slot = this.flight.onBar();
      if (slot > 0) this.pendingLoad = slot;
      if (this.flight.done) this.flight = null;
    }
    if (this.pendingLoad > 0) {
      const s = this.pendingLoad;
      this.pendingLoad = -1;
      this.applyLoad(s, t);
    }
    if (this.pendingRoll) {
      const r = this.pendingRoll;
      this.pendingRoll = null;
      this.applyRoll(r, t);
    }
    if (this.pairA > 0 && this.pairB > 0) {
      const side = thresholdSide(decUnit(this.mem[L.threshold]));
      if (side !== this.side) {
        this.side = side;
        this.applyThreshold(true);
      }
    }
    this.syncTempo(t);
    // Tides: root moves every tideBars bars, on a downbeat.
    const tide = decTideBars(this.mem[G.tideBars]);
    if (tide === 0) this.tideStep = 0;
    else if (++this.barsSinceTide >= tide) {
      this.barsSinceTide = 0;
      this.tideStep = (this.tideStep + 1) % decProgLen(this.mem[G.progLen]);
    }
    this.rollTaboos();
    this.updateEpoch(t);
    this.updateKeeper(t);
  }

  private syncTransport(): void {
    const tr = this.world.transport;
    tr.gridPerBeat = decGrid(this.mem[G.grid]);
    let s = decSwing(this.mem[G.swing]);
    if (this.tabooOn(Taboo.requireSwing)) s = Math.max(56, s);
    if (this.tabooOn(Taboo.forbidSwing)) s = 50;
    tr.swing = s;
  }

  /** Tempo and meter change only on bar lines. */
  private syncTempo(t: number): void {
    const tr = this.world.transport;
    const bpm = decBpm(this.mem[G.bpm]);
    const bpb = decBeatsPerBar(this.mem[G.beatsPerBar]);
    if (bpb !== tr.beatsPerBar) {
      // Keep this bar line a bar line under the new meter.
      tr.anchor(t, this.bar * bpb);
      tr.beatsPerBar = bpb;
      this.sentBpm = -1;
    }
    if (bpm !== tr.bpm) tr.setTempoNow(bpm, t);
    if (bpm !== this.sentBpm) {
      this.sentBpm = bpm;
      this.req.system(t, Op.setTempoInfo, -1, bpm, bpb);
    }
  }

  private rollTaboos(): void {
    const p = leashCurve(this.mem, LP.tabooP, this.leash());
    let m = 0;
    for (let b = 0; b < 15; b++) if (this.rng.next() < p) m |= 1 << b;
    this.rolledTaboos = m;
  }

  private effectiveTaboos(): number {
    const base = decTaboos(this.mem[G.taboos], this.mem[G.taboos + 1]);
    if (base === 0) return 0;
    const p = leashCurve(this.mem, LP.tabooP, this.leash());
    if (p >= 1 - EPS) return base;
    if (p <= EPS) return 0;
    return base & this.rolledTaboos;
  }

  private ghostsPresent = false;
  private readonly ghostScan = (m: Matter): void => {
    if (m.owner >= Source.GhostBase && m.owner < Source.VisitorBase) this.ghostsPresent = true;
  };

  private activeStyleBase(): number {
    return this.pairA > 0 && this.pairB > 0 && this.side === 1 ? STYLE_B : STYLE_A;
  }

  private updateEpoch(t: number): void {
    this.epochLevel.fill(1);
    this.epochMute.fill(0);
    this.epochDensity = 1;
    let type = decEpoch(this.mem[this.activeStyleBase() + SR.epoch]);
    if (this.tabooOn(Taboo.noInterruptions) && (type === Epoch.Layered || type === Epoch.Drop)) type = Epoch.Slow;
    this.ghostsPresent = false;
    if (this.leash() < TUNING.epochLockedBelow) this.world.forEach(this.ghostScan);
    const off = (this.leash() < TUNING.epochLockedBelow && !this.ghostsPresent) || this.bar < TUNING.epochFirstArc * TUNING.epochArcBars;
    if (!off && type !== Epoch.None) {
      const arcLen = TUNING.epochArcBars;
      const k = this.bar % arcLen;
      const arc = Math.floor(this.bar / arcLen);
      if (type === Epoch.Slow) this.epochDensity = 1 + TUNING.slowDensityDepth * Math.sin((2 * Math.PI * k) / arcLen);
      else if (type === Epoch.Layered) {
        this.shuffleOrder(arc);
        for (let i = 0; i < 3; i++) {
          if (k < 2 * (i + 1)) this.epochRemove(this.order[i]);
          if (k >= 16 + 2 * i) this.epochRemove(this.order[3 + i]);
        }
      } else if (type === Epoch.Drop && (k === 19 || k === 20)) {
        this.epochRemove(DROP_ROLES[Math.floor(hash01(this.seed, arc) * DROP_ROLES.length) % DROP_ROLES.length]);
      }
    }
    this.applyLevels(t);
  }

  private shuffleOrder(arc: number): void {
    const o = this.order;
    for (let i = 0; i < o.length; i++) o[i] = LAYER_ROLES[i];
    for (let i = o.length - 1; i > 0; i--) {
      const j = Math.floor(hash01(this.seed + i, arc) * (i + 1)) % (i + 1);
      const tmp = o[i];
      o[i] = o[j];
      o[j] = tmp;
    }
  }

  private epochRemove(r: Role): void {
    if (r === Role.Kick && this.tabooOn(Taboo.keepKick)) return;
    this.epochLevel[r] = this.tabooOn(Taboo.noDrop) ? TUNING.epochNoDropLevel : TUNING.epochOutLevel;
  }

  /** Send role-bus levels that changed (at `t`, a grid point or downbeat). */
  private applyLevels(t: number): void {
    for (let r = 0; r < ROLE_COUNT; r++) {
      const lvl = this.roleLevel[r] * this.epochLevel[r];
      const mute = this.roleMute[r] | this.epochMute[r];
      if (Math.abs(lvl - this.sentLevel[r]) > 1e-6 || mute !== this.sentMute[r]) {
        this.sentLevel[r] = lvl;
        this.sentMute[r] = mute;
        this.req.setLevel(t, r, lvl, mute === 1);
      }
    }
  }

  // ─────────────────────────── Dimensions, Dice, Threshold, chips ───────────────────────────

  private hasPulsar = false;
  private readonly pulsarScan = (m: Matter): void => {
    if (m.kind === Kind.Pulsar) this.hasPulsar = true;
  };

  private applyLoad(slot: number, t: number): void {
    this.hasPulsar = false;
    this.world.forEach(this.pulsarScan);
    const plan = planDimensionLoad(slot, this.pins, this.hasPulsar, this.avail);
    applyLoadPlan(plan, this.legit);
    encodeStyle(plan.style, STYLE_B, this.legit);
    this.pairA = this.pairB = -1;
    this.side = -1;
    this._dimension = plan.slot;
    this.tideStep = 0;
    this.barsSinceTide = 0;
    if (plan.chips) this.installChips(plan.chips, t);
    if (plan.requestAnchor) {
      this.anchorRequested = true;
      this.onRequestAnchor?.(t, 0, 0);
    }
    this.fx.event(Evt.dimensionLoaded, t, 0, 0, 0, -1, plan.slot, 0);
  }

  private applyRoll(r: DiceRoll, t: number): void {
    const m = this.mem;
    this.undo = {
      gov: m.slice(GOV_BASE, GOV_END),
      laws: m.slice(LAWS_BASE, L.strangeness + 1),
      style: m.slice(STYLE_A, STYLE_A + STYLE_RECORD_BYTES),
      chips: { ...this.chips },
    };
    if (r.baseStyleId !== undefined) encodeStyle(STYLES[r.baseStyleId], STYLE_A, this.legit);
    if (r.music) encodeMusic(r.music, this.legit);
    if (r.laws && !this.pins.laws) encodeLaws(r.laws, this.legit);
    if (r.macros && !this.pins.macros) encodeMacros({ ...r.macros, leash: undefined }, this.legit);
    if (r.kit !== undefined) this.legit(STYLE_A + SR.kit, r.kit % 3);
    if (r.chips && !this.pins.chips) this.installChips(r.chips, t);
  }

  private setThresholdPair(a: number, b: number): void {
    if (!(a >= 1 && a <= 23 && b >= 1 && b <= 23)) {
      this.pairA = this.pairB = -1;
      return;
    }
    this.pairA = a;
    this.pairB = b;
    encodeStyle({ ...STYLES[dimensionBySlot(a).styleId], kit: dimensionBySlot(a).kit }, STYLE_A, this.legit);
    encodeStyle({ ...STYLES[dimensionBySlot(b).styleId], kit: dimensionBySlot(b).kit }, STYLE_B, this.legit);
    this.side = -1; // choices apply on the next bar
    this.lastThreshold = NaN;
  }

  /** Numbers follow Threshold continuously (tempo still waits for the bar line). */
  private updateThresholdNumbers(): void {
    if (!(this.pairA > 0 && this.pairB > 0)) return;
    const t = decUnit(this.mem[L.threshold]);
    if (Math.abs(t - this.lastThreshold) < EPS) return;
    this.lastThreshold = t;
    this.applyThreshold(false);
  }

  private applyThreshold(choices: boolean): void {
    const t = decUnit(this.mem[L.threshold]);
    const a = decodeStyle(this.mem, STYLE_A);
    const b = decodeStyle(this.mem, STYLE_B);
    const side: 0 | 1 = this.side === 1 ? 1 : 0;
    const mus = blendMusic(a, b, t, side);
    if (choices) encodeMusic(mus, this.legit);
    else encodeMusic({ bpm: mus.bpm, swing: mus.swing, density: mus.density, taboos: mus.taboos }, this.legit);
    if (!this.pins.laws) {
      const laws = blendLaws(a, b, t, side);
      if (!choices) {
        delete laws.gravity;
        delete laws.edges;
        delete laws.timeMul;
      }
      encodeLaws(laws, this.legit);
    }
  }

  private installChips(c: StyleChips, t: number): void {
    const r = resolveChips(c, this.avail);
    const cur = this.chips;
    const soundChanged = r.soundA !== cur.soundA || r.soundB !== cur.soundB || (r.soundB >= 0 && r.splitA !== cur.splitA);
    if (soundChanged) {
      this.req.system(t, Op.installChip, -1, 0, r.soundA, r.soundB < 0 ? 23 : r.splitA);
      if (r.soundB >= 0) this.req.system(t, Op.installChip, -1, 1, r.soundB, r.splitA);
      else if (cur.soundB >= 0) this.req.system(t, Op.installChip, -1, 1, -1, 23);
    }
    if (r.video !== cur.video) this.fx.event(Evt.boot, t, 0, 0, 0, -1, r.video, 2);
    this.chips = r;
    if (soundChanged) this.reclaimAll(t);
  }

  /** After a chip reset or swap every voice is gone: claim them all again. */
  private reclaimAll(t: number): void {
    for (let i = 0; i < this.list.length; i++) {
      const v = this.list[i];
      this.req.claim(t, v.id, v.tier, v.visitor ? TUNING.visitorPriority : TUNING.defaultPriority, v.role, false, v.visitor);
      v.level = -1;
    }
    this.keeperId = -1;
    this.keeperStrength = 0;
    this.updateKeeper(t);
  }

  // ─────────────────────────── Voices and claims ───────────────────────────

  private addVoice(id: number, role: Role, tier: Tier, kind: number, visitor: boolean, sustained: boolean, t: number): Voice {
    const v = this.pool.pop() ?? new Voice();
    v.id = id;
    v.role = role;
    v.tier = tier;
    v.kind = kind;
    v.visitor = visitor;
    v.sustained = sustained;
    v.releaseAt = Infinity;
    v.level = -1;
    v.harsh = -1;
    v.pan = 9;
    v.glide = -1;
    v.pitch = 0;
    v.units = visitor ? tierUnits(this.chips.soundA, tier) : 0;
    v.index = this.list.length;
    this.list.push(v);
    this.voices.set(id, v);
    if (visitor) this.visitorUnits += v.units;
    this.req.claim(t, id, tier, visitor ? TUNING.visitorPriority : TUNING.defaultPriority, role, false, visitor);
    return v;
  }

  private dropVoice(v: Voice, t: number, send = true): void {
    if (send) this.req.release(t, v.id);
    if (v.visitor) this.visitorUnits = Math.max(0, this.visitorUnits - v.units);
    const last = this.list.pop()!;
    if (last !== v) {
      this.list[v.index] = last;
      last.index = v.index;
    }
    this.voices.delete(v.id);
    if (this.currentLead === v.id) this.currentLead = -1;
    v.id = -1;
    this.pool.push(v);
  }

  /** Visitor tier, thinned to fit the 7-unit cap. */
  private visitorTier(tier: Tier): Tier {
    if (this.visitorUnits + tierUnits(this.chips.soundA, tier) <= VISITOR_UNIT_CAP) return tier;
    return Tier.Thin;
  }

  /** Visitor-planted matter shares its Visitor's one claim. */
  private voiceIdFor(m: Matter): number {
    if (m.kind === Kind.Spark) return SPARK_GROUP_ID;
    if ((m.flags & Flag.Temporary) !== 0 && m.owner >= Source.VisitorBase) {
      const vid = this.visitorVoice.get(m.owner);
      if (vid !== undefined && this.voices.has(vid)) return vid;
    }
    return m.id;
  }

  private ensureVoice(m: Matter, t: number): Voice | undefined {
    const existing = this.voices.get(m.id);
    if (existing) return existing;
    if (m.kind === Kind.Spark) {
      if ((m.flags & Flag.Audible) === 0) return undefined;
      this.sparkIds.add(m.id);
      return this.voices.get(SPARK_GROUP_ID) ?? this.addVoice(SPARK_GROUP_ID, Role.Hat, Tier.Medium, Kind.Spark, false, false, t);
    }
    if (m.kind === Kind.Pulsar) return undefined;
    const isVisitor = m.owner >= Source.VisitorBase;
    if (isVisitor && m.kind === Kind.Visitor) this.visitorVoice.set(m.owner, m.id);
    if (isVisitor && m.kind !== Kind.Visitor && (m.flags & Flag.Temporary) !== 0) {
      const vid = this.visitorVoice.get(m.owner);
      if (vid !== undefined && this.voices.has(vid)) return this.voices.get(vid);
    }
    const spec = claimFor(m, decUnit(this.mem[L.viscosity]), this.spec);
    if (!spec) return undefined;
    const tier = isVisitor ? this.visitorTier(spec.tier) : spec.tier;
    const sustained = m.kind === Kind.Mass || m.kind === Kind.Stream || m.kind === Kind.String || m.kind === Kind.Void;
    return this.addVoice(m.id, spec.role, tier, m.kind, isVisitor, sustained, t);
  }

  private onBorn(e: WorldEvent): void {
    const m = this.world.get(e.id);
    if (!m) return;
    if (m.kind === Kind.Pulsar) {
      this.updateAnchor(e.time);
      this.updateKeeper(e.time);
      return;
    }
    const had = this.voices.has(this.voiceIdFor(m));
    const v = this.ensureVoice(m, e.time);
    if (!v) return;
    if (m.kind === Kind.Spark) {
      // Spark birth → hat on the shared group.
      this.play(e.time, SPARK_GROUP_ID, Role.Hat, m.x, m.y, clamp01(e.strength || 0.5), 0, -1, m, m.owner, m.kind, m.id);
    } else if (isTapPulse(m) && !had) {
      const direct = m.owner === Source.Player;
      const st = this.play(e.time, v.id, v.role, m.x, m.y, clamp01(m.strength || 1), direct ? DIRECT | EXEMPT : 0, -1, m, m.owner, m.kind, m.id);
      const tr = this.world.transport;
      v.releaseAt = st + (v.role === Role.Pad ? tr.samplesPerBar : TUNING.tapBellHoldS * tr.sampleRate * this.decayMul());
    }
  }

  private onDied(e: WorldEvent): void {
    const m = this.world.get(e.id);
    const kind = m ? m.kind : e.kind;
    if (kind === Kind.Spark) {
      if (this.sparkIds.delete(e.id) && this.sparkIds.size === 0) {
        const g = this.voices.get(SPARK_GROUP_ID);
        if (g) this.dropVoice(g, e.time);
      }
      return;
    }
    if (kind === Kind.Visitor) for (const [owner, id] of this.visitorVoice) if (id === e.id) this.visitorVoice.delete(owner);
    const v = this.voices.get(e.id);
    if (v) this.dropVoice(v, e.time);
    if (e.id === this.keeperId) {
      this.req.release(e.time, e.id);
      this.keeperId = -1;
      this.keeperStrength = 0;
    }
    if (kind === Kind.Pulsar || e.id === this.anchorId) {
      if (e.id === this.anchorId) this.anchorId = -1;
      this.updateAnchor(e.time, e.id);
      this.updateKeeper(e.time);
    }
  }

  // ─────────────────────────── Anchor and Keeper ───────────────────────────

  private eligibleAnchor(m: Matter): boolean {
    return m.kind === Kind.Pulsar && m.owner < Source.VisitorBase && (m.flags & (Flag.Temporary | Flag.Muted | Flag.Dying)) === 0;
  }

  private scanBest = -1;
  private scanBestT = Infinity;
  private scanExclude = -1;
  private readonly anchorScan = (m: Matter): void => {
    if (m.id === this.scanExclude || !this.eligibleAnchor(m)) return;
    if (m.birthTime < this.scanBestT || (m.birthTime === this.scanBestT && m.id < this.scanBest)) {
      this.scanBest = m.id;
      this.scanBestT = m.birthTime;
    }
  };

  /** First player-made Pulsar; then the oldest remaining one. Visitors' temporary Pulsars never. */
  private updateAnchor(t: number, exclude = -1): void {
    let next = -1;
    const w = this.world.anchorId();
    const wm = w >= 0 && w !== exclude ? this.world.get(w) : undefined;
    if (wm && this.eligibleAnchor(wm)) next = w;
    else {
      const cur = this.anchorId >= 0 && this.anchorId !== exclude ? this.world.get(this.anchorId) : undefined;
      if (cur && this.eligibleAnchor(cur)) next = this.anchorId;
      else {
        this.scanBest = -1;
        this.scanBestT = Infinity;
        this.scanExclude = exclude;
        this.world.forEach(this.anchorScan);
        next = this.scanBest;
      }
    }
    if (next !== this.anchorId) {
      this.anchorId = next;
      if (next >= 0 && this.firstAnchorId < 0) this.firstAnchorId = next;
      // A former anchor becomes an ordinary Pulsar: its Keeper goes.
      if (this.keeperId >= 0 && this.keeperId !== next) {
        this.req.release(t, this.keeperId);
        this.keeperId = -1;
        this.keeperStrength = 0;
      }
      const v = next >= 0 ? this.voices.get(next) : undefined;
      if (v) this.dropVoice(v, t, false);
    }
  }

  /**
   * Keeper: full to Groove, half at Drift (claim priority 0.5 = may be pre-empted at Pressure 4), released at
   * Feral; an empty pattern reserves nothing. Without a Keeper the anchor keeps an ordinary Medium kick voice.
   */
  private updateKeeper(t: number): void {
    const a = this.anchorId;
    if (a < 0) {
      this.keeperId = -1;
      this.keeperStrength = 0;
      return;
    }
    const L = this.leash();
    let want = 0;
    if (patternHasSteps(this.mem, G.pattern) && L < 1 - EPS) want = leashCurve(this.mem, LP.keeper, L) >= TUNING.keeperFullAt ? 1 : 0.5;
    if (a === this.keeperId && want === this.keeperStrength) return;
    if (want > 0) this.req.claim(t, a, Tier.Keeper, want, Role.Kick, true, false);
    else this.req.claim(t, a, Tier.Medium, TUNING.defaultPriority, Role.Kick, false, false);
    this.keeperId = a;
    this.keeperStrength = want;
  }

  // ─────────────────────────── Events → sound ───────────────────────────

  private onPulsarFire(e: WorldEvent): void {
    const m = this.world.get(e.id);
    if (!m) return;
    if (e.id === this.anchorId) return this.fireAnchor(e, m);
    // Other Pulsars: Thin bell ping, tuned by height, while sounding.
    const vid = this.voiceIdFor(m);
    let v = this.voices.get(vid);
    if (!v) v = this.addVoice(vid, Role.Bell, m.owner >= Source.VisitorBase ? this.visitorTier(Tier.Thin) : Tier.Thin, Kind.Pulsar, m.owner >= Source.VisitorBase, false, e.time);
    const st = this.play(e.time, vid, Role.Bell, m.x, m.y, 0.6, 0, -1, m, m.owner, m.kind, m.id);
    if (vid === m.id) v.releaseAt = Math.max(v.releaseAt === Infinity ? 0 : v.releaseAt, st + TUNING.pingHoldBeats * this.world.transport.samplesPerBeat);
  }

  private stepAt(t: number): number {
    const tr = this.world.transport;
    const b = tr.beatAt(t);
    const inBar = b - Math.floor(b / tr.beatsPerBar) * tr.beatsPerBar;
    return Math.floor(inBar * 4 + 1e-6) & 15;
  }

  private fireAnchor(e: WorldEvent, m: Matter): void {
    let kind: number;
    if (m.rate === PulsarRate.Pattern) kind = this.patternStep(e.b);
    else if (m.rate === PulsarRate.Quarter && this.tabooOn(Taboo.noFourOnFloor)) kind = this.patternStep(this.stepAt(e.time));
    else kind = e.a || 1;
    if (kind === 0) return;
    const t = e.time;
    let s = TUNING.anchorStrength;
    if (t < this.heartbeatUntil && (m.id === this.heartbeatId || (this.heartbeatId < 0 && m.id === this.firstAnchorId))) s *= TUNING.heartbeatGain;
    s *= this.ownerGain(m.owner);
    const pan = panFromX(m.x, this.world.w, this.world.h);
    const soft = this.tabooOn(Taboo.noSuddenEvents) ? TUNING.softAttack : 0;
    if (kind & 1) {
      this.req.strike(t, m.id, Role.Kick, recipeHz(this.mem, Role.Kick, m.y), s, pan, false, 1, soft);
      this.fx.flash(t, m.id, Role.Kick, s, m.x, m.y);
      if (!(this.roleMute[Role.Kick] | this.epochMute[Role.Kick]) && s > 0) {
        // The World queues it and emits Evt.kickShove to the renderer at the same sample time.
        this.world.scheduleShove(t, m.x, m.y, TUNING.shove);
      }
    }
    if (kind & 2) {
      this.req.strike(t, m.id, Role.Snare, recipeHz(this.mem, Role.Snare, m.y), s, pan, false, 1, soft);
      this.fx.flash(t, m.id, Role.Snare, s, m.x, m.y);
    }
  }

  private roleForStruck(m: Matter): Role {
    switch (m.kind) {
      case Kind.String:
        return Role.Pluck;
      case Kind.Spark:
        return Role.Hat;
      case Kind.Stream:
        return Role.Lead;
      case Kind.Mass:
        return Role.Bass;
      default: {
        const v = this.voices.get(this.voiceIdFor(m));
        return v ? v.role : Role.Bell;
      }
    }
  }

  private onStrike(e: WorldEvent): void {
    const m = this.world.get(e.id);
    if (!m || m.kind === Kind.Pulsar || m.kind === Kind.Void) return;
    if (!this.ensureVoice(m, e.time) && m.kind !== Kind.Spark) return;
    const vid = this.voiceIdFor(m);
    if (!this.voices.has(vid)) return;
    const direct = e.other < 0;
    const flags = (direct ? DIRECT | EXEMPT : 0) | (e.a ? ECHO : 0);
    this.play(e.time, vid, this.roleForStruck(m), m.x, m.y, clamp01(e.strength), flags, -1, m, m.owner, m.kind, m.id);
  }

  private onCollision(e: WorldEvent): void {
    const a = this.world.get(e.id);
    const b = e.other >= 0 ? this.world.get(e.other) : undefined;
    if (!a) return;
    const imp = clamp01(e.strength);
    const spark = a.kind === Kind.Spark ? a : b && b.kind === Kind.Spark ? b : undefined;
    if (spark) {
      if ((spark.flags & Flag.Audible) === 0 || !this.voices.has(SPARK_GROUP_ID)) return;
      this.play(e.time, SPARK_GROUP_ID, Role.Hat, e.x, e.y, imp, 0, -1, spark, spark.owner, Kind.Spark, spark.id);
      return;
    }
    const big = b && b.kind === Kind.Mass && (a.kind !== Kind.Mass || b.radius > a.radius) ? b : a;
    if (big.kind !== Kind.Mass) return;
    const role = collisionRole(imp);
    const s = imp * TUNING.collisionStrength;
    let st = e.time;
    if (role === Role.Clang) {
      for (const m of [a, b]) {
        if (!m || m.kind !== Kind.Mass) continue;
        const vid = this.voiceIdFor(m);
        if (this.voices.has(vid)) st = this.play(e.time, vid, Role.Clang, m.x, m.y, Math.max(0.15, s), 0, -1, m, m.owner, m.kind, m.id);
      }
    } else {
      const vid = this.voiceIdFor(big);
      if (this.voices.has(vid)) st = this.play(e.time, vid, role, e.x, e.y, s, 0, -1, big, big.owner, big.kind, big.id);
    }
    if (b && this.voices.has(this.voiceIdFor(a)) && this.voices.has(this.voiceIdFor(b))) this.req.couple(st, this.voiceIdFor(a), this.voiceIdFor(b), imp, TUNING.coupleS);
  }

  private onEdge(e: WorldEvent): void {
    const m = this.world.get(e.id);
    if (!m) return;
    if (m.kind === Kind.Spark) {
      if ((m.flags & Flag.Audible) !== 0 && this.voices.has(SPARK_GROUP_ID)) this.play(e.time, SPARK_GROUP_ID, Role.Hat, m.x, m.y, clamp01(e.strength), 0, -1, m, m.owner, m.kind, m.id);
      return;
    }
    if (m.kind !== Kind.Mass) return;
    const vid = this.voiceIdFor(m);
    if (this.voices.has(vid)) this.play(e.time, vid, Role.Tom, m.x, m.y, clamp01(e.strength), 0, -1, m, m.owner, m.kind, m.id);
  }

  private onSwallow(e: WorldEvent): void {
    const m = this.world.get(e.id);
    const voidM = e.other >= 0 ? this.world.get(e.other) : undefined;
    const vid = m ? this.voiceIdFor(m) : e.id;
    const v = this.voices.get(vid);
    const role = v ? v.role : Role.Hat;
    if (voidM) this.req.system(e.time, Op.captureVoid, voidM.id, role, voidM.rimPageStart, voidM.rimPageCount);
    if (v && vid === e.id) this.dropVoice(v, e.time);
  }

  private onFuse(e: WorldEvent): void {
    const absorbed = e.other >= 0 ? this.voices.get(e.other) : undefined;
    if (absorbed) this.dropVoice(absorbed, e.time);
    this.retier(e.id, e.time);
  }

  private onSplit(e: WorldEvent): void {
    this.retier(e.id, e.time);
    if (e.other >= 0) {
      const b = this.world.get(e.other);
      if (b) this.ensureVoice(b, e.time);
    }
  }

  private retier(id: number, t: number): void {
    const m = this.world.get(id);
    if (!m) return;
    const v = this.voices.get(id);
    if (!v) {
      this.ensureVoice(m, t);
      return;
    }
    const spec = claimFor(m, decUnit(this.mem[L.viscosity]), this.spec);
    if (spec && spec.tier !== v.tier && !v.visitor) {
      v.tier = spec.tier;
      this.req.claim(t, id, v.tier, TUNING.defaultPriority, v.role, false, false);
    }
  }

  private onBang(e: WorldEvent): void {
    const a = this.anchorId >= 0 ? this.world.get(this.anchorId) : undefined;
    if (!a) return;
    const soft = this.tabooOn(Taboo.noSuddenEvents);
    const s = soft ? 0.5 : 1;
    this.req.strike(e.time, a.id, Role.Kick, recipeHz(this.mem, Role.Kick, a.y), s, 0, false, 1, soft ? 1 : 0);
    this.fx.flash(e.time, a.id, Role.Kick, s, 0, 0);
  }

  // ─────────────────────────── The pipeline ───────────────────────────

  private ownerGain(owner: number): number {
    if (owner >= Source.GhostBase && owner < Source.VisitorBase) {
      const g = Math.min(23, owner);
      return this.ghostMute[g] ? 0 : this.ghostLevel[g];
    }
    return 1;
  }

  private decayMul(): number {
    return Math.pow(2, 2 * (decUnit(this.mem[L.elasticity]) - 0.5));
  }

  /** Stage 4: quantize. Next grid point only; finger-drum exception for direct touches. */
  quantize(t: number, direct: boolean): number {
    const tr = this.world.transport;
    if (direct && t - tr.prevGrid(t) <= TUNING.fingerDrumS * tr.sampleRate) return t;
    const q = this.tabooOn(Taboo.onGridOnly) ? 1 : leashCurve(this.mem, LP.q, this.leash());
    const ng = tr.nextGrid(t);
    return t + q * (ng - t);
  }

  private beatWeight(t: number): number {
    const tr = this.world.transport;
    const sixteenths = tr.beatsPerBar * 4;
    const s = ((Math.round(tr.beatAt(t) * 4) % sixteenths) + sixteenths) % sixteenths;
    if (s === 0) return 1;
    if (s % 4 === 0) return (s / 4) % 2 === 0 ? 0.8 : 0.7;
    return s % 2 === 0 ? 0.45 : 0.25;
  }

  /** Stage 3: density gate. Weak, off-beat events leave headroom for louder ones nearer strong beats. */
  private admit(role: Role, st: number, strength: number): boolean {
    let mul = leashDensityMul(this.mem, this.leash());
    if (!Number.isFinite(mul)) return true;
    mul *= this.epochDensity;
    let limit = decDensity(this.mem[G.density + role]) * mul;
    if (this.tabooOn(Taboo.noBusyMix)) limit *= 0.5;
    const beat = Math.floor(this.world.transport.beatAt(st));
    const slot = role * 2 + (beat & 1);
    if (this.dBeat[slot] !== beat) {
      this.dBeat[slot] = beat;
      this.dCount[slot] = 0;
    }
    const score = 0.5 * clamp01(strength) + 0.5 * this.beatWeight(st);
    const allowed = Math.max(1, Math.round(limit * (0.5 + 0.5 * score)));
    if (this.dCount[slot] >= allowed) return false;
    this.dCount[slot]++;
    return true;
  }

  private pitchFor(role: Role, y: number, m: Matter | undefined): number {
    const o = this.po;
    o.leash = this.leash();
    o.tideStep = this.tideStep;
    o.noChords = this.tabooOn(Taboo.noChords);
    o.noMelody = this.tabooOn(Taboo.noMelody);
    if (m && m.kind === Kind.String && role === Role.Pluck) return snapHz(this.mem, stringHz(Math.hypot(m.x2 - m.x, m.y2 - m.y), m.tension), o);
    if (m && m.kind === Kind.Void) return pitchFromHeight(this.mem, 0, BASE_OCTAVE[Role.Bass], o, false);
    if (!PITCHED[role]) return recipeHz(this.mem, role, y);
    const oct = BASE_OCTAVE[role] + (m && m.kind === Kind.Mass ? massRegister(m.radius) : 0);
    return pitchFromHeight(this.mem, y, oct, o, role === Role.Lead || role === Role.Bell);
  }

  /** Stages 2–8 for one strike. Returns the sound time. */
  private play(t: number, voiceId: number, role: Role, x: number, y: number, strength: number, flags: number, pitchHz: number, m: Matter | undefined, owner: number, kind: number, flashId: number): number {
    const tr = this.world.transport;
    const exempt = (flags & EXEMPT) !== 0;
    // 4. Quantize
    const st = (flags & ON_TIME) !== 0 ? t : this.quantize(t, (flags & DIRECT) !== 0);
    // 3. Density (decided at the sound time's beat)
    let s = strength * this.ownerGain(owner);
    if (this.kindMute[kind & 7]) s = 0;
    if (!exempt && !this.admit(role, st, s)) s *= TUNING.flickerGain;
    // Taboos
    if (!exempt && this.tabooOn(Taboo.maxVoices)) {
      const beat = Math.floor(tr.beatAt(st));
      if (beat !== this.mvBeat) {
        this.mvBeat = beat;
        this.mvCount = 0;
      }
      if (++this.mvCount > decMaxVoices(this.mem[G.maxVoices])) s *= TUNING.flickerGain;
    }
    let decay = this.decayMul();
    if (this.tabooOn(Taboo.noReverbTails)) {
      decay *= TUNING.noReverbDecay;
      if (flags & ECHO) s *= TUNING.flickerGain;
    }
    if ((role === Role.Bell || role === Role.Pad) && this.tabooOn(Taboo.noSustain)) decay = Math.min(decay, tr.samplesPerBeat / tr.sampleRate / TUNING.nominalBellDecayS);
    const soft = this.tabooOn(Taboo.noSuddenEvents) ? TUNING.softAttack : 0;
    // 5. Pitch
    let hz = pitchHz > 0 ? pitchHz : this.pitchFor(role, y, m);
    if (PITCHED[role] && this.tabooOn(Taboo.noChords)) {
      if (Math.abs(st - this.monoTime) < 1) hz = this.monoHz;
      else {
        this.monoTime = st;
        this.monoHz = hz;
      }
    }
    if ((role === Role.Lead || role === Role.Pluck) && this.tabooOn(Taboo.singleLead)) this.currentLead = voiceId;
    // 7. Send, 8. Deferred Flash
    if (s > 0) this.req.strike(st, voiceId, role, hz, s, panFromX(x, this.world.w, this.world.h), (flags & ECHO) !== 0, decay, soft);
    this.fx.flash(st, flashId, role, s > 0 ? s : strength * 0.25, x, y);
    return st;
  }

  private updateSustains(t: number): void {
    const visc = decUnit(this.mem[L.viscosity]);
    const glide = visc * TUNING.glideAtViscosity1;
    const single = this.tabooOn(Taboo.singleLead);
    const mv = this.tabooOn(Taboo.maxVoices) ? decMaxVoices(this.mem[G.maxVoices]) : Infinity;
    let sounding = 0;
    for (let i = 0; i < this.list.length; i++) {
      const v = this.list[i];
      if (t >= v.releaseAt) {
        this.dropVoice(v, v.releaseAt);
        i--;
        continue;
      }
      if (!v.sustained) continue;
      const m = this.world.get(v.id);
      if (!m) continue;
      let level: number;
      switch (m.kind) {
        case Kind.Mass:
          level = TUNING.massSustain * clamp01(m.temperature);
          break;
        case Kind.Stream:
          level = TUNING.leadSustain * clamp01(m.temperature);
          break;
        case Kind.Void:
          level = TUNING.voidHumBase + TUNING.voidHumTemp * clamp01(m.temperature);
          break;
        default:
          level = 0; // Strings sound on plucks; the sustain carries pitch only.
      }
      level *= this.ownerGain(m.owner);
      if (this.kindMute[m.kind & 7]) level = 0;
      if (single && (v.role === Role.Lead || v.role === Role.Pluck) && this.currentLead >= 0 && v.id !== this.currentLead) level = 0;
      if (level > 0.001 && ++sounding > mv) level *= TUNING.flickerGain;
      const hz = this.pitchFor(v.role, m.y, m);
      const speed = Math.hypot(m.vx, m.vy);
      const harsh = clamp01(speed / TUNING.harshSpeed);
      const pan = panFromX(m.x, this.world.w, this.world.h);
      if (
        Math.abs(hz - v.pitch) > TUNING.sustainPitchEps * hz ||
        Math.abs(level - v.level) > TUNING.sustainLevelEps ||
        Math.abs(harsh - v.harsh) > 0.02 ||
        Math.abs(pan - v.pan) > 0.02 ||
        Math.abs(glide - v.glide) > 0.005
      ) {
        v.pitch = hz;
        v.level = level;
        v.harsh = harsh;
        v.pan = pan;
        v.glide = glide;
        this.req.sustain(t, v.id, hz, level, harsh, pan, glide);
      }
    }
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : Number.isFinite(v) ? v : 0;
}
