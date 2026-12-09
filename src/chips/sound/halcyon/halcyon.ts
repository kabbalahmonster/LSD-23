/**
 * Halcyon: the default sound chip (design/03, 16, 23). 23 phase-modulation operators pooled into
 * voices of 1–4, 8 routing patterns, a sine table, op-1-of-the-chain feedback that runs to noise,
 * stepped tick-rate envelopes with looping modes, one noise generator (white + periodic), a
 * Crunch DAC, a 60 Hz driver tick (50 Hz alt), and a 9-bit ladder output stage.
 *
 * Everything musical is read from Working Memory each voice tick through safe decoders: patches,
 * the role → patch map, the timbre table, the header, and the Tick Programs. Corruption reaches
 * all of it; nothing it can do produces NaN (and the limiter checks anyway).
 *
 * Real-time: no allocation after `init()`. Voices are struct-of-arrays. Each voice keeps its own
 * tick phase from its strike, so a recipe's shape doesn't jitter with where the strike lands
 * against the global tick; Pressure runs on the global chip tick.
 *
 * Voice ids: object ids from the Governor are ≥ 0; chip-internal voices (echo, sub-voices for the
 * anchor's X snare, stress, DAC) use negative ids. The host's Wake Chord also uses negative ids.
 */
import type { SoundChip, SoundChipDescriptor, ChipContext, RoleBuffers, ChipFrame } from '../../../audio/socket';
import { Role, Tier, SoundChipId } from '../../../core/types';
import { RH, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, REPORT_VOICE_STRIDE, VF, UnitFlag } from '../../../core/protocol';
import { programSlotFor, HDR, PATCH_A, DAC_BASE, DAC_PAGE, DAC_PAGES, SCRATCH_SHARED_DELTA, SCRATCH_SHARED_DELTA_BYTES } from '../../../memory/map';
import { isUiBlipId } from '../../../audio/ids';
import { decodeTickDivider, decExp, decRange, decUnit, decEnum } from '../../../memory/decode';
import { TickMachine, TState, CODE_START } from '../../../memory/tick-machine';
import { UnitPool, PERMANENT } from '../../../audio/pool';
import { QUANTUM } from '../../../audio/quantum';
import { H_HEADER, H_ROLEMAP, H_TIMBRE, H_PATCHES, PATCH_BYTES, HH, PF, OPF, OP_BYTES, ALG_MOD, ALG_CAR, BITS_RANGE, dRatio, dLevel, dAttackTicks, dDecayS, dReleaseS, dFb } from './layout';
import { HALCYON_PATCH_TABLE } from './panel';

const TB = 4096;
/** Stress mode: A dorian. */
const STRESS_NOTES = [110, 164.81, 220, 261.63, 329.63, 392, 440, 493.88];
const TMASK = TB - 1;
const SINE = new Float32Array(TB);
for (let i = 0; i < TB; i++) SINE[i] = Math.sin((2 * Math.PI * i) / TB);
/** Radians → table units. */
const IDX = TB / (2 * Math.PI);
/** Modulation index (radians) at op level 1. */
const MAX_INDEX = 8;
/** Inharmonic detune per op for "independent operator tuning". */
const WARP = [0, 0.071, 0.137, 0.213] as const;

/** Voice slots: more than units, so Waiting can exceed the pool (Crush). The report shows the first 48. */
export const MAXV = 64;
const OPS = 4;

const K_NORMAL = 0;
const K_ECHO = 1;
const K_SUB = 2;
const K_STRESS = 3;
const K_DAC = 4;
/** UI blip voice: outside the unit pool, two fixed operators, quiet. */
const K_UI = 5;
/** Inspector patch slots (src/audio/ids.ts PATCH_SLOT_LABELS) → Halcyon patch of that role:
 *  BRASS lead, GLASS bell, SLAP bass, WARM pad, PLUCK pluck, METAL clang, TICK hat, DRUM tom. */
const PATCH_SLOT_ROLE = [Role.Lead, Role.Bell, Role.Bass, Role.Pad, Role.Pluck, Role.Clang, Role.Hat, Role.Tom] as const;
/** Echo voices never take the last few voice slots (X sub-voices, blips and DAC need them). */
const ECHO_SLOT_RESERVE = 8;
const UI_OPS = 2;
const UI_MAX_STRENGTH = 0.1;
/** Rim memory / DAC capture rate (22 §Voids: 4 kHz, 8-bit). */
const CAPTURE_HZ = 4000;
/** Shared Zone timbre offset: modulator ratio nudge and feedback nudge at full delta. */
const SHARED_RATIO = 0.06;
const SHARED_FB = 0.6;

export const HALCYON_DESC: SoundChipDescriptor = {
  id: SoundChipId.Halcyon,
  key: 'halcyon',
  name: 'Halcyon',
  revision: 1,
  unitName: 'operator',
  tickRate: 60,
  tiers: { thin: 1, medium: 2, full: 4, keeper: 3 },
  keeperUnits: 3,
  pressureFree: 7,
  permanentUnits: 0,
  singleWire: false,
  aux: ['noise', 'dac'],
  kits: ['Model 23', 'Glasshouse', 'Furnace'],
  patchNames: ['BRASS', 'GLASS', 'SLAP', 'WARM', 'PLUCK', 'METAL', 'TICK', 'DRUM'],
  parameters: [
    { id: 'kit', label: 'Kit', addr: PATCH_A + H_HEADER + HH.kit, min: 0, max: 2, decode: 'enum', options: ['Model 23', 'Glasshouse', 'Furnace'] },
    { id: 'tick', label: 'Tick', addr: PATCH_A + H_HEADER + HH.tickMode, min: 0, max: 1, decode: 'enum', options: ['60 Hz', '50 Hz'], bytes: [0, 128] },
    { id: 'ladder', label: 'Ladder', addr: PATCH_A + H_HEADER + HH.ladder, min: 0, max: 1.5, decode: 'range' },
    { id: 'echo', label: 'Echo level', addr: PATCH_A + H_HEADER + HH.echoLevel, min: 0, max: 1, decode: 'range' },
    { id: 'lfo', label: 'LFO rate', addr: PATCH_A + H_HEADER + HH.lfoRate, min: 0.5, max: 12, decode: 'exp' },
  ],
  patchTable: HALCYON_PATCH_TABLE,
  tickBrightness: 150,
  crunchMap: { low: 'Studio: clean FM, smooth panning', high: 'Blown Cartridge: ladder distortion, bit loss, hard L/C/R panning' },
  laws: {
    coupling: 'One voice FM-modulates the other, with independent operator tuning: a metallic clang',
    thinning: '4 → 2 → 1 operators, outermost modulators first; the lone carrier uses feedback for harshness',
    sharing: 'One operator time-shares across voices at tick rate: a fast arpeggio',
    echo: 'A spare operator repeats the note at −12 dB, else it plays on the voice itself',
  },
};

const softclip = (x: number): number => {
  const c = x > 3 ? 3 : x < -3 ? -3 : x;
  return (c * (27 + c * c)) / (27 + 9 * c * c);
};

export class Halcyon implements SoundChip {
  readonly desc = HALCYON_DESC;

  // context
  private sr = 48000;
  private mem!: Uint8Array;
  private base = PATCH_A;
  private half: 0 | 1 = 0;
  private unitOffset = 0;
  private units = 23;
  tm!: TickMachine;
  pool!: UnitPool;

  // global tick
  private tickHz = 60;
  private spt = 800;
  private gTicks = 0;
  private lfoPh = 0;
  private lfoVal = 0;
  private hold = false;
  private crunch = 0;
  private stress = false;
  private kUp = 0;
  private kDown = 0;
  private kEnv = 0;
  private hpC = 0;
  private echoCounter = 0;
  private noiseOwner = -1;
  private noiseBest = 0;
  private clock = 0;
  private kitSel = 0;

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
  private vBaseHz = new Float32Array(MAXV);
  private vGlide = new Float32Array(MAXV);
  private vHz = new Float64Array(MAXV);
  private vHzT = new Float32Array(MAXV);
  private vKP = new Float32Array(MAXV);
  private vStrength = new Float32Array(MAXV);
  private vEnv = new Float32Array(MAXV);
  private vSus = new Float32Array(MAXV);
  private vSusH = new Float32Array(MAXV);
  private vPan = new Float32Array(MAXV);
  private vGainMul = new Float32Array(MAXV);
  private vKUp = new Float32Array(MAXV);
  private vTicks = new Float64Array(MAXV);
  // derived per tick
  private vN = new Uint8Array(MAXV);
  private vFbOp = new Int8Array(MAXV);
  private vFbHalf = new Float32Array(MAXV);
  private vFb1 = new Float32Array(MAXV);
  private vFb2 = new Float32Array(MAXV);
  private vRoute = new Float32Array(MAXV * 10); // k10 k20 k30 k21 k31 k32 c0 c1 c2 c3
  private vGainT = new Float32Array(MAXV);
  private vGain = new Float32Array(MAXV);
  private vNoiseT = new Float32Array(MAXV);
  private vNoise = new Float32Array(MAXV);
  private vPanLT = new Float32Array(MAXV);
  private vPanRT = new Float32Array(MAXV);
  private vPanL = new Float32Array(MAXV);
  private vPanR = new Float32Array(MAXV);
  private vNMode = new Uint8Array(MAXV);
  private vSvf = new Float32Array(MAXV * 4); // a1 a2 a3 k
  private vIc = new Float32Array(MAXV * 2);
  private vRng = new Int32Array(MAXV);
  private vLfsr = new Uint16Array(MAXV);
  private vNPh = new Float32Array(MAXV);
  private vNInc = new Float32Array(MAXV);
  private vDrive = new Float32Array(MAXV);
  private vDriveN = new Float32Array(MAXV);
  private vHp = new Float32Array(MAXV * 4);
  private vCpl = new Int16Array(MAXV).fill(-1);
  private vCplDepth = new Float32Array(MAXV);
  private vCplTicks = new Int16Array(MAXV);
  private vAmp = new Float32Array(MAXV);
  private vHarsh = new Float32Array(MAXV);
  // operators (MAXV × 4)
  private oPh = new Float64Array(MAXV * OPS);
  private oRatio = new Float32Array(MAXV * OPS);
  private oAmpT = new Float32Array(MAXV * OPS);
  private oAmp = new Float32Array(MAXV * OPS);
  private oEnv = new Float32Array(MAXV * OPS);
  private oStage = new Uint8Array(MAXV * OPS);
  private scratch = new Float32Array(MAXV * QUANTUM);

  // output stage
  private osHoldPh = 1;
  private osHL = 0;
  private osHR = 0;
  private osZL = 0;
  private osZR = 0;

  // DAC
  private dacVoice = -1;
  private dacAddr = 0;
  private dacLen = 0;
  private dacPos = 0;
  private dacInc = 0;
  private dacLevel = 0;
  private dacOwner = -1;
  /** True when the DAC plays through its own (claimed) voice; false when it rides an existing voice. */
  private dacOwn = true;
  /** Shared Zone delta → timbre offset (−1..1; exactly 0 for clean memory). */
  private sharedOff = 0;
  // capture
  private capRole = -1;
  private capAddr = 0;
  private capLen = 0;
  private capPos = 0;
  private capAcc = 0;
  private capCount = 0;
  private capDiv = 6;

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
    this.units = ctx.units;
    this.tm = new TickMachine(MAXV, ctx.mem, ctx.poked, ctx.seed ^ 0x5eed);
    const pf = Math.max(1, Math.round((HALCYON_DESC.pressureFree * ctx.units) / 23));
    this.pool = new UnitPool({
      units: ctx.units,
      tiers: HALCYON_DESC.tiers,
      keeperUnits: HALCYON_DESC.keeperUnits,
      pressureFree: pf,
      permanentUnits: HALCYON_DESC.permanentUnits,
      maxVoices: MAXV,
      tickHz: 60,
    });
    this.kUp = 1 - Math.exp(-1 / (0.0007 * this.sr));
    this.kDown = 1 - Math.exp(-1 / (0.006 * this.sr));
    this.kEnv = 1 - Math.exp(-1 / (0.003 * this.sr));
    this.hpC = Math.exp((-2 * Math.PI * 120) / this.sr);
    this.capDiv = Math.max(1, Math.round(this.sr / CAPTURE_HZ));
    for (let v = 0; v < MAXV; v++) this.vRng[v] = (0x9e3779b9 ^ (ctx.seed * 7919 + v * 104729)) | 1;
    this.updateTickRate();
    this.gTicks = 0;
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private hdr(f: number): number {
    return this.mem[this.base + H_HEADER + f];
  }

  private updateTickRate(): void {
    const base = this.hdr(HH.tickMode) < 128 ? 60 : 50;
    this.tickHz = base * decodeTickDivider(this.mem[HDR.tickDivider]);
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

  /** Free the oldest echo / sub-voice slot (its units go back to the pool). −1 if none. */
  private evictExpendable(): number {
    let best = -1;
    let bestAge = -1;
    for (let v = 0; v < MAXV; v++) {
      if (!this.vOn[v] || (this.vKind[v] !== K_ECHO && this.vKind[v] !== K_SUB)) continue;
      if (this.vSince[v] > bestAge) {
        bestAge = this.vSince[v];
        best = v;
      }
    }
    if (best >= 0) this.finalize(best);
    return best;
  }

  private alloc(): number {
    for (let v = 0; v < MAXV; v++) if (!this.vOn[v]) return v;
    return -1;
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
    this.vBaseHz[v] = 220;
    this.vGlide[v] = 0;
    this.vHz[v] = 220;
    this.vHzT[v] = 220;
    this.vStrength[v] = 0;
    this.vEnv[v] = 0;
    this.vSus[v] = 0;
    this.vSusH[v] = 0;
    this.vPan[v] = 0;
    this.vGainMul[v] = 1;
    this.vKUp[v] = this.kUp;
    this.vTicks[v] = 0;
    this.vGainT[v] = 0;
    this.vGain[v] = 0;
    this.vNoiseT[v] = 0;
    this.vNoise[v] = 0;
    this.vPanL[v] = this.vPanLT[v] = Math.SQRT1_2;
    this.vPanR[v] = this.vPanRT[v] = Math.SQRT1_2;
    this.vCpl[v] = -1;
    this.vCplTicks[v] = 0;
    this.vAmp[v] = 0;
    this.vHarsh[v] = 0;
    this.vFb1[v] = 0;
    this.vFb2[v] = 0;
    this.vIc[v * 2] = 0;
    this.vIc[v * 2 + 1] = 0;
    for (let k = 0; k < 4; k++) this.vHp[v * 4 + k] = 0;
    for (let k = 0; k < OPS; k++) {
      const o = v * OPS + k;
      this.oPh[o] = 0;
      this.oAmp[o] = 0;
      this.oAmpT[o] = 0;
      this.oEnv[o] = 0;
      this.oStage[o] = 0;
    }
    this.tm.stop(v);
  }

  private finalize(v: number): void {
    if (this.vInPool[v]) this.pool.release(v);
    this.vInPool[v] = 0;
    this.vOn[v] = 0;
    this.vAmp[v] = 0;
    this.tm.stop(v);
    for (let u = 0; u < MAXV; u++) if (this.vCpl[u] === v) this.vCpl[u] = -1;
    if (this.dacVoice === v) this.dacVoice = -1;
  }

  private restartOps(v: number): void {
    for (let k = 0; k < OPS; k++) {
      const o = v * OPS + k;
      this.oStage[o] = 0;
      this.oEnv[o] = 0;
    }
  }

  private beginRelease(v: number): void {
    if (this.vReleasing[v]) return;
    this.vReleasing[v] = 1;
    this.tm.release(v);
    for (let k = 0; k < OPS; k++) this.oStage[v * OPS + k] = 3;
  }

  private startProgram(v: number, role: number, pitchHz: number, strength: number, pan: number, decayMul: number, attackSoft: number, gainMul: number): void {
    const tm = this.tm;
    tm.start(v, programSlotFor(this.half, role));
    tm.decayMul[v] = decayMul;
    this.vRole[v] = role;
    this.vRecipe[v] = role !== this.vHome[v] ? 1 : 0;
    if (this.vRecipe[v] && this.vInPool[v] && (this.vHeld[v] || this.pool.keeper[v])) {
      const room = HALCYON_DESC.tiers.full - this.pool.units[v];
      if (room > 0) this.pool.borrow(v, room);
    }
    this.vStarted[v] = 1;
    this.vSince[v] = 0;
    this.vStrength[v] = strength;
    this.vEnv[v] = 0.18 + 0.82 * strength;
    this.vBaseHz[v] = pitchHz;
    this.vPan[v] = pan;
    this.vGainMul[v] = gainMul;
    const soft = attackSoft;
    this.vKUp[v] = soft > 0 ? 1 - Math.exp(-1 / ((0.0007 + 0.03 * soft) * this.sr)) : this.kUp;
    // One-shots on a holding program (one with a release section) auto-release after the header's
    // hold time; self-ending recipes get a 10 s safety cap (a corrupted program can't hold forever).
    const holds = this.mem[TickMachine.slotBase(programSlotFor(this.half, role))] !== 0;
    const isKeeper = this.vInPool[v] === 1 && this.pool.keeper[v] === 1;
    this.vOneShot[v] = this.vHeld[v] || isKeeper ? -1 : holds ? Math.max(1, this.hdr(HH.oneShotHold)) : Math.round(this.tickHz * 10);
    for (let k = 0; k < OPS; k++) {
      const o = v * OPS + k;
      this.oPh[o] = 0;
      this.oStage[o] = 0;
      this.oEnv[o] = 0;
    }
    this.vFb1[v] = 0;
    this.vFb2[v] = 0;
    this.vTicks[v] = 0;
    this.voiceTick(v, true);
    this.vHz[v] = this.vHzT[v];
    this.vTicks[v] = this.spt;
  }

  private onEnd(v: number): void {
    if (this.vReleasing[v]) {
      this.finalize(v);
      return;
    }
    if (this.vRecipe[v]) {
      if (this.vInPool[v]) this.pool.returnBorrowed(v);
      this.vRecipe[v] = 0;
      this.vRole[v] = this.vHome[v];
      const slot = programSlotFor(this.half, this.vHome[v]);
      const holdByte = this.mem[TickMachine.slotBase(slot) + 1];
      const keeps = this.vHeld[v] || (this.vInPool[v] && this.pool.keeper[v]);
      if (keeps && holdByte !== 0 && this.vKind[v] === K_NORMAL) {
        this.tm.start(v, slot, holdByte);
        this.vEnv[v] = 0;
        return;
      }
      if (!keeps || this.vKind[v] !== K_NORMAL) this.finalize(v);
      return;
    }
    const keeps = this.vHeld[v] || (this.vInPool[v] && this.pool.keeper[v]);
    if (!keeps || this.vKind[v] !== K_NORMAL) this.finalize(v);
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
      this.restartOps(v);
      tm.trig[v] = -1;
    }
    if (this.vSince[v] < 65535) this.vSince[v]++;
    if (this.vOneShot[v] > 0 && --this.vOneShot[v] === 0 && !this.vReleasing[v] && tm.state[v] === TState.Running) this.beginRelease(v);
    if (this.vCplTicks[v] > 0 && --this.vCplTicks[v] === 0) this.vCpl[v] = -1;

    const mem = this.mem;
    const hb = this.base;
    const tb = hb + H_TIMBRE + (tm.timbre[v] & 15) * 4;
    const toneMix = mem[tb] / 255;
    const sel = mem[tb + 1];
    let warp = mem[tb + 2] / 255;
    const kit = (decEnum(mem[hb + H_HEADER + HH.kit], 3) + this.kitSel) % 3;
    const po = this.vPatch[v];
    const prole = po >= 0 && this.vRole[v] === this.vHome[v] ? PATCH_SLOT_ROLE[po & 7] : sel === 0 ? mem[hb + H_ROLEMAP + (this.vRole[v] % 10)] % 10 : (sel - 1) % 10;
    const pb = hb + H_PATCHES + (kit * 10 + prole) * PATCH_BYTES;

    const alg = mem[pb + PF.alg] & 7;
    const inPool = this.vInPool[v] === 1;
    let n = inPool ? this.pool.units[v] : this.vKind[v] === K_UI ? UI_OPS : 0;
    if (n > OPS) n = OPS;
    const suspended = inPool && this.pool.suspended[v] > 0;
    this.vN[v] = n;

    // Routing.
    const mods = ALG_MOD[alg];
    const car = ALG_CAR[alg];
    const r = v * 10;
    const rt = this.vRoute;
    rt[r] = mods[0] & 2 ? 1 : 0; // op2 → op1
    rt[r + 1] = mods[0] & 4 ? 1 : 0; // op3 → op1
    rt[r + 2] = mods[0] & 8 ? 1 : 0; // op4 → op1
    rt[r + 3] = mods[1] & 4 ? 1 : 0; // op3 → op2
    rt[r + 4] = mods[1] & 8 ? 1 : 0; // op4 → op2
    rt[r + 5] = mods[2] & 8 ? 1 : 0; // op4 → op3
    for (let k = 0; k < 4; k++) rt[r + 6 + k] = car & (1 << k) ? 1 : 0;

    // Harshness: the higher of program and Sustain, plus a little strike velocity.
    const sens = decUnit(mem[pb + PF.harshSens]);
    const vel = decUnit(mem[pb + PF.velBright]);
    let h = Math.max(tm.harsh[v] / 255, this.vSusH[v]) + vel * (this.vStrength[v] - 0.5) * 0.4;
    h = h < 0 ? 0 : h > 1 ? 1 : h;
    const hm = 1 - sens + 2 * sens * h;
    this.vHarsh[v] = h;

    // Feedback: on the outermost remaining operator; alone, the carrier uses thinFb for harshness.
    this.vFbOp[v] = n > 0 ? n - 1 : 0;
    const so = this.sharedOff;
    let fbRad = n <= 1 ? dFb(mem[pb + PF.thinFb]) * (0.3 + 1.4 * h) : dFb(mem[pb + PF.fb]) * hm;
    if (so !== 0) fbRad *= 1 + SHARED_FB * (so < 0 ? -so : so);
    this.vFbHalf[v] = fbRad * IDX * 0.5;

    // Coupling warp: independent operator tuning while coupled.
    if (this.vCpl[v] >= 0) warp += decUnit(this.hdr(HH.coupleWarp)) * this.vCplDepth[v];

    // Operators.
    const dm = tm.decayMul[v] > 0.05 ? tm.decayMul[v] : 0.05;
    const tickHz = this.tickHz;
    const releasing = this.vReleasing[v] === 1;
    for (let k = 0; k < OPS; k++) {
      const o = v * OPS + k;
      const ob = pb + PF.ops + k * OP_BYTES;
      this.oRatio[o] = dRatio(mem[ob + OPF.coarse], mem[ob + OPF.fine]) * (1 + warp * WARP[k]) * (k > 0 && so !== 0 ? 1 + so * SHARED_RATIO * k : 1);
      const lvl = dLevel(mem[ob + OPF.level]);
      const sus = decUnit(mem[ob + OPF.sustain]);
      const loop = decEnum(mem[ob + OPF.loop], 3);
      let e = this.oEnv[o];
      let st = releasing ? 3 : this.oStage[o];
      if (st === 0) {
        const at = dAttackTicks(mem[ob + OPF.attack]);
        if (at <= 0.5) {
          e = 1;
          st = 1;
        } else {
          e += 1 / at;
          if (e >= 1) {
            e = 1;
            st = 1;
          }
        }
      } else if (st === 1 || st === 2) {
        const df = Math.exp(-6.907755 / (dDecayS(mem[ob + OPF.decay]) * tickHz * dm));
        if (st === 1) {
          e = sus + (e - sus) * df;
          if (loop !== 0 && e - sus < 0.02 * (1 - sus) + 1e-4) {
            if (loop === 1) {
              e = 0;
              st = 0;
            } else st = 2;
          }
        } else {
          e += (1 - e) * (1 - df);
          if (e > 0.97) st = 1;
        }
      } else {
        e *= Math.exp(-6.907755 / (dReleaseS(mem[ob + OPF.release]) * tickHz));
      }
      this.oEnv[o] = e;
      this.oStage[o] = st;
      const isCar = (car & (1 << k)) !== 0;
      this.oAmpT[o] = k < n ? (isCar ? lvl * e : lvl * e * MAX_INDEX * IDX * hm) : 0;
    }

    // Strike envelope: held voices relax toward their sustain level.
    const held = this.vHeld[v] === 1 || (inPool && this.pool.keeper[v] === 1);
    if (held) this.vEnv[v] *= Math.exp(-6.907755 / (decExp(mem[pb + PF.strikeDecay], 0.03, 8) * tickHz * dm));

    // Level = program level × max(strike envelope, sustain) (one-shots: strike strength).
    const prog = tm.level[v] / 255;
    const env = held ? Math.max(this.vEnv[v], this.vSus[v]) : this.vEnv[v];
    const lvl = prog * env * decRange(mem[pb + PF.trim], 0, 2) * decRange(this.hdr(HH.trim), 0, 2) * this.vGainMul[v];
    let gT = n > 0 ? lvl * toneMix : 0;
    let nT = lvl * (tm.noise[v] / 255) * decRange(mem[pb + PF.noiseTrim], 0, 2);
    let nMode = decEnum(mem[pb + PF.noiseMode], 4);
    let nCut = decExp(mem[pb + PF.noiseCut], 60, 16000);
    if (suspended) {
      // Crush cover: a quiet, filtered noise shadow of the voice.
      gT = 0;
      nT = Math.max(nT, lvl * 0.16);
      nMode = 0;
      nCut = Math.min(6000, this.vHzT[v] * 3 + 200);
    }
    this.vGainT[v] = gT;
    this.vNoiseT[v] = nT;
    this.vNMode[v] = nMode;
    if (nT > this.noiseBest) {
      this.noiseBest = nT;
      this.noiseOwner = this.vId[v];
    }

    // Pitch.
    const track = decUnit(mem[pb + PF.track]);
    const fixed = decExp(mem[pb + PF.fixedHz], 20, 4000);
    let hz = this.vBaseHz[v];
    if (track < 0.999) hz = Math.exp(Math.log(fixed) + (Math.log(hz) - Math.log(fixed)) * track);
    const lfoC = decRange(mem[pb + PF.lfoCents], 0, 60);
    hz *= Math.pow(2, (tm.pitch[v] + (this.lfoVal * lfoC) / 100) / 12);
    if (!(hz > 8)) hz = 8;
    else if (hz > 16000) hz = 16000;
    this.vHzT[v] = hz;
    const ps = decExp(mem[pb + PF.pitchSmooth], 0.5, 50) * 0.001;
    const tau = Math.max(ps, this.vGlide[v] / 3);
    this.vKP[v] = 1 - Math.exp(-1 / (tau * this.sr));

    // Pan (hard L/C/R at high Crunch).
    let p = this.vPan[v] + tm.pan[v] / 128;
    p = p < -1 ? -1 : p > 1 ? 1 : p;
    if (this.crunch > decUnit(this.hdr(HH.hardPanAt))) p = p < -0.33 ? -1 : p > 0.33 ? 1 : 0;
    const ang = ((p + 1) * Math.PI) / 4;
    this.vPanLT[v] = Math.cos(ang);
    this.vPanRT[v] = Math.sin(ang);

    // Noise filter (TPT state-variable).
    if (nT > 0 || this.vNoise[v] > 1e-6) {
      const fc = nCut > this.sr * 0.45 ? this.sr * 0.45 : nCut;
      const g = Math.tan((Math.PI * fc) / this.sr);
      const kq = 1 / decExp(mem[pb + PF.noiseQ], 0.5, 12);
      const a1 = 1 / (1 + g * (g + kq));
      const s = v * 4;
      this.vSvf[s] = a1;
      this.vSvf[s + 1] = g * a1;
      this.vSvf[s + 2] = g * g * a1;
      this.vSvf[s + 3] = kq;
      const c = (hz * 127) / this.sr;
      this.vNInc[v] = c > 1 ? 1 : c;
    }

    // Drive.
    const d = decRange(mem[pb + PF.drive], 1, 6);
    this.vDrive[v] = d;
    this.vDriveN[v] = 1 / softclip(d);

    const amp = gT + nT;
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
      this.gTicks -= seg;
      s += seg;
    }
    if (this.capRole >= 0) this.capture(out, start, end);
    this.clock += end - start;
  }

  private globalTick(): void {
    this.updateTickRate();
    // Corruption stage ≥ 4 is Mutiny: POKE may reach neighbouring slots (13).
    this.tm.mutiny = this.mem[HDR.corruptionStage] >= 4;
    // Shared Zone (13 §One memory map): the live palette's delta, plus a quarter of the others' average.
    const m = this.mem;
    let acc = 0;
    for (let i = 1; i < SCRATCH_SHARED_DELTA_BYTES; i++) acc += ((m[SCRATCH_SHARED_DELTA + i] ^ 128) - 128) / 128;
    const off = ((m[SCRATCH_SHARED_DELTA] ^ 128) - 128) / 128 + (0.25 * acc) / (SCRATCH_SHARED_DELTA_BYTES - 1);
    this.sharedOff = off > 1 ? 1 : off < -1 ? -1 : off;
    this.pool.tick();
    this.lfoPh += decExp(this.hdr(HH.lfoRate), 0.5, 12) / this.tickHz;
    if (this.lfoPh >= 1) this.lfoPh -= Math.floor(this.lfoPh);
    this.lfoVal = Math.sin(2 * Math.PI * this.lfoPh);
    this.noiseBest = 0;
    if (this.noiseOwner !== -1 && this.find(this.noiseOwner) < 0) this.noiseOwner = -1;
    if (this.stress && this.pool.countFree() > 0) this.stressFill();
  }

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
    let g = this.vGain[v];
    const gT = this.vGainT[v];
    let ng = this.vNoise[v];
    const ngT = this.vNoiseT[v];
    if (g < 1e-5 && gT === 0 && ng < 1e-5 && ngT === 0) {
      this.vGain[v] = 0;
      this.vNoise[v] = 0;
      return;
    }
    const role = this.vRole[v];
    const L = out[role * 2];
    const R = out[role * 2 + 1];
    const o = v * OPS;
    const n = this.vN[v];
    const oPh = this.oPh;
    let p0 = oPh[o];
    let p1 = oPh[o + 1];
    let p2 = oPh[o + 2];
    let p3 = oPh[o + 3];
    const r0 = this.oRatio[o];
    const r1 = this.oRatio[o + 1];
    const r2 = this.oRatio[o + 2];
    const r3 = this.oRatio[o + 3];
    let a0 = this.oAmp[o];
    let a1 = this.oAmp[o + 1];
    let a2 = this.oAmp[o + 2];
    let a3 = this.oAmp[o + 3];
    const A0 = this.oAmpT[o];
    const A1 = this.oAmpT[o + 1];
    const A2 = this.oAmpT[o + 2];
    const A3 = this.oAmpT[o + 3];
    const rt = this.vRoute;
    const rb = v * 10;
    const k10 = rt[rb];
    const k20 = rt[rb + 1];
    const k30 = rt[rb + 2];
    const k21 = rt[rb + 3];
    const k31 = rt[rb + 4];
    const k32 = rt[rb + 5];
    const c0 = rt[rb + 6];
    const c1 = rt[rb + 7];
    const c2 = rt[rb + 8];
    const c3 = rt[rb + 9];
    const fbOp = this.vFbOp[v];
    const fbH = this.vFbHalf[v];
    const f0 = fbOp === 0 ? fbH : 0;
    const f1m = fbOp === 1 ? fbH : 0;
    const f2m = fbOp === 2 ? fbH : 0;
    const f3m = fbOp === 3 ? fbH : 0;
    let fa = this.vFb1[v];
    let fb = this.vFb2[v];
    let hz = this.vHz[v];
    const hzT = this.vHzT[v];
    const kP = this.vKP[v];
    const kE = this.kEnv;
    const kUp = this.vKUp[v];
    const kDn = this.kDown;
    let pl = this.vPanL[v];
    let pr = this.vPanR[v];
    const plT = this.vPanLT[v];
    const prT = this.vPanRT[v];
    const drive = this.vDrive[v];
    const driveN = this.vDriveN[v];
    const doDrive = drive > 1.01;
    // noise
    const noiseOn = ngT > 0 || ng > 1e-6;
    const sv = v * 4;
    const sa1 = this.vSvf[sv];
    const sa2 = this.vSvf[sv + 1];
    const sa3 = this.vSvf[sv + 2];
    const sk = this.vSvf[sv + 3];
    let ic1 = this.vIc[v * 2];
    let ic2 = this.vIc[v * 2 + 1];
    let rng = this.vRng[v];
    let lfsr = this.vLfsr[v] || 1;
    let nph = this.vNPh[v];
    const ninc = this.vNInc[v];
    const nMode = this.vNMode[v];
    // sub high-pass (bass voices that may not keep < 120 Hz)
    const hpOn = role === Role.Bass && this.vSubAllowed[v] === 0;
    const hc = this.hpC;
    const hp = this.vHp;
    let hy1 = hp[sv];
    let hx1 = hp[sv + 1];
    let hy2 = hp[sv + 2];
    let hx2 = hp[sv + 3];
    // coupling
    const cs = this.vCpl[v];
    const cplK = cs >= 0 ? this.vCplDepth[v] * 3 * IDX : 0;
    const csBase = cs >= 0 ? cs * QUANTUM : 0;
    const scratch = this.scratch;
    const myBase = v * QUANTUM;
    const incK = TB / this.sr;

    for (let i = a; i < b; i++) {
      hz += (hzT - hz) * kP;
      const bi = hz * incK;
      const fbv = fa + fb;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      let o1 = 0;
      let o2 = 0;
      let o3 = 0;
      let tone = 0;
      if (n > 0) {
        if (n > 3) {
          a3 += (A3 - a3) * kE;
          p3 += bi * r3;
          if (p3 >= TB) p3 -= TB;
          s3 = SINE[((p3 + fbv * f3m) | 0) & TMASK];
          o3 = s3 * a3;
        }
        if (n > 2) {
          a2 += (A2 - a2) * kE;
          p2 += bi * r2;
          if (p2 >= TB) p2 -= TB;
          s2 = SINE[((p2 + o3 * k32 + fbv * f2m) | 0) & TMASK];
          o2 = s2 * a2;
        }
        if (n > 1) {
          a1 += (A1 - a1) * kE;
          p1 += bi * r1;
          if (p1 >= TB) p1 -= TB;
          s1 = SINE[((p1 + o2 * k21 + o3 * k31 + fbv * f1m) | 0) & TMASK];
          o1 = s1 * a1;
        }
        a0 += (A0 - a0) * kE;
        p0 += bi * r0;
        if (p0 >= TB) p0 -= TB;
        const cm = cs >= 0 ? scratch[csBase + i] * cplK : 0;
        s0 = SINE[((p0 + o1 * k10 + o2 * k20 + o3 * k30 + cm + fbv * f0) | 0) & TMASK];
        tone = s0 * a0 * c0 + o1 * c1 + o2 * c2 + o3 * c3;
        fb = fa;
        fa = fbOp === 0 ? s0 : fbOp === 1 ? s1 : fbOp === 2 ? s2 : s3;
        if (doDrive) tone = softclip(tone * drive) * driveN;
      }
      g += (gT - g) * (gT > g ? kUp : kDn);
      let y = tone * g;
      if (noiseOn) {
        ng += (ngT - ng) * (ngT > ng ? kUp : kDn);
        let raw: number;
        if (nMode === 3) {
          nph += ninc;
          if (nph >= 1) {
            nph -= 1;
            const bit = (lfsr ^ (lfsr >> 1)) & 1;
            lfsr = (lfsr >> 1) | (bit << 6);
          }
          raw = lfsr & 1 ? 0.8 : -0.8;
        } else {
          rng ^= rng << 13;
          rng ^= rng >>> 17;
          rng ^= rng << 5;
          raw = rng / 2147483648;
        }
        const v3 = raw - ic2;
        const v1 = sa1 * ic1 + sa2 * v3;
        const v2 = ic2 + sa2 * ic1 + sa3 * v3;
        ic1 = 2 * v1 - ic1;
        ic2 = 2 * v2 - ic2;
        const nOut = nMode === 1 ? v1 * sk : nMode === 2 ? raw - sk * v1 - v2 : v2;
        y += nOut * ng;
      }
      if (hpOn) {
        const y1 = hc * (hy1 + y - hx1);
        hx1 = y;
        hy1 = y1;
        const y2 = hc * (hy2 + y1 - hx2);
        hx2 = y1;
        hy2 = y2;
        y = y2;
      }
      scratch[myBase + i] = y;
      pl += (plT - pl) * kE;
      pr += (prT - pr) * kE;
      L[i] += y * pl;
      R[i] += y * pr;
    }
    oPh[o] = p0;
    oPh[o + 1] = p1;
    oPh[o + 2] = p2;
    oPh[o + 3] = p3;
    this.oAmp[o] = a0;
    this.oAmp[o + 1] = a1;
    this.oAmp[o + 2] = a2;
    this.oAmp[o + 3] = a3;
    this.vFb1[v] = fa;
    this.vFb2[v] = fb;
    this.vHz[v] = hz;
    this.vGain[v] = g;
    this.vNoise[v] = ng;
    this.vPanL[v] = pl;
    this.vPanR[v] = pr;
    this.vIc[v * 2] = ic1;
    this.vIc[v * 2 + 1] = ic2;
    this.vRng[v] = rng;
    this.vLfsr[v] = lfsr;
    this.vNPh[v] = nph;
    hp[sv] = hy1;
    hp[sv + 1] = hx1;
    hp[sv + 2] = hy2;
    hp[sv + 3] = hx2;
  }

  private renderDac(out: RoleBuffers, a: number, b: number): void {
    const dv = this.dacVoice;
    const role = this.dacOwn ? Role.Pad : this.vRole[dv];
    const L = out[role * 2];
    const R = out[role * 2 + 1];
    const mem = this.mem;
    // Riding a held voice: it needs units to sound (Pressure applies to rim memory too).
    const lvl = !this.dacOwn && this.vInPool[dv] && this.pool.units[dv] === 0 ? 0 : this.dacLevel;
    const pl = this.dacOwn ? 0.7 : this.vPanL[dv];
    const pr = this.dacOwn ? 0.7 : this.vPanR[dv];
    for (let i = a; i < b; i++) {
      if (this.dacPos >= this.dacLen) {
        this.dacVoice = -1;
        this.dacOwner = -1;
        if (this.dacOwn) this.finalize(dv);
        return;
      }
      const addr = this.dacAddr + (this.dacPos | 0);
      const s = (((mem[DAC_BASE + ((addr - DAC_BASE) % (DAC_PAGES * DAC_PAGE))] ^ 128) - 128) / 128) * lvl;
      L[i] += s * pl;
      R[i] += s * pr;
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

  /** Chip output stage: 9-bit-style rounding, ladder offset near zero, sample-rate reduction, lo-fi filter. */
  outputStage(l: Float32Array, r: Float32Array, start: number, end: number, crunch: number): void {
    const c = crunch < 0 ? 0 : crunch > 1 ? 1 : crunch;
    const bc = decRange(this.hdr(HH.bitsClean), BITS_RANGE[0], BITS_RANGE[1]);
    const bm = decRange(this.hdr(HH.bitsMid), BITS_RANGE[0], BITS_RANGE[1]);
    const bx = decRange(this.hdr(HH.bitsCrushed), BITS_RANGE[0], BITS_RANGE[1]);
    const bits = c < 0.3 ? bc + (bm - bc) * (c / 0.3) : bm + (bx - bm) * ((c - 0.3) / 0.7);
    const step = Math.pow(2, 1 - bits);
    const inv = 1 / step;
    const lad = decRange(this.hdr(HH.ladder), 0, 1.5) * step * (0.5 + c);
    const fcClean = decExp(this.hdr(HH.lofiClean), 2000, 20000);
    const fcCrush = decExp(this.hdr(HH.lofiCrushed), 1000, 20000);
    let fc = fcClean * Math.pow(fcCrush / fcClean, c);
    if (fc > this.sr * 0.45) fc = this.sr * 0.45;
    const la = 1 - Math.exp((-2 * Math.PI * fc) / this.sr);
    const srMax = decRange(this.hdr(HH.srReduce), 1, 12);
    const t = c > 0.5 ? (c - 0.5) / 0.5 : 0;
    const hold = 1 + (srMax - 1) * t * Math.sqrt(t);
    const hInc = 1 / hold;
    let ph = this.osHoldPh;
    let hl = this.osHL;
    let hr = this.osHR;
    let zl = this.osZL;
    let zr = this.osZR;
    for (let i = start; i < end; i++) {
      ph += hInc;
      if (ph >= 1) {
        ph -= 1;
        const ql = Math.round(l[i] * inv);
        const qr = Math.round(r[i] * inv);
        hl = ql * step + (ql > 0 ? lad : ql < 0 ? -lad : 0);
        hr = qr * step + (qr > 0 ? lad : qr < 0 ? -lad : 0);
      }
      zl += (hl - zl) * la;
      zr += (hr - zr) * la;
      l[i] = zl;
      r[i] = zr;
    }
    this.osHoldPh = ph;
    this.osHL = hl;
    this.osHR = hr;
    this.osZL = zl;
    this.osZR = zr;
  }

  // ───────────────────────────── socket requests ─────────────────────────────

  claim(id: number, tier: Tier, priority: number, role: Role, keeper: boolean, visitor: boolean): void {
    const rl = (role >>> 0) % 10;
    let v = this.find(id);
    // A Claim on an id whose voice is still releasing starts a fresh voice (the tail is cut).
    if (v >= 0 && this.vReleasing[v]) {
      this.finalize(v);
      v = -1;
    }
    if (v >= 0) {
      if (this.vInPool[v]) this.pool.setKeeper(v, keeper, tier, priority);
      this.vHome[v] = rl;
      if (!this.vRecipe[v]) this.vRole[v] = rl;
      return;
    }
    v = this.alloc();
    // Slots full (an echo storm): a Governor voice outranks the oldest echo or sub-voice.
    if (v < 0) v = this.evictExpendable();
    if (v < 0) return;
    this.initVoice(v, id, rl, K_NORMAL);
    this.vInPool[v] = 1;
    this.pool.claim(v, keeper ? Tier.Keeper : tier, priority, keeper, visitor);
  }

  strike(id: number, role: Role, pitchHz: number, strength: number, pan: number, echo: boolean, decayMul: number, attackSoft: number): void {
    const rl = (role >>> 0) % 10;
    const hz = pitchHz > 10 && pitchHz < 12000 ? pitchHz : pitchHz >= 12000 ? 12000 : pitchHz > 0 ? 10 : 220;
    const cap = isUiBlipId(id) ? UI_MAX_STRENGTH : 1;
    const st = strength > 0 ? (strength < cap ? strength : cap) : 0;
    const pn = pan > -1 ? (pan < 1 ? pan : 1) : -1;
    const dm = decayMul > 0.1 ? (decayMul < 8 ? decayMul : 8) : decayMul > 0 ? 0.1 : 1;
    const soft = attackSoft > 0 ? (attackSoft < 1 ? attackSoft : 1) : 0;
    let v = this.find(id);
    // An echo of a voice that has already gone plays on its own echo voice, never through an implicit claim.
    if (v < 0 && echo && !isUiBlipId(id)) {
      if (this.pool.countFree() >= 1 && this.freeSlots() > ECHO_SLOT_RESERVE) {
        const e = this.alloc();
        if (e >= 0) {
          this.initVoice(e, -(1e6 + (this.echoCounter++ % 1e6)), rl, K_ECHO);
          this.vInPool[e] = 1;
          this.pool.claim(e, Tier.Thin, -1, false, false);
          this.startProgram(e, rl, hz, st, pn, dm, soft, decUnit(this.hdr(HH.echoLevel)));
        }
      }
      return;
    }
    if (v < 0 && isUiBlipId(id)) {
      // UI blip: a voice outside the pool (no units, never counted by Pressure), capped quiet.
      v = this.alloc();
      if (v < 0) return;
      this.initVoice(v, id, rl, K_UI);
      this.startProgram(v, rl, hz, st, pn, dm, soft, 1);
      return;
    }
    if (v < 0) {
      // Implicit one-shot claim (Governor normally claims first).
      this.claim(id, Tier.Medium, 0, rl as Role, false, false);
      v = this.find(id);
      if (v < 0) return;
    }
    const echoLvl = decUnit(this.hdr(HH.echoLevel));
    if (echo) {
      if (this.pool.countFree() >= 1 && this.freeSlots() > ECHO_SLOT_RESERVE) {
        const e = this.alloc();
        if (e >= 0) {
          this.initVoice(e, -(1e6 + (this.echoCounter++ % 1e6)), rl, K_ECHO);
          this.vInPool[e] = 1;
          this.pool.claim(e, Tier.Thin, -1, false, this.vInPool[v] === 1 && this.pool.visitor[v] === 1);
          this.startProgram(e, rl, hz, st, pn, dm, soft, echoLvl);
          return;
        }
      }
      if (this.vReleasing[v]) return;
      this.startProgram(v, rl, hz, st, pn, dm, soft, echoLvl);
      return;
    }
    if (this.vReleasing[v]) return;
    // A second role struck at (almost) the same moment as a running recipe: the anchor's X.
    // It takes a sub-voice with one borrowed unit if one is free, else it plays on Noise alone.
    if (this.vStarted[v] && this.vSince[v] <= 2 && rl !== this.vRole[v] && this.tm.state[v] === TState.Running) {
      const s = this.alloc();
      if (s >= 0) {
        this.initVoice(s, -(2e6 + v), rl, K_SUB);
        if (this.pool.countFree() >= 1) {
          this.vInPool[s] = 1;
          this.pool.claim(s, Tier.Thin, 1, false, false);
        }
        this.startProgram(s, rl, hz, st, pn, dm, soft, 1);
        return;
      }
      // No slot for the second hit: the first (the Keeper's kick on an X) keeps the voice.
      return;
    }
    this.startProgram(v, rl, hz, st, pn, dm, soft, 1);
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
      this.restartOps(v);
      this.vHz[v] = hz;
    }
  }

  couple(idA: number, idB: number, depth: number, durationS: number): void {
    const a = this.find(idA);
    const b = this.find(idB);
    if (a < 0 || b < 0 || a === b) return;
    this.vCpl[b] = a;
    this.vCplDepth[b] = depth > 0 ? (depth < 1 ? depth : 1) : 0;
    const t = durationS > 0 ? (durationS < 4 ? durationS : 4) : 0.1;
    this.vCplTicks[b] = Math.max(1, Math.round(t * this.tickHz));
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

  /** Inspector timbre: this voice plays patch slot `slot` (0..7), or its role's own patch (−1). */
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

  /** Stress mode: held A-dorian leads and pads claim every free unit (topped up each chip tick). */
  private stressFill(): void {
    const notes = STRESS_NOTES;
    const lvl = decUnit(this.hdr(HH.stressLevel));
    // Top up existing stress voices first, then add new ones.
    for (let v = 0; v < MAXV && this.pool.countFree() > 0; v++) {
      if (this.vOn[v] && this.vKind[v] === K_STRESS && this.pool.units[v] < OPS) this.pool.borrowAny(v, OPS - this.pool.units[v]);
    }
    {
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
        this.startProgram(s, role, notes[k], 0.4, ((k % 3) - 1) * 0.5, 1, 0, 1);
      }
    }
  }

  setHold(on: boolean): void {
    this.hold = on;
  }

  reset(): void {
    for (let v = 0; v < MAXV; v++) {
      this.vOn[v] = 0;
      this.vInPool[v] = 0;
      this.tm.stop(v);
    }
    this.pool.reset();
    this.scratch.fill(0);
    this.stress = false;
    this.dacVoice = -1;
    this.dacOwner = -1;
    this.capRole = -1;
    this.noiseOwner = -1;
    this.osHL = this.osHR = this.osZL = this.osZR = 0;
    this.osHoldPh = 1;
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

  /** Crunch DAC: play DAC pages (it locks two operators while playing — the DAC sacrifice). */
  playDac(id: number, pageStart: number, pageCount: number, rateHz: number, level: number): void {
    if (this.dacVoice >= 0 && this.dacOwn) this.finalize(this.dacVoice);
    this.dacVoice = -1;
    // Rim memory: an id with a live voice (the Void) plays the DAC through that voice — no new claim.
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
  }

  // ───────────────────────────── report ─────────────────────────────

  writeReport(report: Float64Array, voiceBase: number, maxVoices: number): number {
    const pool = this.pool;
    pool.measure();
    report[RH.pressure] = pool.stage;
    report[RH.pool] = pool.pool;
    report[RH.free] = pool.free;
    report[RH.waiting] = pool.waiting;
    report[RH.noiseOwner] = this.noiseOwner;
    report[RH.dacOwner] = this.dacOwner;
    let echoes = 0;
    for (let v = 0; v < MAXV; v++) if (this.vOn[v] && this.vKind[v] === K_ECHO) echoes++;
    report[RH.echoCount] = echoes;
    for (let u = 0; u < this.units && this.unitOffset + u < 23; u++) {
      const ow = pool.owner[u];
      const idx = this.unitOffset + u;
      let flags = this.unitOffset > 0 ? UnitFlag.ChipB : 0;
      if (ow === PERMANENT) {
        report[REPORT_UNITS_BASE + idx] = -1;
        flags |= UnitFlag.Permanent;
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
      report[b + VF.tier] = this.vInPool[v] ? (pool.keeper[v] ? Tier.Keeper : pool.tierOf(pool.units[v])) : 0;
      c++;
    }
    return c;
  }

  // ───────────────────────────── diagnostics ─────────────────────────────

  /** Active voices (diagnostic). */
  voiceCount(): number {
    let c = 0;
    for (let v = 0; v < MAXV; v++) if (this.vOn[v]) c++;
    return c;
  }

  /** Units held by voices (diagnostic). */
  unitsInUse(): number {
    return this.pool.n - this.pool.countFree();
  }

  /** Is the voice for `id` alive (diagnostic/tests). */
  has(id: number): boolean {
    return this.find(id) >= 0;
  }
}

export const createHalcyon = (): SoundChip => new Halcyon();
