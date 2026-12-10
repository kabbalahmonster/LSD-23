/**
 * Sparrow: the handheld's chip (design/15, 16). Pulse voices and one shared Noise channel, a 60 Hz
 * driver tick (50 Hz alt), 4-bit stepped volume, and no band-limiting at all, on purpose: pulses are
 * plain phase counters, noise is a shift register sampled and held.
 *
 * Its 23 are tone cells. A voice's cells set what it can do:
 *   6 (Full, Keeper)  four pulse widths, 16 volume steps, smooth per-tick pitch slides, vibrato
 *   3 (Medium)        two widths (25 / 50 %), 4 volume steps, semitone pitch steps
 *   1 (Thin)          one fixed square, semitone pitch steps at tick rate, on or off
 * The Noise channel costs 5 cells, taken by the first noise claim and shared by every noise role from then
 * on: hat, snare and clang voices (and Rumble's bass) ride it and hold no cells of their own (the newest
 * hit plays it; an older one gets it back when the newer one is done; a rider's tone part becomes
 * short-mode noise pitched to the note). It's let go a while after its last rider leaves. If its 5 cells
 * aren't free, a noise role claims its own cells and fakes noise on a pulse until the channel is free.
 * Three Full voices plus Noise is exactly 23.
 *
 * The universal laws (15 §How each law translates):
 *   collision  the two voices swap duty cycles for the coupling's length
 *   fusion     a voice re-claimed at a higher tier (a fused Mass) stacks a detuned second pulse on the
 *              other side when cells are spare: louder and wider
 *   thinning   fewer widths and volume steps, then the plain square
 *   sharing    the pool rotates cells one voice per tick: the classic fast arpeggio
 *   echo       a quieter copy in one spare cell, after the header's echo delay (no spare cell: no echo)
 * Crunch high: volume steps collapse (16 → 2 levels) and pitch drifts, each voice its own way.
 *
 * Everything musical is read from Working Memory each voice tick through safe decoders.
 * Real-time: no allocation after `init()`.
 */
import type { SoundChip, SoundChipDescriptor, ChipContext, RoleBuffers, ChipFrame } from '../../../audio/socket';
import { Role, Tier, SoundChipId } from '../../../core/types';
import { RH, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, REPORT_VOICE_STRIDE, VF, UnitFlag } from '../../../core/protocol';
import { programSlotFor, HDR, PATCH_A, DAC_BASE, DAC_PAGE, DAC_PAGES, SCRATCH_SHARED_DELTA, SCRATCH_SHARED_DELTA_BYTES } from '../../../memory/map';
import { isUiBlipId } from '../../../audio/ids';
import { decodeTickDivider } from '../../../memory/decode';
import { TickMachine, TState, CODE_START } from '../../../memory/tick-machine';
import { UnitPool, PERMANENT } from '../../../audio/pool';
import { S_HEADER, S_ROLEMAP, S_DUTY, S_INTERVALS, S_ARPS, S_TIMBRE, S_PATCHES, S_PATCH_BYTES, SHH, SPF, dDuty, dInterval, dOctave, dSweep, decEnum, decExp, decRange, decUnit } from './layout';
import { KIT_NAMES } from './kit';
import { SPARROW_PATCH_TABLE } from './panel';

/** Voice slots (more than cells, so Waiting can exceed the pool). The Noise channel is pool slot MAXV. */
export const MAXV = 64;
const NOISE_SLOT = MAXV;
/** Chip-internal id reported for Noise cells before any voice has played them. */
export const NOISE_ID = -8_000_000;
const NOISE_CELLS = 5;
/** Stress mode: A dorian. */
const STRESS_NOTES = [110, 164.81, 220, 261.63, 329.63, 392, 440, 493.88];

const K_NORMAL = 0;
const K_ECHO = 1;
const K_SUB = 2;
const K_STRESS = 3;
const K_DAC = 4;
const K_UI = 5;
/** Inspector patch slots → Sparrow patch of that role (BRASS lead, GLASS bell, SLAP bass, WARM pad,
 *  PLUCK pluck, METAL clang, TICK hat, DRUM tom). */
const PATCH_SLOT_ROLE = [Role.Lead, Role.Bell, Role.Bass, Role.Pad, Role.Pluck, Role.Clang, Role.Hat, Role.Tom] as const;
const ECHO_SLOT_RESERVE = 8;
const UI_MAX_STRENGTH = 0.1;
const CAPTURE_HZ = 4000;
/** Pulse and noise output scale (a 50 % pulse peaks at ±PULSE_K). */
const PULSE_K = 0.9;
const NOISE_K = 0.7;
/** Hard stereo: a side voice plays one channel at full, "both" plays each at this. */
const BOTH = 0.75;
const MAX_HZ = 10000;

export const SPARROW_DESC: SoundChipDescriptor = {
  id: SoundChipId.Sparrow,
  key: 'sparrow',
  name: 'Sparrow',
  revision: 1,
  unitName: 'tone cell',
  tickRate: 60,
  tiers: { thin: 1, medium: 3, full: 6, keeper: 6 },
  keeperUnits: 6,
  pressureFree: 6,
  permanentUnits: 0,
  singleWire: false,
  aux: ['noise'],
  kits: KIT_NAMES,
  patchNames: ['LEAD', 'BELL', 'BASS', 'PAD', 'PLUCK', 'CLANG', 'HAT', 'TOM'],
  parameters: [
    { id: 'kit', label: 'Kit', addr: PATCH_A + S_HEADER + SHH.kit, min: 0, max: 2, decode: 'enum', options: [...KIT_NAMES] },
    { id: 'tick', label: 'Tick', addr: PATCH_A + S_HEADER + SHH.tickMode, min: 0, max: 1, decode: 'enum', options: ['60 Hz', '50 Hz'], bytes: [0, 128] },
    { id: 'arp', label: 'Arp speed', addr: PATCH_A + S_HEADER + SHH.arpRate, min: 1, max: 8, decode: 'enum', options: ['1', '2', '3', '4', '5', '6', '7', '8'] },
    { id: 'echo', label: 'Echo level', addr: PATCH_A + S_HEADER + SHH.echoLevel, min: 0, max: 1, decode: 'range' },
    { id: 'drift', label: 'Drift', addr: PATCH_A + S_HEADER + SHH.driftCents, min: 0, max: 120, decode: 'range' },
  ],
  patchTable: SPARROW_PATCH_TABLE,
  tickBrightness: 200,
  crunchMap: { low: 'Fresh batteries: 16 clean volume steps, true pitch', high: 'Flat batteries: volume steps collapse, pitch drifts' },
  laws: {
    coupling: 'The two voices swap duty cycles',
    thinning: '6 → 3 → 1 cells: four widths and 16 volume steps, then two and 4, then a plain on/off square',
    sharing: 'Cells hop between voices every tick: the classic fast arpeggio',
    echo: 'A quieter copy plays in a spare cell (no spare cell, no echo)',
  },
};

export class Sparrow implements SoundChip {
  readonly desc = SPARROW_DESC;

  private sr = 48000;
  private mem!: Uint8Array;
  private base = PATCH_A;
  private half: 0 | 1 = 0;
  private unitOffset = 0;
  private units = 23;
  tm!: TickMachine;
  pool!: UnitPool;

  private tickHz = 60;
  private spt = 800;
  private gTicks = 0;
  private lfoPh = 0;
  private lfoVal = 0;
  private hold = false;
  private crunch = 0;
  private stress = false;
  private kG = 0;
  private echoCounter = 0;
  private stamp = 0;
  private rng = 0x2323;
  private kitSel = 0;
  private sharedOff = 0;
  private clock = 0;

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
  private vNoiseUser = new Uint8Array(MAXV);
  /** Rides the Noise channel: in the pool with no cells of its own (not waiting). */
  private vRides = new Uint8Array(MAXV);
  private vStamp = new Float64Array(MAXV);
  private vDelay = new Uint8Array(MAXV);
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
  private vArpN = new Uint16Array(MAXV);
  private vSweep = new Float32Array(MAXV);
  private vSweepN = new Uint16Array(MAXV);
  private vDriftPh = new Float32Array(MAXV);
  private vDuty = new Uint8Array(MAXV);
  private vCpl = new Int16Array(MAXV).fill(-1);
  private vCplTicks = new Int16Array(MAXV);
  private vNoiseAmt = new Float32Array(MAXV);
  private vAmp = new Float32Array(MAXV);
  private vHarsh = new Float32Array(MAXV);
  private vHz = new Float32Array(MAXV);
  // render state
  private vPh = new Float64Array(MAXV);
  private vInc = new Float64Array(MAXV);
  private vW = new Float32Array(MAXV);
  private vG = new Float32Array(MAXV);
  private vGT = new Float32Array(MAXV);
  private vPL = new Float32Array(MAXV);
  private vPR = new Float32Array(MAXV);
  private vPh2 = new Float64Array(MAXV);
  private vInc2 = new Float64Array(MAXV);
  private vG2 = new Float32Array(MAXV);
  private vG2T = new Float32Array(MAXV);
  private vPL2 = new Float32Array(MAXV);
  private vPR2 = new Float32Array(MAXV);
  private vSubHp = new Float32Array(MAXV * 2);

  // Noise channel
  private noiseHeld = false;
  private noiseVoice = -1;
  private noiseIdle = 0;
  private nLfsr = 0x4001;
  private nPh = 0;
  private nInc = 0.2;
  private nShort = false;
  private nOut = 1;
  private nG = 0;
  private nGT = 0;
  private nPL = BOTH;
  private nPR = BOTH;
  private nRole: number = Role.Hat;
  private stressNoise = false;

  // output stage
  private osXL = 0;
  private osXR = 0;
  private osYL = 0;
  private osYR = 0;
  private hpC = 0;

  // DAC (4-bit "volume register" PCM)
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
    this.units = ctx.units;
    this.tm = new TickMachine(MAXV, ctx.mem, ctx.poked, ctx.seed ^ 0x5a77);
    const pf = Math.max(1, Math.round((SPARROW_DESC.pressureFree * ctx.units) / 23));
    this.pool = new UnitPool({
      units: ctx.units,
      tiers: SPARROW_DESC.tiers,
      keeperUnits: Math.min(SPARROW_DESC.keeperUnits, ctx.units),
      pressureFree: pf,
      permanentUnits: SPARROW_DESC.permanentUnits,
      maxVoices: MAXV + 1,
      tickHz: 60,
    });
    this.kG = 1 - Math.exp(-1 / (0.00025 * this.sr));
    this.capDiv = Math.max(1, Math.round(this.sr / CAPTURE_HZ));
    this.rng = (0x9e3779b9 ^ (ctx.seed * 2654435761)) | 1;
    for (let v = 0; v < MAXV; v++) this.vDriftPh[v] = (((v * 0.618034) % 1) + 1) % 1;
    this.updateTickRate();
    this.gTicks = 0;
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private hdr(f: number): number {
    return this.mem[this.base + S_HEADER + f];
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
    const base = this.hdr(SHH.tickMode) < 128 ? 60 : 50;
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

  private alloc(): number {
    for (let v = 0; v < MAXV; v++) if (!this.vOn[v]) return v;
    return -1;
  }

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

  private kit(): number {
    return (decEnum(this.hdr(SHH.kit), 3) + this.kitSel) % 3;
  }

  /** Patch byte base for a role on the current kit. */
  private patchFor(role: number): number {
    const prole = this.mem[this.base + S_ROLEMAP + (role % 10)] % 10;
    return this.base + S_PATCHES + (this.kit() * 10 + prole) * S_PATCH_BYTES;
  }

  /** Does this role's patch play through the Noise channel? */
  private roleUsesNoise(role: number): boolean {
    const pb = this.patchFor(role);
    return decEnum(this.mem[pb + SPF.noise], 3) !== 0;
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
    this.vNoiseUser[v] = kind !== K_UI && kind !== K_DAC && this.roleUsesNoise(role) ? 1 : 0;
    this.vStamp[v] = ++this.stamp;
    this.vRides[v] = 0;
    this.vDelay[v] = 0;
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
    this.vArpN[v] = 0;
    this.vSweep[v] = 0;
    this.vSweepN[v] = 0;
    this.vDuty[v] = 2;
    this.vCpl[v] = -1;
    this.vCplTicks[v] = 0;
    this.vNoiseAmt[v] = 0;
    this.vAmp[v] = 0;
    this.vHarsh[v] = 0;
    this.vHz[v] = 220;
    this.vPh[v] = 0;
    this.vInc[v] = 0;
    this.vW[v] = 0.5;
    this.vG[v] = 0;
    this.vGT[v] = 0;
    this.vPL[v] = BOTH;
    this.vPR[v] = BOTH;
    this.vPh2[v] = 0.5;
    this.vInc2[v] = 0;
    this.vG2[v] = 0;
    this.vG2T[v] = 0;
    this.vPL2[v] = BOTH;
    this.vPR2[v] = BOTH;
    this.vSubHp[v * 2] = 0;
    this.vSubHp[v * 2 + 1] = 0;
    this.tm.stop(v);
  }

  private finalize(v: number): void {
    if (this.vInPool[v]) this.pool.release(v);
    this.vInPool[v] = 0;
    this.vOn[v] = 0;
    this.vAmp[v] = 0;
    this.vNoiseAmt[v] = 0;
    this.tm.stop(v);
    for (let u = 0; u < MAXV; u++) if (this.vCpl[u] === v) this.vCpl[u] = -1;
    if (this.dacVoice === v) this.dacVoice = -1;
    if (this.noiseVoice === v) {
      this.noiseVoice = -1;
      this.nGT = 0;
    }
  }

  private beginRelease(v: number): void {
    if (this.vReleasing[v]) return;
    this.vReleasing[v] = 1;
    this.tm.release(v);
  }

  // ───────────── the Noise channel's cells ─────────────

  /** Take the Noise channel's 5 cells if they're free. True if it's held. */
  private ensureNoise(): boolean {
    if (this.noiseHeld) return true;
    const pool = this.pool;
    if (pool.countFree() < NOISE_CELLS) return false;
    pool.claim(NOISE_SLOT, Tier.None, 0, false, false);
    pool.pinned[NOISE_SLOT] = 1;
    const got = pool.borrowAny(NOISE_SLOT, NOISE_CELLS);
    if (got < NOISE_CELLS) {
      pool.release(NOISE_SLOT);
      return false;
    }
    this.noiseHeld = true;
    this.noiseIdle = 0;
    return true;
  }

  private dropNoise(): void {
    if (!this.noiseHeld) return;
    this.pool.release(NOISE_SLOT);
    this.noiseHeld = false;
    this.noiseVoice = -1;
    this.nGT = 0;
  }

  /** A noise-role voice gives back its own cells and rides the Noise channel (if it can be held). */
  private ride(v: number): boolean {
    if (this.vRides[v]) return true;
    if (!this.vInPool[v] || this.pool.keeper[v] || (this.vKind[v] !== K_NORMAL && this.vKind[v] !== K_SUB)) return false;
    if (!this.ensureNoise()) return false;
    this.pool.retier(v, Tier.None);
    this.pool.returnBorrowed(v);
    this.vRides[v] = 1;
    return true;
  }

  /** Per chip tick: claim Noise for its first user; let it go after its last one (sooner if anyone waits). */
  private noiseUpkeep(): void {
    let users = 0;
    for (let v = 0; v < MAXV; v++) if (this.vOn[v] && this.vNoiseUser[v]) users++;
    if (this.stressNoise) users++;
    if (users > 0) {
      this.noiseIdle = 0;
      if (this.ensureNoise()) {
        // Voices that had to fake it move onto the channel now it's held.
        for (let v = 0; v < MAXV; v++) if (this.vOn[v] && this.vNoiseUser[v] && !this.vRides[v] && this.vRole[v] === this.vHome[v]) this.ride(v);
      }
      return;
    }
    if (!this.noiseHeld) return;
    this.noiseIdle++;
    const linger = decRange(this.hdr(SHH.noiseLinger), 0, 8) * this.tickHz;
    if (this.noiseIdle >= linger || this.pool.waiting > 0) this.dropNoise();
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
    this.vStamp[v] = ++this.stamp;
    this.vStrength[v] = strength;
    this.vEnv[v] = 0.18 + 0.82 * strength;
    this.vBaseHz[v] = pitchHz;
    this.vLogHz[v] = Math.log(pitchHz);
    this.vPan[v] = pan;
    this.vGainMul[v] = gainMul;
    this.vArpN[v] = 0;
    this.vSweep[v] = 0;
    this.vSweepN[v] = 0;
    if (this.roleUsesNoise(role) && this.vKind[v] !== K_UI) {
      this.vNoiseUser[v] = 1;
      this.ensureNoise();
    }
    const holds = this.mem[TickMachine.slotBase(programSlotFor(this.half, role))] !== 0;
    const isKeeper = this.vInPool[v] === 1 && this.pool.keeper[v] === 1;
    this.vOneShot[v] = this.vHeld[v] || isKeeper ? -1 : holds ? Math.max(1, this.hdr(SHH.oneShotHold)) : Math.round(this.tickHz * 10);
    this.vTicks[v] = 0;
    if (this.vDelay[v] > 0) {
      this.vTicks[v] = this.spt;
      return;
    }
    this.vPh[v] = 0;
    this.voiceTick(v, true);
    this.vTicks[v] = this.spt;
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

  // ───────────────────────────── per-voice tick ─────────────────────────────

  private voiceTick(v: number, first = false): void {
    if (this.vDelay[v] > 0) {
      // An echo waiting in its spare cell.
      this.vDelay[v]--;
      this.vGT[v] = 0;
      this.vG2T[v] = 0;
      this.vNoiseAmt[v] = 0;
      this.vAmp[v] = 0;
      if (this.vDelay[v] === 0) {
        this.vPh[v] = 0;
        first = true;
      } else return;
    }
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
    const tb = hb + S_TIMBRE + (tm.timbre[v] & 15) * 4;
    const dutyOv = mem[tb];
    const nOv = mem[tb + 1] & 3;
    const arp = mem[tb + 2] & 7;
    const toneMix = mem[tb + 3] / 255;
    const po = this.vPatch[v];
    const prole = po >= 0 && this.vRole[v] === this.vHome[v] ? PATCH_SLOT_ROLE[po & 7] : mem[hb + S_ROLEMAP + (this.vRole[v] % 10)] % 10;
    const pb = hb + S_PATCHES + (this.kit() * 10 + prole) * S_PATCH_BYTES;

    const inPool = this.vInPool[v] === 1;
    const kind = this.vKind[v];
    const own = inPool ? this.pool.units[v] - this.pool.borrowed[v] : kind === K_UI ? 1 : 0;
    const cells = inPool ? this.pool.units[v] : own;
    const suspended = inPool && this.pool.suspended[v] > 0;
    // Tier from own cells: 2 Full (6), 1 Medium (3), 0 Thin (1).
    const rides = this.vRides[v] === 1;
    // Riders play through the 5-cell Noise channel: its full volume steps.
    const tier = rides || own >= 6 ? 2 : own >= 3 ? 1 : 0;

    // Harshness → duty: the patch's low and high widths, switched at its threshold (duty warbles).
    let h = (tm.harsh[v] > this.vSusH[v] * 255 ? tm.harsh[v] / 255 : this.vSusH[v]) + (this.vStrength[v] - 0.5) * 0.2;
    h = h < 0 ? 0 : h > 1 ? 1 : h;
    this.vHarsh[v] = h;
    let di = h > decUnit(mem[pb + SPF.dutyAt]) ? decEnum(mem[pb + SPF.dutyHi], 4) : decEnum(mem[pb + SPF.dutyLo], 4);
    if (dutyOv < 4) di = dutyOv;
    if (tier === 1) di = di === 0 ? 1 : di === 3 ? 2 : di;
    else if (tier === 0) di = 2;
    this.vDuty[v] = di;
    // Collision: the two voices swap duty cycles (the partner's own choice from its last tick).
    const cp = this.vCpl[v];
    if (cp >= 0 && this.vOn[cp]) di = this.vDuty[cp];
    let w = dDuty(mem[hb + S_DUTY + di]);
    const so = this.sharedOff;
    if (so !== 0) w += so * 0.06;

    // Level: the program's level, quantised to the volume steps this voice can afford, × strike/sustain.
    const dm = tm.decayMul[v] > 0.05 ? tm.decayMul[v] : 0.05;
    const tickHz = this.tickHz;
    const held = this.vHeld[v] === 1 || (inPool && this.pool.keeper[v] === 1);
    if (held) this.vEnv[v] *= Math.exp(-6.907755 / (decExp(mem[pb + SPF.strikeDecay], 0.03, 8) * tickHz * dm));
    const env = held ? (this.vEnv[v] > this.vSus[v] ? this.vEnv[v] : this.vSus[v]) : this.vEnv[v];
    const c = this.crunch;
    const vc = decRange(this.hdr(SHH.volClean), 2, 16);
    const vx = decRange(this.hdr(SHH.volCrushed), 2, 16);
    let steps = Math.round(vc + (vx - vc) * c * Math.sqrt(c)) - 1;
    const tierSteps = tier === 2 ? 15 : tier === 1 ? 3 : 1;
    if (steps > tierSteps) steps = tierSteps;
    if (steps < 1) steps = 1;
    const prog = tm.level[v] / 255;
    let q = 0;
    if (prog > 0.004) {
      q = Math.round(prog * steps);
      q = (q < 1 ? 1 : q) / steps;
    }
    const scale = env * decRange(mem[pb + SPF.trim], 0, 2) * decRange(this.hdr(SHH.trim), 0, 2) * this.vGainMul[v];
    const lvl = q * scale;
    let tone = cells > 0 && !suspended ? lvl * toneMix : 0;
    const riderTone = rides ? lvl * toneMix : 0;

    // Noise: through the shared channel when it's held (the newest hit plays it); else a fake.
    const pNoise = decEnum(mem[pb + SPF.noise], 3);
    const nMode = nOv === 3 ? 0 : nOv !== 0 ? nOv : pNoise === 0 ? 1 : pNoise;
    const bed = decUnit(mem[pb + SPF.noiseBed]);
    const nLvl = tm.noise[v] / 255 > bed ? tm.noise[v] / 255 : bed;
    let noise = nMode !== 0 && !suspended && kind !== K_UI ? q * scale * nLvl * decRange(mem[pb + SPF.noiseTrim], 0, 2) : 0;
    // A rider's tone part is short-mode noise clocked at 127 × the note: pitched, metallic.
    const pitched = riderTone > noise;
    if (pitched) noise = riderTone * 0.8;
    let fake = false;
    this.vNoiseAmt[v] = noise;

    // Pitch, in semitones from the requested note: program, patch sweep, octave, arpeggio.
    const track = decUnit(mem[pb + SPF.track]);
    const fixed = decExp(mem[pb + SPF.fixedHz], 20, 4000);
    let lhz = Math.log(this.vBaseHz[v] > 8 ? this.vBaseHz[v] : 8);
    if (track < 0.999) lhz = Math.log(fixed) + (lhz - Math.log(fixed)) * track;
    const sweepTicks = mem[pb + SPF.sweepTicks] & 63;
    if (sweepTicks === 0 || this.vSweepN[v] < sweepTicks) {
      this.vSweepN[v]++;
      let sw = this.vSweep[v] + dSweep(mem[pb + SPF.sweep]);
      sw = sw > 48 ? 48 : sw < -48 ? -48 : sw;
      this.vSweep[v] = sw;
    }
    let semis = tm.pitch[v] + this.vSweep[v] + 12 * dOctave(mem[pb + SPF.octave]);
    if (arp !== 0) {
      const rate = 1 + (this.hdr(SHH.arpRate) & 7);
      const step = ((this.vArpN[v] / rate) | 0) & 3;
      semis += dInterval(mem[hb + S_INTERVALS + (mem[hb + S_ARPS + arp * 4 + step] & 7)]);
    }
    if (this.vArpN[v] < 65535) this.vArpN[v]++;
    if (tier < 2) semis = Math.round(semis);
    else semis += (this.lfoVal * decRange(mem[pb + SPF.vibCents], 0, 60)) / 100;
    // Crunch: pitch drifts, each voice its own slow way.
    if (c > 0.05) {
      let ph = this.vDriftPh[v] + (decExp(this.hdr(SHH.driftHz), 0.05, 4) * (0.7 + 0.6 * ((v * 0.37) % 1))) / tickHz;
      ph -= Math.floor(ph);
      this.vDriftPh[v] = ph;
      semis += (Math.sin(2 * Math.PI * ph) * decRange(this.hdr(SHH.driftCents), 0, 120) * c * c) / 100;
    }
    const lt = lhz + (semis * Math.LN2) / 12;
    // Glide (Sustain): stepped at tick rate, in log pitch.
    const gl = this.vGlide[v];
    const lc = first || gl <= 0 ? lt : this.vLogHz[v] + (lt - this.vLogHz[v]) * (1 - Math.exp(-1 / (gl * tickHz)));
    this.vLogHz[v] = lc;
    let hz = Math.exp(lc);
    if (!(hz > 8)) hz = 8;
    else if (hz > MAX_HZ) hz = MAX_HZ;

    if (noise > 0.0005) {
      const owner = this.noiseVoice;
      const take = this.noiseHeld && (owner < 0 || owner === v || !this.vOn[owner] || this.vNoiseAmt[owner] < 0.0005 || this.vStamp[v] >= this.vStamp[owner]);
      if (take) {
        this.noiseVoice = v;
        // The channel's own 4-bit volume.
        this.nGT = noise;
        this.nShort = pitched || nMode === 2;
        const nTrack = decUnit(mem[pb + SPF.noiseTrack]);
        const nHz = pitched ? hz * 127 : decExp(mem[pb + SPF.noiseHz], 30, 48000) * Math.exp((lt - Math.log(fixed)) * nTrack);
        let inc = nHz / this.sr;
        inc = inc > 4 ? 4 : inc < 0.0001 ? 0.0001 : inc;
        this.nInc = inc;
        this.nRole = this.vRole[v];
      } else if (!this.noiseHeld && noise > tone) {
        // No Noise channel: a cheerful fake (a thin pulse jumping pitch every tick).
        fake = true;
        tone = noise * 0.55;
        noise = 0;
      }
    } else if (this.noiseVoice === v) this.nGT = 0;
    if (fake) {
      hz = 1500 + this.rand() * 5000;
      w = 0.125;
    }
    if (suspended) {
      // Crush cover: a quiet one-step shadow of the voice.
      tone = scale * 0.16;
      w = 0.125;
    }
    this.vHz[v] = hz;
    this.vInc[v] = hz / this.sr;
    this.vW[v] = w < 1 / 256 ? 1 / 256 : w > 255 / 256 ? 255 / 256 : w;
    this.vGT[v] = tone;

    // Hard stereo: left, right or both.
    let p = this.vPan[v] + tm.pan[v] / 128;
    p = p < -1 ? -1 : p > 1 ? 1 : p;
    const side = p < -0.33 ? -1 : p > 0.33 ? 1 : 0;
    this.vPL[v] = side < 0 ? 1 : side > 0 ? 0 : BOTH;
    this.vPR[v] = side > 0 ? 1 : side < 0 ? 0 : BOTH;
    if (this.noiseVoice === v) {
      this.nPL = this.vPL[v];
      this.nPR = this.vPR[v];
    }

    // Fusion: a fused Full voice stacks a detuned pulse on the other side while cells are spare.
    if (inPool && kind === K_NORMAL && this.vFused[v] && tier === 2 && held && !suspended && tone > 0) {
      const pool = this.pool;
      const k = this.hdr(SHH.stackCells) & 3;
      if (pool.borrowed[v] === 0 && k > 0 && pool.stage === 1 && pool.countFree() >= pool.cfg.pressureFree + k) pool.borrow(v, k);
      else if (pool.borrowed[v] > 0 && pool.stage !== 1) pool.returnBorrowed(v);
      if (pool.borrowed[v] > 0) {
        this.vG2T[v] = tone * 0.8;
        this.vInc2[v] = this.vInc[v] * Math.pow(2, decRange(mem[pb + SPF.stackCents], 0, 40) / 1200);
        this.vPL2[v] = side < 0 ? 0 : side > 0 ? 1 : BOTH;
        this.vPR2[v] = side > 0 ? 0 : side < 0 ? 1 : BOTH;
      } else this.vG2T[v] = 0;
    } else {
      if (inPool && this.pool.borrowed[v] > 0 && kind === K_NORMAL) this.pool.returnBorrowed(v);
      this.vG2T[v] = 0;
    }

    const amp = tone + (this.noiseVoice === v ? noise : 0) + this.vG2T[v];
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
      this.renderNoise(out, s, s + seg);
      if (this.dacVoice >= 0) this.renderDac(out, s, s + seg);
      this.gTicks -= seg;
      s += seg;
    }
    if (this.capRole >= 0) this.capture(out, start, end);
    this.clock += end - start;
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
    this.noiseUpkeep();
    this.lfoPh += decExp(this.hdr(SHH.lfoRate), 0.5, 12) / this.tickHz;
    if (this.lfoPh >= 1) this.lfoPh -= Math.floor(this.lfoPh);
    this.lfoVal = Math.sin(2 * Math.PI * this.lfoPh);
    if (this.stress) {
      if (this.pool.countFree() > 0) this.stressFill();
      if (this.stressNoise && this.noiseVoice < 0 && this.noiseHeld) {
        this.nGT = decUnit(this.hdr(SHH.stressLevel)) * 0.5;
        this.nInc = 9000 / this.sr;
        this.nShort = false;
        this.nRole = Role.Hat;
        this.nPL = this.nPR = BOTH;
      }
    }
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
    let g = this.vG[v];
    const gT = this.vGT[v];
    let g2 = this.vG2[v];
    const g2T = this.vG2T[v];
    if (g < 1e-5 && gT === 0 && g2 < 1e-5 && g2T === 0) {
      this.vG[v] = 0;
      this.vG2[v] = 0;
      return;
    }
    const role = this.vRole[v];
    const L = out[role * 2];
    const R = out[role * 2 + 1];
    const kG = this.kG;
    let ph = this.vPh[v];
    const inc = this.vInc[v];
    const w = this.vW[v];
    const hiV = (1 - w) * PULSE_K;
    const loV = -w * PULSE_K;
    const pl = this.vPL[v];
    const pr = this.vPR[v];
    // Bass voices that may not keep < 120 Hz (Auto-Engineer): a one-pole high-pass.
    const hpOn = role === Role.Bass && this.vSubAllowed[v] === 0;
    const hk = hpOn ? 1 - Math.exp((-2 * Math.PI * 120) / this.sr) : 0;
    let hs = this.vSubHp[v * 2];
    if (g2 < 1e-5 && g2T === 0) {
      for (let i = a; i < b; i++) {
        ph += inc;
        if (ph >= 1) ph -= 1;
        g += (gT - g) * kG;
        let y = (ph < w ? hiV : loV) * g;
        if (hpOn) {
          hs += (y - hs) * hk;
          y -= hs;
        }
        L[i] += y * pl;
        R[i] += y * pr;
      }
    } else {
      let ph2 = this.vPh2[v];
      const inc2 = this.vInc2[v];
      const pl2 = this.vPL2[v];
      const pr2 = this.vPR2[v];
      for (let i = a; i < b; i++) {
        ph += inc;
        if (ph >= 1) ph -= 1;
        ph2 += inc2;
        if (ph2 >= 1) ph2 -= 1;
        g += (gT - g) * kG;
        g2 += (g2T - g2) * kG;
        let y = (ph < w ? hiV : loV) * g;
        let y2 = (ph2 < w ? hiV : loV) * g2;
        if (hpOn) {
          hs += (y - hs) * hk;
          y -= hs;
          y2 *= 0.5;
        }
        L[i] += y * pl + y2 * pl2;
        R[i] += y * pr + y2 * pr2;
      }
      this.vPh2[v] = ph2;
    }
    this.vSubHp[v * 2] = hs;
    this.vPh[v] = ph;
    this.vG[v] = g;
    this.vG2[v] = g2;
  }

  /** The Noise channel: a 15-bit shift register (long, hiss) or a 7-bit one (short, metallic), sampled and held. */
  private renderNoise(out: RoleBuffers, a: number, b: number): void {
    let g = this.nG;
    const gT = this.nGT;
    if (g < 1e-5 && gT === 0) {
      this.nG = 0;
      return;
    }
    const L = out[this.nRole * 2];
    const R = out[this.nRole * 2 + 1];
    const kG = this.kG;
    let ph = this.nPh;
    const inc = this.nInc;
    let lfsr = this.nLfsr || 1;
    let o = this.nOut;
    const short = this.nShort;
    const pl = this.nPL * NOISE_K;
    const pr = this.nPR * NOISE_K;
    for (let i = a; i < b; i++) {
      ph += inc;
      while (ph >= 1) {
        ph -= 1;
        if (short) {
          const bit = ((lfsr >> 6) ^ (lfsr >> 5)) & 1;
          lfsr = ((lfsr << 1) | bit) & 0x7f;
          if (lfsr === 0) lfsr = 1;
        } else {
          const bit = ((lfsr >> 14) ^ (lfsr >> 13)) & 1;
          lfsr = ((lfsr << 1) | bit) & 0x7fff;
          if (lfsr === 0) lfsr = 1;
        }
        o = lfsr & 1 ? 1 : -1;
      }
      g += (gT - g) * kG;
      const y = o * g;
      L[i] += y * pl;
      R[i] += y * pr;
    }
    this.nPh = ph;
    this.nLfsr = lfsr;
    this.nOut = o;
    this.nG = g;
  }

  private renderDac(out: RoleBuffers, a: number, b: number): void {
    const dv = this.dacVoice;
    const role = this.dacOwn ? Role.Pad : this.vRole[dv];
    const L = out[role * 2];
    const R = out[role * 2 + 1];
    const mem = this.mem;
    const lvl = !this.dacOwn && this.vInPool[dv] && this.pool.units[dv] === 0 ? 0 : this.dacLevel;
    const pl = this.dacOwn ? BOTH : this.vPL[dv];
    const pr = this.dacOwn ? BOTH : this.vPR[dv];
    for (let i = a; i < b; i++) {
      if (this.dacPos >= this.dacLen) {
        this.dacVoice = -1;
        this.dacOwner = -1;
        if (this.dacOwn) this.finalize(dv);
        return;
      }
      const addr = this.dacAddr + (this.dacPos | 0);
      // 4-bit "volume register" PCM: the byte's top nibble.
      const nib = (mem[DAC_BASE + ((addr - DAC_BASE) % (DAC_PAGES * DAC_PAGE))] >> 4) - 8;
      const s = (nib / 8) * lvl;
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

  /** Output stage: the DAC's bit depth (falling with Crunch) and the output coupling capacitor. No band-limiting. */
  outputStage(l: Float32Array, r: Float32Array, start: number, end: number, crunch: number): void {
    const c = crunch < 0 ? 0 : crunch > 1 ? 1 : crunch;
    const bc = decRange(this.hdr(SHH.bitsClean), 4, 16);
    const bx = decRange(this.hdr(SHH.bitsCrushed), 4, 16);
    const bits = bc + (bx - bc) * c;
    const step = Math.pow(2, 1 - bits);
    const inv = 1 / step;
    const k = Math.exp((-2 * Math.PI * decExp(this.hdr(SHH.dcHz), 5, 200)) / this.sr);
    let xl = this.osXL;
    let xr = this.osXR;
    let yl = this.osYL;
    let yr = this.osYR;
    for (let i = start; i < end; i++) {
      const ql = Math.round(l[i] * inv) * step;
      const qr = Math.round(r[i] * inv) * step;
      yl = k * (yl + ql - xl);
      xl = ql;
      yr = k * (yr + qr - xr);
      xr = qr;
      l[i] = yl;
      r[i] = yr;
    }
    if (!(yl - yl === 0) || !(yr - yr === 0)) xl = xr = yl = yr = 0;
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
      // A live voice re-claimed at a higher tier (a fusion, or a Mass grown past Full): it may stack.
      if (this.vInPool[v] && !keeper && tier === Tier.Full && this.pool.want[v] < Tier.Full && !this.vRides[v]) this.vFused[v] = 1;
      if (this.vRides[v] && keeper) this.vRides[v] = 0;
      if (this.vInPool[v] && !this.vRides[v]) this.pool.setKeeper(v, keeper, tier, priority);
      this.vHome[v] = rl;
      if (!this.vRecipe[v]) this.vRole[v] = rl;
      if (this.roleUsesNoise(rl)) {
        this.vNoiseUser[v] = 1;
        if (!keeper) this.ride(v);
      }
      return;
    }
    v = this.alloc();
    if (v < 0) v = this.evictExpendable();
    if (v < 0) return;
    this.initVoice(v, id, rl, K_NORMAL);
    this.vInPool[v] = 1;
    if (this.vNoiseUser[v] && !keeper && this.ensureNoise()) {
      // The first noise claim takes the channel's 5 cells; every one rides it from then on.
      this.pool.claim(v, Tier.None, priority, false, visitor);
      this.vRides[v] = 1;
    } else this.pool.claim(v, keeper ? Tier.Keeper : tier, priority, keeper, visitor);
  }

  strike(id: number, role: Role, pitchHz: number, strength: number, pan: number, echo: boolean, decayMul: number, attackSoft: number): void {
    void attackSoft; // Sparrow has no soft attack: volume steps are instant.
    const rl = (role >>> 0) % 10;
    const hz = pitchHz > 10 && pitchHz < 12000 ? pitchHz : pitchHz >= 12000 ? 12000 : pitchHz > 0 ? 10 : 220;
    const blip = isUiBlipId(id);
    const cap = blip ? UI_MAX_STRENGTH * decUnit(this.hdr(SHH.blipLevel)) : 1;
    const st = strength > 0 ? (strength < cap ? strength : cap) : 0;
    const pn = pan > -1 ? (pan < 1 ? pan : 1) : -1;
    const dm = decayMul > 0.1 ? (decayMul < 8 ? decayMul : 8) : decayMul > 0 ? 0.1 : 1;
    let v = this.find(id);
    if (echo && !blip) {
      // A quieter, delayed copy in one spare cell. No spare cell: no echo.
      if (this.pool.countFree() >= 1 && this.freeSlots() > ECHO_SLOT_RESERVE) {
        const e = this.alloc();
        if (e >= 0) {
          const visitor = v >= 0 && this.vInPool[v] === 1 && this.pool.visitor[v] === 1;
          this.initVoice(e, -(1e6 + (this.echoCounter++ % 1e6)), rl, K_ECHO);
          this.vInPool[e] = 1;
          this.pool.claim(e, Tier.Thin, -1, false, visitor);
          this.vDelay[e] = this.hdr(SHH.echoDelay) & 31;
          this.startProgram(e, rl, hz, st, pn, dm, decUnit(this.hdr(SHH.echoLevel)));
        }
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
    // The anchor's X: a second role struck with a running recipe takes a one-cell sub-voice.
    // With no unit spare that sub-voice is silent, so the Keeper's kick doesn't take one: it cuts off the anchor's own
    // sound and plays there (Psalm's fix, Session 4, found on every chip with this path).
    if (this.vStarted[v] && this.vSince[v] <= 2 && rl !== this.vRole[v] && this.tm.state[v] === TState.Running) {
      const keeperKick = rl === Role.Kick && this.vInPool[v] === 1 && this.pool.keeper[v] === 1;
      if (this.pool.countFree() >= 1 || !keeperKick) {
        const s = this.alloc();
        if (s >= 0) {
          this.initVoice(s, -(2e6 + v), rl, K_SUB);
          if (this.vNoiseUser[s] && this.ensureNoise()) {
            this.vInPool[s] = 1;
            this.pool.claim(s, Tier.None, 1, false, false);
            this.vRides[s] = 1;
          } else if (this.pool.countFree() >= 1) {
            this.vInPool[s] = 1;
            this.pool.claim(s, Tier.Thin, 1, false, false);
          }
          this.startProgram(s, rl, hz, st, pn, dm, 1);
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
    if (d < decUnit(this.hdr(SHH.swapDepth))) return;
    const t = durationS > 0 ? (durationS < 4 ? durationS : 4) : 0.1;
    const ticks = Math.max(1, Math.round(t * this.tickHz * (0.5 + d)));
    this.vCpl[a] = b;
    this.vCpl[b] = a;
    this.vCplTicks[a] = ticks;
    this.vCplTicks[b] = ticks;
  }

  release(id: number): void {
    const v = this.find(id);
    if (v < 0) return;
    if (!this.vStarted[v] || this.vDelay[v] > 0 || this.tm.state[v] === TState.Ended || this.tm.state[v] === TState.Idle) {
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
      this.stressNoise = true;
      this.ensureNoise();
      this.stressFill();
    } else {
      this.stressNoise = false;
      for (let v = 0; v < MAXV; v++) if (this.vOn[v] && this.vKind[v] === K_STRESS) this.finalize(v);
      if (this.noiseVoice < 0) this.nGT = 0;
    }
  }

  /** Stress mode: the Noise channel plus held Full leads and pads on every other cell. */
  private stressFill(): void {
    const notes = STRESS_NOTES;
    const lvl = decUnit(this.hdr(SHH.stressLevel));
    for (let v = 0; v < MAXV && this.pool.countFree() > 0; v++) {
      if (this.vOn[v] && this.vKind[v] === K_STRESS && this.pool.units[v] < 6) this.pool.borrowAny(v, 6 - this.pool.units[v]);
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

  reset(): void {
    for (let v = 0; v < MAXV; v++) {
      this.vOn[v] = 0;
      this.vInPool[v] = 0;
      this.tm.stop(v);
    }
    this.pool.reset();
    this.noiseHeld = false;
    this.noiseVoice = -1;
    this.noiseIdle = 0;
    this.nG = this.nGT = 0;
    this.stress = false;
    this.stressNoise = false;
    this.dacVoice = -1;
    this.dacOwner = -1;
    this.capRole = -1;
    this.osXL = this.osXR = this.osYL = this.osYR = 0;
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

  /** DAC pages played as 4-bit volume-register PCM: through a live voice (rim memory), or a 3-cell voice of its own. */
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
  }

  // ───────────────────────────── report ─────────────────────────────

  writeReport(report: Float64Array, voiceBase: number, maxVoices: number): number {
    const pool = this.pool;
    pool.measure();
    report[RH.pressure] = pool.stage;
    report[RH.pool] = pool.pool;
    report[RH.free] = pool.free;
    report[RH.waiting] = pool.waiting;
    const nv = this.noiseVoice;
    report[RH.noiseOwner] = nv >= 0 && this.nG > 0.003 ? this.vId[nv] : -1;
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
      } else if (ow === NOISE_SLOT) {
        report[REPORT_UNITS_BASE + idx] = nv >= 0 ? this.vId[nv] : NOISE_ID;
        if (this.nG > 0.003) flags |= UnitFlag.Sounding;
        if (nv >= 0 && this.vInPool[nv] && pool.visitor[nv]) flags |= UnitFlag.Visitor;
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

  /** Cells held by voices and the Noise channel. */
  unitsInUse(): number {
    return this.pool.n - this.pool.countFree();
  }

  has(id: number): boolean {
    return this.find(id) >= 0;
  }

  /** Is the Noise channel holding its 5 cells (diagnostic/tests). */
  get noiseClaimed(): boolean {
    return this.noiseHeld;
  }
}

export const createSparrow = (): SoundChip => new Sparrow();
