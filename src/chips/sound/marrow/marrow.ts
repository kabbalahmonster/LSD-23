/**
 * Marrow: subtractive hybrid (design/15, 16). Digital counters (saw, triangle, pulse, noise and their odd
 * combinations; mild aliasing welcome) into ONE state-variable filter, slightly different on every installation.
 * A 50 Hz driver tick.
 *
 * Its 23 are circuit units. The filter costs 8, permanently. A voice's units set what it can do:
 *   5 (Full, Keeper)  every wave and combination, pulse-width wobble, a detuned second counter, ring and sync
 *   3 (Medium)        one plain wave, through the filter, no modulation
 *   1 (Thin)          a plain square past the filter (noise roles jump its pitch every tick), but for its turn at Share
 * Three Full voices plus the filter is exactly 23.
 *
 * The one filter. There is one cutoff and one resonance, and every routed voice pulls on them: the target is the
 * average of what the voices ask for, weighted by loudness × grip, so a kick lurches the pad under it and an acid
 * line drags whatever's sounding. One filter envelope, thrown by whoever struck last. Each role reads the output it
 * wants (low, band or high), as a real state-variable filter offers them all at once.
 *
 * Why the state is per role bus and per side: a linear filter's output for a sum of inputs equals the sum of its
 * outputs for each input. So running the same coefficient trajectory once per bus IS one filter over the mix, and the
 * role buses (their mutes, levels and Auto-Engineer's slotting) stay exact. A test holds this to account.
 *
 * Silicon: a per-installation seed (ctx.silicon, from localStorage on the main thread, never in a Cartridge) curves
 * cutoff and adds a small offset. Absent, a fixed factory value is used, so offline renders are deterministic. It is
 * independent of ctx.seed, which belongs to the Cartridge.
 *
 * A share too small for the filter: below FILTER_MIN_SHARE (filter plus one Medium voice) the filter isn't fitted at
 * all. Every unit goes to oscillators, nothing is permanent, and every voice plays straight out.
 *
 * The universal laws (15 §How each law translates):
 *   collision  ring modulation on one voice, hard sync on the other, for the coupling's length (Full voices only)
 *   fusion     a voice re-claimed at a higher tier locks a second oscillator on, detuned, when units are spare
 *   thinning   loses wave options, then filter access
 *   sharing    the filter lurches: one voice at a time (Thin ones too, for their turn) gets all of it
 *   echo       the filter opens to the note and rings. No units, no copy
 * Crunch high: the filter drifts, then self-oscillates. Corruption: it goes wild (the same, harder) and heals.
 *
 * Everything musical is read from Working Memory each voice tick through safe decoders.
 * Real-time: no allocation after `init()`.
 */
import type { SoundChip, SoundChipDescriptor, ChipContext, RoleBuffers, ChipFrame } from '../../../audio/socket';
import { Role, Tier, SoundChipId, Pressure } from '../../../core/types';
import { RH, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, REPORT_VOICE_STRIDE, VF, UnitFlag } from '../../../core/protocol';
import { programSlotFor, HDR, PATCH_A, DAC_BASE, DAC_PAGE, DAC_PAGES, SCRATCH_SHARED_DELTA, SCRATCH_SHARED_DELTA_BYTES } from '../../../memory/map';
import { isUiBlipId } from '../../../audio/ids';
import { decodeTickDivider } from '../../../memory/decode';
import { TickMachine, TState, CODE_START } from '../../../memory/tick-machine';
import { UnitPool, PERMANENT } from '../../../audio/pool';
import { QUANTUM } from '../../../audio/quantum';
import { M_HEADER, M_ROLEMAP, M_WAVES, M_TIMBRE, M_PATCHES, M_PATCH_BYTES, MHH, MPF, W_SAW, W_TRI, W_PULSE, W_NOISE, dWidth, dOctave, dSweep, decEnum, decExp, decRange, decUnit } from './layout';
import { KIT_NAMES } from './kit';
import { MARROW_PATCH_TABLE } from './panel';

/** Voice slots (more than units, so Waiting can exceed the pool). */
export const MAXV = 64;
/** The filter's permanent cost. */
export const FILTER_UNITS = 8;
/** The smallest share that fits the filter: 8 plus one voice that can use it. */
export const FILTER_MIN_SHARE = FILTER_UNITS + 3;
/** The silicon seed when none is given (tests, the crawler, the offline renderer). */
export const SILICON_FACTORY = 0x23172317;

const K_NORMAL = 0;
/** Stress mode: A dorian. */
const STRESS_NOTES = [110, 164.81, 220, 261.63, 329.63, 392, 440, 493.88];
const K_SUB = 2;
const K_STRESS = 3;
const K_DAC = 4;
const K_UI = 5;
/** Inspector patch slots → Marrow patch of that role. */
const PATCH_SLOT_ROLE = [Role.Lead, Role.Bell, Role.Bass, Role.Pad, Role.Pluck, Role.Clang, Role.Hat, Role.Tom] as const;
const SLOT_RESERVE = 8;
const UI_MAX_STRENGTH = 0.1;
const CAPTURE_HZ = 4000;
const MAX_HZ = 10000;
const TICK_HZ = 50;
const SAW_K = 0.7;
const PULSE_K = 1.4;
/** Filter channels: role × side. */
const FCH = 20;
/** Samples between filter coefficient updates. */
const CTRL = 32;
const CV_MAX = 10; // octaves above 20 Hz
/** Ticks with nobody through the filter before it's damped (nothing may sing unseen: rule 1). */
const IDLE_TICKS = 15;
/** Ticks the filter stays with one voice at Share and Crush. */
const SHARE_TICKS = 3;

export const MARROW_DESC: SoundChipDescriptor = {
  id: SoundChipId.Marrow,
  key: 'marrow',
  name: 'Marrow',
  revision: 1,
  unitName: 'circuit unit',
  tickRate: TICK_HZ,
  tiers: { thin: 1, medium: 3, full: 5, keeper: 5 },
  keeperUnits: 5,
  pressureFree: 5,
  permanentUnits: FILTER_UNITS,
  singleWire: false,
  aux: [],
  kits: KIT_NAMES,
  patchNames: ['PULSE', 'BELL', 'ACID', 'WARM', 'PLUCK', 'CLANG', 'HISS', 'PING'],
  parameters: [
    { id: 'kit', label: 'Kit', addr: PATCH_A + M_HEADER + MHH.kit, min: 0, max: 2, decode: 'enum', options: [...KIT_NAMES] },
    { id: 'cutoff', label: 'Cutoff', addr: PATCH_A + M_HEADER + MHH.cutoff, min: -4, max: 4, decode: 'range' },
    { id: 'resonance', label: 'Resonance', addr: PATCH_A + M_HEADER + MHH.resonance, min: 0, max: 1.5, decode: 'range' },
    { id: 'sweep', label: 'Sweep', addr: PATCH_A + M_HEADER + MHH.sweep, min: 0, max: 2, decode: 'range' },
    { id: 'drift', label: 'Drift', addr: PATCH_A + M_HEADER + MHH.drift, min: 0, max: 3, decode: 'range' },
    { id: 'echo', label: 'Echo ring', addr: PATCH_A + M_HEADER + MHH.echoLevel, min: 0, max: 1, decode: 'range' },
  ],
  patchTable: MARROW_PATCH_TABLE,
  tickBrightness: 110,
  crunchMap: { low: 'A cool chip: the filter holds still, on its own curve', high: 'A hot chip: the filter drifts and sings by itself' },
  laws: {
    coupling: 'Ring modulation on one voice, hard sync on the other',
    thinning: '5 → 3 → 1 units: every wave and combination, then one plain wave, then a square past the filter',
    sharing: 'The filter lurches from voice to voice',
    echo: 'The filter opens and rings',
  },
};

/** Largest tier cost that leaves room for one more voice, for a Keeper on a small pool. */
function keeperFor(pool: number): number {
  if (pool >= 6) return 5;
  if (pool >= 4) return 3;
  return pool >= 1 ? 1 : 0;
}

export class Marrow implements SoundChip {
  readonly desc = MARROW_DESC;

  private sr = 48000;
  private mem!: Uint8Array;
  private base = PATCH_A;
  private half: 0 | 1 = 0;
  private unitOffset = 0;
  tm!: TickMachine;
  pool!: UnitPool;
  /** Is the filter on this share? */
  filterFitted = true;

  private tickHz = TICK_HZ;
  private spt = 960;
  private gTicks = 0;
  private lfoPh = 0;
  private lfoVal = 0;
  private hold = false;
  private crunch = 0;
  private stress = false;
  private kG = 0;
  private stamp = 0;
  private rng = 0x2323;
  private kitSel = 0;
  private sharedOff = 0;

  // voices (SoA)
  private vOn = new Uint8Array(MAXV);
  private vId = new Float64Array(MAXV);
  private vHome = new Uint8Array(MAXV);
  private vRole = new Uint8Array(MAXV);
  private vKind = new Uint8Array(MAXV);
  private vHeld = new Uint8Array(MAXV);
  private vStarted = new Uint8Array(MAXV);
  private vRecipe = new Uint8Array(MAXV);
  private vReleasing = new Uint8Array(MAXV);
  private vInPool = new Uint8Array(MAXV);
  private vSubAllowed = new Uint8Array(MAXV);
  private vSince = new Uint16Array(MAXV);
  private vOneShot = new Int16Array(MAXV);
  private vPatch = new Int8Array(MAXV).fill(-1);
  private vFused = new Uint8Array(MAXV);
  private vBaseHz = new Float32Array(MAXV);
  private vGlide = new Float32Array(MAXV);
  private vLogHz = new Float64Array(MAXV);
  private vStrength = new Float32Array(MAXV);
  private vEnv = new Float32Array(MAXV);
  private vSus = new Float32Array(MAXV);
  private vSusH = new Float32Array(MAXV);
  private vPan = new Float32Array(MAXV);
  private vGainMul = new Float32Array(MAXV);
  private vTicks = new Float64Array(MAXV);
  private vSweep = new Float32Array(MAXV);
  private vSweepN = new Uint16Array(MAXV);
  private vAmp = new Float32Array(MAXV);
  private vHarsh = new Float32Array(MAXV);
  private vHz = new Float32Array(MAXV);
  /** Coupling: partner, ticks left, mode (1 ring, 2 sync), depth. */
  private vCpl = new Int16Array(MAXV).fill(-1);
  private vCplTicks = new Int16Array(MAXV);
  private vCplMode = new Uint8Array(MAXV);
  private vCplD = new Float32Array(MAXV);
  // what this voice asks of the filter
  private vRouted = new Uint8Array(MAXV);
  private vReq = new Float32Array(MAXV);
  private vReqRes = new Float32Array(MAXV);
  private vReqW = new Float32Array(MAXV);
  // render state
  private vBits = new Uint8Array(MAXV);
  private vPh = new Float64Array(MAXV);
  private vInc = new Float64Array(MAXV);
  private vIncMul = new Float64Array(MAXV).fill(1);
  private vW = new Float32Array(MAXV);
  private vG = new Float32Array(MAXV);
  private vGT = new Float32Array(MAXV);
  private vDL = new Float32Array(MAXV);
  private vDR = new Float32Array(MAXV);
  private vSL = new Float32Array(MAXV);
  private vSR = new Float32Array(MAXV);
  private vPh2 = new Float64Array(MAXV);
  private vRatio2 = new Float64Array(MAXV).fill(1);
  private vG2 = new Float32Array(MAXV);
  private vG2T = new Float32Array(MAXV);
  /** Second counter's balance: 0 = same side as the voice, 1 = the other side (fused). */
  private vWide = new Uint8Array(MAXV);
  private vShPh = new Float64Array(MAXV);
  private vShInc = new Float64Array(MAXV);
  private vLfsr = new Int32Array(MAXV).fill(0x7ffff8);
  private vNOut = new Uint8Array(MAXV);
  private vNPh = new Float64Array(MAXV);
  private vNInc = new Float64Array(MAXV);
  private vSubHp = new Float32Array(MAXV);

  // ── the one filter ──
  private sendBufs: Float32Array[] = [];
  private sDirty = new Uint8Array(FCH);
  private ic1 = new Float64Array(FCH);
  private ic2 = new Float64Array(FCH);
  private pingPend = new Float32Array(FCH);
  private tap = new Uint8Array(10);
  private ctrlLeft = 0;
  private ctrlHz = 1500;
  private cv = 6; // octaves above 20 Hz, smoothed
  private rNow = 0.2; // resonance 0..1, smoothed
  private fHz = 1200;
  private a1 = 1;
  private a2 = 0;
  private a3 = 0;
  private k = 2;
  private ig = 1;
  private bpK = 1;
  private lim = 1;
  private fEnv = 0; // octaves
  private fEnvK = 0.99;
  private tReq = 6;
  private tRes = 0.2;
  private tW = 0;
  private fDirty = true;
  private sendAmp = 0;
  private idle = IDLE_TICKS;
  /** At Share and Crush, the one voice the filter belongs to for now; it may be Thin. */
  private shareVoice = -1;
  private shareWait = 0;
  private driftPh = 0;
  private driftPh2 = 0;
  private driftWalk = 0;
  private driftNow = 0;
  private wildNow = 0;
  // echo: the filter opens and rings
  private eDelay = 0;
  private eRole = 0;
  private eCv = 0;
  private eLevel = 0;
  private ePan = 0;
  private eW = 0;
  private eReq = 0;
  // silicon
  private silCurve = new Float32Array(CV_MAX * 16 + 2);
  private silRes = 0;
  private silSlew = 1;
  private silDrift = 1;

  // output stage
  private osXL = 0;
  private osXR = 0;
  private osYL = 0;
  private osYR = 0;

  // DAC
  private dacVoice = -1;
  private dacAddr = 0;
  private dacLen = 0;
  private dacPos = 0;
  private dacInc = 0;
  private dacLevel = 0;
  private dacOwner = -1;
  private dacOwn = true;
  // capture
  private capRole = -1;
  private capAddr = 0;
  private capLen = 0;
  private capPos = 0;
  private capAcc = 0;
  private capCount = 0;
  private capDiv = 12;

  setTables(mem: Uint8Array): void {
    this.mem = mem;
    this.tm.mem = mem;
  }

  init(ctx: ChipContext): void {
    this.sr = ctx.sampleRate;
    this.mem = ctx.mem;
    this.base = ctx.patchBase;
    this.half = ctx.half;
    this.unitOffset = ctx.unitOffset;
    this.tm = new TickMachine(MAXV, ctx.mem, ctx.poked, ctx.seed ^ 0x3a44);
    // Built with all 23 whatever the share is: setUnits moves the share at run time without allocating.
    this.pool = new UnitPool({
      units: 23,
      tiers: MARROW_DESC.tiers,
      keeperUnits: MARROW_DESC.keeperUnits,
      pressureFree: MARROW_DESC.pressureFree,
      permanentUnits: FILTER_UNITS,
      maxVoices: MAXV,
      tickHz: TICK_HZ,
    });
    if (ctx.units < 23) this.setUnits(ctx.units);
    this.kG = 1 - Math.exp(-1 / (0.0005 * this.sr));
    this.capDiv = Math.max(1, Math.round(this.sr / CAPTURE_HZ));
    this.ctrlHz = this.sr / CTRL;
    this.rng = (0x9e3779b9 ^ (ctx.seed * 2654435761)) | 1;
    for (let i = 0; i < FCH; i++) this.sendBufs.push(new Float32Array(QUANTUM));
    this.buildSilicon(ctx.silicon ?? SILICON_FACTORY);
    this.updateTickRate();
    this.gTicks = 0;
    this.setCoefficients();
  }

  /**
   * This chip's share of the 23 (Daughterboard split, Threshold migration; 0 is allowed). The filter stays while the
   * share holds it and a voice that can use it, and is pulled below that: its 8 units go to oscillators, every voice
   * plays straight out. pressureFree scales with the share, and the Keeper leaves room for one more voice.
   */
  setUnits(units: number): void {
    const k = Math.max(0, Math.min(23, Math.round(units) || 0));
    const fits = k >= FILTER_MIN_SHARE;
    const poolSize = fits ? k - FILTER_UNITS : k;
    const keeper = keeperFor(poolSize);
    const pf = Math.max(1, Math.min(Math.max(1, poolSize), Math.round((MARROW_DESC.pressureFree * k) / 23)));
    // Pull the filter before a shrink, so its 8 units aren't counted against the voices; fit it after a grow.
    if (!fits) this.pool.setBudget(0, keeper, pf);
    this.pool.setUnits(k);
    this.pool.setBudget(fits ? FILTER_UNITS : 0, keeper, pf);
    this.filterFitted = fits;
  }

  /** The silicon lottery: a smooth, seed-given deviation in octaves over the cutoff range, and small offsets. */
  private buildSilicon(seed: number): void {
    let s = seed >>> 0;
    const rnd = (): number => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const off = (rnd() - 0.5) * 0.2;
    const tilt = (rnd() - 0.5) * 0.2;
    const a1 = 0.08 + rnd() * 0.17;
    const f1 = 0.6 + rnd() * 1.1;
    const p1 = rnd();
    const a2 = 0.02 + rnd() * 0.08;
    const f2 = 1.8 + rnd() * 2.2;
    const p2 = rnd();
    const n = this.silCurve.length;
    for (let i = 0; i < n; i++) {
      const x = i / (n - 2);
      this.silCurve[i] = off + tilt * (x - 0.5) + a1 * Math.sin(2 * Math.PI * (x * f1 + p1)) + a2 * Math.sin(2 * Math.PI * (x * f2 + p2));
    }
    this.silRes = (rnd() - 0.5) * 0.05;
    this.silSlew = 0.8 + rnd() * 0.45;
    this.silDrift = 0.75 + rnd() * 0.5;
    this.driftPh = rnd();
    this.driftPh2 = rnd();
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private hdr(f: number): number {
    return this.mem[this.base + M_HEADER + f];
  }

  private rand(): number {
    let x = this.rng;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x;
    return (x >>> 0) / 4294967296;
  }

  private updateTickRate(): void {
    this.tickHz = TICK_HZ * decodeTickDivider(this.mem[HDR.tickDivider]);
    this.spt = this.sr / this.tickHz;
  }

  private find(id: number): number {
    for (let v = 0; v < MAXV; v++) if (this.vOn[v] && this.vId[v] === id) return v;
    return -1;
  }

  private freeSlots(): number {
    let c = 0;
    for (let v = 0; v < MAXV; v++) if (!this.vOn[v]) c++;
    return c;
  }

  private alloc(): number {
    for (let v = 0; v < MAXV; v++) if (!this.vOn[v]) return v;
    return -1;
  }

  private evictExpendable(): number {
    let best = -1;
    let bestAge = -1;
    for (let v = 0; v < MAXV; v++) {
      if (!this.vOn[v] || this.vKind[v] !== K_SUB) continue;
      if (this.vSince[v] > bestAge) {
        bestAge = this.vSince[v];
        best = v;
      }
    }
    if (best >= 0) this.finalize(best);
    return best;
  }

  private kit(): number {
    return (decEnum(this.hdr(MHH.kit), 3) + this.kitSel) % 3;
  }

  /** Patch byte base for a role on the current kit. */
  private patchFor(role: number): number {
    const prole = this.mem[this.base + M_ROLEMAP + (role % 10)] % 10;
    return this.base + M_PATCHES + (this.kit() * 10 + prole) * M_PATCH_BYTES;
  }

  private initVoice(v: number, id: number, role: number, kind: number): void {
    this.vOn[v] = 1;
    this.vId[v] = id;
    this.vHome[v] = role;
    this.vRole[v] = role;
    this.vKind[v] = kind;
    this.vHeld[v] = 0;
    this.vStarted[v] = 0;
    this.vRecipe[v] = 0;
    this.vReleasing[v] = 0;
    this.vInPool[v] = 0;
    this.vSubAllowed[v] = 1;
    this.vSince[v] = 0;
    this.vOneShot[v] = -1;
    this.vPatch[v] = -1;
    this.vFused[v] = 0;
    this.vBaseHz[v] = 220;
    this.vGlide[v] = 0;
    this.vLogHz[v] = Math.log(220);
    this.vStrength[v] = 0;
    this.vEnv[v] = 0;
    this.vSus[v] = 0;
    this.vSusH[v] = 0;
    this.vPan[v] = 0;
    this.vGainMul[v] = 1;
    this.vTicks[v] = 0;
    this.vSweep[v] = 0;
    this.vSweepN[v] = 0;
    this.vAmp[v] = 0;
    this.vHarsh[v] = 0;
    this.vHz[v] = 220;
    this.vCpl[v] = -1;
    this.vCplTicks[v] = 0;
    this.vCplMode[v] = 0;
    this.vCplD[v] = 0;
    this.vRouted[v] = 0;
    this.vReq[v] = 0;
    this.vReqRes[v] = 0;
    this.vReqW[v] = 0;
    this.vBits[v] = W_PULSE;
    this.vPh[v] = 0;
    this.vInc[v] = 0;
    this.vIncMul[v] = 1;
    this.vW[v] = 0.5;
    this.vG[v] = 0;
    this.vGT[v] = 0;
    this.vDL[v] = 0.7;
    this.vDR[v] = 0.7;
    this.vSL[v] = 0;
    this.vSR[v] = 0;
    this.vPh2[v] = 0.37;
    this.vRatio2[v] = 1;
    this.vG2[v] = 0;
    this.vG2T[v] = 0;
    this.vWide[v] = 0;
    this.vShPh[v] = 0;
    this.vShInc[v] = 0;
    this.vNPh[v] = 0;
    this.vNInc[v] = 0.2;
    this.vSubHp[v] = 0;
    this.tm.stop(v);
    this.fDirty = true;
  }

  private finalize(v: number): void {
    if (this.vInPool[v]) this.pool.release(v);
    this.vInPool[v] = 0;
    this.vOn[v] = 0;
    this.vAmp[v] = 0;
    this.vRouted[v] = 0;
    this.vReqW[v] = 0;
    this.fDirty = true;
    this.tm.stop(v);
    for (let u = 0; u < MAXV; u++) if (this.vCpl[u] === v) this.vCpl[u] = -1;
    if (this.dacVoice === v) this.dacVoice = -1;
  }

  private beginRelease(v: number): void {
    if (this.vReleasing[v]) return;
    this.vReleasing[v] = 1;
    this.tm.release(v);
  }

  // ───────────────────────────── programs ─────────────────────────────

  private startProgram(v: number, role: number, pitchHz: number, strength: number, pan: number, decayMul: number, gainMul: number): void {
    const tm = this.tm;
    tm.start(v, programSlotFor(this.half, role));
    tm.decayMul[v] = decayMul;
    this.vRole[v] = role;
    this.vRecipe[v] = role !== this.vHome[v] ? 1 : 0;
    this.vStarted[v] = 1;
    this.vSince[v] = 0;
    this.vStrength[v] = strength;
    this.vEnv[v] = 0.18 + 0.82 * strength;
    this.vBaseHz[v] = pitchHz;
    this.vLogHz[v] = Math.log(pitchHz);
    this.vPan[v] = pan;
    this.vGainMul[v] = gainMul;
    this.vSweep[v] = 0;
    this.vSweepN[v] = 0;
    const holds = this.mem[TickMachine.slotBase(programSlotFor(this.half, role))] !== 0;
    const isKeeper = this.vInPool[v] === 1 && this.pool.keeper[v] === 1;
    this.vOneShot[v] = this.vHeld[v] || isKeeper ? -1 : holds ? Math.max(1, this.hdr(MHH.oneShotHold)) : Math.round(this.tickHz * 10);
    this.vTicks[v] = 0;
    this.vPh[v] = 0;
    this.voiceTick(v, true);
    this.vTicks[v] = this.spt;
    if (this.vOn[v] && this.vRouted[v]) this.hitFilter(v, strength);
  }

  /** A strike on a routed voice: it throws the one envelope, and may ping the filter's state. */
  private hitFilter(v: number, strength: number): void {
    const mem = this.mem;
    const pb = this.patchOf(v);
    const env = decRange(mem[pb + MPF.env], 0, 8) * strength;
    if (env > 0.01) {
      if (env > this.fEnv) this.fEnv = env;
      this.fEnvK = Math.exp(-1 / (decExp(mem[pb + MPF.envDecay], 0.01, 4) * this.ctrlHz));
    }
    const ping = decUnit(mem[pb + MPF.ping]) * strength;
    if (ping > 0.001) this.addPing(this.vRole[v], ping, this.vPan[v]);
  }

  private addPing(role: number, amount: number, pan: number): void {
    const p = pan < -1 ? -1 : pan > 1 ? 1 : pan;
    const pl = Math.sqrt((1 - p) * 0.5);
    const pr = Math.sqrt((1 + p) * 0.5);
    const a = role * 2;
    let l = this.pingPend[a] + amount * pl;
    let r = this.pingPend[a + 1] + amount * pr;
    l = l > 1.2 ? 1.2 : l;
    r = r > 1.2 ? 1.2 : r;
    this.pingPend[a] = l;
    this.pingPend[a + 1] = r;
    this.idle = 0;
  }

  private onEnd(v: number): void {
    if (this.vReleasing[v]) {
      this.finalize(v);
      return;
    }
    const keeps = this.vHeld[v] === 1 || (this.vInPool[v] === 1 && this.pool.keeper[v] === 1);
    if (this.vRecipe[v]) {
      this.vRecipe[v] = 0;
      this.vRole[v] = this.vHome[v];
      const slot = programSlotFor(this.half, this.vHome[v]);
      const holdByte = this.mem[TickMachine.slotBase(slot) + 1];
      if (keeps && holdByte !== 0 && this.vKind[v] === K_NORMAL) {
        this.tm.start(v, slot, holdByte);
        this.vEnv[v] = 0;
        return;
      }
    }
    if (!keeps || this.vKind[v] !== K_NORMAL) this.finalize(v);
  }

  private patchOf(v: number): number {
    const po = this.vPatch[v];
    const prole = po >= 0 && this.vRole[v] === this.vHome[v] ? PATCH_SLOT_ROLE[po & 7] : this.mem[this.base + M_ROLEMAP + (this.vRole[v] % 10)] % 10;
    return this.base + M_PATCHES + (this.kit() * 10 + prole) * M_PATCH_BYTES;
  }

  // ───────────────────────────── per-voice tick ─────────────────────────────

  private voiceTick(v: number, first = false): void {
    const tm = this.tm;
    if (!this.hold || first) tm.tick(v);
    if (tm.ended[v]) {
      tm.ended[v] = 0;
      this.onEnd(v);
      if (!this.vOn[v]) return;
    }
    if (tm.trig[v] >= 0) {
      this.vEnv[v] = (this.vStrength[v] * tm.trig[v]) / 255;
      tm.trig[v] = -1;
    }
    if (this.vSince[v] < 65535) this.vSince[v]++;
    if (this.vOneShot[v] > 0 && --this.vOneShot[v] === 0 && !this.vReleasing[v] && tm.state[v] === TState.Running) this.beginRelease(v);
    if (this.vCplTicks[v] > 0 && --this.vCplTicks[v] === 0) this.vCpl[v] = -1;

    const mem = this.mem;
    const hb = this.base;
    const tb = hb + M_TIMBRE + (tm.timbre[v] & 15) * 4;
    const waveOv = mem[tb];
    const routeOv = mem[tb + 1] & 1;
    const toneMix = mem[tb + 2] / 255;
    const pb = this.patchOf(v);

    const inPool = this.vInPool[v] === 1;
    const kind = this.vKind[v];
    const own = inPool ? this.pool.units[v] - this.pool.borrowed[v] : kind === K_UI ? 1 : 0;
    const cells = inPool ? this.pool.units[v] : own;
    const suspended = inPool && this.pool.suspended[v] > 0;
    // Tier from own units: 2 Full (5), 1 Medium (3), 0 Thin (1).
    const tier = own >= 5 ? 2 : own >= 3 ? 1 : 0;

    // Harshness: which wave, and how far the request opens.
    let h = (tm.harsh[v] > this.vSusH[v] * 255 ? tm.harsh[v] / 255 : this.vSusH[v]) + (this.vStrength[v] - 0.5) * 0.2;
    h = h < 0 ? 0 : h > 1 ? 1 : h;
    this.vHarsh[v] = h;
    let wi = h > decUnit(mem[pb + MPF.waveAt]) ? decEnum(mem[pb + MPF.waveHi], 8) : decEnum(mem[pb + MPF.wave], 8);
    if (waveOv < 8) wi = waveOv;
    let bits = mem[hb + M_WAVES + wi] & 15;
    if (bits === 0) bits = W_SAW;
    if (tm.noise[v] >= 128) bits = W_NOISE;
    // Thinning loses the combinations, then everything but the square.
    if (tier === 1) bits = bits & W_NOISE ? W_NOISE : bits & W_SAW ? W_SAW : bits & W_PULSE ? W_PULSE : W_TRI;
    const noisy = (bits & W_NOISE) !== 0;
    if (tier === 0) bits = W_PULSE;

    // Pulse width: patch, shared memory (Corruption's Shared Delta), and wobble on Full voices.
    let w = dWidth(mem[pb + MPF.pw]);
    if (tier === 2) w += this.lfoVal * decUnit(mem[pb + MPF.pwm]) * 0.45;
    if (tier === 0) w = 0.5;
    const so = this.sharedOff;
    if (so !== 0) w += so * 0.06;
    this.vW[v] = w < 0.02 ? 0.02 : w > 0.98 ? 0.98 : w;

    // Level.
    const dm = tm.decayMul[v] > 0.05 ? tm.decayMul[v] : 0.05;
    const tickHz = this.tickHz;
    const held = this.vHeld[v] === 1 || (inPool && this.pool.keeper[v] === 1);
    if (held) this.vEnv[v] *= Math.exp(-6.907755 / (decExp(mem[pb + MPF.strikeDecay], 0.03, 8) * tickHz * dm));
    const env = held ? (this.vEnv[v] > this.vSus[v] ? this.vEnv[v] : this.vSus[v]) : this.vEnv[v];
    const prog = tm.level[v] / 255;
    const scale = env * decRange(mem[pb + MPF.trim], 0, 2) * decRange(this.hdr(MHH.trim), 0, 2) * this.vGainMul[v];
    let tone = cells > 0 && !suspended ? prog * scale * toneMix : 0;

    // Pitch, in semitones from the requested note.
    const track = decUnit(mem[pb + MPF.track]);
    const fixed = decExp(mem[pb + MPF.fixedHz], 20, 4000);
    const lFixed = Math.log(fixed);
    let lhz = Math.log(this.vBaseHz[v] > 8 ? this.vBaseHz[v] : 8);
    if (track < 0.999) lhz = lFixed + (lhz - lFixed) * track;
    const sweepTicks = mem[pb + MPF.sweepTicks] & 63;
    if (sweepTicks === 0 || this.vSweepN[v] < sweepTicks) {
      this.vSweepN[v]++;
      let sw = this.vSweep[v] + dSweep(mem[pb + MPF.sweep]);
      sw = sw > 48 ? 48 : sw < -48 ? -48 : sw;
      this.vSweep[v] = sw;
    }
    let semis = tm.pitch[v] + this.vSweep[v] + 12 * dOctave(mem[pb + MPF.octave]);
    if (tier === 2) semis += (this.lfoVal * decRange(mem[pb + MPF.vibCents], 0, 60)) / 100;
    const lt = lhz + (semis * Math.LN2) / 12;
    // Glide (Sustain).
    const gl = this.vGlide[v];
    const lc = first || gl <= 0 ? lt : this.vLogHz[v] + (lt - this.vLogHz[v]) * (1 - Math.exp(-1 / (gl * tickHz)));
    this.vLogHz[v] = lc;
    let hz = Math.exp(lc);
    if (!(hz > 8)) hz = 8;
    else if (hz > MAX_HZ) hz = MAX_HZ;
    this.vHz[v] = hz;
    // Thin noise: a square jumping pitch every tick.
    const fake = tier === 0 && noisy;
    if (fake) {
      hz = 1800 + this.rand() * 6200;
      tone *= 0.6;
    }
    if (suspended) {
      // Crush cover: a quiet shadow of the voice.
      tone = scale * 0.16;
      bits = W_PULSE;
      this.vW[v] = 0.125;
    }
    this.vBits[v] = bits;
    // Counters glide across the tick when they can afford it; a Thin square steps.
    const incT = hz / this.sr;
    const inc0 = this.vInc[v];
    if (first || tier === 0 || inc0 <= 0 || !(this.spt >= 1)) {
      this.vInc[v] = incT;
      this.vIncMul[v] = 1;
    } else {
      this.vIncMul[v] = Math.pow(incT / inc0, 1 / this.spt);
    }
    // Noise register clock.
    if (noisy) {
      const nTrack = decUnit(mem[pb + MPF.noiseTrack]);
      let nInc = (decExp(mem[pb + MPF.noiseHz], 30, 48000) * Math.exp((lt - lFixed) * nTrack)) / this.sr;
      nInc = nInc > 4 ? 4 : nInc < 0.0001 ? 0.0001 : nInc;
      this.vNInc[v] = nInc;
    }

    // Pan.
    let p = this.vPan[v] + tm.pan[v] / 128;
    p = p < -1 ? -1 : p > 1 ? 1 : p;
    const pl = Math.sqrt((1 - p) * 0.5);
    const pr = Math.sqrt((1 + p) * 0.5);

    // Route: through the one filter, straight out, or some of each.
    const rt = decEnum(mem[pb + MPF.route], 4);
    // Thin has no filter access, except at Share and Crush: the filter lurches, and it's this voice's turn.
    const turn = v === this.shareVoice && this.pool.stage >= Pressure.Share;
    const routed = this.filterFitted && (tier >= 1 || turn) && rt !== 0 && routeOv === 0 && !suspended && kind !== K_UI;
    this.vRouted[v] = routed ? 1 : 0;
    const direct = routed ? decUnit(mem[pb + MPF.direct]) : 1;
    const send = routed ? 1 - direct : 0;
    this.vDL[v] = direct * pl;
    this.vDR[v] = direct * pr;
    this.vSL[v] = send * pl;
    this.vSR[v] = send * pr;

    // Fusion: a fused Full voice locks a second oscillator on, wide and detuned, while units are spare.
    const fusedNow = inPool && kind === K_NORMAL && this.vFused[v] === 1 && tier === 2 && held && !suspended && tone > 0;
    if (fusedNow) {
      const pool = this.pool;
      const k = this.hdr(MHH.stackUnits) & 7;
      if (pool.borrowed[v] === 0 && k > 0 && pool.stage === Pressure.Abundant && pool.countFree() >= pool.cfg.pressureFree + k) pool.borrow(v, k);
      else if (pool.borrowed[v] > 0 && pool.stage !== Pressure.Abundant) pool.returnBorrowed(v);
    } else if (inPool && this.pool.borrowed[v] > 0 && kind === K_NORMAL) this.pool.returnBorrowed(v);
    const locked = inPool && this.pool.borrowed[v] > 0 && kind === K_NORMAL;
    const det = tier === 2 && bits !== W_NOISE ? (locked ? decRange(mem[pb + MPF.stackCents], 0, 40) : decRange(mem[pb + MPF.detune], 0, 40)) : 0;
    if (det > 0.01 || locked) {
      this.vRatio2[v] = Math.pow(2, det / 1200);
      this.vG2T[v] = tone * (locked ? 0.85 : 0.7);
      if (!locked) tone *= 0.8;
      this.vWide[v] = locked ? 1 : 0;
    } else this.vG2T[v] = 0;
    this.vGT[v] = tone;

    // Collision: ring and sync want a partner, and Full units.
    const cp = this.vCpl[v];
    if (cp >= 0 && this.vOn[cp] && tier === 2) this.vShInc[v] = this.vInc[cp] > 0 ? this.vInc[cp] : 0;
    else this.vShInc[v] = 0;

    // What this voice asks of the filter.
    const amp = tone + this.vG2T[v];
    if (routed && amp > 0) {
      const kt = decUnit(mem[pb + MPF.keytrack]);
      const cut = decExp(mem[pb + MPF.cut], 20, 16000);
      const req = Math.log2(cut / 20) + kt * Math.log2(hz / 220) + decRange(mem[pb + MPF.harshCut], 0, 6) * h;
      this.vReq[v] = req < 0 ? 0 : req > CV_MAX ? CV_MAX : req;
      this.vReqRes[v] = decUnit(mem[pb + MPF.res]);
      this.vReqW[v] = decExp(mem[pb + MPF.grip], 0.05, 8) * (amp > 1 ? 1 : amp);
    } else this.vReqW[v] = 0;
    this.fDirty = true;

    this.vAmp[v] = amp > 1 ? 1 : amp;
    if (inPool) this.pool.loud[v] = this.vAmp[v];
  }

  // ───────────────────────────── render ─────────────────────────────

  render(out: RoleBuffers, start: number, end: number, frame: ChipFrame): void {
    this.crunch = frame.crunch;
    let s = start;
    while (s < end) {
      if (this.gTicks <= 0) {
        this.globalTick();
        this.gTicks += this.spt;
      }
      let seg = Math.ceil(this.gTicks);
      if (seg > end - s) seg = end - s;
      for (let v = 0; v < MAXV; v++) if (this.vOn[v]) this.renderVoice(v, out, s, s + seg);
      if (this.dacVoice >= 0) this.renderDac(out, s, s + seg);
      this.runFilter(out, s, s + seg);
      this.gTicks -= seg;
      s += seg;
    }
    if (this.capRole >= 0) this.capture(out, start, end);
  }

  private globalTick(): void {
    this.updateTickRate();
    this.tm.mutiny = this.mem[HDR.corruptionStage] >= 4;
    const m = this.mem;
    let acc = 0;
    for (let i = 1; i < SCRATCH_SHARED_DELTA_BYTES; i++) acc += ((m[SCRATCH_SHARED_DELTA + i] ^ 128) - 128) / 128;
    const off = ((m[SCRATCH_SHARED_DELTA] ^ 128) - 128) / 128 + (0.25 * acc) / (SCRATCH_SHARED_DELTA_BYTES - 1);
    this.sharedOff = off > 1 ? 1 : off < -1 ? -1 : off;
    this.pool.tick();
    this.lfoPh += decExp(this.hdr(MHH.lfoRate), 0.5, 12) / this.tickHz;
    if (this.lfoPh >= 1) this.lfoPh -= Math.floor(this.lfoPh);
    this.lfoVal = Math.sin(2 * Math.PI * this.lfoPh);
    this.filterTick();
    if (this.stress && this.pool.countFree() > 0) this.stressFill();
  }

  // ───────────────────────────── the one filter ─────────────────────────────

  /** Per chip tick: outputs per role, drift, Corruption's wildness, a pending echo, who's sending. */
  private filterTick(): void {
    for (let r = 0; r < 10; r++) {
      const t = decEnum(this.mem[this.patchFor(r) + MPF.route], 4);
      this.tap[r] = t === 0 ? 1 : t; // a role past the filter still reads a ringing state as low-pass
    }
    // Drift: two slow sines and a random walk, its rate this silicon's own.
    const c = this.crunch;
    const dHz = decExp(this.hdr(MHH.driftHz), 0.05, 4) * this.silDrift;
    this.driftPh += dHz / this.tickHz;
    this.driftPh2 += (dHz * 0.37) / this.tickHz;
    if (this.driftPh >= 1) this.driftPh -= Math.floor(this.driftPh);
    if (this.driftPh2 >= 1) this.driftPh2 -= Math.floor(this.driftPh2);
    let walk = this.driftWalk + (this.rand() - 0.5) * 0.12;
    walk *= 0.985;
    this.driftWalk = walk > 1 ? 1 : walk < -1 ? -1 : walk;
    const shape = 0.55 * Math.sin(2 * Math.PI * this.driftPh) + 0.25 * Math.sin(2 * Math.PI * this.driftPh2) + 0.4 * this.driftWalk;
    this.driftNow = shape * decRange(this.hdr(MHH.drift), 0, 3) * c * c;
    // Corruption: the filter goes wild, and calms as the stage falls.
    const st = this.mem[HDR.corruptionStage];
    const wild = st >= 4 ? 1 : st / 4;
    this.wildNow = wild * (Math.sin(2 * Math.PI * this.driftPh * 7) * 1.6 + (this.rand() - 0.5) * 2.4);
    // Echo: the filter opens to the note and rings. It holds on for a moment, in the fight like any voice.
    if (this.eDelay > 0 && --this.eDelay === 0) {
      this.eReq = this.eCv;
      this.eW = 1.4 * this.eLevel;
      this.addPing(this.eRole, 0.9 * this.eLevel, this.ePan);
      const open = 1.5 * this.eLevel;
      if (open > this.fEnv) this.fEnv = open;
      this.fDirty = true;
    } else if (this.eW > 0) {
      this.eW *= 0.9;
      if (this.eW < 0.01) this.eW = 0;
      this.fDirty = true;
    }
    if (this.pool.stage >= Pressure.Share) {
      if (--this.shareWait <= 0) {
        // The filter lurches on to the next voice holding units.
        this.shareWait = SHARE_TICKS;
        for (let i = 1; i <= MAXV; i++) {
          const v = (this.shareVoice + i + MAXV) % MAXV;
          if (this.vOn[v] && this.vInPool[v] && this.pool.units[v] > 0 && this.vAmp[v] > 0) {
            this.shareVoice = v;
            break;
          }
        }
        this.fDirty = true;
      }
    } else this.shareVoice = -1;
  }

  /** The fight: everyone routed pulls on one cutoff and one resonance. */
  private aggregate(): void {
    let w = this.eW;
    let cv = this.eW * this.eReq;
    let res = this.eW * 0.85;
    let amp = 0;
    let n = 0;
    for (let v = 0; v < MAXV; v++) {
      if (!this.vOn[v] || this.vReqW[v] <= 0) continue;
      n++;
      amp += this.vAmp[v];
    }
    // At Share and Crush the filter lurches: one voice at a time gets all of it, if it has its turn yet.
    const sv = this.shareVoice;
    const only = sv >= 0 && this.vOn[sv] && this.vReqW[sv] > 0 ? sv : -1;
    for (let v = 0; v < MAXV; v++) {
      if (!this.vOn[v] || this.vReqW[v] <= 0 || (only >= 0 && v !== only)) continue;
      const g = this.vReqW[v];
      w += g;
      cv += g * this.vReq[v];
      res += g * this.vReqRes[v];
    }
    this.tW = w;
    if (w > 1e-4) {
      this.tReq = cv / w;
      this.tRes = res / w;
    }
    this.sendAmp = amp > 1 ? 1 : amp;
    this.idleFlag = n > 0 || this.eW > 0;
  }

  private idleFlag = false;

  /** Per CTRL samples: move the filter toward what's asked, through this silicon's curve. */
  private setCoefficients(): void {
    const mem = this.mem;
    const b = this.base + M_HEADER;
    if (this.fDirty) {
      this.aggregate();
      this.fDirty = false;
    }
    if (this.idleFlag) this.idle = 0;
    else if (this.idle < IDLE_TICKS * 40) this.idle++;
    const idleNow = this.idle > (IDLE_TICKS * this.ctrlHz) / TICK_HZ;

    this.fEnv *= this.fEnvK;
    const rest = Math.log2(decExp(mem[b + MHH.idleCut], 20, 16000) / 20);
    const base = this.tW > 1e-4 ? this.tReq : rest;
    let target = base + decRange(mem[b + MHH.cutoff], -4, 4) + this.fEnv * decRange(mem[b + MHH.sweep], 0, 2) + this.driftNow + this.wildNow;
    target = target < 0 ? 0 : target > CV_MAX ? CV_MAX : target;
    const slew = 1 - Math.exp(-1 / (decExp(mem[b + MHH.slew], 0.5, 200) * 0.001 * this.silSlew * this.ctrlHz));
    let cv = this.cv + (target - this.cv) * slew;
    if (!(cv >= 0)) cv = 0;
    else if (cv > CV_MAX) cv = CV_MAX;
    this.cv = cv;
    // Silicon: this chip's curve over cutoff.
    const x = cv * 16;
    const i = x | 0;
    const f = x - i;
    const dev = this.silCurve[i] + (this.silCurve[i + 1] - this.silCurve[i]) * f;
    let hz = 20 * Math.pow(2, cv + dev * decRange(mem[b + MHH.silicon], 0, 2));
    const top = this.sr * 0.45;
    hz = hz < 20 ? 20 : hz > top ? top : hz;
    this.fHz = hz;
    const g = Math.tan((Math.PI * hz) / this.sr);

    // Resonance: 0..1 toward self-oscillation. Crunch and Corruption both take the damping away.
    const rT = (this.tW > 1e-4 ? this.tRes : 0.1) * decRange(mem[b + MHH.resonance], 0, 1.5) + this.silRes;
    this.rNow += (rT - this.rNow) * 0.05;
    const rn = this.rNow < 0 ? 0 : this.rNow > 1 ? 1 : this.rNow;
    const inv = 1 - rn;
    let k = 2 * inv * inv;
    k += decRange(mem[b + MHH.choke], 0, 1) * this.sendAmp * 0.5;
    const on = decUnit(mem[b + MHH.selfOsc]);
    let s = on < 1 ? (this.crunch - on) / (1 - on) : 0;
    s = s < 0 ? 0 : s > 1 ? 1 : s;
    s = s * s * (3 - 2 * s);
    const st = mem[HDR.corruptionStage];
    const w = st >= 4 ? 1 : st / 4;
    const sing = s > w ? s : w;
    // Cubed: damping has to all but vanish before a filter sings, and it does so late on the dial.
    const left = 1 - sing;
    k *= left * left * left;
    if (idleNow && k < 0.8) k = 0.8;
    this.k = k;
    // Input gain falls as resonance rises, so the ring doesn't swamp everything else.
    const kn = k > 2 ? 1 : k < 0.002 ? 0.001 : k * 0.5;
    this.ig = Math.pow(kn, 0.35);
    const rk = Math.sqrt(k);
    this.bpK = rk > 1 ? 1 : rk < 0.1 ? 0.1 : rk;
    this.lim = 0.2 + 0.8 * this.sendAmp;
    const a1 = 1 / (1 + g * (g + k));
    this.a1 = a1;
    this.a2 = g * a1;
    this.a3 = g * this.a2;
    // Singing: a little dirt in the state keeps a lossless filter ringing at its own pitch.
    if (sing > 0.02 && !idleNow && this.idleFlag) {
      const dust = 0.012 * sing;
      for (let c = 0; c < FCH; c++) if (this.sDirty[c]) this.ic1[c] += (this.rand() - 0.5) * dust;
    }
  }

  private runFilter(out: RoleBuffers, a: number, b: number): void {
    let pos = a;
    while (pos < b) {
      if (this.ctrlLeft <= 0) {
        this.setCoefficients();
        this.ctrlLeft = CTRL;
      }
      let n = this.ctrlLeft;
      if (n > b - pos) n = b - pos;
      for (let c = 0; c < FCH; c++) {
        if (this.sDirty[c] || this.pingPend[c] !== 0 || this.ic1[c] !== 0 || this.ic2[c] !== 0) this.runChannel(c, out[c], pos, pos + n);
      }
      this.ctrlLeft -= n;
      pos += n;
    }
    for (let c = 0; c < FCH; c++) {
      if (this.sDirty[c]) {
        this.sendBufs[c].fill(0, a, b);
        this.sDirty[c] = 0;
      }
    }
  }

  /** One channel of the one filter: a trapezoidal state-variable filter, bounded whatever it's given. */
  private runChannel(c: number, o: Float32Array, a: number, b: number): void {
    let ic1 = this.ic1[c] + this.pingPend[c];
    let ic2 = this.ic2[c];
    this.pingPend[c] = 0;
    const s = this.sendBufs[c];
    const a1 = this.a1;
    const a2 = this.a2;
    const a3 = this.a3;
    const k = this.k;
    const ig = this.ig;
    const lim = this.lim;
    const tap = this.tap[c >> 1];
    const bpK = this.bpK;
    for (let i = a; i < b; i++) {
      const x = s[i] * ig;
      const v3 = x - ic2;
      const v1 = a1 * ic1 + a2 * v3;
      const v2 = ic2 + a2 * ic1 + a3 * v3;
      ic1 = 2 * v1 - ic1;
      ic2 = 2 * v2 - ic2;
      // The bound: resonance saturates softly, which is also what stops self-oscillation running away.
      const m = ic1 < 0 ? -ic1 : ic1;
      if (m > lim) ic1 *= (lim + (m - lim) * 0.6) / m;
      if (ic2 > 4) ic2 = 4;
      else if (ic2 < -4) ic2 = -4;
      o[i] += tap === 1 ? v2 : tap === 2 ? v1 * bpK : x - k * v1 - v2;
    }
    if (!(ic1 - ic1 === 0)) ic1 = 0;
    if (!(ic2 - ic2 === 0)) ic2 = 0;
    // Flush the tail (and denormals) once it's inaudible, so a quiet filter costs nothing.
    if (ic1 < 1e-7 && ic1 > -1e-7 && ic2 < 1e-7 && ic2 > -1e-7) {
      ic1 = 0;
      ic2 = 0;
    }
    this.ic1[c] = ic1;
    this.ic2[c] = ic2;
  }

  // ───────────────────────────── voices ─────────────────────────────

  private renderVoice(v: number, out: RoleBuffers, a: number, b: number): void {
    let i = a;
    while (i < b) {
      if (this.vTicks[v] <= 0) {
        this.voiceTick(v);
        if (!this.vOn[v]) return;
        this.vTicks[v] += this.spt;
      }
      let n = Math.ceil(this.vTicks[v]);
      if (n > b - i) n = b - i;
      this.span(v, out, i, i + n);
      this.vTicks[v] -= n;
      i += n;
    }
  }

  private span(v: number, out: RoleBuffers, a: number, b: number): void {
    let g = this.vG[v];
    const gT = this.vGT[v];
    let g2 = this.vG2[v];
    const g2T = this.vG2T[v];
    if (g < 1e-5 && gT === 0 && g2 < 1e-5 && g2T === 0) {
      this.vG[v] = 0;
      this.vG2[v] = 0;
      // Counters keep running, so a voice comes back at the pitch it's gliding to.
      const m = Math.pow(this.vIncMul[v], b - a);
      if (m > 0) this.vInc[v] *= m;
      return;
    }
    const role = this.vRole[v];
    const ch = role * 2;
    const L = out[ch];
    const R = out[ch + 1];
    const SL = this.sendBufs[ch];
    const SR = this.sendBufs[ch + 1];
    const dl = this.vDL[v];
    const dr = this.vDR[v];
    const sl = this.vSL[v];
    const sr = this.vSR[v];
    if (sl > 0 || sr > 0) {
      this.sDirty[ch] = 1;
      this.sDirty[ch + 1] = 1;
    }
    const kG = this.kG;
    const bits = this.vBits[v];
    const w = this.vW[v];
    const incMul = this.vIncMul[v];
    let inc = this.vInc[v];
    let ph = this.vPh[v];
    let ph2 = this.vPh2[v];
    const ratio2 = this.vRatio2[v];
    const has2 = g2 >= 1e-5 || g2T !== 0;
    const wide = this.vWide[v] === 1;
    // The second counter's side: same as the voice, or (fused) the other.
    const dl2 = wide ? dr : dl;
    const dr2 = wide ? dl : dr;
    const sl2 = wide ? sr : sl;
    const sr2 = wide ? sl : sr;
    // Collision.
    const shInc = this.vShInc[v];
    let shPh = this.vShPh[v];
    const mode = shInc > 0 ? this.vCplMode[v] : 0;
    const ringD = mode === 1 ? this.vCplD[v] : 0;
    const sync = mode === 2;
    // Noise register.
    const usesNoise = (bits & W_NOISE) !== 0;
    let lfsr = this.vLfsr[v] || 1;
    let nOut = this.vNOut[v];
    let nPh = this.vNPh[v];
    const nInc = this.vNInc[v];
    // Auto-Engineer: a bass voice that may not keep < 120 Hz gets a one-pole high-pass.
    const hpOn = role === Role.Bass && this.vSubAllowed[v] === 0;
    const hk = hpOn ? 1 - Math.exp((-2 * Math.PI * 120) / this.sr) : 0;
    let hs = this.vSubHp[v];
    for (let i = a; i < b; i++) {
      inc *= incMul;
      ph += inc;
      if (ph >= 1) ph -= Math.floor(ph);
      if (mode !== 0) {
        shPh += shInc;
        if (shPh >= 1) {
          shPh -= Math.floor(shPh);
          if (sync) ph = 0;
        }
      }
      if (usesNoise) {
        nPh += nInc;
        while (nPh >= 1) {
          nPh -= 1;
          // A 23-bit register.
          const bit = ((lfsr >> 22) ^ (lfsr >> 17)) & 1;
          lfsr = ((lfsr << 1) | bit) & 0x7fffff;
          if (lfsr === 0) lfsr = 1;
          nOut = ((lfsr >> 15) & 255);
        }
      }
      g += (gT - g) * kG;
      let y = osc(bits, ph, w, nOut);
      if (ringD > 0) y *= 1 - ringD + ringD * (shPh < 0.5 ? 1 : -1);
      y *= g;
      if (hpOn) {
        hs += (y - hs) * hk;
        y -= hs;
      }
      if (has2) {
        ph2 += inc * ratio2;
        if (ph2 >= 1) ph2 -= Math.floor(ph2);
        g2 += (g2T - g2) * kG;
        const y2 = osc(bits, ph2, w, nOut) * g2;
        L[i] += y * dl + y2 * dl2;
        R[i] += y * dr + y2 * dr2;
        SL[i] += y * sl + y2 * sl2;
        SR[i] += y * sr + y2 * sr2;
      } else {
        L[i] += y * dl;
        R[i] += y * dr;
        SL[i] += y * sl;
        SR[i] += y * sr;
      }
    }
    this.vSubHp[v] = hs;
    this.vInc[v] = inc;
    this.vPh[v] = ph;
    this.vPh2[v] = ph2;
    this.vShPh[v] = shPh;
    this.vLfsr[v] = lfsr;
    this.vNOut[v] = nOut;
    this.vNPh[v] = nPh;
    this.vG[v] = g;
    this.vG2[v] = g2;
  }

  private renderDac(out: RoleBuffers, a: number, b: number): void {
    const dv = this.dacVoice;
    const role = this.dacOwn ? Role.Pad : this.vRole[dv];
    // The DAC runs through the one filter like everything else.
    const ch = role * 2;
    const thru = this.filterFitted;
    const L = thru ? this.sendBufs[ch] : out[ch];
    const R = thru ? this.sendBufs[ch + 1] : out[ch + 1];
    if (thru) {
      this.sDirty[ch] = 1;
      this.sDirty[ch + 1] = 1;
    }
    const mem = this.mem;
    const lvl = !this.dacOwn && this.vInPool[dv] && this.pool.units[dv] === 0 ? 0 : this.dacLevel;
    for (let i = a; i < b; i++) {
      if (this.dacPos >= this.dacLen) {
        this.dacVoice = -1;
        this.dacOwner = -1;
        if (this.dacOwn) this.finalize(dv);
        return;
      }
      const addr = this.dacAddr + (this.dacPos | 0);
      const s = ((mem[DAC_BASE + ((addr - DAC_BASE) % (DAC_PAGES * DAC_PAGE))] - 128) / 128) * lvl * 0.7;
      L[i] += s;
      R[i] += s;
      this.dacPos += this.dacInc;
    }
  }

  private capture(out: RoleBuffers, a: number, b: number): void {
    const L = out[this.capRole * 2];
    const R = out[this.capRole * 2 + 1];
    for (let i = a; i < b && this.capPos < this.capLen; i++) {
      this.capAcc += (L[i] + R[i]) * 0.5;
      if (++this.capCount >= this.capDiv) {
        let s = (this.capAcc / this.capCount) * 3;
        s = s > 1 ? 1 : s < -1 ? -1 : s;
        const off = (this.capAddr - DAC_BASE + this.capPos) % (DAC_PAGES * DAC_PAGE);
        this.mem[DAC_BASE + off] = (Math.round(s * 127) + 128) & 255;
        this.capPos++;
        this.capAcc = 0;
        this.capCount = 0;
      }
    }
    if (this.capPos >= this.capLen) this.capRole = -1;
  }

  /** Output stage: warm soft saturation, the converter's bit depth (falling with Crunch), the coupling capacitor. */
  outputStage(l: Float32Array, r: Float32Array, start: number, end: number, crunch: number): void {
    const c = crunch < 0 ? 0 : crunch > 1 ? 1 : crunch;
    const bc = decRange(this.hdr(MHH.bitsClean), 4, 16);
    const bx = decRange(this.hdr(MHH.bitsCrushed), 4, 16);
    const bits = bc + (bx - bc) * c;
    const step = Math.pow(2, 1 - bits);
    const inv = 1 / step;
    const k = Math.exp((-2 * Math.PI * decExp(this.hdr(MHH.dcHz), 5, 200)) / this.sr);
    const warm = decRange(this.hdr(MHH.warmth), 0, 1);
    let xl = this.osXL;
    let xr = this.osXR;
    let yl = this.osYL;
    let yr = this.osYR;
    for (let i = start; i < end; i++) {
      const a = l[i];
      const d = r[i];
      const ql = Math.round((a / (1 + warm * (a < 0 ? -a : a))) * inv) * step;
      const qr = Math.round((d / (1 + warm * (d < 0 ? -d : d))) * inv) * step;
      yl = k * (yl + ql - xl);
      xl = ql;
      yr = k * (yr + qr - xr);
      xr = qr;
      l[i] = yl;
      r[i] = yr;
    }
    if (!(yl - yl === 0) || !(yr - yr === 0) || !(xl - xl === 0) || !(xr - xr === 0)) xl = xr = yl = yr = 0;
    this.osXL = xl;
    this.osXR = xr;
    this.osYL = yl;
    this.osYR = yr;
  }

  // ───────────────────────────── socket requests ─────────────────────────────

  claim(id: number, tier: Tier, priority: number, role: Role, keeper: boolean, visitor: boolean): void {
    const rl = (role >>> 0) % 10;
    let v = this.find(id);
    if (v >= 0 && this.vReleasing[v]) {
      this.finalize(v);
      v = -1;
    }
    if (v >= 0) {
      // A live voice re-claimed at a higher tier (a fusion, or a Mass grown past Full): it may lock on.
      if (this.vInPool[v] && !keeper && tier === Tier.Full && this.pool.want[v] < Tier.Full) this.vFused[v] = 1;
      if (this.vInPool[v]) this.pool.setKeeper(v, keeper, tier, priority);
      this.vHome[v] = rl;
      if (!this.vRecipe[v]) this.vRole[v] = rl;
      return;
    }
    v = this.alloc();
    if (v < 0) v = this.evictExpendable();
    if (v < 0) return;
    this.initVoice(v, id, rl, K_NORMAL);
    this.vInPool[v] = 1;
    this.pool.claim(v, keeper ? Tier.Keeper : tier, priority, keeper, visitor);
  }

  strike(id: number, role: Role, pitchHz: number, strength: number, pan: number, echo: boolean, decayMul: number, attackSoft: number): void {
    void attackSoft;
    const rl = (role >>> 0) % 10;
    const hz = pitchHz > 10 && pitchHz < 12000 ? pitchHz : pitchHz >= 12000 ? 12000 : pitchHz > 0 ? 10 : 220;
    const blip = isUiBlipId(id);
    const cap = blip ? UI_MAX_STRENGTH * decUnit(this.hdr(MHH.blipLevel)) : 1;
    const st = strength > 0 ? (strength < cap ? strength : cap) : 0;
    const pn = pan > -1 ? (pan < 1 ? pan : 1) : -1;
    const dm = decayMul > 0.1 ? (decayMul < 8 ? decayMul : 8) : decayMul > 0 ? 0.1 : 1;
    let v = this.find(id);
    if (echo && !blip) {
      // The filter opens to the note and rings. It costs no units; with no filter, there's no echo.
      if (this.filterFitted) {
        const req = Math.log2(hz / 20);
        this.eCv = req < 0 ? 0 : req > CV_MAX ? CV_MAX : req;
        this.eRole = rl;
        this.ePan = pn;
        this.eLevel = st * decUnit(this.hdr(MHH.echoLevel));
        this.eDelay = 1 + (this.hdr(MHH.echoDelay) & 31);
      }
      return;
    }
    if (v < 0 && blip) {
      v = this.alloc();
      if (v < 0) return;
      this.initVoice(v, id, rl, K_UI);
      this.startProgram(v, rl, hz, st, pn, dm, 1);
      return;
    }
    if (v < 0) {
      this.claim(id, Tier.Medium, 0, rl as Role, false, false);
      v = this.find(id);
      if (v < 0) return;
    }
    if (this.vReleasing[v]) return;
    // The anchor's X: a second role struck with a running recipe takes a one-unit sub-voice.
    // With no unit spare that sub-voice is silent, so the Keeper's kick doesn't take one: it cuts off the anchor's own
    // sound and plays there (Psalm's fix, Session 4, found on every chip with this path).
    if (this.vStarted[v] && this.vSince[v] <= 2 && rl !== this.vRole[v] && this.tm.state[v] === TState.Running) {
      const keeperKick = rl === Role.Kick && this.vInPool[v] === 1 && this.pool.keeper[v] === 1;
      if (this.pool.countFree() >= 1 || !keeperKick) {
        if (this.freeSlots() > SLOT_RESERVE) {
          const s = this.alloc();
          if (s >= 0) {
            this.initVoice(s, -(2e6 + v), rl, K_SUB);
            if (this.pool.countFree() >= 1) {
              this.vInPool[s] = 1;
              this.pool.claim(s, Tier.Thin, 1, false, false);
            }
            this.startProgram(s, rl, hz, st, pn, dm, 1);
          }
        }
        return;
      }
    }
    this.startProgram(v, rl, hz, st, pn, dm, 1);
  }

  sustain(id: number, pitchHz: number, level: number, harshness: number, pan: number, glide: number): void {
    const v = this.find(id);
    if (v < 0) return;
    this.vHeld[v] = 1;
    this.vOneShot[v] = -1;
    const hz = pitchHz > 10 && pitchHz < 12000 ? pitchHz : pitchHz >= 12000 ? 12000 : pitchHz > 0 ? 10 : this.vBaseHz[v];
    this.vBaseHz[v] = hz;
    this.vGlide[v] = glide > 0 ? (glide < 4 ? glide : 4) : 0;
    this.vSus[v] = level > 0 ? (level < 1 ? level : 1) : 0;
    this.vSusH[v] = harshness > 0 ? (harshness < 1 ? harshness : 1) : 0;
    this.vPan[v] = pan > -1 ? (pan < 1 ? pan : 1) : -1;
    if (!this.vStarted[v]) {
      const slot = programSlotFor(this.half, this.vHome[v]);
      const holdByte = this.mem[TickMachine.slotBase(slot) + 1];
      this.tm.start(v, slot, holdByte === 0 ? CODE_START : holdByte);
      this.vStarted[v] = 1;
      this.vRole[v] = this.vHome[v];
      this.vEnv[v] = 0;
      this.vStrength[v] = 0.5;
      this.vLogHz[v] = Math.log(hz);
    }
  }

  couple(idA: number, idB: number, depth: number, durationS: number): void {
    const a = this.find(idA);
    const b = this.find(idB);
    if (a < 0 || b < 0 || a === b) return;
    const d = depth > 0 ? (depth < 1 ? depth : 1) : 0;
    if (d < decUnit(this.hdr(MHH.ringMin))) return;
    const t = durationS > 0 ? (durationS < 4 ? durationS : 4) : 0.1;
    const ticks = Math.max(1, Math.round(t * this.tickHz * (0.5 + d)));
    // One voice is ring-modulated by the other; the other is hard-synced to the first.
    this.vCpl[a] = b;
    this.vCpl[b] = a;
    this.vCplMode[a] = 1;
    this.vCplMode[b] = 2;
    this.vCplD[a] = d;
    this.vCplD[b] = d;
    this.vCplTicks[a] = ticks;
    this.vCplTicks[b] = ticks;
  }

  release(id: number): void {
    const v = this.find(id);
    if (v < 0) return;
    if (!this.vStarted[v] || this.tm.state[v] === TState.Ended || this.tm.state[v] === TState.Idle) {
      this.finalize(v);
      return;
    }
    this.beginRelease(v);
  }

  setPatch(id: number, slot: number): void {
    const v = this.find(id);
    if (v >= 0) this.vPatch[v] = slot >= 0 && slot < 8 ? slot | 0 : -1;
  }

  /** Kit select (socket op setKit): added to the header's kit byte, so Corruption still moves it. */
  setKit(kit: number): void {
    const k = Math.round(kit);
    this.kitSel = Number.isFinite(k) ? ((k % 3) + 3) % 3 : 0;
  }

  allowSub(id: number, allowed: boolean): void {
    const v = this.find(id);
    if (v >= 0) this.vSubAllowed[v] = allowed ? 1 : 0;
  }

  private stressCount = 0;

  setStress(on: boolean): void {
    if (on === this.stress) return;
    this.stress = on;
    if (on) {
      this.stressCount = 0;
      this.stressFill();
    } else {
      for (let v = 0; v < MAXV; v++) if (this.vOn[v] && this.vKind[v] === K_STRESS) this.finalize(v);
    }
  }

  /** Stress mode: held Full leads and pads on every unit, all through the filter. */
  private stressFill(): void {
    const notes = STRESS_NOTES;
    const lvl = decUnit(this.hdr(MHH.stressLevel));
    for (let v = 0; v < MAXV && this.pool.countFree() > 0; v++) {
      if (this.vOn[v] && this.vKind[v] === K_STRESS && this.pool.units[v] < 5) this.pool.borrowAny(v, 5 - this.pool.units[v]);
    }
    for (let n = 0; n < 8 && this.pool.countFree() > 0; n++) {
      const k = this.stressCount++ % 8;
      const s = this.alloc();
      if (s < 0) break;
      const role = k % 2 === 0 ? Role.Pad : Role.Lead;
      this.initVoice(s, -(3e6 + this.stressCount), role, K_STRESS);
      this.vInPool[s] = 1;
      this.pool.claim(s, Tier.Full, -2, false, false);
      this.pool.pinned[s] = 1;
      this.vHeld[s] = 1;
      this.vSus[s] = lvl;
      this.vSusH[s] = 0.5;
      this.startProgram(s, role, notes[k], 0.4, ((k % 3) - 1) * 0.5, 1, 1);
    }
  }

  setHold(on: boolean): void {
    this.hold = on;
  }

  /** Everything stops and all units come back. The silicon stays what it is. */
  reset(): void {
    for (let v = 0; v < MAXV; v++) {
      this.vOn[v] = 0;
      this.vInPool[v] = 0;
      this.vReqW[v] = 0;
      this.tm.stop(v);
    }
    this.pool.reset();
    this.stress = false;
    this.dacVoice = -1;
    this.dacOwner = -1;
    this.capRole = -1;
    this.osXL = this.osXR = this.osYL = this.osYR = 0;
    this.ic1.fill(0);
    this.ic2.fill(0);
    this.pingPend.fill(0);
    this.sDirty.fill(0);
    for (let c = 0; c < FCH; c++) this.sendBufs[c].fill(0);
    this.shareVoice = -1;
    this.fEnv = 0;
    this.eDelay = 0;
    this.eW = 0;
    this.sendAmp = 0;
    this.tW = 0;
    this.fDirty = true;
    this.idleFlag = false;
  }

  captureInto(pageStart: number, pageCount: number, role: Role): void {
    const p = ((pageStart % DAC_PAGES) + DAC_PAGES) % DAC_PAGES;
    this.capAddr = DAC_BASE + p * DAC_PAGE;
    this.capLen = Math.max(1, Math.min(DAC_PAGES, pageCount | 0)) * DAC_PAGE;
    this.capPos = 0;
    this.capAcc = 0;
    this.capCount = 0;
    this.capRole = (role >>> 0) % 10;
  }

  /** DAC pages through a live voice (rim memory), or a 3-unit voice of their own. */
  playDac(id: number, pageStart: number, pageCount: number, rateHz: number, level: number): void {
    if (this.dacVoice >= 0 && this.dacOwn) this.finalize(this.dacVoice);
    this.dacVoice = -1;
    let s = this.find(id);
    if (s >= 0 && this.vKind[s] === K_NORMAL && !this.vReleasing[s]) this.dacOwn = false;
    else {
      s = this.alloc();
      if (s < 0) return;
      this.initVoice(s, -(4e6 + (id > 0 ? id % 1e6 : 0)), Role.Pad, K_DAC);
      this.vInPool[s] = 1;
      this.pool.claim(s, Tier.Medium, 0, false, false);
      this.dacOwn = true;
    }
    const p = ((pageStart % DAC_PAGES) + DAC_PAGES) % DAC_PAGES;
    this.dacVoice = s;
    this.dacAddr = DAC_BASE + p * DAC_PAGE;
    this.dacLen = Math.max(1, Math.min(DAC_PAGES, pageCount | 0)) * DAC_PAGE;
    this.dacPos = 0;
    const rate = rateHz > 500 ? (rateHz < 48000 ? rateHz : 48000) : 8000;
    this.dacInc = rate / this.sr;
    this.dacLevel = level > 0 ? (level < 1 ? level : 1) : 0;
    this.dacOwner = id;
    this.idle = 0;
  }

  // ───────────────────────────── report ─────────────────────────────

  writeReport(report: Float64Array, voiceBase: number, maxVoices: number): number {
    const pool = this.pool;
    pool.measure();
    report[RH.pressure] = pool.stage;
    report[RH.pool] = pool.pool;
    report[RH.free] = pool.free;
    report[RH.waiting] = pool.waiting;
    report[RH.noiseOwner] = -1;
    report[RH.dacOwner] = this.dacOwner;
    report[RH.echoCount] = this.eDelay > 0 || this.eW > 0 ? 1 : 0;
    const singing = this.sendAmp > 0.003;
    for (let u = 0; u < 23 && this.unitOffset + u < 23; u++) {
      const ow = pool.owner[u];
      const idx = this.unitOffset + u;
      let flags = this.unitOffset > 0 ? UnitFlag.ChipB : 0;
      if (ow === PERMANENT) {
        report[REPORT_UNITS_BASE + idx] = -1;
        flags |= UnitFlag.Permanent;
        if (singing) flags |= UnitFlag.Sounding;
      } else if (ow >= 0) {
        report[REPORT_UNITS_BASE + idx] = this.vId[ow];
        if (pool.keeper[ow]) flags |= UnitFlag.Keeper;
        if (pool.sharing[ow]) flags |= UnitFlag.Sharing;
        if (pool.visitor[ow]) flags |= UnitFlag.Visitor;
        if (this.vAmp[ow] > 0.003) flags |= UnitFlag.Sounding;
      } else report[REPORT_UNITS_BASE + idx] = -1;
      report[REPORT_UNIT_FLAGS_BASE + idx] = flags;
    }
    let c = 0;
    for (let v = 0; v < MAXV && c < maxVoices; v++) {
      if (!this.vOn[v]) continue;
      const b = voiceBase + c * REPORT_VOICE_STRIDE;
      report[b + VF.id] = this.vId[v];
      report[b + VF.amp] = this.vAmp[v];
      report[b + VF.pitch] = this.vHz[v];
      report[b + VF.harsh] = this.vHarsh[v];
      report[b + VF.units] = this.vInPool[v] ? pool.units[v] : 0;
      report[b + VF.sharing] = this.vInPool[v] && (pool.sharing[v] || pool.suspended[v] > 0) ? (pool.suspended[v] > 0 ? 2 : 1) : 0;
      report[b + VF.role] = this.vRole[v];
      report[b + VF.tier] = this.vInPool[v] ? (pool.keeper[v] ? Tier.Keeper : pool.tierOf(pool.units[v] - pool.borrowed[v])) : 0;
      c++;
    }
    return c;
  }

  // ───────────────────────────── diagnostics ─────────────────────────────

  voiceCount(): number {
    let c = 0;
    for (let v = 0; v < MAXV; v++) if (this.vOn[v]) c++;
    return c;
  }

  /** Units held by voices: the filter's permanent 8 aren't "in use", they're just gone (the crawler's leak check reads this). */
  unitsInUse(): number {
    let held = 0;
    const o = this.pool.owner;
    for (let u = 0; u < this.pool.n; u++) if (o[u] >= 0) held++;
    return held;
  }

  has(id: number): boolean {
    return this.find(id) >= 0;
  }

  /** Where the one filter is now, in Hz (diagnostic/tests). */
  get filterHz(): number {
    return this.fHz;
  }

  /** The silicon's deviation in octaves at a cutoff position (diagnostic/tests). */
  siliconAt(i: number): number {
    return this.silCurve[i];
  }

  /** The filter's state magnitude across every channel (diagnostic/tests). */
  filterState(): number {
    let m = 0;
    for (let c = 0; c < FCH; c++) {
      const a = Math.abs(this.ic1[c]);
      const b = Math.abs(this.ic2[c]);
      if (a > m) m = a;
      if (b > m) m = b;
    }
    return m;
  }
}

/** One counter sample, −1..1-ish. Several bits are the odd combinations: the waves ANDed as bytes. */
function osc(bits: number, ph: number, w: number, n: number): number {
  switch (bits) {
    case W_SAW:
      return (2 * ph - 1) * SAW_K;
    case W_TRI:
      return (ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph) * 0.95;
    case W_PULSE:
      return (ph < w ? 1 - w : -w) * PULSE_K;
    case W_NOISE:
      return (n / 127.5 - 1) * 0.8;
    default: {
      let v = 255;
      if (bits & W_SAW) v &= (ph * 255) | 0;
      if (bits & W_TRI) v &= ((ph < 0.5 ? 2 * ph : 2 - 2 * ph) * 255) | 0;
      if (bits & W_PULSE) v &= ph < w ? 255 : 0;
      if (bits & W_NOISE) v &= n;
      return (v / 127.5 - 1) * 0.8;
    }
  }
}

export const createMarrow = (): SoundChip => new Marrow();
