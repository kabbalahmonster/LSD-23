/**
 * The Governor (05-musical-guardrails.md, 23-music-and-audio-spec.md §The Governor pipeline).
 * Runs in the Sim Worker beside the World. Every World Event goes through:
 *   classify → exempt → density gate → quantize → pitch → Taboos & Keeper → send → Deferred Flash.
 * Everything musical is read from Working Memory through safe decoders at the moment it's used.
 * No Style-specific code: Styles only differ by their bytes.
 */
import { Evt, EnergyAct, IF, Intent, Op } from '../core/protocol';
import { installSoundChipClean, installSoundChipTables } from '../chips/sound';
import type { FlashWriter, Matter, RequestWriter, WorldAccess, WorldEvent } from '../core/sim-contract';
import { Flag, Kind, PulsarRate, Role, ROLE_COUNT, SettingId, Source, Tier, Leash as LeashPoint, VideoChipId } from '../core/types';
import { dbToGain, panFromX } from '../core/units';
import { decUnit } from '../memory/decode';
import { HDR, PALETTE_BASE, PALETTE_BYTES, STYLE_A, STYLE_B } from '../memory/map';
import { L, encodeLaws, encodeMacros, LAWS_BASE, newLaws, readLaws, type LawsView } from '../memory/tables';
import type { WorkingMemory } from '../memory/working-memory';
import { newEnergyTable, readEnergies, type EnergyRecipe } from '../memory/energies';
import { STYLES } from '../data/styles';
import { DIMENSIONS, START_SLOT, chipAvailable, dimensionBySlot, resolveChips, type ChipAvailable } from '../data/dimensions';
import type { StyleChips } from '../data/styles';
import { claimFor, collisionRole, socketForKind, tierUnits, VISITOR_UNIT_CAP, isTapPulse, type ClaimSpec } from './classify';
import { DiceScope, rollDice, type DiceRoll } from './dice';
import { FlightPlanPlayer, FLIGHT_MAX_STEPS, validateFlightPlan, type FlightPlan } from './flight-plan';
import { applyLoadPlan, noPins, planDimensionLoad, type Pins } from './load';
import { BASE_OCTAVE, PITCHED, chordAt, keyRootHz, massRegister, pitchFromHeight, pitchInField, recipeHz, snapHz, stringHz, type PitchOpts } from './pitch';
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
  encBpm,
  decDensity,
  decEpoch,
  decGrid,
  decKit,
  decVideoChip,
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
  type MusicSettings,
  leashCurve,
  leashDensityMul,
  patternHasSteps,
  readMusic,
  readStep,
} from './tables';
import { blendLaws, blendMusic, crossingSeats, thresholdSide } from './threshold';
import { Epoch, Taboo } from './vocab';
import { Rng, hash01 } from './rng';
import { SocketOp, UI_BLIP_ID, UI_BLIP_IDS } from '../audio/ids';
import { chimeForConsole, consoleFor } from '../data/consoles';
import { crossBusFor } from '../data/cross-bus';
import { abducteeGain, drainGain, drainedTier, drainedUnits, visitorGlide, visitorLevel, visitorPitchMul } from './visitors'; // Visitors routing

/**
 * Socket op that selects the installed sound chip's kit (0..2): (id unused) kit.
 * PROPOSED: the Sparrow / sound-host specialist owns the number in src/audio/ids.ts (≥ 36); keep in step.
 */
export const OP_SET_KIT = 36;
/** Op.busTone at or above this: the filter is open (identity). */
const BUS_TONE_OPEN_HZ = 20000;
/** Bits of the pin mask (SH.pinned): sound A, sound B, video. */
export const PIN = { soundA: 1, soundB: 2, video: 4 } as const;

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
  /** Events older than this behind the last tick are dropped (s). */
  staleEventS: 0.05,
  /** Void duck: up to −12 dB at the core, reaching radius × 4 (22 §Voids). */
  voidDuckDb: 12,
  voidDuckReach: 4,
  /** Rim memory: fragments leak for this many bars after a swallow, one per grid point at most every half beat. */
  rimLeakBars: 2,
  rimLeakChance: 0.6,
  rimLeakLevel: 0.5,
  rimRateHz: 4000,
  /** Void hum grows with what it holds (rim fill 0..1). */
  voidHumRim: 0.04,
  /** The Bang: re-strike strength of every held voice, and the full-spectrum hit. */
  bangVoiceStrength: 0.6,
  bangHitStrength: 1,
  /** noSuddenEvents: the Bang becomes a swell at this strength. */
  bangSwellStrength: 0.45,
  /** The Bang's full-spectrum hit: decay multiplier (a boom, not a click), and its claim priority (it never waits for units). */
  bangHitDecay: 3,
  bangHitPriority: 0.95,
  /** The bus's voice-count gain may not fall for this long after the Bang (Op.bangHold). */
  bangHoldS: 0.6,
  /**
   * The Crunch (22, 04 "rising buzz, as operators strip away"): everything but the buzz ducks by
   * crunchDuckDb (the kick by crunchKickDuckDb) over crunchDuckS, so the Bang lands into space and comes
   * back at full level on its own sample. The buzz is a sustained voice on crunchBuzzRole (the chip's
   * own recipe for that role: data, not code) rising crunchBuzzOctPerS octaves a second from the key
   * root (octave crunchBuzzOctave), up to crunchBuzzMaxOct, louder and harsher as it climbs.
   */
  crunchDuckDb: -12,
  crunchKickDuckDb: -6,
  crunchDuckS: 1.5,
  crunchBuzzRole: 6, // Role.Lead
  crunchBuzzOctave: 2,
  crunchBuzzOctPerS: 0.75,
  crunchBuzzMaxOct: 3,
  crunchBuzzLevel0: 0.15,
  crunchBuzzLevel1: 0.55,
  crunchBuzzRiseS: 2.5,
  /** UI blip: about −24 dB. */
  uiBlipGain: dbToGain(-24),
  uiBlipOctave: 5,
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
  /** Threshold migration: at most one pip crosses per this long, however far Threshold has jumped (23 pips ≈ 0.9 s). */
  crossingPipS: 0.04,
  /** Sustain resend thresholds. */
  sustainPitchEps: 0.001,
  sustainLevelEps: 0.002,
  defaultPriority: 0.5,
  visitorPriority: 0.25,
  /** Collision strike strength scale. */
  collisionStrength: 1,
  /** Annihilation: strength of the noise crack laid over the full-impulse collision hit. */
  annihilateCrack: 1,
  /** Slow Epoch filter drift (Op.busTone): the master low-pass's cutoff at mid-arc, from open (see BUS_TONE_OPEN_HZ). */
  slowToneLowHz: 2500,
  /** Flight Plan: numbers glide from the old Dimension to the new one over this many bars after the load. */
  flightCrossfadeBars: 1,
  /** Fire + Lightning meeting (27): both Streams play this much louder for a beat. */
  energyBoost: 1.5,
} as const;

/** Voice id of the shared Spark hat group. */
export const SPARK_GROUP_ID = 0x7ffffff0;
/** Voice id of the Bang's full-spectrum hit (one-shot, released by the chip). */
export const BANG_HIT_ID = 0x7ffffff1;
/** The Bang's full-spectrum layers: [voice offset k, role, pan], on voice ids BANG_LAYER_ID − k (one-shots, released after a bar). */
export const BANG_LAYER_ID = 0x7fffffe8;
const BANG_LAYERS: ReadonlyArray<readonly [number, Role, number]> = [
  [0, Role.Clang, 0],
  [1, Role.Snare, -0.35],
  [2, Role.Hat, 0.35],
];
/** Voice id of the Crunch buzz (sustained while crunching, released at the Bang or a Panic). */
export const CRUNCH_BUZZ_ID = 0x7ffffff3;
/** UI blips use chip-internal ids at and below this (no player units; see src/audio/ids.ts). */
export { UI_BLIP_ID } from '../audio/ids';
/** Sound events this much older than the last tick are stale and dropped, never played late. */
const STALE_SENSITIVE = (type: number): boolean => type === Evt.strike || type === Evt.collision || type === Evt.edgeHit || type === Evt.pulsarFire;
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
  /** Sample time the claim was sent (diagnostics). */
  since = 0;
  /** Patch slot override last sent (−1 none). */
  patch = -1;
  /** Latest sound time of a Strike sent on this voice: a release never lands before it. */
  lastStrike = -Infinity;
  /** Visitors routing: units a Parasite has drained from its matter, and the tier it had before. */
  drained = 0;
  baseTier: Tier = Tier.Thin;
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
  /** Stream energy recipes (27), decoded from Working Memory each tick: patch and articulation are data. */
  private readonly energies: EnergyRecipe[] = newEnergyTable();
  private energyTick = 0;
  private readonly onRequestAnchor?: (time: number, x: number, y: number) => void;
  private readonly avail: ChipAvailable;
  private readonly legit = (a: number, b: number): void => this.wm.writeLegit(a, b);
  /**
   * Rule 9: anything read to feed a legitimate write (Threshold blends, Dice undo, crossfades) comes from the
   * Clean Image, so Corruption can never launder damage into it (and from there into a Cartridge).
   */
  private get cleanMem(): Uint8Array {
    return this.wm.clean ?? this.mem;
  }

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
  /** The editable Flight Plan (Intent.setFlightPlanStep); the player copies it on play. */
  private plan: FlightPlan = { steps: [], loop: false };
  /** Chip changes waiting for the next downbeat (hot-swap, 15 §Hot-swap). */
  private pendingChips: StyleChips | null = null;
  /** The pending chips name their own split; otherwise it's whatever is live when they land. */
  private pendingSplit = false;
  /** The Bay asked for the two sound chips to change sockets (socket A given B's chip): each keeps its pips and its pin. */
  private pendingSwap = false;
  private pendingKit = -1;
  private pendingKitAt = Infinity;
  /** Crossfade of numbers after a Flight Plan load: from → to over [t0, t1). */
  private xfade: { t0: number; t1: number; fromMusic: MusicSettings; toMusic: MusicSettings; fromLaws: LawsView; toLaws: LawsView; laws: boolean } | null = null;

  // Threshold
  private pairA = -1;
  private pairB = -1;
  private side: -1 | 0 | 1 = -1;
  private lastThreshold = NaN;
  /** Threshold has moved (or the pair is new) since the seats last followed it: re-seat on the next downbeat if they must change. */
  private crossDirty = false;
  /** The seats are a crossing's, which only makes sense while its pair is set. */
  private crossing = false;
  /** When the next pip may cross (Threshold can jump; the pips go one at a time). */
  private crossNext = 0;

  // Hardware
  private chips: StyleChips;
  private _dimension = START_SLOT;
  /** Pinned groups (laws, macros, chips): loads and the Dice leave them alone. `chips` pins every socket. */
  readonly pins: Pins = noPins();
  /** Per-socket chip pins (PIN bits), from Intent.pinChip. */
  pinMask = 0;
  /** Set when a load asked for an anchor Pulsar at the centre; the World clears it when it acts. */
  anchorRequested = false;

  private readonly po: PitchOpts = { leash: 0.33, tideStep: 0, noMelody: false, noChords: false };

  /** SimCore leaves Hold/stop audio (holdAll, fadeAll) to us. */
  readonly handlesHoldAudio = true;
  private lastTick = -Infinity;
  private sentTone = BUS_TONE_OPEN_HZ;
  private holdState = 0;
  private sentCrunch = NaN;
  /** Crunch gesture: start time (−1 none) and the buzz's last sent pitch and level. */
  private crunchAt = -1;
  private buzzHz = 0;
  private buzzLevel = 0;
  /** noReverbTails: the reflections byte we zeroed, to restore when the Taboo lifts (−1 none). */
  private savedReflections = -1;
  // Voids (≤ 3): positions for ducking, refreshed each tick.
  private nVoids = 0;
  private readonly voidX = new Float64Array(8);
  private readonly voidY = new Float64Array(8);
  private readonly voidCore = new Float64Array(8);
  private readonly voidReach = new Float64Array(8);
  private readonly voidId = new Float64Array(8);
  // Rim memory per Void id: captured pages ring and leak window.
  private readonly rims = new Map<number, { pages: number[]; until: number; ready: number; last: number; cursor: number; n: number }>();
  private blipN = 0;
  /** Kind mutes wait for the next grid point (23 §Mix controls). */
  private readonly kindMuteAt = new Float64Array(8).fill(Infinity);
  private readonly kindMuteNext = new Uint8Array(8);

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
  /** Fully stopped (double Hold): the chip has faded and reset; voices come back on resume. */
  get stopped(): boolean {
    return this.holdState === 2;
  }
  /** Sample time of the last resume from a full stop (diagnostics). */
  resumedAt = -Infinity;
  get soundChips(): StyleChips {
    return this.chips;
  }
  /** The sample the latest sound chip swap lands on (the Sim times Chip panel edits to follow it). */
  soundSwapAt = 0;
  /** Threshold pair (slots, −1 none), for the snapshot. */
  get thresholdA(): number {
    return this.pairA;
  }
  get thresholdB(): number {
    return this.pairB;
  }
  /** The pair's video chips (−1 none), for the snapshot. From the Clean Image, so damage can't redirect the dissolve (rule 9). */
  get thresholdVideoA(): number {
    return this.pairA > 0 && this.pairB > 0 ? this.builtVideo(decVideoChip(this.cleanMem[STYLE_A + SR.video])) : -1;
  }
  get thresholdVideoB(): number {
    return this.pairA > 0 && this.pairB > 0 ? this.builtVideo(decVideoChip(this.cleanMem[STYLE_B + SR.video])) : -1;
  }
  /** A video chip id this build can show: an unbuilt one (a Cartridge's override byte naming the second row) is Nebula, as resolveChips does. */
  private builtVideo(id: number): number {
    return this.avail('video', id) ? id : VideoChipId.Nebula;
  }
  /** Flight Plan step playing, or −1. */
  get flightStep(): number {
    return this.flight ? this.flight.index : -1;
  }
  /** The kit in force (0..2) on the active side. */
  get kit(): number {
    return decKit(this.cleanMem[this.activeStyleBase() + SR.kit]); // Clean Image: this goes into saved Cartridges (rule 9)
  }
  /** SH.pinned bits (all set when the whole chip group is pinned). */
  get pinned(): number {
    return this.pins.chips ? PIN.soundA | PIN.soundB | PIN.video : this.pinMask;
  }
  /** The editable Flight Plan, in Cartridge form. */
  get flightPlanState(): { steps: Array<[number, number]>; loop: boolean } | null {
    return this.plan.steps.length ? { steps: this.plan.steps.map((s) => [s.slot, s.bars] as [number, number]), loop: this.plan.loop } : null;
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
    // Sound events from before the last step are stale (e.g. computed across a Hold): never play them late.
    if (e.time < this.lastTick - TUNING.staleEventS * this.world.transport.sampleRate && STALE_SENSITIVE(e.type)) return;
    this.advance(e.time);
    switch (e.type) {
      case Evt.holdChanged:
        return this.onHoldChanged(e);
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
      case Evt.crunchStart:
        return this.onCrunchStart(e);
      case Evt.panicSweep:
        return this.endCrunch(e.time);
      case Evt.energy:
        return this.onEnergy(e);
      default:
        return;
    }
  }

  tick(time: number): void {
    if (!this.started) return;
    this.advance(time);
    this.lastTick = time;
    this.syncTransport();
    this.syncCrunch(time);
    this.crunchBuzz(time);
    this.syncReflections();
    this.scanVoids();
    this.updateThresholdNumbers();
    this.stepCrossing(time);
    if (this.pendingKit >= 0 && time >= this.pendingKitAt) {
      this.legit(this.activeStyleBase() + SR.kit, this.pendingKit);
      this.sendKit(this.pendingKitAt);
      this.pendingKit = -1;
      this.pendingKitAt = Infinity;
    }
    if (this.xfade) this.updateCrossfade(time);
    if (this.anchorId >= 0) {
      const m = this.world.get(this.anchorId);
      if (!m || !this.eligibleAnchor(m)) this.updateAnchor(time);
    }
    this.updateKeeper(time);
    readEnergies(this.mem, this.energies);
    this.energyTick++;
    this.updateSustains(time);
    this.leakRims(time);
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
          this.kindMuteNext[target - 200] = v ? 1 : 0;
          this.kindMuteAt[target - 200] = tr.nextGrid(time);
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
            music: readMusic(this.cleanMem),
            kit: decKit(this.cleanMem[STYLE_A + SR.kit]),
            chips: this.chips,
            avail: this.avail,
            pinned: this.pinned,
          });
        return true;
      case Intent.installChip: {
        // Hot-swap: lands on the next downbeat (15 §Hot-swap). A swap doesn't pin; Intent.pinChip does.
        const socket = Math.round(p(0));
        const id = Math.round(p(1));
        // Only a built chip can be seated (28: the second row is catalogued before it's built). Anything else is ignored.
        if (id >= 0 && !this.avail(socket === 2 ? 'video' : 'sound', id)) return true;
        const c = this.pendingChips ?? { ...this.chips };
        // Socket A given the chip in B is the Bay's SWAP (the panel offers no other way to ask): each chip takes its pips and its pin with it.
        if (socket === 0 && id >= 0 && id === c.soundB) this.pendingSwap = true;
        if (socket === 2) c.video = id;
        else if (socket === 1) {
          if (c.soundB < 0 && id >= 0) {
            c.splitA = 16;
            this.pendingSplit = true;
          }
          c.soundB = id;
          // Optional third value: the split itself, from the Hardware Bay (units on socket A).
          const split = Math.round(p(2));
          if (id >= 0 && split >= 1 && split <= 22) {
            c.splitA = split;
            this.pendingSplit = true;
          }
        } else c.soundA = id;
        this.pendingChips = c;
        return true;
      }
      case Intent.pinChip: {
        const socket = Math.round(p(0));
        const bit = socket === 2 ? PIN.video : socket === 1 ? PIN.soundB : PIN.soundA;
        if (this.pins.chips) {
          this.pins.chips = false;
          this.pinMask = PIN.soundA | PIN.soundB | PIN.video;
        }
        this.pinMask = p(1) > 0 ? this.pinMask | bit : this.pinMask & ~bit;
        return true;
      }
      case Intent.setKit: {
        const k = Math.round(p(0));
        if (k >= 0 && k <= 2) {
          this.pendingKit = k;
          this.pendingKitAt = tr.nextBeat(time);
        }
        return true;
      }
      case Intent.setFlightPlanStep:
        this.editFlightPlan(Math.round(p(0)), Math.round(p(1)), Math.round(p(2)));
        return true;
      case Intent.flightPlanControl: {
        const op = Math.round(p(0));
        if (op === 0) this.flight = null;
        else if (op === 3) {
          this.flight = null;
          this.plan = { steps: [], loop: false };
        } else if (op === 1 || op === 2) {
          this.plan.loop = op === 2;
          this.setFlightPlan(this.plan);
        }
        return true;
      }
      case Intent.setTempo:
        this.legit(G.bpm, encBpm(p(0)));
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
      case Intent.uiBlip:
        this.uiBlip(time, p(0), p(1), p(2));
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

  /** Diagnostics (harness, tests): every live voice the Governor believes it holds. */
  forEachVoice(cb: (id: number, role: Role, sustained: boolean, since: number) => void): void {
    for (let i = 0; i < this.list.length; i++) {
      const v = this.list[i];
      cb(v.id, v.role, v.sustained, v.since);
    }
  }

  /** Load a Dimension immediately (offline harness / Cartridge restore before the first touch). */
  loadDimensionNow(slot: number, time: number): void {
    this.applyLoad(slot, time);
  }

  /** Start a Flight Plan on the next bar line (null stops it). The plan becomes the editable one. */
  setFlightPlan(plan: FlightPlan | null): void {
    if (plan) this.plan = validateFlightPlan(plan);
    this.flight = plan && this.plan.steps.length ? new FlightPlanPlayer(this.plan) : null;
  }

  /** Replace the editable Flight Plan without playing it (Cartridge restore). */
  loadFlightPlan(fp: { steps: ReadonlyArray<readonly [number, number]>; loop: boolean } | null): void {
    this.plan = validateFlightPlan({ steps: (fp?.steps ?? []).map(([slot, bars]) => ({ slot, bars })), loop: !!fp?.loop });
  }

  /** setFlightPlanStep: slot 0 deletes step `index`; an index past the end appends. Live while playing. */
  private editFlightPlan(index: number, slot: number, bars: number): void {
    const steps = this.plan.steps;
    if (!(index >= 0)) return;
    if (slot === 0) {
      if (index < steps.length) steps.splice(index, 1);
    } else if (slot >= 1 && slot <= 23) {
      const step = { slot, bars: Math.max(1, Math.min(256, bars > 0 ? bars : 8)) };
      if (index < steps.length) steps[index] = step;
      else if (steps.length < FLIGHT_MAX_STEPS) steps.push(step);
    }
    this.flight?.setPlan(this.plan);
    if (this.flight && this.flight.plan.steps.length === 0) this.flight = null;
  }

  /**
   * Restore chips from a Cartridge (before the first touch, after the Dimension): installs now and sets
   * the pins. `sound` is socket A then B; ids unavailable on this build fall back as usual.
   */
  restoreChips(sound: ReadonlyArray<{ id: number; pinned: boolean }>, video: { id: number; pinned: boolean }, split: number, time: number): void {
    const a = sound[0];
    const b = sound[1];
    this.installChips({ soundA: a ? a.id : this.chips.soundA, soundB: b ? b.id : -1, video: video.id, splitA: b ? split : 23 }, time);
    this.pins.chips = false;
    // A chip this build hasn't got falls back (resolveChips), and its pin isn't moved onto the stand-in: the player pinned that chip, not this one.
    const ok = (kind: 'sound' | 'video', id: number): boolean => this.avail(kind, id);
    this.pinMask = (a?.pinned && ok('sound', a.id) ? PIN.soundA : 0) | (b?.pinned && ok('sound', b.id) ? PIN.soundB : 0) | (video.pinned && ok('video', video.id) ? PIN.video : 0);
  }

  /** Undo the last Dice roll (once). */
  undoRoll(time: number): boolean {
    // A roll still waiting for its downbeat hasn't happened: Undo just cancels it, and the undo already stored
    // (for the roll before it) stays available.
    if (this.pendingRoll) {
      this.pendingRoll = null;
      return true;
    }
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
    this.sendKit(time);
    return true;
  }

  // ─────────────────────────── Clock, bars, Tides, Epochs ───────────────────────────

  /** The Leash from WM, snapped to a named point when within half a byte step of it (0.33 isn't exact in a byte). */
  private leash(mem: Uint8Array = this.mem): number {
    const l = decUnit(mem[L.leash]);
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
    let flightSlot = -1;
    if (this.flight) {
      flightSlot = this.flight.onBar();
      if (flightSlot > 0) this.pendingLoad = flightSlot;
    }
    if (this.pendingLoad > 0) {
      const s = this.pendingLoad;
      this.pendingLoad = -1;
      this.applyLoad(s, t, flightSlot > 0 && s === flightSlot);
      if (flightSlot > 0 && this.flight) this.fx.event(Evt.flightStep, t, 0, 0, 0, -1, this.flight.index, flightSlot);
    }
    if (this.flight?.done) this.flight = null;
    if (this.pendingRoll) {
      const r = this.pendingRoll;
      this.pendingRoll = null;
      this.applyRoll(r, t);
    }
    if (this.pendingChips) {
      const c = this.pendingChips;
      this.pendingChips = null;
      const cur = this.chips;
      const swap = this.pendingSwap && cur.soundB >= 0 && c.soundA === cur.soundB && c.soundB === cur.soundA;
      this.pendingSwap = false;
      // A swap that didn't ask for a split takes the live one: a crossing's pips may have walked since it was asked for.
      // Chips changing sockets take their own pips: the split turns round, from wherever a crossing has walked it.
      if (swap) c.splitA = 23 - cur.splitA;
      else if (!this.pendingSplit) c.splitA = this.chips.splitA;
      this.pendingSplit = false;
      if (swap && !this.pins.chips) {
        const m = this.pinMask;
        this.pinMask = (m & PIN.video) | (m & PIN.soundA ? PIN.soundB : 0) | (m & PIN.soundB ? PIN.soundA : 0);
      }
      this.installChips(c, t, false, swap);
    }
    if (this.pairA > 0 && this.pairB > 0) {
      const side = thresholdSide(decUnit(this.cleanMem[L.threshold]));
      if (side !== this.side) {
        this.side = side;
        this.applyThreshold(true);
        this.crossDirty = true; // the video chip follows the dominant side
        this.sendKit(t);
      }
      if (this.crossDirty) this.seatCrossing(t);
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

  private effectiveTaboos(mem: Uint8Array = this.mem): number {
    const base = decTaboos(mem[G.taboos], mem[G.taboos + 1]);
    if (base === 0) return 0;
    const p = leashCurve(mem, LP.tabooP, this.leash(mem));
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
    let tone = BUS_TONE_OPEN_HZ;
    let type = decEpoch(this.mem[this.activeStyleBase() + SR.epoch]);
    if (this.tabooOn(Taboo.noInterruptions) && (type === Epoch.Layered || type === Epoch.Drop)) type = Epoch.Slow;
    this.ghostsPresent = false;
    if (this.leash() < TUNING.epochLockedBelow) this.world.forEach(this.ghostScan);
    const off = (this.leash() < TUNING.epochLockedBelow && !this.ghostsPresent) || this.bar < TUNING.epochFirstArc * TUNING.epochArcBars;
    if (!off && type !== Epoch.None) {
      const arcLen = TUNING.epochArcBars;
      const k = this.bar % arcLen;
      const arc = Math.floor(this.bar / arcLen);
      if (type === Epoch.Slow) {
        this.epochDensity = 1 + TUNING.slowDensityDepth * Math.sin((2 * Math.PI * k) / arcLen);
        // Filter drift: the mix darkens and opens again across the arc, gliding from bar to bar.
        tone = BUS_TONE_OPEN_HZ * Math.pow(TUNING.slowToneLowHz / BUS_TONE_OPEN_HZ, 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / arcLen));
      }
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
    if (tone !== this.sentTone) {
      this.sentTone = tone;
      const tr = this.world.transport;
      this.req.system(t, Op.busTone, -1, tone, (tr.beatsPerBar * 60) / Math.max(1, decBpm(this.mem[G.bpm])));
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

  private applyLoad(slot: number, t: number, crossfade = false): void {
    this.hasPulsar = false;
    this.world.forEach(this.pulsarScan);
    const plan = planDimensionLoad(slot, this.pins, this.hasPulsar, this.avail);
    const fromMusic = crossfade ? readMusic(this.cleanMem) : null;
    const fromLaws = crossfade ? readLaws(this.cleanMem, newLaws()) : null;
    applyLoadPlan(plan, this.legit);
    encodeStyle(plan.style, STYLE_B, this.legit);
    this.pairA = this.pairB = -1;
    this.side = -1;
    this._dimension = plan.slot;
    this.tideStep = 0;
    this.barsSinceTide = 0;
    this.writePalette(plan.slot);
    if (plan.chips) this.installChips(this.mergePinned(plan.chips), t);
    this.sendKit(t);
    this.xfade = null;
    if (fromMusic && fromLaws) {
      const tr = this.world.transport;
      // Tempo and choices changed on this bar line; the numbers glide over the next bar.
      const toMusic = readMusic(this.cleanMem);
      const toLaws = readLaws(this.cleanMem, newLaws());
      this.xfade = { t0: t, t1: t + TUNING.flightCrossfadeBars * tr.beatsPerBar * (tr.sampleRate * 60) / Math.max(1, toMusic.bpm), fromMusic, toMusic, fromLaws, toLaws, laws: !!plan.laws };
      this.updateCrossfade(t);
    }
    if (plan.requestAnchor) {
      this.anchorRequested = true;
      this.onRequestAnchor?.(t, 0, 0);
    }
    this.fx.event(Evt.dimensionLoaded, t, 0, 0, 0, -1, plan.slot, 0);
  }

  /** Palette 0 ($6000) = the Dimension's palette slot n, copied from the Clean Image as legitimate writes. */
  private writePalette(slot: number): void {
    const src = this.wm.clean ?? this.mem;
    const from = PALETTE_BASE + (slot & 31) * PALETTE_BYTES;
    for (let i = 0; i < PALETTE_BYTES; i++) this.legit(PALETTE_BASE + i, src[from + i]);
  }

  /** Threshold (06: morphs laws, kit and palette): palette 0 between the pair's palettes, read from the Clean Image (rule 9). */
  private blendPalette(a: number, b: number, t: number): void {
    const src = this.wm.clean ?? this.mem;
    const fa = PALETTE_BASE + (a & 31) * PALETTE_BYTES;
    const fb = PALETTE_BASE + (b & 31) * PALETTE_BYTES;
    for (let i = 0; i < PALETTE_BYTES; i++) this.legit(PALETTE_BASE + i, Math.round(src[fa + i] + (src[fb + i] - src[fa + i]) * t));
  }

  private sendKit(t: number): void {
    this.req.system(t, OP_SET_KIT, -1, 0, this.kit); // socket, kit (src/audio/ids.ts)
    if (this.chips.soundB >= 0) this.req.system(t, OP_SET_KIT, -1, 1, this.kit);
  }

  /** Chip pins: a pinned socket keeps its chip whatever the target says. */
  private mergePinned(target: StyleChips): StyleChips {
    const m = this.pinned;
    const c = this.chips;
    const soundB = m & PIN.soundB ? c.soundB : target.soundB;
    return {
      soundA: m & PIN.soundA ? c.soundA : target.soundA,
      soundB,
      video: m & PIN.video ? c.video : target.video,
      splitA: soundB < 0 ? 23 : m & PIN.soundB ? c.splitA : target.splitA,
    };
  }

  /** Flight Plan crossfade: swing, density and law numbers glide from the old Dimension to the new one. */
  private updateCrossfade(t: number): void {
    const x = this.xfade!;
    const k = x.t1 > x.t0 ? clamp01((t - x.t0) / (x.t1 - x.t0)) : 1;
    const lerp = (a: number, b: number) => a + (b - a) * k;
    encodeMusic(
      { swing: Math.round(lerp(x.fromMusic.swing, x.toMusic.swing)), density: x.toMusic.density.map((d, i) => Math.max(1, Math.round(lerp(x.fromMusic.density[i] ?? d, d)))) },
      this.legit,
    );
    if (x.laws) {
      encodeLaws(
        {
          viscosity: lerp(x.fromLaws.viscosity, x.toLaws.viscosity),
          elasticity: lerp(x.fromLaws.elasticity, x.toLaws.elasticity),
          gravityStrength: lerp(x.fromLaws.gravityStrength, x.toLaws.gravityStrength),
          reflections: Math.round(lerp(x.fromLaws.reflections, x.toLaws.reflections)),
        },
        this.legit,
      );
    }
    if (k >= 1) this.xfade = null;
  }

  private applyRoll(r: DiceRoll, t: number): void {
    const m = this.cleanMem; // the undo is written back legitimately: never capture damage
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
    if (r.kit !== undefined) {
      this.legit(STYLE_A + SR.kit, r.kit % 3);
      this.sendKit(t);
    }
    if (r.chips && !this.pins.chips) this.installChips(this.mergePinned(r.chips), t);
  }

  private setThresholdPair(a: number, b: number): void {
    if (!(a >= 1 && a <= 23 && b >= 1 && b <= 23)) {
      // A crossing can't be left half done: the dominant side's chips, on the next downbeat.
      if (this.crossing && this.pairA > 0 && !this.pins.chips) {
        this.pendingChips = this.mergePinned(resolveChips(dimensionBySlot(this.side === 1 ? this.pairB : this.pairA).chips, this.avail));
        this.pendingSplit = true;
      }
      this.crossing = false;
      this.pairA = this.pairB = -1;
      return;
    }
    this.pairA = a;
    this.pairB = b;
    this.crossDirty = true;
    encodeStyle({ ...STYLES[dimensionBySlot(a).styleId], kit: dimensionBySlot(a).kit }, STYLE_A, this.legit);
    encodeStyle({ ...STYLES[dimensionBySlot(b).styleId], kit: dimensionBySlot(b).kit }, STYLE_B, this.legit);
    this.side = -1; // choices apply on the next bar
    this.lastThreshold = NaN;
  }

  /**
   * A saved pair coming back (before the first touch, after the Cartridge's own state): nothing re-applies, so
   * what the player left stays until Threshold next moves, and then morphs as it would have. Style A came back
   * with the overrides; Style B isn't saved, and only a pair's own load ever writes it. `encodeA` is for a
   * Cartridge with no Style A overrides whose pair doesn't start at its Dimension. Reads are Clean Image (rule 9).
   */
  restoreThresholdPair(a: number, b: number, encodeA: boolean): void {
    if (!(a >= 1 && a <= 23 && b >= 1 && b <= 23)) return;
    this.pairA = a;
    this.pairB = b;
    if (encodeA) encodeStyle({ ...STYLES[dimensionBySlot(a).styleId], kit: dimensionBySlot(a).kit }, STYLE_A, this.legit);
    encodeStyle({ ...STYLES[dimensionBySlot(b).styleId], kit: dimensionBySlot(b).kit }, STYLE_B, this.legit);
    const t = decUnit(this.cleanMem[L.threshold]);
    this.side = thresholdSide(t);
    this.lastThreshold = t;
    this.blendPalette(a, b, t); // palette 0 isn't saved: it's only ever the pair's blend
    // A Cartridge can't hold a split of 0 or 23 and may have been saved between pips: if it's seated for this crossing, the split comes from Threshold.
    if (!this.pins.chips) {
      const want = this.crossingTarget(t);
      const c = this.chips;
      if (want.soundB >= 0 && want.soundA === c.soundA && want.soundB === c.soundB) {
        this.crossing = true;
        this.installChips({ ...c, splitA: want.splitA }, this.soundSwapAt, true);
      }
    }
  }

  /** What the sockets should hold at Threshold `t` for this pair; pins hold their socket. The video chip is the dominant side's. */
  private crossingTarget(t: number): StyleChips {
    const from = this.mergePinned(resolveChips(dimensionBySlot(this.pairA).chips, this.avail));
    const to = this.mergePinned(resolveChips(dimensionBySlot(this.pairB).chips, this.avail));
    return { ...crossingSeats(from, to, t, this.chips, (this.pinned & PIN.soundB) !== 0), video: (thresholdSide(t) === 1 ? to : from).video };
  }

  /** On a downbeat, after Threshold has moved: seat the chips the crossing needs. The split then walks from where it is. */
  private seatCrossing(t: number): void {
    this.crossDirty = false;
    if (this.pins.chips) return;
    const want = this.crossingTarget(decUnit(this.cleanMem[L.threshold]));
    this.crossing = want.soundB >= 0;
    const c = this.chips;
    if (want.soundA === c.soundA && want.soundB === c.soundB && want.video === c.video) return;
    // A chip that stays seated keeps its pips, and they walk from there. Only with both sockets changing does the split jump.
    const stays = want.soundA === c.soundA || want.soundB === c.soundB;
    this.installChips(stays ? { ...want, splitA: c.splitA } : want, t, true);
  }

  /** Pips cross one at a time, as Threshold moves (15 "Crossing Threshold"). Reads the Clean Image (rule 9). */
  private stepCrossing(time: number): void {
    if (!this.crossing || !(this.pairA > 0 && this.pairB > 0) || this.pins.chips || time < this.crossNext) return;
    const want = this.crossingTarget(decUnit(this.cleanMem[L.threshold]));
    const c = this.chips;
    if (want.soundA !== c.soundA || want.soundB !== c.soundB || want.splitA === c.splitA) return;
    const split = c.splitA + (want.splitA > c.splitA ? 1 : -1);
    this.chips = { ...c, splitA: split };
    this.legit(HDR.splitA, split);
    this.req.system(time, SocketOp.setSplit, -1, split);
    this.crossNext = time + TUNING.crossingPipS * this.world.transport.sampleRate;
  }

  /** Numbers follow Threshold continuously (tempo still waits for the bar line). */
  private updateThresholdNumbers(): void {
    if (!(this.pairA > 0 && this.pairB > 0)) return;
    const t = decUnit(this.cleanMem[L.threshold]);
    if (Math.abs(t - this.lastThreshold) < EPS) return;
    this.lastThreshold = t;
    this.crossDirty = true;
    this.applyThreshold(false);
  }

  private applyThreshold(choices: boolean): void {
    const t = decUnit(this.cleanMem[L.threshold]);
    const a = decodeStyle(this.cleanMem, STYLE_A);
    const b = decodeStyle(this.cleanMem, STYLE_B);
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
    this.blendPalette(this.pairA, this.pairB, t);
  }

  /** `crossing`: a Threshold crossing's seats, whose split can be 0 or 23 (every pip on one side). */
  private installChips(c: StyleChips, t: number, crossing = false, swap = false): void {
    const r = resolveChips(c, this.avail);
    const cur = this.chips;
    // A video swap or a Bay change that leaves the seats alone doesn't end a crossing: its pips keep walking, and it can still sit at an end.
    // Nor does SWAP: the same two chips, each with its own pips (crossingSeats keeps a seated chip in its socket).
    const walking = crossing || (this.crossing && this.pairA > 0 && this.pairB > 0 && (swap || (r.soundA === cur.soundA && r.soundB === cur.soundB)));
    if (walking && r.soundB >= 0) r.splitA = Math.max(0, Math.min(23, c.splitA));
    if (!walking) this.crossing = false;
    const changedA = r.soundA !== cur.soundA;
    const changedB = r.soundB !== cur.soundB;
    const seatsChanged = changedA || changedB;
    if (seatsChanged) {
      this.soundSwapAt = t;
      // The incoming chip's tables go into ROM and the Clean Image here; once the world is running, the host
      // writes them into live Working Memory on the swap's own sample, so the outgoing chip never reads them.
      // Without shared memory the host's copy is overwritten by the Sim's on every sync, so the Sim's must change too.
      const install = this.started && this.wm.shared ? installSoundChipClean : installSoundChipTables;
      if (changedA) install(this.wm, r.soundA, 0);
      if (changedB && r.soundB >= 0) install(this.wm, r.soundB, 1);
      this.legit(HDR.chipCount, r.soundB >= 0 ? 2 : 1);
      // The chime is the Console's; a second chip seated with the first plays none of its own.
      const chime = chimeForConsole(r.soundA, r.video);
      if (changedA) this.req.system(t, Op.installChip, -1, 0, r.soundA, r.soundB < 0 ? 23 : r.splitA, 0, chime);
      if (changedB) {
        if (r.soundB >= 0) this.req.system(t, Op.installChip, -1, 1, r.soundB, r.splitA, 0, changedA ? -1 : chime);
        else this.req.system(t, Op.installChip, -1, 1, -1, 23);
      }
      if (changedA) this.fx.event(Evt.chipSwapped, t, 0, 0, 0, -1, 0, r.soundA);
      if (changedB) this.fx.event(Evt.chipSwapped, t, 0, 0, 0, -1, 1, r.soundB);
    } else if (r.soundB >= 0 && r.splitA !== cur.splitA) this.req.system(t, SocketOp.setSplit, -1, r.splitA);
    if (r.splitA !== cur.splitA || seatsChanged) this.legit(HDR.splitA, r.splitA);
    if (r.video !== cur.video) {
      this.fx.event(Evt.boot, t, 0, 0, 0, -1, r.video, 2);
      this.fx.event(Evt.chipSwapped, t, 0, 0, 0, -1, 2, r.video);
      // A video swap that makes a Console announces it. (Not a crossing's: nobody chose that pairing.)
      const con = consoleFor(r.soundA, r.video);
      if (con && !seatsChanged && !crossing) this.req.system(t, SocketOp.chime, -1, con.chime + 1);
    }
    this.chips = r;
    if (seatsChanged || r.video !== cur.video) this.sendCrossBus(t);
    if (seatsChanged) {
      if (changedB && r.soundB >= 0) this.req.system(t, OP_SET_KIT, -1, 1, this.kit);
      this.reclaimAll(t);
    }
  }

  /** The Cross-Bus follows what's seated (15): a table lookup, so a new pairing is a new row in src/data/cross-bus.ts. */
  private sendCrossBus(t: number): void {
    const { soundA, soundB, video } = this.chips;
    for (let socket = 0; socket < 2; socket++) {
      const id = socket === 0 ? soundA : soundB;
      if (id < 0) continue;
      const link = crossBusFor(id, video);
      if (link) this.req.system(t, SocketOp.crossBus, -1, socket, link.start, link.end, link.amount);
      else this.req.system(t, SocketOp.crossBus, -1, socket, -1, 0, 0);
    }
  }

  /** After a chip reset or swap every voice is gone: claim them all again. */
  private reclaimAll(t: number): void {
    for (let i = 0; i < this.list.length; i++) {
      const v = this.list[i];
      this.req.claim(t, v.id, v.tier, v.visitor ? TUNING.visitorPriority : TUNING.defaultPriority, v.role, false, v.visitor, socketForKind(v.kind));
      v.level = -1;
      v.patch = -1;
      if (v.sustained) this.sustainNow(v, t);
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
    v.since = t;
    v.patch = -1;
    v.lastStrike = -Infinity;
    v.drained = 0;
    v.units = visitor ? tierUnits(this.visitorChip, tier) : 0;
    v.index = this.list.length;
    this.list.push(v);
    this.voices.set(id, v);
    if (visitor) this.visitorUnits += v.units;
    this.req.claim(t, id, tier, visitor ? TUNING.visitorPriority : TUNING.defaultPriority, role, false, visitor, socketForKind(kind));
    // Socket rule: a held voice needs its Sustain at or before its first Strike (else the chip plays a one-shot).
    if (sustained) this.sustainNow(v, t);
    return v;
  }

  /** The chip Visitors are on (they're routed to the second, when there is one). */
  private get visitorChip(): number {
    return this.chips.soundB >= 0 ? this.chips.soundB : this.chips.soundA;
  }

  /** Inspector timbre (setObjectValue field 6): a re-claim carrying the patch slot in field 5. */
  private sendPatch(v: Voice, slot: number, t: number): void {
    const s = slot >= 0 && slot < 8 ? slot | 0 : -1;
    v.patch = s;
    this.req.system(t, Op.claim, v.id, v.tier, v.visitor ? TUNING.visitorPriority : TUNING.defaultPriority, v.role, 0, v.visitor ? 1 : 0, s >= 0 ? s + 1 : -1, socketForKind(v.kind));
  }

  /** Send a held voice's Sustain now (claim time), so it's in the ring ahead of any Strike. */
  private sustainNow(v: Voice, t: number): void {
    const m = this.world.get(v.id);
    const lvl = m ? this.sustainLevel(m, v, t) : 0;
    const hz = m ? this.pitchFor(v.role, m.y, m) : 220;
    const pan = m ? panFromX(m.x, this.world.w, this.world.h) : 0;
    const harsh = m ? clamp01(Math.hypot(m.vx, m.vy) / TUNING.harshSpeed) : 0;
    const glide = decUnit(this.mem[L.viscosity]) * TUNING.glideAtViscosity1;
    v.pitch = hz;
    v.level = lvl;
    v.harsh = harsh;
    v.pan = pan;
    v.glide = glide;
    this.req.sustain(t, v.id, hz, lvl, harsh, pan, glide);
  }

  /** Sustain level for a held voice's matter (before Taboo voice caps). */
  private sustainLevel(m: Matter, v: Voice, t: number): number {
    let level: number;
    switch (m.kind) {
      case Kind.Mass:
        level = TUNING.massSustain * clamp01(m.temperature);
        break;
      case Kind.Stream:
        level = TUNING.leadSustain * clamp01(m.temperature);
        break;
      case Kind.Void:
        // Never silent: a low hum when empty, more with what it holds.
        level = TUNING.voidHumBase + TUNING.voidHumTemp * clamp01(m.temperature) + TUNING.voidHumRim * clamp01(m.rimPageCount / 6);
        break;
      case Kind.Visitor: // Visitors routing (src/governor/visitors.ts)
        level = visitorLevel(m);
        break;
      default:
        level = 0; // Strings sound on plucks; the sustain carries pitch only.
    }
    level *= this.ownerGain(m.owner);
    level *= abducteeGain(m); // Visitors routing: a carried abductee is paged out
    if (this.kindMuted(m.kind, t)) level = 0;
    if (m.kind !== Kind.Void) level *= this.duckGain(m.x, m.y, m.id);
    void v;
    return level;
  }

  private dropVoice(v: Voice, t: number, send = true): void {
    // A quantized Strike may still be due after `t`: release just after it, so it isn't orphaned.
    if (send) this.req.release(Math.max(t, v.lastStrike + 1), v.id);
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

  /** Visitors routing: a Parasite's host is re-claimed a tier down as it loses units, and back up once it's free. */
  private drainRetier(v: Voice, m: Matter, t: number): void {
    const d = drainedUnits(m);
    if (d === v.drained || v.id === this.keeperId) return;
    if (v.drained === 0) v.baseTier = v.tier;
    v.drained = d;
    const socket = socketForKind(v.kind);
    const chip = socket === 1 && this.chips.soundB >= 0 ? this.chips.soundB : this.chips.soundA;
    const tier = drainedTier(chip >= 0 ? chip : 0, v.baseTier, d);
    if (tier === v.tier) return;
    v.tier = tier;
    this.req.claim(t, v.id, tier, TUNING.defaultPriority, v.role, false, false, socket);
    v.patch = -99; // the claim carries no patch: send it again
  }

  /** Visitor tier, thinned to fit the 7-unit cap. */
  private visitorTier(tier: Tier): Tier {
    if (this.visitorUnits + tierUnits(this.visitorChip, tier) <= VISITOR_UNIT_CAP) return tier;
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
    const sustained = m.kind === Kind.Mass || m.kind === Kind.Stream || m.kind === Kind.String || m.kind === Kind.Void || m.kind === Kind.Visitor; // Visitors routing
    const v = this.addVoice(m.id, spec.role, tier, m.kind, isVisitor, sustained, t);
    if (m.kind === Kind.Stream && (m.energy ?? 0) !== 0) {
      // An energy's patch from its first note (27), not a tick later.
      readEnergies(this.mem, this.energies);
      const want = this.patchFor(m, v);
      if (want !== v.patch) this.sendPatch(v, want, t);
    }
    return v;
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
    // Direct = the player's own touch (strikeObject: b = 1). Ghost/Visitor strikeObject replays (b = 3,
    // or a non-player source) go through the density gate like any other event.
    const src = (e as WorldEvent & { source?: number }).source;
    const direct = e.other < 0 && e.b === 1 && (src === undefined || src === Source.Player);
    const flags = (direct ? DIRECT | EXEMPT : 0) | (e.a ? ECHO : 0);
    this.play(e.time, vid, this.roleForStruck(m), m.x, m.y, clamp01(e.strength), flags, -1, m, m.owner, m.kind, m.id);
  }

  private onCollision(e: WorldEvent): void {
    if (e.b === 1) return this.onAnnihilate(e);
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

  /**
   * Annihilation (World collision with b = 1): the smaller Mass (or both) has already died, but its voice
   * lives until its death event, which comes after. A full-impulse hit plus a noise crack on the
   * survivor's voice if it has one, else on the wreck's: the normal quantize and density path.
   */
  private onAnnihilate(e: WorldEvent): void {
    const alive = [e.id, e.other].filter((id) => id >= 0 && this.voices.has(id) && ((this.world.get(id)?.flags ?? Flag.Dying) & Flag.Dying) === 0);
    const voiced = alive.length ? alive : [e.id, e.other].filter((id) => id >= 0 && this.voices.has(id));
    const vid = voiced[0];
    if (vid === undefined) return;
    const m = this.world.get(vid);
    const owner = m ? m.owner : 0;
    const st = this.play(e.time, vid, collisionRole(1), e.x, e.y, TUNING.collisionStrength, 0, -1, m, owner, Kind.Mass, vid);
    this.play(st, vid, Role.Hat, e.x, e.y, TUNING.annihilateCrack, ON_TIME, -1, m, owner, Kind.Mass, vid);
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
    // World: a = first DAC page of this capture, b = its page count (the Void's ring of 6 pages).
    const page = e.a | 0;
    const count = Math.max(1, e.b | 0);
    const capS = (count * 256) / TUNING.rimRateHz;
    if (voidM) this.rimCapture(voidM.id, role, page, count, e.time);
    // Keep the swallowed voice sounding while the capture runs, then let it go.
    if (v && vid === e.id) {
      this.dropVoice(v, e.time, false);
      this.req.release(e.time + capS * this.world.transport.sampleRate, e.id);
    }
  }

  /** Rim memory: capture a role bus into a Void's DAC pages, and let fragments leak back for 2 bars. */
  private rimCapture(voidId: number, role: Role, page: number, count: number, time: number): void {
    const capS = (count * 256) / TUNING.rimRateHz;
    this.req.system(time, Op.captureVoid, voidId, role, page, count);
    const tr = this.world.transport;
    let r = this.rims.get(voidId);
    if (!r) {
      r = { pages: [], until: 0, ready: 0, last: -Infinity, cursor: 0, n: 0 };
      this.rims.set(voidId, r);
    }
    for (let k = 0; k < count; k++) {
      const pg = page + k;
      const at = r.pages.indexOf(pg);
      if (at >= 0) r.pages.splice(at, 1);
      r.pages.push(pg);
    }
    while (r.pages.length > 6) r.pages.shift();
    r.cursor = Math.max(0, r.pages.length - count);
    r.ready = time + capS * tr.sampleRate;
    r.until = time + TUNING.rimLeakBars * tr.samplesPerBar;
  }

  /**
   * Stream energy actions (27). The sounds of contacts already came through onStrike (the touched object's
   * strike and the Stream's contact sound, World strike b = 4); here only what isn't a strike: a Lightning arc
   * grounding into a Void, whose rim memory captures the zap from the lead bus.
   */
  private onEnergy(e: WorldEvent): void {
    if (e.a !== EnergyAct.ground || e.id < 0) return;
    const v = this.world.get(e.id);
    if (!v || v.kind !== Kind.Void) return;
    this.rimCapture(v.id, Role.Lead, e.b | 0, 1, e.time);
  }

  /** The patch slot a voice should play: the Inspector's, else (a Stream) its energy's for the seated chip, else its role's own (−1). */
  private patchFor(m: Matter, v: Voice): number {
    if (m.patchOverride >= 0) return m.patchOverride;
    if (m.kind !== Kind.Stream) return -1;
    const socket = socketForKind(v.kind);
    const chip = socket === 1 && this.chips.soundB >= 0 ? this.chips.soundB : this.chips.soundA;
    const r = this.energies[(m.energy ?? 0) & 3];
    return chip >= 0 && chip < r.patch.length ? r.patch[chip] : -1;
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

  /**
   * The Bang (22 §Big Crunch and the Bang): every unit fires at once for one tick — every held voice is
   * struck together — plus a kick and a full-spectrum hit (an inharmonic clang with a noise hat on its
   * sub-voice). noSuddenEvents reduces it to a swell: soft attacks, lower strength, no voice re-strikes.
   */
  private onBang(e: WorldEvent): void {
    const t = e.time;
    this.endCrunch(t);
    const soft = this.tabooOn(Taboo.noSuddenEvents);
    const att = soft ? 1 : 0;
    const a = this.anchorId >= 0 ? this.world.get(this.anchorId) : undefined;
    const kickS = soft ? TUNING.bangSwellStrength : 1;
    const kickId = a ? a.id : BANG_HIT_ID;
    if (!soft) this.req.system(t, Op.bangHold, -1, TUNING.bangHoldS);
    if (!soft) {
      for (let i = 0; i < this.list.length; i++) {
        const v = this.list[i];
        if (v.id === SPARK_GROUP_ID || v.id === kickId) continue;
        const m = this.world.get(v.id);
        const hz = v.pitch > 0 ? v.pitch : this.pitchFor(v.role, m ? m.y : 0, m);
        this.req.strike(t, v.id, v.role, hz, TUNING.bangVoiceStrength * this.ownerGain(m ? m.owner : 0), m ? panFromX(m.x, this.world.w, this.world.h) : 0, false, 1, 0);
      }
    }
    this.req.strike(t, kickId, Role.Kick, recipeHz(this.mem, Role.Kick, a ? a.y : 0), kickS, 0, false, 1, att);
    const hitS = soft ? TUNING.bangSwellStrength : TUNING.bangHitStrength;
    // Full-spectrum: clang (inharmonic body) + hat (noise top) on one chip voice and its sub-voice,
    // claimed first so it never depends on free units, and released after a bar.
    const tr = this.world.transport;
    // Each layer on its own claimed voice (a sub-voice may get no unit and play thin): clang body,
    // snare crack and hat top, panned a little apart so the hit is wide.
    for (const [k, role, pan] of BANG_LAYERS) {
      const id = BANG_LAYER_ID - k;
      this.req.claim(t, id, Tier.Full, TUNING.bangHitPriority, role, false, false);
      this.req.strike(t, id, role, recipeHz(this.mem, role, 0), hitS, pan, false, soft ? 2 : TUNING.bangHitDecay, att);
      this.req.release(t + tr.samplesPerBar, id);
    }
    this.fx.flash(t, kickId, Role.Kick, kickS, 0, 0);
  }

  // ─────────────────────────── Hold, Crunch, laws, Voids, blips ───────────────────────────

  /** Hold freezes voices (decays run); a full stop fades over one bar and resets the chip; resuming re-claims. */
  private onHoldChanged(e: WorldEvent): void {
    const state = e.a | 0;
    const prev = this.holdState;
    if (state === prev) return;
    this.holdState = state;
    const tr = this.world.transport;
    if (state === 1) this.req.system(e.time, Op.holdAll, -1, 1);
    else if (state === 2) {
      this.req.system(e.time, Op.holdAll, -1, 1);
      this.req.system(e.time, Op.fadeAll, -1, tr.samplesPerBar / tr.sampleRate);
    } else {
      this.req.system(e.time, Op.holdAll, -1, 0);
      if (prev === 2) {
        // The fade reset the chip (or is about to): cancel it and claim every held voice again.
        this.req.system(e.time, Op.fadeAll, -1, -1);
        this.req.system(e.time, Op.reset, -1);
        this.reclaimAll(e.time);
        this.resumedAt = e.time;
      }
    }
  }

  /** Crunch start: duck the mix toward the Bang and start the rising buzz. */
  private onCrunchStart(e: WorldEvent): void {
    const t = e.time;
    this.crunchAt = t;
    const buzz = TUNING.crunchBuzzRole as Role;
    this.req.system(t, Op.duck, -1, -1, TUNING.crunchDuckDb, TUNING.crunchDuckS);
    this.req.system(t, Op.duck, -1, Role.Kick, TUNING.crunchKickDuckDb, TUNING.crunchDuckS);
    this.req.system(t, Op.duck, -1, buzz, 0, 0.005);
    this.req.claim(t, CRUNCH_BUZZ_ID, Tier.Medium, TUNING.bangHitPriority, buzz, false, false);
    this.buzzHz = 0;
    this.crunchBuzz(t);
  }

  /** The buzz climbs while crunching (sent when it has moved enough to hear). */
  private crunchBuzz(t: number): void {
    if (this.crunchAt < 0 || t < this.crunchAt) return;
    const s = (t - this.crunchAt) / this.world.transport.sampleRate;
    const oct = Math.min(TUNING.crunchBuzzMaxOct, s * TUNING.crunchBuzzOctPerS);
    const hz = keyRootHz(this.mem, TUNING.crunchBuzzOctave) * Math.pow(2, oct);
    const k = Math.min(1, s / TUNING.crunchBuzzRiseS);
    const level = TUNING.crunchBuzzLevel0 + (TUNING.crunchBuzzLevel1 - TUNING.crunchBuzzLevel0) * k;
    if (this.buzzHz > 0 && Math.abs(hz - this.buzzHz) < TUNING.sustainPitchEps * hz && Math.abs(level - this.buzzLevel) < TUNING.sustainLevelEps) return;
    const first = this.buzzHz === 0;
    this.buzzHz = hz;
    this.buzzLevel = level;
    this.req.sustain(t, CRUNCH_BUZZ_ID, hz, level, 0.3 + 0.7 * k, 0, first ? 0 : 0.05);
    if (first) this.req.strike(t, CRUNCH_BUZZ_ID, TUNING.crunchBuzzRole as Role, hz, level, 0, false, 1, 1);
  }

  /** The Crunch is over (the Bang or a Panic): the buzz stops and the mix is back at full level on this sample. */
  private endCrunch(t: number): void {
    if (this.crunchAt < 0) return;
    this.crunchAt = -1;
    this.buzzHz = 0;
    this.req.release(t, CRUNCH_BUZZ_ID);
    this.req.system(t, Op.duck, -1, -1, 0, 0.005);
    this.req.system(t, Op.duck, -1, Role.Kick, 0, 0.005);
  }

  /** The Crunch macro reaches the chip's output stage (Op.setCrunch) whenever its byte changes. */
  private syncCrunch(t: number): void {
    const c = decUnit(this.mem[L.crunch]);
    if (c === this.sentCrunch) return;
    this.sentCrunch = c;
    this.req.system(t, Op.setCrunch, -1, c);
  }

  /** noReverbTails forces the Reflections law to 0 while it's in force, and gives it back after. */
  private syncReflections(): void {
    // A legitimate write: decided from the Clean Image only (rule 9).
    const on = ((this.effectiveTaboos(this.cleanMem) >> Taboo.noReverbTails) & 1) === 1;
    const cur = this.cleanMem[L.reflections];
    if (on) {
      if (cur !== 0) {
        this.savedReflections = cur;
        encodeLaws({ reflections: 0 }, this.legit);
      }
    } else if (this.savedReflections >= 0) {
      if (cur === 0) this.legit(L.reflections, this.savedReflections);
      this.savedReflections = -1;
    }
  }

  private readonly voidScan = (m: Matter): void => {
    if (m.kind !== Kind.Void || this.nVoids >= 8 || (m.flags & Flag.Dying) !== 0) return;
    const i = this.nVoids++;
    this.voidX[i] = m.x;
    this.voidY[i] = m.y;
    this.voidCore[i] = m.coreRadius;
    this.voidReach[i] = m.radius * TUNING.voidDuckReach;
    this.voidId[i] = m.id;
  };
  private scanVoids(): void {
    this.nVoids = 0;
    this.world.forEach(this.voidScan);
    for (let k = 0; k < 8; k++) {
      if (this.lastTick >= this.kindMuteAt[k]) {
        this.kindMute[k] = this.kindMuteNext[k];
        this.kindMuteAt[k] = Infinity;
      }
    }
  }

  /** Void ducking at (x, y) as a gain (22 §Voids: up to −12 dB at a core, reaching radius × 4). */
  private duckGain(x: number, y: number, selfId: number): number {
    if (this.nVoids === 0) return 1;
    let db = 0;
    const w = this.world;
    if (w.duckAt) {
      // The World's own answer (asked only near a Void: it scans every body); a Void never ducks itself.
      let near = false;
      for (let i = 0; i < this.nVoids; i++) {
        if (this.voidId[i] === selfId) return 1;
        const dx = x - this.voidX[i];
        const dy = y - this.voidY[i];
        const r = this.voidReach[i];
        if (dx * dx + dy * dy < r * r) near = true;
      }
      if (near) db = w.duckAt(x, y);
    } else {
      for (let i = 0; i < this.nVoids; i++) {
        if (this.voidId[i] === selfId) continue;
        const d = Math.hypot(x - this.voidX[i], y - this.voidY[i]);
        const reach = this.voidReach[i];
        if (d >= reach) continue;
        const core = this.voidCore[i];
        const k = d <= core ? 1 : 1 - (d - core) / Math.max(1e-6, reach - core);
        db = Math.min(db, -TUNING.voidDuckDb * k);
      }
    }
    return db < 0 && Number.isFinite(db) ? dbToGain(Math.max(-TUNING.voidDuckDb, db)) : 1;
  }

  private kindMuted(kind: number, t: number): boolean {
    const k = kind & 7;
    return (t >= this.kindMuteAt[k] ? this.kindMuteNext[k] : this.kindMute[k]) === 1;
  }

  /** Rim memory: after a swallow, fragments leak back one at a time on grid points, through the Void's voice. */
  private leakRims(t: number): void {
    if (this.rims.size === 0) return;
    const tr = this.world.transport;
    const ahead = tr.sampleRate / 30;
    for (const [id, r] of this.rims) {
      const v = this.voices.get(id);
      if (!v || t > r.until) {
        this.rims.delete(id);
        continue;
      }
      const from = Math.max(t, r.ready, r.last + 0.5 * tr.samplesPerBeat);
      const g = tr.nextGrid(from);
      if (g - t > ahead || g > r.until) continue;
      r.last = g;
      r.n++;
      if (hash01(this.seed + id, r.n) >= TUNING.rimLeakChance) continue;
      const m = this.world.get(id);
      const page = r.pages[r.cursor++ % r.pages.length];
      const lvl = TUNING.rimLeakLevel * (m ? 0.4 + 0.6 * clamp01(m.temperature) : 0.5) * this.duckGain(m ? m.x : 0, m ? m.y : 0, id);
      this.req.system(g, Op.playDac, id, page, 1, TUNING.rimRateHz, lvl);
      this.fx.flash(g, id, v.role, lvl * 0.5, m ? m.x : 0, m ? m.y : 0);
    }
  }

  /** A control's tiny in-key blip: no units, no density gate, ~−24 dB, right now (the finger is never late). */
  private uiBlip(time: number, degree: number, strength: number, pan: number): void {
    const deg = Number.isFinite(degree) ? Math.max(-23, Math.min(23, Math.round(degree))) : 0;
    const o = this.po;
    o.leash = Math.min(this.leash(), LeashPoint.Groove);
    o.tideStep = this.tideStep;
    o.noChords = this.tabooOn(Taboo.noChords);
    o.noMelody = false;
    const hz = pitchFromHeight(this.mem, deg * 0.1, TUNING.uiBlipOctave, o, true);
    const s = TUNING.uiBlipGain * (Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 0.5);
    const id = UI_BLIP_ID - (this.blipN++ % UI_BLIP_IDS);
    this.req.strike(time, id, Role.Bell, hz, s, Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0, false, 0.5, 0);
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
    const lead = role === Role.Lead || role === Role.Bell;
    // An open field (26, N1) keeps notes outside the home tile in an audible band; Home and a closed field are as today.
    const tiles = this.world.tiles ?? 1;
    const hz = tiles > 1 ? pitchInField(this.mem, y, oct, o, lead, this.world.h / 2) : pitchFromHeight(this.mem, y, oct, o, lead);
    // Fire's warmth (27): up to +5 semitones, then snapped like any pitch.
    const semis = m && m.kind === Kind.Mass ? (m.pitchSemis ?? 0) : 0;
    return semis > 0 ? snapHz(this.mem, hz * Math.pow(2, Math.min(5, semis) / 12), o) : hz;
  }

  /** Stages 2–8 for one strike. Returns the sound time. */
  private play(t: number, voiceId: number, role: Role, x: number, y: number, strength: number, flags: number, pitchHz: number, m: Matter | undefined, owner: number, kind: number, flashId: number): number {
    const tr = this.world.transport;
    const exempt = (flags & EXEMPT) !== 0;
    // 4. Quantize
    const st = (flags & ON_TIME) !== 0 ? t : this.quantize(t, (flags & DIRECT) !== 0);
    // 3. Density (decided at the sound time's beat)
    let s = strength * this.ownerGain(owner) * this.duckGain(x, y, flashId) * drainGain(m); // Visitors routing: a Parasite's host decays
    if (this.kindMuted(kind, st)) s = 0;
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
    if (s > 0) {
      this.req.strike(st, voiceId, role, hz, s, panFromX(x, this.world.w, this.world.h), (flags & ECHO) !== 0, decay, soft);
      const pv = this.voices.get(voiceId);
      if (pv && st > pv.lastStrike) pv.lastStrike = st;
    }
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
      const m = this.world.get(v.id);
      if (m && v.id === m.id && !v.visitor && (v.drained !== 0 || (m as { drained?: number }).drained)) this.drainRetier(v, m, t); // Visitors routing: a Parasite drains its host
      if (m && v.id === m.id) {
        const want = this.patchFor(m, v);
        if (want !== v.patch) this.sendPatch(v, want, t);
      }
      if (!v.sustained) continue;
      if (!m) continue;
      let level = this.sustainLevel(m, v, t);
      if (single && (v.role === Role.Lead || v.role === Role.Pluck) && this.currentLead >= 0 && v.id !== this.currentLead) level = 0;
      if (level > 0.001 && ++sounding > mv) level *= TUNING.flickerGain;
      let hz = this.pitchFor(v.role, m.y, m) * visitorPitchMul(m); // Visitors routing: the beam's sweep
      const vg = visitorGlide(m, glide); // Visitors routing: the theremin glides
      const speed = Math.hypot(m.vx, m.vy);
      let harsh = clamp01(speed / TUNING.harshSpeed);
      if (m.kind === Kind.Stream) {
        // Stream energy articulation (27): data from the recipe, the same for every chip.
        const r = this.energies[(m.energy ?? 0) & 3];
        const ageS = (t - m.birthTime) / this.world.transport.sampleRate;
        const jitter = r.harshJitter > 0 && speed > 0.05 ? r.harshJitter * hash01(this.seed + m.id, this.energyTick) : 0;
        harsh = clamp01(harsh + r.harshAdd + jitter + r.attackHarsh * Math.exp(-Math.max(0, ageS) / 0.25));
        const cents = r.bendSemis * 100 * clamp01(speed / TUNING.harshSpeed) + r.detune + r.lfoCents * Math.sin(2 * Math.PI * r.lfoHz * ageS);
        if (cents !== 0) hz *= Math.pow(2, cents / 1200);
        level *= r.sustainMul;
        if ((m.boostUntil ?? -1) > t) level = Math.min(1, level * TUNING.energyBoost);
      }
      const pan = panFromX(m.x, this.world.w, this.world.h);
      if (
        Math.abs(hz - v.pitch) > TUNING.sustainPitchEps * hz ||
        Math.abs(level - v.level) > TUNING.sustainLevelEps ||
        Math.abs(harsh - v.harsh) > 0.02 ||
        Math.abs(pan - v.pan) > 0.02 ||
        Math.abs(vg - v.glide) > 0.005
      ) {
        v.pitch = hz;
        v.level = level;
        v.harsh = harsh;
        v.pan = pan;
        v.glide = vg;
        this.req.sustain(t, v.id, hz, level, harsh, pan, vg);
      }
    }
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : Number.isFinite(v) ? v : 0;
}
