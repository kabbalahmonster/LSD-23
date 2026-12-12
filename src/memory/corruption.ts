/**
 * The Corruption Engine (design/13-corruption.md, normative). Sim-side only.
 *
 * It damages Working Memory, and only Working Memory (rule 9), through `wm.writeDamage`. Healing is
 * WorkingMemory's own (`wm.heal`), scaled here by the Style's heal multiplier. Reseat is the
 * Governor's (`wm.reseat` + `Op.reset` + `Evt.boot` on the next downbeat); `reseat()` below is the same
 * thing for callers without a Governor (crawler, tests).
 *
 *   const c = new CorruptionEngine({ wm, sampleRate, transport, flash });
 *   c.setStage(3);           // force a stage (null = follow Strangeness)
 *   c.step(t);               // once per Sim step, t = sample time at the end of the step
 *   wm.heal(c.healBytes(23), t);
 *
 * Stage (13 §Five stages, 12 §Strangeness): Alone (< 0.1) none from any cause; Sightings none;
 * Residents 1; Contact 2→3 and Invaded 4→5, rising linearly within the band; capped by the Style's max.
 * +1 at Pressure 4, at maximum Heat and Crunch, or near a Parasite (never stacked, never past the cap).
 *
 * Stage 4, Mutiny: 230 bytes per second; Tick Programs overwrite their neighbours (Program Rot copies a
 * run of one slot over the next, and the tick machine's POKE reaches neighbouring slots), and at Feral
 * the Governor's own tables are in reach.
 *
 * Stage 5, the Fake Crash (13 §Five stages): damages like Mutiny, plus a staged event. Decided on a bar
 * line for the next downbeat, it lasts 1 or 2 bars: the picture locks into garbage tiles (render/fake-crash.ts)
 * and the audio freezes into a looping buzz (socket-host, SocketOp.fakeCrash). Touches still work: they punch
 * holes in the garbage and stutter the buzz. Then, on a downbeat, the machine "reboots": Working Memory is
 * reseated (every byte healed, pins cleared), with a boot screen and a boot chime. Only with the Leash at 0.5
 * or looser (on a tighter Leash Mutiny plays instead), at most once every CRASH_EVERY_BARS bars, only at
 * Invaded (or a forced stage 5), never during Hold or before the first touch. Damage pauses while it's down.
 * It's staged entirely inside the sandbox: nothing in it can reach the limiter, Safe Light, input, Reseat,
 * settings or saved Cartridges (rules 9 and 10). A Reseat during it ends it on the next downbeat.
 *
 * Where damage lands = the stage's reach ∩ the Leash's limit (13 §How the Leash contains it):
 *   Locked  timbre and colour: patches, Shared Zone, video tables, DAC pages
 *   Groove  + Tick Programs (not the Keeper's), Clock Slip
 *   Drift   + Style tables, law constants, the Keeper's programs and voice-map entry
 *   Feral   + Governor tables, scratch
 * Never touched at any stage: the header's magic / chip count / split / stage bytes, the Macro bytes
 * ($1010–$1014: the player's own controls, including the Leash that contains Corruption), the Time law,
 * and the Governor's bpm and beats-per-bar bytes (bar length is position in space, rule 6).
 *
 * Allocation-free per step.
 */
import { Evt, RH, SH } from '../core/protocol';
import type { FlashWriter } from '../core/sim-contract';
import type { Transport } from '../core/transport';
import { HDR, VIDEO_BANKS_MANAGED, MEM_SIZE, PATCH_A, PATCH_B, PALETTE_BASE, PALETTE_BYTES, PALETTE_COLOURS, PROGRAM_BASE, PROGRAM_SLOT_BYTES, STYLE_A, STYLE_B, DAC_BASE, DAC_PAGE, DAC_PAGES, SCRATCH_SHARED_DELTA, SCRATCH_SHARED_DELTA_BYTES } from './map';
import { L, LAWS_BASE } from './tables';
import { ENERGY_BASE, ENERGY_END, ENERGY_ROW2_BASE, ENERGY_ROW2_END } from './energies';
import { decUnit } from './decode';
import type { WorkingMemory } from './working-memory';
import { G, GOV_END, SR, STYLE_RECORD_BYTES, SCALE_SLOT, decMaxCorruption, decHealMul } from '../governor/tables';
import { SocketOp } from '../audio/ids';
import type { RequestWriter } from '../core/sim-contract';
import { KEEPER_PROGRAM_SLOTS } from './tick-machine';
import { Effect, FAULT_FOR_EFFECT, SELF_FAULT_ADDR, type EffectId } from './corruption-faults';
import { videoMemoryIn } from '../data/cross-bus';

export { Effect, EFFECT_NAMES, FAULT_CODES, faultMessage, readFault } from './corruption-faults';

// ───────────────────────────── Tuned numbers ─────────────────────────────

/** Damage in bytes per second, by stage (13 §Five stages). Stage 5 damages like 4 until the Fake Crash lands. */
export const STAGE_RATES: readonly number[] = [0, 0.5, 4, 23, 230, 230];
/** The highest stage Strangeness can reach in this build (all five are built). */
export const IMPLEMENTED_MAX_STAGE = 5;
/** Fake Crash: at most once every this many bars (13). */
export const CRASH_EVERY_BARS = 23;
/** Fake Crash: chance per bar line once allowed (so it lands a few bars into stage 5, not on a metronome). */
export const CRASH_CHANCE = 1 / 3;
/** Fake Crash: the Leash must be at least this loose (13: "with the Leash at 0.5 or looser"). */
export const CRASH_MIN_LEASH = 0.5;
/** Fake Crash: Strangeness at Invaded (12 §Strangeness). */
export const CRASH_MIN_STRANGENESS = 0.8;
/** Fake Crash buzz: loop length as a fraction of a bar, clamped to [CRASH_LOOP_MIN_S, CRASH_LOOP_MAX_S]. */
export const CRASH_LOOP_BAR_FRACTION = 1 / 96;
export const CRASH_LOOP_MIN_S = 0.012;
export const CRASH_LOOP_MAX_S = 0.04;
/** Fake Crash buzz level (before the limiter, which always follows). */
export const CRASH_LEVEL = 0.5;
/** Evt.boot field a (chip id) for a Fake Crash reboot: the UI boots the installed chip with the crash text. */
export const BOOT_FAKE_CRASH = -2;
/** Mutiny: chance a Program Rot is a neighbour overwrite, and the run it copies (bytes). */
export const MUTINY_OVERWRITE_CHANCE = 0.5;
export const MUTINY_RUN_MIN = 4;
export const MUTINY_RUN_MAX = 24;

/** Stuck Bit pins last this many bars (13 §What Corruption does). */
export const STUCK_BARS = 4;
/** Déjà vu: at most once every this many bars, from stage 2 up. */
export const DEJA_VU_BARS = 46;
/** Déjà vu chance per bar once allowed, by stage (index = stage). */
export const DEJA_VU_CHANCE: readonly number[] = [0, 0, 1 / 23, 1 / 12, 1 / 8, 1 / 8];
/** At most this many Evt.damage per second (X-Ray glow is sampled, not every byte). */
export const DAMAGE_EVENTS_PER_S = 16;
/** "Maximum" Heat and Crunch for the +1 raise (macro bytes are 1/255 apart). */
export const MAX_MACRO = 0.99;
/** A rare Table Scramble reports itself as TABLE FAULT AT $0018: one in this many. */
export const SELF_FAULT_ONE_IN = 23;
/**
 * Style table damage ($0100–$0FFF, Rot at Drift). OFF until the Governor stops re-encoding Style
 * records decoded from Working Memory as legitimate writes (Threshold blend, Dice undo): with it on,
 * damage there would launder into the Clean Image and be saved, breaking rule 9.
 */
export const STYLE_TABLE_DAMAGE = true;
/** Offset of the 10-entry role → patch map in a sound chip's patch half (Address Slip target). */
export const ROLE_MAP_OFFSET = 0x020;
/** The HDR.videoGlitch byte each stage holds at least (the video chips scale it to their own look). */
export const VIDEO_GLITCH: readonly number[] = [0, 0, 48, 96, 160, 160];
/** Clock Slip values for the tick-divider byte: ¼×, ½×, 2×, 4×, ~8× (audio rate, nearly). */
const CLOCK_SLIPS = [43, 86, 170, 213, 255] as const;

// ───────────────────────────── Leash ─────────────────────────────

export const LeashLevel = { Locked: 0, Groove: 1, Drift: 2, Feral: 3 } as const;
/** Leash 0..1 → nearest named point (Locked 0, Groove 0.33, Drift 0.66, Feral 1). */
export function leashLevel(v: number): number {
  return v < 0.165 ? 0 : v < 0.495 ? 1 : v < 0.83 ? 2 : 3;
}

// ───────────────────────────── Stage selection ─────────────────────────────

export interface StageInputs {
  strangeness: number;
  /** Style's maximum Corruption 0..5. */
  styleMax: number;
  pressure: number;
  heat: number;
  crunch: number;
  nearParasite: boolean;
}

/** Strangeness → base stage (12 §Strangeness table), linear within each band. */
export function baseStage(s: number): number {
  if (!(s >= 0.1)) return 0; // Alone (and NaN)
  if (s < 0.3) return 0; // Sightings
  if (s < 0.55) return 1; // Residents
  if (s < 0.8) return Math.min(3, 2 + Math.floor(((s - 0.55) / 0.25) * 2)); // Contact 2..3
  return Math.min(5, 4 + Math.floor(((s - 0.8) / 0.2) * 2)); // Invaded 4..5
}

/** The natural stage: base, +1 (not stacked) for a raise, capped by the Style and this build. None at Alone. */
export function selectStage(i: StageInputs): number {
  if (!(i.strangeness >= 0.1)) return 0;
  const raise = i.pressure >= 4 || (i.heat >= MAX_MACRO && i.crunch >= MAX_MACRO) || i.nearParasite;
  const cap = Math.min(IMPLEMENTED_MAX_STAGE, Math.max(0, Math.min(5, i.styleMax | 0)));
  return Math.max(0, Math.min(cap, baseStage(i.strangeness) + (raise ? 1 : 0)));
}

// ───────────────────────────── Zones ─────────────────────────────

export interface Zone {
  name: string;
  /** [start, end) pairs. */
  ranges: readonly (readonly [number, number])[];
  /** First stage whose reach includes it (13 §The memory map). */
  stage: number;
  /** Loosest Leash level needed (LeashLevel). */
  leash: number;
  /** Relative chance for a Bit Flip / Stuck Bit. */
  weight: number;
  /** Healed by WorkingMemory (pins mean something only there). */
  heals: boolean;
  size: number;
}

const slotRange = (slot: number): [number, number] => [PROGRAM_BASE + slot * PROGRAM_SLOT_BYTES, PROGRAM_BASE + (slot + 1) * PROGRAM_SLOT_BYTES];
const KEEPER_SLOTS: readonly number[] = KEEPER_PROGRAM_SLOTS;
function programRanges(keeper: boolean): [number, number][] {
  const out: [number, number][] = [];
  for (let s = 0; s < 32; s++) if (KEEPER_SLOTS.includes(s) === keeper) out.push(slotRange(s));
  return out;
}
function zone(name: string, ranges: [number, number][], stage: number, leash: number, weight: number, heals = true): Zone {
  let size = 0;
  for (const [a, b] of ranges) size += b - a;
  return { name, ranges, stage, leash, weight, heals, size };
}

const LL = LeashLevel;
/** Zone indices (stable). */
export const Z = { patches: 0, shared: 1, video: 2, clock: 3, dac: 4, programs: 5, keeper: 6, style: 7, laws: 8, governor: 9, scratch: 10, energies: 11 } as const;
export const ZONES: readonly Zone[] = [
  zone('patches', [[PATCH_A, PATCH_B + 0x1000]], 1, LL.Locked, 4),
  zone('shared', [[PALETTE_BASE, PALETTE_BASE + PALETTE_COLOURS * PALETTE_BYTES]], 1, LL.Locked, 2),
  // The whole video region is its outer bound; damage lands only in the seated chips' tables in their banks (28, `videoReach`).
  zone('video', [[0x7000, 0xc000]], 2, LL.Locked, 1),
  zone('clock', [[HDR.tickDivider, HDR.tickDivider + 1], [HDR.videoGlitch, HDR.videoGlitch + 1]], 2, LL.Groove, 0.25),
  zone('dac', [[DAC_BASE, DAC_BASE + DAC_PAGES * DAC_PAGE]], 3, LL.Locked, 1, false),
  zone('programs', programRanges(false), 3, LL.Groove, 4),
  zone('keeper', programRanges(true), 3, LL.Drift, 1),
  zone('style', [[STYLE_A, STYLE_A + STYLE_RECORD_BYTES], [STYLE_B, STYLE_B + STYLE_RECORD_BYTES]], 3, LL.Drift, STYLE_TABLE_DAMAGE ? 1 : 0),
  zone('laws', [[LAWS_BASE, L.time], [L.time + 1, L.restitutionFloor + 1]], 3, LL.Drift, 1),
  zone('governor', [[G.grid, G.beatsPerBar], [G.key, GOV_END]], 4, LL.Feral, 2),
  zone('scratch', [[SCRATCH_SHARED_DELTA + SCRATCH_SHARED_DELTA_BYTES, MEM_SIZE]], 4, LL.Feral, 1, false),
  // Stream energy recipes (27): a garbled energy moves and sounds stranger, and heals like the Laws.
  zone('energies', [[ENERGY_BASE, ENERGY_END], [ENERGY_ROW2_BASE, ENERGY_ROW2_END]], 3, LL.Drift, 0.5),
];

/** True if a zone can be hit at this stage and Leash level. */
export function zoneInReach(z: Zone, stage: number, leash: number): boolean {
  return z.weight > 0 && stage >= z.stage && leash >= z.leash;
}

/** Every [start, end) range damage may land in at this stage and Leash level (tests, fuzzing, X-Ray). */
export function reachRanges(stage: number, leash: number): [number, number][] {
  const out: [number, number][] = [];
  for (const z of ZONES) if (zoneInReach(z, stage, leash)) for (const [a, b] of z.ranges) out.push([a, b]);
  return out;
}

/** Bytes damage can never reach (tests assert this). */
export const NEVER_DAMAGED: readonly (readonly [number, number])[] = [
  [HDR.magic, HDR.magic + 4],
  [HDR.corruptionStage, HDR.corruptionStage + 1],
  [HDR.chipCount, HDR.splitA + 1],
  [HDR.videoBank, HDR.videoSeated + 1],
  [L.leash, L.strangeness + 1],
  [L.time, L.time + 1],
  [G.beatsPerBar, G.bpm + 1],
];

// ───────────────────────────── Effects ─────────────────────────────

/** Effect weights by stage (index = Effect id). Stage 1 is Bit Flips only ("rare, brief Bit Flips"). */
const EFFECT_WEIGHTS: readonly (readonly number[])[] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [1, 0, 0, 0, 0, 0, 0, 0],
  [3, 3, 1, 0, 0, 1, 0, 0],
  [3, 2, 1, 3, 4, 1, 1, 0],
  [2, 2, 1, 3, 6, 1, 1, 3],
  [2, 2, 1, 3, 6, 1, 1, 3],
];

// ───────────────────────────── Engine ─────────────────────────────

export interface CorruptionOptions {
  /** Sim-side Working Memory (with a Clean Image). */
  wm: WorkingMemory;
  sampleRate: number;
  /** Events out (Evt.corruptionStage, Evt.damage, Evt.fault, Evt.dejaVu, Evt.boot). Optional. */
  flash?: FlashWriter | null;
  /** Bars for pins and Déjà vu. Without one, 120 bpm in 4/4 from time 0. */
  transport?: Transport | null;
  seed?: number;
}

export class CorruptionEngine {
  readonly wm: WorkingMemory;
  readonly sampleRate: number;
  private readonly clean: Uint8Array;
  private readonly flash: FlashWriter | null;
  private readonly transport: Transport | null;
  private s: number;

  /** Chip Report Pressure (1..4). SimCore sets it from the report each step. */
  pressure = 1;
  /** Set by the Visitors when a Parasite is near the player's matter (+1 raise). */
  nearParasite = false;
  /** Stress button held: damage at stage 3's rate whatever the Strangeness (still inside the Leash). */
  stress = false;

  private forced: number | null = null;
  private natural = 0;
  private effective = 0;
  private reported = -1;
  private budget = 0;
  private lastT = -1;
  private damageTokens = 0;
  private nextFaultAt = 0;
  private nextBar = -1;
  private bar = 0;
  private lastDejaVuBar = -1e9;
  /** Sample time of the scheduled (or last) Déjà vu, 0 if none. */
  dejaVuTime = 0;
  private healAcc = 0;
  private tableAddr = 0;
  private tableLen = 1;
  /** The seated video chips' table ranges this hit (28): up to one per bank, from the Clean Image's directory. */
  private readonly vStart = new Int32Array(2);
  private readonly vEnd = new Int32Array(2);
  private vCount = 0;
  private vSize = 0;

  // ── Fake Crash ──
  /** Sample times of the scheduled (or running) Fake Crash, 0 when there is none. */
  crashStart = 0;
  crashEnd = 0;
  /** The crash ends with a reboot (false once a Reseat has taken over). */
  private crashReboot = false;
  private lastCrashBar = -1e9;
  /** Socket requests waiting for `drainRequests` (fixed, allocation-free). */
  private readonly rq = new Float64Array(4 * 5);
  private nrq = 0;

  /** Diagnostics: damaging writes and effects so far, and writes per zone. */
  readonly stats = { writes: 0, effects: new Uint32Array(8), zoneWrites: new Uint32Array(ZONES.length), dejaVus: 0, faults: 0, crashes: 0, reboots: 0, overwrites: 0 };

  private readonly zoneW = new Float64Array(ZONES.length);
  private readonly effW = new Float64Array(8);

  constructor(o: CorruptionOptions) {
    if (!o.wm.clean) throw new Error('CorruptionEngine is Sim-side only (needs the Clean Image)');
    this.wm = o.wm;
    this.clean = o.wm.clean;
    this.sampleRate = o.sampleRate;
    this.flash = o.flash ?? null;
    this.transport = o.transport ?? null;
    this.s = ((o.seed ?? 23) ^ 0xc0de17) >>> 0;
  }

  // ── Controls ──

  /** Force a stage 0..5 (crawler, tests); null follows Strangeness again. */
  setStage(n: number | null): void {
    this.forced = n === null || !Number.isFinite(n) ? null : Math.max(0, Math.min(5, Math.round(n)));
  }
  setStress(on: boolean): void {
    this.stress = !!on;
  }
  /** The stage in effect now (what HDR.corruptionStage and SH.corruptionStage show). */
  get stage(): number {
    return this.effective;
  }
  /** The stage Strangeness and the raises ask for (before Stress and setStage). */
  get naturalStage(): number {
    return this.natural;
  }
  /** The Leash level containing damage now (from the Clean Image: the player's real setting). */
  get leash(): number {
    return leashLevel(decUnit(this.clean[L.leash]));
  }
  /** The active Style's heal multiplier (1, ¼ Glitch, 1/10 Ambient). */
  get healMul(): number {
    return decHealMul(this.clean[STYLE_A + SR.healDiv]);
  }
  get styleMax(): number {
    return decMaxCorruption(this.clean[STYLE_A + SR.maxCorruption]);
  }

  /** Healing bytes for this step: `base` (23 per chip tick) × the Style's multiplier, fractions carried. */
  healBytes(base: number): number {
    this.healAcc += Math.max(0, base) * this.healMul;
    const n = Math.floor(this.healAcc);
    this.healAcc -= n;
    return n;
  }

  /** Standalone healing (callers without SimCore). */
  heal(t: number, base = 23): number {
    return this.wm.heal(this.healBytes(base), t);
  }

  /** Full restore now (SimCore's Governor does this itself on the next downbeat). Clears pins; boot chime. */
  reseat(t: number): void {
    this.onReseat(t);
    this.wm.reseat();
    this.budget = 0;
    this.flash?.event(Evt.boot, t, 0, 0, 0, -1, -1, 0);
  }

  /**
   * A Reseat was asked for at time `t` (it lands on the next downbeat, with its own boot and Op.reset, which also
   * silences the buzz). A Fake Crash not yet started is called off; a running one ends on that downbeat, without
   * a second reboot.
   */
  onReseat(t: number): void {
    if (this.crashEnd <= 0) return;
    const at = t >= 0 && Number.isFinite(t) ? t : Math.max(0, this.lastT);
    if (at < this.crashStart) {
      this.crashStart = 0;
      this.crashEnd = 0;
      this.crashReboot = false;
      return;
    }
    const spb = this.samplesPerBar();
    let db = this.transport ? this.transport.nextDownbeat(at) : Math.ceil(at / spb) * spb;
    if (db <= at) db = this.transport ? this.transport.nextDownbeat(at + 1) : db + spb;
    if (db < this.crashEnd) this.crashEnd = db;
    this.crashReboot = false;
  }

  /** True while a Fake Crash holds sample time `t`. */
  crashing(t: number): boolean {
    return this.crashEnd > 0 && t >= this.crashStart && t < this.crashEnd;
  }

  /** Send the socket requests this engine has queued (Fake Crash buzz, reboot chime). Call once per step. */
  drainRequests(w: RequestWriter | null): void {
    const q = this.rq;
    if (w) for (let i = 0; i < this.nrq; i++) w.system(q[i * 5], q[i * 5 + 1], -1, q[i * 5 + 2], q[i * 5 + 3], q[i * 5 + 4]);
    this.nrq = 0;
  }

  private request(t: number, op: number, a: number, b: number, c: number): void {
    if (this.nrq >= 4) return;
    const q = this.rq;
    const o = this.nrq++ * 5;
    q[o] = t;
    q[o + 1] = op;
    q[o + 2] = a;
    q[o + 3] = b;
    q[o + 4] = c;
  }

  // ── Step ──

  /**
   * Advance to sample time `t` (end of this Sim step). `active` false (before the first touch, Hold)
   * pauses damage and Déjà vu, but the stage byte stays current. `report` = the Chip Report (Pressure).
   */
  step(t: number, active = true, report: Float64Array | null = null): void {
    if (report && report.length > RH.pressure) {
      const p = report[RH.pressure];
      if (Number.isFinite(p)) this.pressure = p;
    }
    const c = this.clean;
    this.natural = selectStage({
      strangeness: decUnit(c[L.strangeness]),
      styleMax: this.styleMax,
      pressure: this.pressure,
      heat: decUnit(c[L.heat]),
      crunch: decUnit(c[L.crunch]),
      nearParasite: this.nearParasite,
    });
    let st = this.forced ?? this.natural;
    if (this.stress) st = Math.max(st, 3);
    // On a Leash tighter than 0.5 the Keeper's beat comes first: Mutiny plays instead of the Fake Crash (13).
    if (st === 5 && decUnit(c[L.leash]) < CRASH_MIN_LEASH) st = 4;
    this.effective = st;
    if (st !== this.reported || this.wm.mem[HDR.corruptionStage] !== st) {
      if (st !== this.reported) this.flash?.event(Evt.corruptionStage, t, 0, 0, 0, -1, st, 0);
      this.reported = st;
      this.wm.writeLegit(HDR.corruptionStage, st);
    }

    const dt = this.lastT < 0 ? 0 : Math.max(0, Math.min(t - this.lastT, this.sampleRate * 0.25));
    this.lastT = t;
    if (!active) {
      this.nextBar = -1;
      // Hold or not started: a crash not yet begun is called off. One already running still reboots on time.
      if (this.crashEnd > 0 && t < this.crashStart) this.crashStart = this.crashEnd = 0;
      if (this.crashEnd > 0 && t >= this.crashEnd) this.endCrash(this.crashEnd);
      return;
    }
    this.bars(t);
    // The machine is "down": no damage while the Fake Crash holds (the reboot reseats anyway).
    if (this.crashing(t)) {
      this.budget = 0;
      return;
    }
    if (st <= 0) {
      this.budget = 0;
      return;
    }
    const sec = dt / this.sampleRate;
    const rate = STAGE_RATES[st];
    this.budget += rate * sec * 2 * this.rand(); // mean = rate; Flicker's hits don't land on a metronome
    if (this.budget > rate * 0.25 + 2) this.budget = rate * 0.25 + 2;
    this.damageTokens = Math.min(4, this.damageTokens + DAMAGE_EVENTS_PER_S * sec);
    const leash = this.leash;
    // The picture breaks with the sound, within the Leash. Healing keeps pulling this byte down; damage can push it higher.
    if (zoneInReach(ZONES[Z.clock], st, leash) && this.wm.mem[HDR.videoGlitch] < VIDEO_GLITCH[st]) this.wm.writeDamage(HDR.videoGlitch, VIDEO_GLITCH[st]);
    let guard = 0;
    while (this.budget >= 1 && guard++ < 256) this.budget -= Math.max(1, this.hit(st, leash, t));
  }

  /** Snapshot fields: stage, Stress and the Déjà vu time. */
  writeSnapshot(h: Float64Array): void {
    h[SH.corruptionStage] = this.effective;
    h[SH.stress] = this.stress ? 1 : 0;
    h[SH.dejaVuTime] = this.dejaVuTime;
    // The renderer shows the Fake Crash while the audible time is inside it (snapshots are read at audible time).
    h[SH.stagedUntil] = this.crashing(this.lastT) ? this.crashEnd : 0;
  }

  /** Whether a Fake Crash may be scheduled now, at this (forced or natural) stage. */
  private crashAllowed(st: number): boolean {
    if (st < 5) return false;
    if (decUnit(this.clean[L.leash]) < CRASH_MIN_LEASH) return false; // tighter: Mutiny instead
    if (this.forced === null && !(decUnit(this.clean[L.strangeness]) >= CRASH_MIN_STRANGENESS)) return false;
    return this.bar - this.lastCrashBar >= CRASH_EVERY_BARS;
  }

  /** The reboot: Working Memory back to the Clean Image, boot screen and chime on the downbeat. */
  private endCrash(at: number): void {
    const reboot = this.crashReboot;
    this.crashStart = 0;
    this.crashEnd = 0;
    this.crashReboot = false;
    if (!reboot) return;
    this.wm.reseat();
    this.budget = 0;
    this.stats.reboots++;
    this.flash?.event(Evt.boot, at, 0, 0, 0, -1, BOOT_FAKE_CRASH, 0); // a = BOOT_FAKE_CRASH: the UI shows the warm-start boot screen
    this.request(at, SocketOp.chime, 0, 0, 0);
  }

  // ── Internals ──

  private rand(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let x = this.s;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }
  private int(n: number): number {
    return Math.min(n - 1, Math.floor(this.rand() * n));
  }

  private samplesPerBar(): number {
    return this.transport ? this.transport.samplesPerBar : 2 * this.sampleRate;
  }

  /** Bar lines: Déjà vu decisions (one bar ahead, so audio and video get warning). */
  private bars(t: number): void {
    const tr = this.transport;
    const spb = this.samplesPerBar();
    if (this.nextBar < 0) this.nextBar = tr ? tr.nextDownbeat(t) : Math.ceil(t / spb) * spb;
    let guard = 0;
    while (t >= this.nextBar && guard++ < 64) {
      const bt = this.nextBar;
      this.nextBar = tr ? tr.nextDownbeat(bt) : bt + spb;
      this.bar++;
      if (this.crashEnd > 0 && bt >= this.crashEnd) this.endCrash(this.crashEnd);
      // Déjà vu and the Fake Crash go by the natural (or forced) stage, not Stress: the Stress button is a control experiment.
      const st = this.forced ?? this.natural;
      if (this.crashEnd <= 0 && this.crashAllowed(st) && this.rand() < CRASH_CHANCE) {
        // Decided a bar ahead, so audio and video get warning; never on top of a Déjà vu.
        const start = this.nextBar;
        if (!(this.dejaVuTime >= start - 1 && this.dejaVuTime < start + 3 * spb)) {
          let end = tr ? tr.nextDownbeat(start) : start + spb;
          if (this.rand() < 0.5) end = tr ? tr.nextDownbeat(end) : end + spb;
          this.crashStart = start;
          this.crashEnd = end;
          this.crashReboot = true;
          this.lastCrashBar = this.bar + 1;
          this.stats.crashes++;
          const loop = Math.round(Math.max(CRASH_LOOP_MIN_S * this.sampleRate, Math.min(CRASH_LOOP_MAX_S * this.sampleRate, spb * CRASH_LOOP_BAR_FRACTION)));
          this.request(start, SocketOp.fakeCrash, end - start, loop, CRASH_LEVEL);
          continue;
        }
      }
      if (this.crashEnd > 0 && this.nextBar <= this.crashEnd + spb) continue; // no Déjà vu inside or just after a crash
      if (st >= 2 && this.bar - this.lastDejaVuBar >= DEJA_VU_BARS && this.rand() < DEJA_VU_CHANCE[st]) {
        this.lastDejaVuBar = this.bar + 1;
        this.dejaVuTime = this.nextBar;
        this.stats.dejaVus++;
        this.flash?.event(Evt.dejaVu, this.nextBar, 0, 0, 1, -1, this.samplesPerBar(), 0);
      }
    }
  }

  /** One effect. Returns bytes written. */
  private hit(stage: number, leash: number, t: number): number {
    const zw = this.zoneW;
    for (let i = 0; i < ZONES.length; i++) zw[i] = zoneInReach(ZONES[i], stage, leash) ? ZONES[i].weight : 0;
    // Video damage reaches only a seated chip's tables (28): no seated tables (Nebula), no video damage.
    if (zw[Z.video] > 0 && this.videoReach() === 0) zw[Z.video] = 0;
    const ew = this.effW;
    const w = EFFECT_WEIGHTS[Math.min(5, stage)];
    let total = 0;
    for (let e = 0; e < 8; e++) {
      ew[e] = w[e] > 0 && this.eligible(e as EffectId, zw) ? w[e] : 0;
      total += ew[e];
    }
    let effect: EffectId = Effect.BitFlip;
    if (total > 0) {
      let r = this.rand() * total;
      for (let e = 0; e < 8; e++) {
        r -= ew[e];
        if (r < 0 && ew[e] > 0) {
          effect = e as EffectId;
          break;
        }
      }
    }
    let n = 0;
    let addr = -1;
    switch (effect) {
      case Effect.AddressSlip: {
        const half = this.clean[HDR.chipCount] >= 2 && this.rand() < 0.5 ? PATCH_B : PATCH_A;
        const map = half + ROLE_MAP_OFFSET;
        // Below Drift the Keeper keeps its own patch (13: "the Keeper is protected").
        const lo = leash >= LL.Drift ? 0 : 1;
        const dst = lo + this.int(10 - lo);
        let src = this.int(9);
        if (src >= dst) src++;
        addr = map + dst;
        n = this.put(addr, this.wm.mem[map + src], effect, t);
        if (n === 0) n = this.put(addr, this.wm.mem[addr] ^ (1 << this.int(3)), effect, t);
        break;
      }
      case Effect.StuckBit: {
        addr = this.pickAddr(zw, true);
        if (addr < 0) break;
        const bit = 1 << this.int(8);
        const v = this.wm.mem[addr] ^ bit;
        n = this.put(addr, v, effect, t);
        this.wm.pins.set(addr, t + STUCK_BARS * this.samplesPerBar());
        break;
      }
      case Effect.TableScramble: {
        this.pickTable(zw);
        const a0 = this.tableAddr;
        const len = this.tableLen;
        addr = a0;
        const swaps = 1 + this.int(3);
        for (let k = 0; k < swaps; k++) {
          const i = a0 + this.int(len);
          const j = a0 + this.int(len);
          const m = this.wm.mem;
          const vi = m[i];
          const vj = m[j];
          if (vi === vj) continue;
          n += this.put(i, vj, effect, t);
          n += this.put(j, vi, effect, t);
        }
        if (this.int(SELF_FAULT_ONE_IN) === 0) addr = SELF_FAULT_ADDR;
        break;
      }
      case Effect.ProgramRot: {
        const z = zw[Z.keeper] > 0 && this.rand() < zw[Z.keeper] / (zw[Z.keeper] + zw[Z.programs]) ? Z.keeper : Z.programs;
        const zr = ZONES[z].ranges;
        const s0 = zr[this.int(zr.length)][0];
        if (stage >= 4 && this.rand() < MUTINY_OVERWRITE_CHANCE) {
          // Mutiny: programs at war. A run of this slot is copied over its neighbour's code, if that neighbour is in reach.
          const slot = (s0 - PROGRAM_BASE) >> 8;
          const nb = (slot + (this.rand() < 0.5 ? 1 : 31)) & 31;
          const d0 = PROGRAM_BASE + nb * PROGRAM_SLOT_BYTES;
          const nbKeeper = nb === KEEPER_SLOTS[0] || nb === KEEPER_SLOTS[1];
          if (nbKeeper ? zw[Z.keeper] > 0 : zw[Z.programs] > 0) {
            const run = MUTINY_RUN_MIN + this.int(MUTINY_RUN_MAX - MUTINY_RUN_MIN + 1);
            const off = this.int(64);
            const so = this.int(64);
            addr = d0 + off;
            for (let k = 0; k < run; k++) n += this.put(d0 + ((off + k) & 255), this.wm.mem[s0 + ((so + k) & 255)], effect, t);
            this.stats.overwrites++;
            break;
          }
        }
        const bytes = 1 + this.int(3);
        addr = s0;
        for (let k = 0; k < bytes; k++) {
          // Mostly the program's first 64 bytes, where code lives; operands nudged, sometimes rewritten.
          const a = s0 + (this.rand() < 0.85 ? this.int(64) : this.int(PROGRAM_SLOT_BYTES));
          const cur = this.wm.mem[a];
          const v = this.rand() < 0.6 ? cur + (this.rand() < 0.5 ? -1 : 1) * (1 + this.int(15)) : this.int(256);
          n += this.put(a, v, effect, t);
        }
        break;
      }
      case Effect.ClockSlip: {
        addr = HDR.tickDivider;
        n = this.put(addr, CLOCK_SLIPS[this.int(CLOCK_SLIPS.length)], effect, t);
        break;
      }
      case Effect.LawLeak: {
        const zr = ZONES[Z.laws];
        addr = this.addrIn(zr, this.int(zr.size));
        const d = (this.rand() < 0.5 ? -1 : 1) * (8 + this.int(41));
        n = this.put(addr, this.wm.mem[addr] + d, effect, t);
        break;
      }
      case Effect.GovernorFault: {
        const zr = ZONES[Z.governor];
        addr = this.addrIn(zr, this.int(zr.size));
        const v = this.rand() < 0.5 ? this.wm.mem[addr] ^ (1 << this.int(8)) : this.int(256);
        n = this.put(addr, v, effect, t);
        break;
      }
      default: {
        addr = this.pickAddr(zw, false);
        if (addr < 0) break;
        n = this.put(addr, this.wm.mem[addr] ^ (1 << this.int(8)), Effect.BitFlip, t);
        effect = Effect.BitFlip;
      }
    }
    this.stats.effects[effect]++;
    if (addr >= 0) this.fault(effect, addr, t);
    return n;
  }

  private eligible(e: EffectId, zw: Float64Array): boolean {
    switch (e) {
      case Effect.AddressSlip:
        return zw[Z.patches] > 0;
      case Effect.StuckBit:
      case Effect.BitFlip:
        return true;
      case Effect.TableScramble:
        return zw[Z.patches] > 0 || zw[Z.shared] > 0;
      case Effect.ProgramRot:
        return zw[Z.programs] > 0 || zw[Z.keeper] > 0;
      case Effect.ClockSlip:
        return zw[Z.clock] > 0;
      case Effect.LawLeak:
        return zw[Z.laws] > 0;
      case Effect.GovernorFault:
        return zw[Z.governor] > 0;
    }
    return false;
  }

  private addrIn(z: Zone, off: number): number {
    let o = off;
    for (const [a, b] of z.ranges) {
      if (o < b - a) return a + o;
      o -= b - a;
    }
    return z.ranges[0][0];
  }

  /** A byte in a zone in reach, by zone weight. `healing` = healing zones only (pins). */
  private pickAddr(zw: Float64Array, healing: boolean): number {
    let total = 0;
    for (let i = 0; i < ZONES.length; i++) if (!healing || ZONES[i].heals) total += zw[i];
    if (total <= 0) return -1;
    let r = this.rand() * total;
    for (let i = 0; i < ZONES.length; i++) {
      if (healing && !ZONES[i].heals) continue;
      r -= zw[i];
      if (r < 0 && zw[i] > 0) return i === Z.video ? this.videoAddr(this.int(ZONES[i].size)) : this.addrIn(ZONES[i], this.int(ZONES[i].size));
    }
    return -1;
  }

  /**
   * The seated video chips' table ranges (28 video banks), read from the Clean Image's bank directory (never live
   * memory, so damage can't widen its own reach). Returns their total size.
   */
  private videoReach(): number {
    const c = this.clean;
    // Unmanaged memory (no Sim seating chips: a bare engine in a test) has no seated video tables.
    const seated = (c[HDR.videoSeated] & 0xf0) === VIDEO_BANKS_MANAGED ? c[HDR.videoSeated] : 0;
    let n = 0;
    let size = 0;
    for (let b = 0 as 0 | 1; b < 2; b = (b + 1) as 0 | 1) {
      const tag = c[HDR.videoBank + b];
      if (!(seated & (1 << b)) || tag === 0) continue;
      const r = videoMemoryIn(tag - 1, b);
      if (!r) continue;
      this.vStart[n] = r[0];
      this.vEnd[n] = r[1];
      size += r[1] - r[0];
      n++;
    }
    this.vCount = n;
    this.vSize = size;
    return size;
  }

  /** The byte at `off` (any non-negative number, wrapped) across the seated video ranges. Call after `videoReach`. */
  private videoAddr(off: number): number {
    let o = off % Math.max(1, this.vSize);
    for (let k = 0; k < this.vCount; k++) {
      const len = this.vEnd[k] - this.vStart[k];
      if (o < len) return this.vStart[k] + o;
      o -= len;
    }
    return this.vStart[0];
  }

  /** A table window for Table Scramble: a patch (64 B), a palette (96 B), a video row (64 B), a scale (Feral). */
  private pickTable(zw: Float64Array): void {
    const opts = this.effW; // reuse: 0 patches, 1 shared, 2 video, 3 scales
    opts[0] = zw[Z.patches] > 0 ? 3 : 0;
    opts[1] = zw[Z.shared] > 0 ? 2 : 0;
    opts[2] = zw[Z.video] > 0 ? 1 : 0;
    opts[3] = zw[Z.governor] > 0 ? 1 : 0;
    const total = opts[0] + opts[1] + opts[2] + opts[3];
    let r = this.rand() * total;
    let k = 0;
    for (; k < 3; k++) {
      r -= opts[k];
      if (r < 0 && opts[k] > 0) break;
    }
    if (opts[k] <= 0) k = 0;
    if (k === 1) {
      this.tableAddr = PALETTE_BASE + this.int(PALETTE_COLOURS) * PALETTE_BYTES;
      this.tableLen = PALETTE_BYTES;
    } else if (k === 2) {
      // A 64-byte row of a seated chip's table (28), cut short at the table's end.
      const a = this.videoAddr(this.int(0x5000 / 64) * 64);
      let end = a + 64;
      for (let q = 0; q < this.vCount; q++) if (a >= this.vStart[q] && a < this.vEnd[q]) end = Math.min(end, this.vEnd[q]);
      this.tableAddr = a;
      this.tableLen = Math.max(1, end - a);
    } else if (k === 3) {
      this.tableAddr = G.scales + 1 + this.int(9) * SCALE_SLOT;
      this.tableLen = SCALE_SLOT - 1;
    } else {
      this.tableAddr = PATCH_A + this.int(0x2000 / 64) * 64;
      this.tableLen = 64;
    }
  }

  /** The one damaging write. Returns 1 if the byte changed. */
  private put(addr: number, v: number, effect: EffectId, t: number): number {
    const a = addr & 0xffff;
    const b = ((v % 256) + 256) % 256;
    if (this.wm.mem[a] === b) return 0;
    this.wm.writeDamage(a, b);
    this.stats.writes++;
    for (let i = 0; i < ZONES.length; i++) {
      const z = ZONES[i];
      for (const [s, e] of z.ranges) if (a >= s && a < e) this.stats.zoneWrites[i]++;
    }
    if (this.flash && this.damageTokens >= 1) {
      this.damageTokens--;
      this.flash.event(Evt.damage, t, 0, 0, 0, effect, a, b);
    }
    return 1;
  }

  /** Fault display: header bytes (as damage, so they heal) and Evt.fault, at most every 1–2 bars. */
  private fault(effect: EffectId, addr: number, t: number): void {
    if (t < this.nextFaultAt) return;
    this.nextFaultAt = t + this.samplesPerBar() * (1 + this.rand());
    const code = FAULT_FOR_EFFECT[effect];
    this.wm.writeDamage(HDR.faultA, code);
    this.wm.writeDamage(HDR.faultB, (addr >> 8) & 255);
    this.stats.faults++;
    this.flash?.event(Evt.fault, t, 0, 0, 0, -1, code, addr & 0xffff);
  }
}
