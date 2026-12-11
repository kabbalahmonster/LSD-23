/**
 * Dust: the granular chip (design/15, 16). No real-world ancestor: a chip that thinks in tiny fragments of sound.
 *
 * Its 23 are grain generators, and they really are 23: unit u of the pool IS generator u. A voice holds some
 * generators; each plays one short grain (about 5–100 ms, through a window table) and then takes another. A voice's
 * generators set how many grains it can stack, and nothing else does:
 *   4 (Full)    a cloud
 *   3 (Keeper)  the kick's burst
 *   2 (Medium)  a thin cloud; also the Sparks' shared group, where each hit is one grain
 *   1 (Thin)    one grain at a time: a cloud falls apart into separate clicks
 *
 * A grain reads one source through the source table: a seed wave in the chip's own tables, the audio history ring
 * (a preallocated ring of what this chip just played), DAC pages, or any region of Working Memory as 8-bit values.
 * Memory grains play one span of bytes as one cycle of the note, so the machine's insides come out pitched, and under
 * Corruption they play whatever the damage wrote. Reading only reads: every address is masked to the 64 KB map, and
 * no byte is written back. A region with nothing in it (flat bytes) falls back to the patch's seed wave.
 *
 * Freezing: Viscosity at the header's `freezeAt` or above (Working Memory, L.viscosity: the Law the Governor already
 * reads for glide, so no new message and no chip logic anywhere else) holds every source in place: read heads stop,
 * the history ring stops recording, and scatter narrows. Hold does the same. Law Leak can reach the byte too.
 *
 * The universal laws (15 §How each law translates):
 *   collision  grains swap sources for the coupling's length (same source: the patch's second source)
 *   fusion     clouds merge: a voice re-claimed higher takes on the source of the voice just released into it,
 *              and borrows spare generators
 *   thinning   clouds thin to separate clicks (one generator: shorter grains, gaps between them)
 *   sharing    the pool rotates units, and a generator changing hands loses its grain mid-cloud
 *   echo       the last few grains of that role replay, each older one fainter, in a spare generator
 * Crunch high: grains shorten and turn to clicks, with hard edges. Output 16 bits, falling with Crunch.
 *
 * Density control against mush: a patch caps how many grains overlap, whatever its generators; each grain's gain
 * follows the overlap; a high-pass keeps clouds out of the low end; the chip's level follows how many grains sound.
 *
 * The Keeper's beat: a kick is a dense burst of low sine grains started on one phase, so they add up; it's exempt from
 * the level-follower and from the Memory control, and clouds duck out of its way while it plays. The Bang (socket `bang`)
 * opens the level-follower and lifts the duck for its hold, so the full-spectrum hit lands bigger than any downbeat.
 *
 * Everything musical is read from Working Memory each voice tick through safe decoders.
 * Real-time: no allocation after `init()`.
 */
import type { SoundChip, SoundChipDescriptor, ChipContext, RoleBuffers, ChipFrame } from '../../../audio/socket';
import { Role, Tier, SoundChipId } from '../../../core/types';
import { RH, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, REPORT_VOICE_STRIDE, VF, UnitFlag } from '../../../core/protocol';
import { programSlotFor, HDR, PATCH_A, DAC_BASE, DAC_PAGE, DAC_PAGES, SCRATCH_SHARED_DELTA, SCRATCH_SHARED_DELTA_BYTES } from '../../../memory/map';
import { L } from '../../../memory/tables';
import { isUiBlipId } from '../../../audio/ids';
import { decodeTickDivider, decSigned } from '../../../memory/decode';
import { TickMachine, TState, CODE_START } from '../../../memory/tick-machine';
import { UnitPool, PERMANENT } from '../../../audio/pool';
import {
  D_HEADER, D_ROLEMAP, D_SOURCES, D_SOURCE_BYTES, D_TIMBRE, D_TIMBRE_BYTES, D_WINDOWS, D_WINDOW_BYTES, D_WAVES, D_WAVE_BYTES, D_PATCHES, D_PATCH_BYTES,
  DHH, DPF, SrcKind, Src, SOURCE_NAMES, dMul, dOctave, dSpan, dWander, dDensity, decEnum, decExp, decRange, decUnit,
} from './layout';
import { KIT_NAMES } from './kit';
import { DUST_PATCH_TABLE } from './panel';

/** Voice slots (more than generators, so Waiting can exceed the pool). */
export const MAXV = 64;
/** Grain spawns are checked this often (samples): well under a millisecond. */
const BLOCK = 32;
/** Stress mode: A dorian. */
const STRESS_NOTES = [110, 164.81, 220, 261.63, 329.63, 392, 440, 493.88];
/** History ring: a power of two, about 2.7 s at 48 kHz. */
const RING = 1 << 17;
const RING_MASK = RING - 1;
/** Grains a chip remembers for echo. */
const ECHO_RECORDS = 32;
const ECHO_GRAINS = 3;

const K_NORMAL = 0;
const K_ECHO = 1;
const K_SUB = 2;
const K_STRESS = 3;
const K_DAC = 4;
const K_UI = 5;
/** Inspector patch slots → the Dust patch of that role. */
const PATCH_SLOT_ROLE = [Role.Lead, Role.Bell, Role.Bass, Role.Pad, Role.Pluck, Role.Clang, Role.Hat, Role.Tom] as const;
const ECHO_SLOT_RESERVE = 8;
const UI_MAX_STRENGTH = 0.1;
const CAPTURE_HZ = 4000;
const MAX_HZ = 12000;
/** Reading memory: flat bytes (max − min under this) have nothing to say. */
const FLAT_BYTES = 4;
/** History below this peak has nothing to say. */
const HIST_QUIET = 0.003;
const MIN_LEN_S = 0.0015;
const MAX_LEN_S = 0.2;
/** A generator changing hands loses its grain over this many samples. */
const STOLEN_FADE = 48;
const PAN_K = 1.06;
/** The chip's level starts following grain count above this many sounding. */
const NORM_GRAINS = 6;
/**
 * The Bang lets the level-follower go for at most this long (the host asks for its hold time), then eases it back.
 * While it's let go the follower opens to BANG_LIFT (about +3 dB) instead of 1: Dust's ordinary downbeat is already the
 * densest of the chips, and at 1 its Bang was only ~1 LU over one after the limiter (others: 2 LU or more).
 */
const BANG_LET_GO_S = 0.6;
const BANG_EASE_S = 0.35;
const BANG_LIFT = 1.4;
/** How much of what's left of the duck a crowd of twice that many takes. */
const CROWD_DUCK = 0.35;
const DAC_GRAIN_S = 0.024;

export const DUST_DESC: SoundChipDescriptor = {
  id: SoundChipId.Dust,
  key: 'dust',
  name: 'Dust',
  revision: 1,
  unitName: 'grain generator',
  tickRate: 60,
  tiers: { thin: 1, medium: 2, full: 4, keeper: 3 },
  keeperUnits: 3,
  pressureFree: 7,
  permanentUnits: 0,
  singleWire: false,
  aux: ['dac'],
  kits: KIT_NAMES,
  patchNames: ['PLUME', 'GLASS', 'LOAM', 'HAZE', 'FLECK', 'SHARD', 'MOTE', 'CLOD'],
  parameters: [
    { id: 'kit', label: 'Kit', addr: PATCH_A + D_HEADER + DHH.kit, min: 0, max: 2, decode: 'enum', options: [...KIT_NAMES] },
    { id: 'density', label: 'Density', addr: PATCH_A + D_HEADER + DHH.density, min: 0.25, max: 4, decode: 'exp' },
    { id: 'length', label: 'Grain length', addr: PATCH_A + D_HEADER + DHH.length, min: 0.25, max: 4, decode: 'exp' },
    { id: 'scatter', label: 'Scatter', addr: PATCH_A + D_HEADER + DHH.scatter, min: 0, max: 2, decode: 'range' },
    { id: 'memory', label: 'Memory', addr: PATCH_A + D_HEADER + DHH.memory, min: 0, max: 1, decode: 'range' },
    { id: 'reads', label: 'Reads', addr: PATCH_A + D_HEADER + DHH.reads, min: 0, max: 15, decode: 'enum', options: [...SOURCE_NAMES] },
    { id: 'echo', label: 'Echo level', addr: PATCH_A + D_HEADER + DHH.echoLevel, min: 0, max: 1, decode: 'range' },
  ],
  patchTable: DUST_PATCH_TABLE,
  tickBrightness: 120,
  crunchMap: { low: 'Fine dust: long smooth grains, 16 bits', high: 'Grit: grains shorten into hard clicks, bits fall away' },
  laws: {
    coupling: 'Grains swap their sources',
    thinning: '4 → 2 → 1 generators: a cloud thins until it is separate clicks',
    sharing: 'Generators change hands: grains get stolen mid-cloud',
    echo: 'Older grains replay fainter in a spare generator (no spare, no echo)',
  },
};

export class Dust implements SoundChip {
  readonly desc = DUST_DESC;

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
  private hold = false;
  private crunch = 0;
  private stress = false;
  private stressCount = 0;
  private echoCounter = 0;
  private stamp = 0;
  private rng = 0x2323;
  private kitSel = 0;
  private sharedOff = 0;
  /** Sources held in place (Viscosity at maximum, or Hold). */
  frozen = false;
  private heat = 0.5;
  private memShare = 0;
  private memSrc = Src.Programs as number;
  private scatScale = 1;
  private densScale = 1;
  private lenScale = 1;
  private histFresh = 0.3;
  private duckLeft = 0;
  private duckG = 1;
  private normG = 1;
  /** The Bang: samples left with the level-follower and the duck let go, then samples of easing back. */
  private bangLeft = 0;
  private bangEase = 0;
  private bangEaseK = 0.02;
  /** Source of the voice most recently let go, for a fusion (claim straight after a release). */
  private lastRelSrc = -1;
  private lastRelTicks = 0;
  /** Cross-Bus: a range of memory grains may also read, and the share that do. */
  private cbStart = -1;
  private cbEnd = -1;
  private cbAmount = 0;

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
  private vMerge = new Int8Array(MAXV).fill(-1);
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
  private vCpl = new Int16Array(MAXV).fill(-1);
  private vCplTicks = new Int16Array(MAXV);
  private vAmp = new Float32Array(MAXV);
  private vHarsh = new Float32Array(MAXV);
  private vHz = new Float32Array(MAXV);
  // what a grain takes from its voice, set each voice tick
  private vSrc = new Uint8Array(MAXV);
  private vSrc2 = new Uint8Array(MAXV);
  private vAlt = new Float32Array(MAXV);
  private vFallback = new Uint8Array(MAXV);
  private vGain = new Float32Array(MAXV);
  private vLen = new Float32Array(MAXV);
  private vInt = new Float32Array(MAXV);
  private vNext = new Float32Array(MAXV);
  private vWin = new Uint8Array(MAXV);
  private vScat = new Float32Array(MAXV);
  private vOct = new Float32Array(MAXV);
  private vSpread = new Float32Array(MAXV);
  private vSync = new Float32Array(MAXV);
  private vJitter = new Float32Array(MAXV);
  private vHistOct = new Int8Array(MAXV);
  private vHpK = new Float32Array(MAXV);
  private vPanNow = new Float32Array(MAXV);
  /** Where the read head is in its source, 0..1. Stops while frozen. */
  private vHead = new Float64Array(MAXV);
  private vPhase = new Float64Array(MAXV);
  private vBurst = new Uint8Array(MAXV);
  private vBurstNext = new Float32Array(MAXV);
  private vBurstInt = new Float32Array(MAXV);
  private vEchoLeft = new Uint8Array(MAXV);
  private vEchoN = new Uint8Array(MAXV);
  private vEchoWait = new Uint8Array(MAXV);

  // the generators (index = pool unit; one more past the units for UI blips, which hold no unit)
  private gN = 23;
  private gOn!: Uint8Array;
  private gVoice!: Int16Array;
  private gRole!: Uint8Array;
  private gIsHist!: Uint8Array;
  private gLerp!: Uint8Array;
  private gBase!: Int32Array;
  private gSpan!: Int32Array;
  private gPos!: Float64Array;
  private gInc!: Float64Array;
  private gT!: Float64Array;
  private gDT!: Float64Array;
  private gWinAddr!: Int32Array;
  private gL!: Float32Array;
  private gR!: Float32Array;
  private gHp!: Float32Array;
  private gHpK!: Float32Array;
  private gFade!: Float32Array;
  private gDF!: Float32Array;
  private gDuck!: Uint8Array;
  /** Which source table entry each grain was loaded from (diagnostics, tests). */
  private gSrc!: Int8Array;

  // grains remembered for echo
  private eHead = 0;
  private eRole = new Int8Array(ECHO_RECORDS).fill(-1);
  private eIsHist = new Uint8Array(ECHO_RECORDS);
  private eLerp = new Uint8Array(ECHO_RECORDS);
  private eBase = new Int32Array(ECHO_RECORDS);
  private eSpan = new Int32Array(ECHO_RECORDS);
  private ePos = new Float64Array(ECHO_RECORDS);
  private eInc = new Float64Array(ECHO_RECORDS);
  private eDT = new Float64Array(ECHO_RECORDS);
  private eWin = new Int32Array(ECHO_RECORDS);
  private eL = new Float32Array(ECHO_RECORDS);
  private eR = new Float32Array(ECHO_RECORDS);
  private eHp = new Float32Array(ECHO_RECORDS);
  private eHpK = new Float32Array(ECHO_RECORDS);

  // audio history: a private ring, nothing to do with Working Memory
  private ring = new Float32Array(RING);
  private ringW = 0;
  private histPeak = 0;
  private histDecay = 0.9997;
  private hMin = 14400;
  private hMax = 86400;
  private hFrozenExtra = 12000;
  private mix = new Float32Array(BLOCK);

  // diagnostics: grains started, in total and per source
  grainsStarted = 0;
  readonly sourceHits = new Uint32Array(16);

  // output stage
  private osXL = 0;
  private osXR = 0;
  private osYL = 0;
  private osYR = 0;

  // DAC playback, as a stream of grains
  private dacVoice = -1;
  private dacAddr = 0;
  private dacLen = 0;
  private dacPos = 0;
  private dacInc = 0;
  private dacLevel = 0;
  private dacOwner = -1;
  private dacOwn = true;
  private dacNext = 0;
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
    this.tm = new TickMachine(MAXV, ctx.mem, ctx.poked, ctx.seed ^ 0x6d57);
    const pf = Math.max(1, Math.round((DUST_DESC.pressureFree * ctx.units) / 23));
    this.pool = new UnitPool({
      units: ctx.units,
      tiers: DUST_DESC.tiers,
      keeperUnits: Math.min(DUST_DESC.keeperUnits, ctx.units),
      pressureFree: pf,
      permanentUnits: DUST_DESC.permanentUnits,
      maxVoices: MAXV,
      tickHz: 60,
    });
    const n = ctx.units + 1;
    this.gN = n;
    this.gOn = new Uint8Array(n);
    this.gVoice = new Int16Array(n).fill(-1);
    this.gRole = new Uint8Array(n);
    this.gIsHist = new Uint8Array(n);
    this.gLerp = new Uint8Array(n);
    this.gBase = new Int32Array(n);
    this.gSpan = new Int32Array(n).fill(1);
    this.gPos = new Float64Array(n);
    this.gInc = new Float64Array(n);
    this.gT = new Float64Array(n);
    this.gDT = new Float64Array(n);
    this.gWinAddr = new Int32Array(n);
    this.gL = new Float32Array(n);
    this.gR = new Float32Array(n);
    this.gHp = new Float32Array(n);
    this.gHpK = new Float32Array(n);
    this.gFade = new Float32Array(n).fill(1);
    this.gDF = new Float32Array(n);
    this.gDuck = new Uint8Array(n);
    this.gSrc = new Int8Array(n).fill(-1);
    this.capDiv = Math.max(1, Math.round(this.sr / CAPTURE_HZ));
    this.histDecay = Math.exp(-BLOCK / (2 * this.sr));
    this.hMin = Math.round(0.3 * this.sr);
    this.hMax = Math.round(Math.min(1.8 * this.sr, RING * 0.6));
    if (this.hMin > this.hMax / 2) this.hMin = Math.round(this.hMax / 2);
    this.hFrozenExtra = Math.round(Math.min(0.25 * this.sr, RING * 0.1));
    this.rng = (0x9e3779b9 ^ (ctx.seed * 2654435761)) | 1;
    this.updateTickRate();
    this.gTicks = 0;
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private hdr(f: number): number {
    return this.mem[this.base + D_HEADER + f];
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
    this.tickHz = 60 * decodeTickDivider(this.mem[HDR.tickDivider]);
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
    return (decEnum(this.hdr(DHH.kit), 3) + this.kitSel) % 3;
  }

  private patchFor(role: number): number {
    const prole = this.mem[this.base + D_ROLEMAP + (role % 10)] % 10;
    return this.base + D_PATCHES + (this.kit() * 10 + prole) * D_PATCH_BYTES;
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
    this.vMerge[v] = -1;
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
    this.vCpl[v] = -1;
    this.vCplTicks[v] = 0;
    this.vAmp[v] = 0;
    this.vHarsh[v] = 0;
    this.vHz[v] = 220;
    this.vGain[v] = 0;
    this.vLen[v] = 0.02 * this.sr;
    this.vInt[v] = 0;
    this.vNext[v] = 0;
    this.vWin[v] = 0;
    this.vAlt[v] = 0;
    this.vPanNow[v] = 0;
    // Each voice starts somewhere else in its source.
    this.vHead[v] = this.rand();
    this.vPhase[v] = 0;
    this.vBurst[v] = 0;
    this.vBurstNext[v] = 0;
    this.vEchoLeft[v] = 0;
    this.vEchoN[v] = 0;
    this.vEchoWait[v] = 0;
    this.tm.stop(v);
    // A patch's source is known from the first grain, even before its first tick.
    const pb = this.patchFor(role);
    this.vSrc[v] = decEnum(this.mem[pb + DPF.src], 16);
    this.vSrc2[v] = decEnum(this.mem[pb + DPF.src2], 16);
    this.vFallback[v] = this.mem[pb + DPF.fallback] & 3;
  }

  private finalize(v: number): void {
    if (this.vInPool[v]) this.pool.release(v);
    this.vInPool[v] = 0;
    this.vOn[v] = 0;
    this.vAmp[v] = 0;
    this.vGain[v] = 0;
    this.tm.stop(v);
    for (let u = 0; u < MAXV; u++) if (this.vCpl[u] === v) this.vCpl[u] = -1;
    if (this.dacVoice === v) {
      this.dacVoice = -1;
      this.dacOwner = -1;
    }
    // Its grains ring on until their generators are wanted.
  }

  private beginRelease(v: number): void {
    if (this.vReleasing[v]) return;
    this.vReleasing[v] = 1;
    this.tm.release(v);
  }

  // ───────────────────────────── programs ─────────────────────────────

  private startProgram(v: number, role: number, pitchHz: number, strength: number, pan: number, decayMul: number, gainMul: number, soft: boolean): void {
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
    this.vOneShot[v] = this.vHeld[v] || isKeeper ? -1 : holds ? Math.max(1, this.hdr(DHH.oneShotHold)) : Math.round(this.tickHz * 10);
    this.vTicks[v] = 0;
    this.voiceTick(v, true);
    if (!this.vOn[v]) return;
    this.vTicks[v] = this.spt;
    // The strike is a grain, now, on this sample; a burst follows it.
    const pb = this.patchFor(role);
    const u = this.spawn(v, true, 1);
    if (soft && u >= 0) this.gWinAddr[u] = this.base + D_WINDOWS;
    this.vPhase[v] = 0;
    this.vNext[v] = this.vInt[v];
    const burst = this.mem[pb + DPF.burst] & 7;
    this.vBurst[v] = burst;
    const iv = (decRange(this.mem[pb + DPF.burstMs], 1, 30) * this.sr) / 1000;
    this.vBurstInt[v] = iv;
    this.vBurstNext[v] = iv;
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

  private echoTick(v: number): void {
    if (this.vEchoWait[v] > 0) {
      this.vEchoWait[v]--;
      return;
    }
    if (this.vEchoLeft[v] === 0) {
      this.finalize(v);
      return;
    }
    if (!this.replay(v, this.vEchoN[v])) {
      this.finalize(v);
      return;
    }
    this.vEchoN[v]++;
    this.vEchoLeft[v]--;
    this.vEchoWait[v] = 1 + (this.hdr(DHH.echoGap) & 15);
  }

  private voiceTick(v: number, first = false): void {
    const kind = this.vKind[v];
    if (this.vSince[v] < 65535) this.vSince[v]++;
    if (kind === K_ECHO) {
      this.echoTick(v);
      return;
    }
    if (kind === K_DAC) return;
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
      // TRIG fires a grain as soon as it can.
      this.vNext[v] = 0;
    }
    if (this.vOneShot[v] > 0 && --this.vOneShot[v] === 0 && !this.vReleasing[v] && tm.state[v] === TState.Running) this.beginRelease(v);
    if (this.vCplTicks[v] > 0 && --this.vCplTicks[v] === 0) this.vCpl[v] = -1;

    const mem = this.mem;
    const hb = this.base;
    const tb = hb + D_TIMBRE + (tm.timbre[v] & 15) * D_TIMBRE_BYTES;
    const srcOv = mem[tb];
    const winOv = mem[tb + 1];
    const po = this.vPatch[v];
    const prole = po >= 0 && this.vRole[v] === this.vHome[v] ? PATCH_SLOT_ROLE[po & 7] : mem[hb + D_ROLEMAP + (this.vRole[v] % 10)] % 10;
    const pb = hb + D_PATCHES + (this.kit() * 10 + prole) * D_PATCH_BYTES;

    const inPool = this.vInPool[v] === 1;
    const held = this.vHeld[v] === 1 || (inPool && this.pool.keeper[v] === 1);
    const gens = inPool ? this.pool.units[v] : kind === K_UI ? 1 : 0;

    // Harshness: speed. It hardens the window, shortens the grain and thickens the cloud.
    let h = (tm.harsh[v] > this.vSusH[v] * 255 ? tm.harsh[v] / 255 : this.vSusH[v]) + (this.vStrength[v] - 0.5) * 0.2;
    h = h < 0 ? 0 : h > 1 ? 1 : h;
    this.vHarsh[v] = h;

    // Level.
    const dm = tm.decayMul[v] > 0.05 ? tm.decayMul[v] : 0.05;
    const tickHz = this.tickHz;
    if (held) this.vEnv[v] *= Math.exp(-6.907755 / (decExp(mem[pb + DPF.strikeDecay], 0.03, 8) * tickHz * dm));
    const env = held ? (this.vEnv[v] > this.vSus[v] ? this.vEnv[v] : this.vSus[v]) : this.vEnv[v];
    const prog = tm.level[v] / 255;
    const voiced = prog * env * decRange(mem[pb + DPF.trim], 0, 2) * this.vGainMul[v];
    const lvl = voiced * decRange(this.hdr(DHH.trim), 0, 2);

    // Source: the patch's, unless a program's TIMBRE says otherwise; NOISE reaches for the second one.
    this.vSrc[v] = srcOv < 16 ? srcOv : decEnum(mem[pb + DPF.src], 16);
    this.vSrc2[v] = decEnum(mem[pb + DPF.src2], 16);
    this.vFallback[v] = mem[pb + DPF.fallback] & 3;
    const mix = decUnit(mem[pb + DPF.srcMix]);
    const nz = tm.noise[v] / 255;
    this.vAlt[v] = nz > mix ? nz : mix;
    // Window.
    let win = h > decUnit(mem[pb + DPF.winAt]) ? decEnum(mem[pb + DPF.winHi], 4) : decEnum(mem[pb + DPF.winLo], 4);
    if (winOv < 4) win = winOv;

    // Grain length and density, and the controls on them.
    const lenSpeed = decUnit(mem[pb + DPF.lenSpeed]);
    let lenMs = decExp(mem[pb + DPF.lenMs], 5, 100) * dMul(mem[tb + 3]) * this.lenScale * (1 - 0.6 * lenSpeed * h);
    const c = this.crunch;
    const cc = c * c * decUnit(mem[pb + DPF.crunchClick]);
    lenMs *= 1 - 0.85 * cc;
    if (cc > 0.5) win = 3;
    const thin = gens <= 1 ? decUnit(mem[pb + DPF.thinClick]) : 0;
    lenMs *= 1 - 0.7 * thin;
    let lenS = (lenMs * this.sr) / 1000;
    const minL = MIN_LEN_S * this.sr;
    const maxL = MAX_LEN_S * this.sr;
    lenS = lenS < minL ? minL : lenS > maxL ? maxL : lenS;
    const baseD = dDensity(mem[pb + DPF.density]);
    let interval = 0;
    if (baseD > 0) {
      const dens = baseD * dMul(mem[tb + 2]) * this.densScale * (1 + 3 * decUnit(mem[pb + DPF.densSpeed]) * h) * (1 + 2 * decUnit(mem[pb + DPF.densHeat]) * this.heat);
      interval = this.sr / dens;
      // No more overlap than the patch allows or the generators can play.
      const ol = 1 + (mem[pb + DPF.overlap] & 7);
      const cap = kind === K_STRESS ? (gens > 1 ? gens : 1) : gens < 1 ? 1 : gens < ol ? gens : ol;
      const floorI = lenS / cap;
      if (kind === K_STRESS || interval < floorI) interval = floorI;
      // Falling apart: one generator leaves gaps between its grains, and so does a lot of Crunch.
      if (thin > 0 && interval < lenS * (1 + 2 * thin)) interval = lenS * (1 + 2 * thin);
      const apart = (cc - 0.3) / 0.7;
      if (apart > 0 && interval < lenS * 3 * apart) interval = lenS * 3 * apart;
    }
    // Each grain's gain follows the overlap; coherent grains add up faster than scattered ones.
    const sync = decUnit(mem[pb + DPF.sync]);
    const over = interval > 0 ? lenS / interval : 1;
    const norm = over > 1 ? 1 / (1 + (over - 1) * (0.35 + 0.4 * sync)) : 1;
    this.vGain[v] = gens > 0 ? lvl * norm : 0;
    this.vLen[v] = lenS;
    if (this.vInt[v] === 0 && interval > 0) this.vNext[v] = 0;
    this.vInt[v] = interval;
    this.vWin[v] = win;

    // Scatter (it narrows when frozen).
    const scat = this.frozen ? 0 : this.scatScale;
    this.vScat[v] = decRange(mem[pb + DPF.scatter], 0, 1200) * scat + Math.abs(this.sharedOff) * 40 * scat;
    this.vOct[v] = decUnit(mem[pb + DPF.octScatter]) * (this.frozen ? 0 : 1);
    this.vSpread[v] = decUnit(mem[pb + DPF.panSpread]) * this.scatScale;
    this.vSync[v] = sync;
    this.vJitter[v] = decUnit(mem[pb + DPF.jitter]) * (this.frozen ? 0.02 : 1);
    this.vHistOct[v] = decEnum(mem[pb + DPF.histOct], 3) - 1;
    // Low-cut: the patch's, or 120 Hz for a bass the Auto-Engineer has asked to give up its sub.
    let hp = decExp(mem[pb + DPF.hpHz], 20, 3000);
    if (this.vRole[v] === Role.Bass && this.vSubAllowed[v] === 0 && hp < 120) hp = 120;
    this.vHpK[v] = 1 - Math.exp((-2 * Math.PI * hp) / this.sr);

    // The read head wanders; frozen, it doesn't.
    if (!this.frozen) {
      const scan = decUnit(mem[pb + DPF.scan]);
      let hd = this.vHead[v] + (0.5 * scan * scan) / tickHz;
      if (hd >= 1) hd -= Math.floor(hd);
      this.vHead[v] = hd;
    }

    // Pitch, in semitones from the requested note: program, patch sweep, octave, vibrato.
    const track = decUnit(mem[pb + DPF.track]);
    const fixed = decExp(mem[pb + DPF.fixedHz], 20, 4000);
    let lhz = Math.log(this.vBaseHz[v] > 8 ? this.vBaseHz[v] : 8);
    if (track < 0.999) lhz = Math.log(fixed) + (lhz - Math.log(fixed)) * track;
    const sweepTicks = mem[pb + DPF.sweepTicks] & 63;
    if (sweepTicks === 0 || this.vSweepN[v] < sweepTicks) {
      this.vSweepN[v]++;
      let sw = this.vSweep[v] + decSigned(mem[pb + DPF.sweep]) / 32;
      sw = sw > 48 ? 48 : sw < -48 ? -48 : sw;
      this.vSweep[v] = sw;
    }
    const semis = tm.pitch[v] + this.vSweep[v] + 12 * dOctave(mem[pb + DPF.octave]);
    const lt = lhz + (semis * Math.LN2) / 12;
    const gl = this.vGlide[v];
    const lc = first || gl <= 0 ? lt : this.vLogHz[v] + (lt - this.vLogHz[v]) * (1 - Math.exp(-1 / (gl * tickHz)));
    this.vLogHz[v] = lc;
    let hz = Math.exp(lc);
    if (!(hz > 8)) hz = 8;
    else if (hz > MAX_HZ) hz = MAX_HZ;
    this.vHz[v] = hz;

    let p = this.vPan[v] + tm.pan[v] / 128;
    p = p < -1 ? -1 : p > 1 ? 1 : p;
    this.vPanNow[v] = p;

    // Fusion: a merged cloud borrows spare generators while there are plenty; it gives them back under Pressure.
    if (inPool && kind === K_NORMAL && this.vFused[v] && held) {
      const pool = this.pool;
      const k = this.hdr(DHH.mergeGens) & 3;
      if (pool.borrowed[v] === 0 && k > 0 && pool.stage === 1 && pool.countFree() >= pool.cfg.pressureFree + k) pool.borrow(v, k);
      else if (pool.borrowed[v] > 0 && pool.stage !== 1) pool.returnBorrowed(v);
    } else if (inPool && this.pool.borrowed[v] > 0 && kind === K_NORMAL) this.pool.returnBorrowed(v);

    // What the voice reports leaves out the chip's master trim: that's make-up gain, not more voices for the bus to thin.
    this.vAmp[v] = voiced > 1 ? 1 : voiced;
    if (inPool) this.pool.loud[v] = this.vAmp[v];
  }

  // ───────────────────────────── grains ─────────────────────────────

  /** A generator this voice owns: an idle one, or (`force`) its furthest-along. −1 if it holds none it can use. */
  private pickGen(v: number, force: boolean): number {
    if (this.vKind[v] === K_UI) return this.units; // the one generator past the 23: no unit
    if (!this.vInPool[v]) return -1;
    const owner = this.pool.owner;
    let best = -1;
    let bestT = -1;
    const n = this.pool.n; // the share of the 23 moves at run time (Daughterboard, Threshold)
    for (let u = 0; u < n; u++) {
      if (owner[u] !== v) continue;
      if (!this.gOn[u]) return u;
      if (force && this.gT[u] > bestT) {
        bestT = this.gT[u];
        best = u;
      }
    }
    return best;
  }

  private chooseSource(v: number): number {
    let s = this.vSrc[v];
    if (this.vAlt[v] > 0 && this.rand() < this.vAlt[v]) s = this.vSrc2[v];
    // Clouds merge: half the grains read what the other cloud was reading.
    if (this.vMerge[v] >= 0 && this.rand() < 0.5) s = this.vMerge[v];
    // Collision: grains swap sources. Same source as the partner? The second one, so a collision is always heard.
    const cp = this.vCpl[v];
    if (cp >= 0 && this.vOn[cp]) s = this.vSrc[cp] !== this.vSrc[v] ? this.vSrc[cp] : this.vSrc2[v];
    // The Memory control. Never a kick's: the Keeper's beat isn't up for grabs.
    if (this.memShare > 0 && this.vRole[v] !== Role.Kick && this.rand() < this.memShare) s = this.memSrc;
    return s;
  }

  /** Point generator u at a seed wave, on the note. */
  private loadSeed(u: number, wave: number, hz: number, startFrac: number): void {
    this.gIsHist[u] = 0;
    this.gLerp[u] = this.crunch < 0.7 ? 1 : 0;
    this.gBase[u] = this.base + D_WAVES + (wave & 3) * D_WAVE_BYTES;
    this.gSpan[u] = D_WAVE_BYTES;
    this.gPos[u] = startFrac * D_WAVE_BYTES;
    const inc = (D_WAVE_BYTES * hz) / this.sr;
    this.gInc[u] = inc > D_WAVE_BYTES - 1 ? D_WAVE_BYTES - 1 : inc;
    this.gHp[u] = 0;
  }

  /** Fire one grain on voice v. Returns its generator, or −1. Allocation-free; any table byte is legal here. */
  private spawn(v: number, force: boolean, gainMul: number): number {
    const u = this.pickGen(v, force);
    if (u < 0) return -1;
    const mem = this.mem;
    const hz = this.vHz[v];
    let cents = 0;
    if (this.vScat[v] > 0) cents = this.vScat[v] * (2 * this.rand() - 1);
    let ratio = cents !== 0 ? Math.pow(2, cents / 1200) : 1;
    if (this.vOct[v] > 0 && this.rand() < this.vOct[v]) ratio *= this.rand() < 0.5 ? 0.5 : 2;
    let hzG = hz * ratio;
    hzG = hzG > MAX_HZ ? MAX_HZ : hzG;
    let start = this.vPhase[v] + (1 - this.vSync[v]) * this.rand();
    start -= Math.floor(start);

    const s = this.chooseSource(v);
    const e = this.base + D_SOURCES + (s & 15) * D_SOURCE_BYTES;
    // The Cross-Bus (15): "grains can read any memory, including the video chip's". Never a kick's.
    const cross = this.cbStart >= 0 && this.vRole[v] !== Role.Kick && this.rand() < this.cbAmount;
    const kind = cross ? SrcKind.Memory : mem[e] & 3;
    const lo = mem[e + 2];
    const fb = this.vFallback[v];
    let gain = this.vGain[v] * gainMul;
    let loaded = false;
    if (kind === SrcKind.Seed) {
      this.loadSeed(u, lo, hzG, start);
      loaded = true;
    } else if (kind === SrcKind.History) {
      if (this.histPeak >= HIST_QUIET && !(this.histFresh > 0 && this.rand() < this.histFresh)) {
        // History is never transposed by the note, only by the patch's octave and a little scatter: it stays in key.
        const oct = this.vHistOct[v];
        const inc = (oct > 0 ? 2 : oct < 0 ? 0.5 : 1) * (cents !== 0 ? Math.pow(2, cents / 1200) : 1);
        let delay = this.hMin + this.vHead[v] * (this.hMax - this.hMin) + this.vJitter[v] * this.rand() * this.hMin;
        if (this.frozen) delay += this.hFrozenExtra;
        const at = (this.ringW - Math.floor(delay)) & RING_MASK;
        // Anything there? Sixteen samples across the grain: a ring that's only just started has nothing that far back.
        const stride = Math.max(1, (this.vLen[v] * inc) >> 4);
        let pk = 0;
        for (let i = 0; i < 16; i++) {
          const x = this.ring[(at + i * stride) & RING_MASK];
          const ax = x < 0 ? -x : x;
          if (ax > pk) pk = ax;
        }
        if (pk >= HIST_QUIET) {
          this.gIsHist[u] = 1;
          this.gLerp[u] = 1;
          this.gBase[u] = 0;
          this.gSpan[u] = RING;
          this.gPos[u] = at;
          this.gInc[u] = inc;
          this.gHp[u] = 0;
          // History comes back at a steady level, however quiet the ring has got.
          const g = 0.6 / this.histPeak;
          gain *= g > 4 ? 4 : g;
          loaded = true;
        }
      }
    } else {
      // DAC pages or any memory, as 8-bit values. Every address below is masked to the map when it's read.
      // A Cross-Bus grain stays inside its range, span included.
      const cbLen = this.cbEnd - this.cbStart;
      const span = cross ? (D_WAVE_BYTES < cbLen ? D_WAVE_BYTES : cbLen) : dSpan(mem[e + 3]);
      const wander = cross ? cbLen - span + 1 : dWander(mem[e + 4]);
      const off = Math.floor((this.vHead[v] + this.vJitter[v] * this.rand()) * wander);
      const a = cross
        ? (this.cbStart + off % wander) & 0xffff
        : kind === SrcKind.Dac
          ? DAC_BASE + (((lo % DAC_PAGES) * DAC_PAGE + off) % (DAC_PAGES * DAC_PAGE))
          : (((mem[e + 1] << 8) | lo) + off) & 0xffff;
      // Anything to say? Sixteen bytes across the span. (This also seeds the grain's DC removal.)
      let mn = 255;
      let mx = 0;
      let sum = 0;
      for (let i = 0; i < 16; i++) {
        const b = mem[(a + ((i * span) >> 4)) & 0xffff];
        if (b < mn) mn = b;
        if (b > mx) mx = b;
        sum += b;
      }
      if (mx - mn >= FLAT_BYTES) {
        this.gIsHist[u] = 0;
        this.gLerp[u] = 0; // nearest byte: these are 8-bit values, not a wave
        this.gBase[u] = a;
        this.gSpan[u] = span;
        this.gPos[u] = start * span;
        const inc = (span * hzG) / this.sr;
        this.gInc[u] = inc > span - 1 ? span - 1 : inc;
        this.gHp[u] = (sum / 16 - 128) / 128;
        loaded = true;
      }
    }
    if (!loaded) this.loadSeed(u, fb, hzG, start);

    const len = this.vLen[v];
    this.gT[u] = 0;
    this.gDT[u] = D_WINDOW_BYTES / (len > 1 ? len : 1);
    this.gWinAddr[u] = this.base + D_WINDOWS + (this.vWin[v] & 3) * D_WINDOW_BYTES;
    let p = this.vPanNow[v] + (this.vSpread[v] > 0 ? this.vSpread[v] * (2 * this.rand() - 1) : 0);
    p = p < -1 ? -1 : p > 1 ? 1 : p;
    this.gL[u] = gain * Math.sqrt(0.5 * (1 - p)) * PAN_K;
    this.gR[u] = gain * Math.sqrt(0.5 * (1 + p)) * PAN_K;
    const role = this.vRole[v];
    this.gRole[u] = role;
    this.gDuck[u] = role === Role.Bass || role === Role.Lead || role === Role.Pad || role === Role.Bell || role === Role.Pluck ? 1 : 0;
    // Bytes that aren't audio are centred by a high-pass of at least 30 Hz: a flat stretch is silence, not a thump.
    let k = this.vHpK[v];
    if (!this.gIsHist[u] && this.gLerp[u] === 0 && this.gBase[u] < this.base + D_WAVES) {
      const min = (2 * Math.PI * 30) / this.sr;
      if (k < min) k = min;
    }
    this.gHpK[u] = k;
    this.gFade[u] = 1;
    this.gDF[u] = 0;
    this.gVoice[u] = v;
    this.gSrc[u] = loaded ? s : fb;
    this.gOn[u] = 1;
    this.grainsStarted++;
    this.sourceHits[this.gSrc[u] & 15]++;
    this.remember(u, gain);
    return u;
  }

  private remember(u: number, gain: number): void {
    const h = this.eHead;
    this.eRole[h] = this.gRole[u];
    this.eIsHist[h] = this.gIsHist[u];
    this.eLerp[h] = this.gLerp[u];
    this.eBase[h] = this.gBase[u];
    this.eSpan[h] = this.gSpan[u];
    this.ePos[h] = this.gPos[u];
    this.eInc[h] = this.gInc[u];
    this.eDT[h] = this.gDT[u];
    this.eWin[h] = this.gWinAddr[u];
    // Its pan, without its level: a grain from the tail of a fade echoes as well as one from the top.
    const g = gain > 1e-6 ? 1 / gain : 0;
    this.eL[h] = this.gL[u] * g;
    this.eR[h] = this.gR[u] * g;
    this.eHp[h] = this.gHp[u];
    this.eHpK[h] = this.gHpK[u];
    this.eHead = (h + 1) % ECHO_RECORDS;
  }

  /** Echo: replay the `n`th most recent grain of this echo's role, fainter the older it is. False if there's none. */
  private replay(v: number, n: number): boolean {
    const role = this.vRole[v];
    let seen = 0;
    for (let i = 1; i <= ECHO_RECORDS; i++) {
      const r = (this.eHead - i + ECHO_RECORDS) % ECHO_RECORDS;
      if (this.eRole[r] !== role) continue;
      if (seen++ < n) continue;
      const u = this.pickGen(v, true);
      if (u < 0) return true;
      // The newest replays at the echo level, each older one fainter still.
      const g = this.vGainMul[v] * Math.pow(this.vGain[v], n + 1) * decRange(this.mem[this.patchFor(role) + DPF.trim], 0, 2);
      this.gIsHist[u] = this.eIsHist[r];
      this.gLerp[u] = this.eLerp[r];
      this.gBase[u] = this.eBase[r];
      this.gSpan[u] = this.eSpan[r] > 0 ? this.eSpan[r] : 1;
      this.gPos[u] = this.ePos[r];
      this.gInc[u] = this.eInc[r];
      this.gDT[u] = this.eDT[r];
      this.gWinAddr[u] = this.eWin[r];
      this.gL[u] = this.eL[r] * g;
      this.gR[u] = this.eR[r] * g;
      this.gHp[u] = this.eHp[r];
      this.gHpK[u] = this.eHpK[r];
      this.gT[u] = 0;
      this.gRole[u] = role;
      this.gDuck[u] = 0;
      this.gFade[u] = 1;
      this.gDF[u] = 0;
      this.gVoice[u] = v;
      this.gOn[u] = 1;
      this.vAmp[v] = g;
      return true;
    }
    return false;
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
      if (seg > BLOCK) seg = BLOCK;
      if (seg > end - s) seg = end - s;
      this.block(out, s, seg);
      this.gTicks -= seg;
      s += seg;
    }
    if (this.capRole >= 0) this.capture(out, start, end);
  }

  private block(out: RoleBuffers, a: number, seg: number): void {
    // Voices: ticks and spawns.
    for (let v = 0; v < MAXV; v++) {
      if (!this.vOn[v]) continue;
      this.vTicks[v] -= seg;
      if (this.vTicks[v] <= 0) {
        this.voiceTick(v);
        if (!this.vOn[v]) continue;
        this.vTicks[v] += this.spt;
      }
      let ph = this.vPhase[v] + (this.vHz[v] * seg) / this.sr;
      if (ph >= 1) ph -= Math.floor(ph);
      this.vPhase[v] = ph;
      if (this.vKind[v] === K_ECHO || this.vKind[v] === K_DAC) continue;
      if (this.vBurst[v] > 0) {
        this.vBurstNext[v] -= seg;
        if (this.vBurstNext[v] <= 0) {
          this.vBurst[v]--;
          this.vBurstNext[v] += this.vBurstInt[v];
          if (this.vGain[v] > 1e-4) this.spawn(v, false, 1);
        }
      }
      const iv = this.vInt[v];
      if (iv > 0 && this.vGain[v] > 1e-4) {
        this.vNext[v] -= seg;
        if (this.vNext[v] <= 0) {
          if (this.spawn(v, false, 1) >= 0) {
            this.vNext[v] += iv;
            if (this.vNext[v] < 0) this.vNext[v] = iv;
          } else this.vNext[v] = BLOCK; // every generator is busy: try again in a moment
        }
      }
    }
    if (this.dacVoice >= 0) this.dacBlock(seg);

    // Duck, and the level-follower: smooth once a block.
    const owner = this.pool.owner;
    let sounding = 0;
    for (let u = 0; u < this.gN; u++) {
      if (!this.gOn[u]) continue;
      sounding++;
      // A generator that's changed hands loses its grain.
      if (u < this.units && this.gDF[u] === 0) {
        const ow = owner[u];
        if (ow >= 0 && ow !== this.gVoice[u]) this.gDF[u] = 1 / STOLEN_FADE;
      }
    }
    // The Bang (host → bang()): the level-follower opens to BANG_LIFT and the duck lets go, so the whole full-spectrum
    // hit lands big, then the follower eases back in over BANG_EASE_S instead of snapping down.
    const bang = this.bangLeft > 0;
    if (bang) this.bangLeft -= seg;
    else if (this.bangEase > 0) this.bangEase -= seg;
    const normT = bang ? BANG_LIFT : sounding > NORM_GRAINS ? Math.sqrt(NORM_GRAINS / sounding) : 1;
    this.normG += (normT - this.normG) * (!bang && this.bangEase > 0 && normT < this.normG ? this.bangEaseK : 0.15);
    if (bang) {
      if (this.duckLeft > 0) this.duckLeft -= seg;
      this.duckG += (1 - this.duckG) * 0.5;
    } else if (this.duckLeft > 0) {
      this.duckLeft -= seg;
      // A dense crowd masks a kick where a sparse one doesn't, so clouds get further out of its way the more of them sound.
      const d = decUnit(this.hdr(DHH.duckDepth));
      const crowd = sounding > NORM_GRAINS ? (sounding - NORM_GRAINS) / NORM_GRAINS : 0;
      const depth = d + (1 - d) * CROWD_DUCK * (crowd < 1 ? crowd : 1);
      this.duckG += (1 - depth - this.duckG) * 0.5;
    } else this.duckG += (1 - this.duckG) * 0.04;

    // Generators.
    const mix = this.mix;
    for (let i = 0; i < seg; i++) mix[i] = 0;
    for (let u = 0; u < this.gN; u++) if (this.gOn[u]) this.renderGrain(u, out, a, seg);

    // History: what this chip just played, unless time's stopped.
    if (!this.frozen) {
      const ring = this.ring;
      let w = this.ringW;
      let pk = 0;
      for (let i = 0; i < seg; i++) {
        let x = mix[i];
        x = x > 1 ? 1 : x < -1 ? -1 : x - x === 0 ? x : 0;
        ring[w] = x;
        w = (w + 1) & RING_MASK;
        const ax = x < 0 ? -x : x;
        if (ax > pk) pk = ax;
      }
      this.ringW = w;
      const decayed = this.histPeak * this.histDecay;
      this.histPeak = pk > decayed ? pk : decayed;
    }
  }

  private renderGrain(u: number, out: RoleBuffers, a: number, seg: number): void {
    const role = this.gRole[u];
    const L = out[role * 2];
    const R = out[role * 2 + 1];
    const mem = this.mem;
    const ring = this.ring;
    const mix = this.mix;
    const wa = this.gWinAddr[u];
    const dT = this.gDT[u];
    const t = this.gT[u];
    let pos = this.gPos[u];
    const inc = this.gInc[u];
    const span = this.gSpan[u];
    const base = this.gBase[u];
    let hp = this.gHp[u];
    const hk = this.gHpK[u];
    const fade = this.gFade[u];
    const df = this.gDF[u];
    const isHist = this.gIsHist[u] === 1;
    const lerp = this.gLerp[u] === 1;
    // The kick answers to neither the level-follower nor the duck.
    const m = role === Role.Kick ? 1 : this.normG * (this.gDuck[u] ? this.duckG : 1);
    const gl = this.gL[u] * m;
    const gr = this.gR[u] * m;
    const gm = (gl + gr) * 0.5;
    // The window (and a stolen grain's fade) is read at the block's two ends and ramped between: at most 32 samples,
    // and the cost of a whole cloud is mostly right here.
    const left = (D_WINDOW_BYTES - t) / dT;
    if (!(left > 0) || fade <= 0) {
      this.gOn[u] = 0;
      return;
    }
    const n = left < seg ? Math.ceil(left) : seg;
    const t1 = t + dT * n;
    const f1 = fade - df * n;
    let w = this.windowAt(wa, t) * fade;
    const w1 = t1 < D_WINDOW_BYTES ? this.windowAt(wa, t1) * (f1 > 0 ? f1 : 0) : 0;
    const dw = (w1 - w) / n;
    if (isHist) {
      for (let i = 0; i < n; i++) {
        const pi = pos | 0;
        const x0 = ring[pi & RING_MASK];
        let x = x0 + (ring[(pi + 1) & RING_MASK] - x0) * (pos - pi);
        pos += inc;
        if (pos >= span) pos -= span;
        hp += (x - hp) * hk;
        x -= hp;
        const y = x * w;
        w += dw;
        L[a + i] += y * gl;
        R[a + i] += y * gr;
        mix[i] += y * gm;
      }
    } else if (lerp) {
      for (let i = 0; i < n; i++) {
        const pi = pos | 0;
        const nx = pi + 1 >= span ? 0 : pi + 1;
        const b0 = mem[(base + pi) & 0xffff];
        let x = (b0 + (mem[(base + nx) & 0xffff] - b0) * (pos - pi) - 128) / 128;
        pos += inc;
        if (pos >= span) pos -= span;
        hp += (x - hp) * hk;
        x -= hp;
        const y = x * w;
        w += dw;
        L[a + i] += y * gl;
        R[a + i] += y * gr;
        mix[i] += y * gm;
      }
    } else {
      for (let i = 0; i < n; i++) {
        let x = (mem[(base + (pos | 0)) & 0xffff] - 128) / 128;
        pos += inc;
        if (pos >= span) pos -= span;
        hp += (x - hp) * hk;
        x -= hp;
        const y = x * w;
        w += dw;
        L[a + i] += y * gl;
        R[a + i] += y * gr;
        mix[i] += y * gm;
      }
    }
    this.gT[u] = t1;
    this.gPos[u] = pos;
    this.gHp[u] = hp;
    this.gFade[u] = f1;
    if (t1 >= D_WINDOW_BYTES || f1 <= 0) this.gOn[u] = 0;
  }

  /** Window table at position t (0..64), interpolated; past the last byte it falls to zero. */
  private windowAt(wa: number, t: number): number {
    const wi = t | 0;
    const w0 = this.mem[wa + wi];
    const w1 = wi < D_WINDOW_BYTES - 1 ? this.mem[wa + wi + 1] : 0;
    return (w0 + (w1 - w0) * (t - wi)) / 255;
  }

  private globalTick(): void {
    this.updateTickRate();
    const m = this.mem;
    this.tm.mutiny = m[HDR.corruptionStage] >= 4;
    let acc = 0;
    for (let i = 1; i < SCRATCH_SHARED_DELTA_BYTES; i++) acc += ((m[SCRATCH_SHARED_DELTA + i] ^ 128) - 128) / 128;
    const off = ((m[SCRATCH_SHARED_DELTA] ^ 128) - 128) / 128 + (0.25 * acc) / (SCRATCH_SHARED_DELTA_BYTES - 1);
    this.sharedOff = off > 1 ? 1 : off < -1 ? -1 : off;
    // Freezing: the Viscosity Law, read straight from Working Memory.
    this.frozen = this.hold || decUnit(m[L.viscosity]) >= decUnit(this.hdr(DHH.freezeAt));
    this.heat = decUnit(m[L.heat]);
    this.memShare = decUnit(this.hdr(DHH.memory));
    this.memSrc = decEnum(this.hdr(DHH.reads), 16);
    this.scatScale = decRange(this.hdr(DHH.scatter), 0, 2);
    this.densScale = decExp(this.hdr(DHH.density), 0.25, 4);
    this.lenScale = decExp(this.hdr(DHH.length), 0.25, 4);
    this.histFresh = decUnit(this.hdr(DHH.histFresh));
    this.lastRelTicks++;
    this.pool.tick();
    if (this.stress && this.pool.countFree() > 0) this.stressFill();
  }

  /** DAC pages, played as a stream of overlapping grains through the voice. */
  private dacBlock(seg: number): void {
    const v = this.dacVoice;
    if (this.dacPos >= this.dacLen) {
      const own = this.dacOwn;
      this.dacVoice = -1;
      this.dacOwner = -1;
      if (own) this.finalize(v);
      return;
    }
    this.dacNext -= seg;
    if (this.dacNext <= 0) {
      const len = DAC_GRAIN_S * this.sr;
      this.dacNext = len / 2;
      const u = this.pickGen(v, false);
      if (u >= 0) {
        this.gIsHist[u] = 0;
        this.gLerp[u] = 0;
        this.gBase[u] = this.dacAddr;
        this.gSpan[u] = this.dacLen;
        this.gPos[u] = this.dacPos;
        this.gInc[u] = this.dacInc;
        this.gT[u] = 0;
        this.gDT[u] = D_WINDOW_BYTES / len;
        this.gWinAddr[u] = this.base + D_WINDOWS;
        const g = this.dacLevel * 0.75;
        this.gL[u] = g;
        this.gR[u] = g;
        this.gHp[u] = (this.mem[this.dacAddr + (this.dacPos | 0)] - 128) / 128;
        this.gHpK[u] = (2 * Math.PI * 30) / this.sr;
        this.gRole[u] = this.dacOwn ? Role.Pad : this.vRole[v];
        this.gDuck[u] = 1;
        this.gFade[u] = 1;
        this.gDF[u] = 0;
        this.gVoice[u] = v;
        this.gSrc[u] = Src.Dac;
        this.gOn[u] = 1;
      }
    }
    this.dacPos += this.dacInc * seg;
    this.vAmp[v] = this.dacLevel;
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

  /** Output stage: bit depth (16, falling with Crunch) and a high-pass. */
  outputStage(l: Float32Array, r: Float32Array, start: number, end: number, crunch: number): void {
    const c = crunch < 0 ? 0 : crunch > 1 ? 1 : crunch;
    const bc = decRange(this.hdr(DHH.bitsClean), 4, 16);
    const bx = decRange(this.hdr(DHH.bitsCrushed), 4, 16);
    const bits = bc + (bx - bc) * c * c;
    const step = Math.pow(2, 1 - bits);
    const inv = 1 / step;
    const k = Math.exp((-2 * Math.PI * decExp(this.hdr(DHH.dcHz), 5, 200)) / this.sr);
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
      // A live voice re-claimed higher (a fusion, or a Mass grown past Full): the clouds merge.
      if (this.vInPool[v] && !keeper && tier === Tier.Full && this.pool.want[v] < Tier.Full) {
        this.vFused[v] = 1;
        // A fusion is a release and a re-claim on the same tick (the Governor sends both at the event's time); anything
        // else is a coincidence. One release merges into one voice. This only ever chooses a source, never a unit.
        if (this.lastRelSrc >= 0 && this.lastRelTicks === 0) {
          this.vMerge[v] = this.lastRelSrc;
          this.lastRelSrc = -1;
        }
      }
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
    const rl = (role >>> 0) % 10;
    const hz = pitchHz > 10 && pitchHz < 12000 ? pitchHz : pitchHz >= 12000 ? 12000 : pitchHz > 0 ? 10 : 220;
    const blip = isUiBlipId(id);
    const cap = blip ? UI_MAX_STRENGTH * decUnit(this.hdr(DHH.blipLevel)) : 1;
    const st = strength > 0 ? (strength < cap ? strength : cap) : 0;
    const pn = pan > -1 ? (pan < 1 ? pan : 1) : -1;
    const dm = decayMul > 0.1 ? (decayMul < 8 ? decayMul : 8) : decayMul > 0 ? 0.1 : 1;
    const soft = attackSoft > 0.5;
    let v = this.find(id);
    if (echo && !blip) {
      // Older grains replay fainter, in a spare generator. No spare generator: no echo.
      if (this.pool.countFree() >= 1 && this.freeSlots() > ECHO_SLOT_RESERVE) {
        const e = this.alloc();
        if (e >= 0) {
          const visitor = v >= 0 && this.vInPool[v] === 1 && this.pool.visitor[v] === 1;
          this.initVoice(e, -(1e6 + (this.echoCounter++ % 1e6)), rl, K_ECHO);
          this.vInPool[e] = 1;
          this.pool.claim(e, Tier.Thin, -1, false, visitor);
          this.vStarted[e] = 1;
          this.vGainMul[e] = st;
          this.vGain[e] = decUnit(this.hdr(DHH.echoLevel));
          this.vEchoLeft[e] = ECHO_GRAINS;
          this.vEchoN[e] = 0;
          this.vEchoWait[e] = 1 + (this.hdr(DHH.echoGap) & 15);
          this.vTicks[e] = this.spt;
        }
      }
      return;
    }
    if (v < 0 && blip) {
      v = this.alloc();
      if (v < 0) return;
      this.initVoice(v, id, rl, K_UI);
      this.startProgram(v, rl, hz, st, pn, dm, 1, soft);
      return;
    }
    if (v < 0) {
      this.claim(id, Tier.Medium, 0, rl as Role, false, false);
      v = this.find(id);
      if (v < 0) return;
    }
    if (this.vReleasing[v]) return;
    // The beat: clouds get out of its way while it plays.
    if (rl === Role.Kick) this.duckLeft = (decExp(this.hdr(DHH.duckMs), 10, 300) * this.sr) / 1000;
    // The anchor's X: a second role struck with a running recipe takes a one-generator sub-voice.
    // With no unit spare that sub-voice is silent, so the Keeper's kick doesn't take one: it cuts off the anchor's own
    // sound and plays there (Psalm's fix, Session 4, found on every chip with this path).
    if (this.vStarted[v] && this.vSince[v] <= 2 && rl !== this.vRole[v] && this.tm.state[v] === TState.Running) {
      const keeperKick = rl === Role.Kick && this.vInPool[v] === 1 && this.pool.keeper[v] === 1;
      if (this.pool.countFree() >= 1 || !keeperKick) {
        const s = this.alloc();
        if (s >= 0) {
          this.initVoice(s, -(2e6 + v), rl, K_SUB);
          if (this.pool.countFree() >= 1) {
            this.vInPool[s] = 1;
            this.pool.claim(s, Tier.Thin, 1, false, false);
          }
          this.startProgram(s, rl, hz, st, pn, dm, 1, soft);
        }
        return;
      }
    }
    this.startProgram(v, rl, hz, st, pn, dm, 1, soft);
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
    if (d < decUnit(this.hdr(DHH.swapDepth))) return;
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
    this.lastRelSrc = this.vSrc[v];
    this.lastRelTicks = 0;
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

  /**
   * The Bang lands now (socket `bang`, from Op.bangHold): every unit fires at once with a full-spectrum hit. The
   * level-follower would turn all of it but the kick down as the grains pile up, so it opens to BANG_LIFT for the hold
   * (at most BANG_LET_GO_S) and the clouds stop ducking under the kick; then the follower eases back over BANG_EASE_S. The
   * limiter after the bus still follows (rule 10). Allocation-free.
   */
  bang(seconds: number): void {
    if (!(seconds > 0)) return;
    this.bangLeft = Math.round(Math.min(seconds, BANG_LET_GO_S) * this.sr);
    this.bangEase = Math.round(BANG_EASE_S * this.sr);
    // One-pole step per block that covers most of the way back in BANG_EASE_S.
    this.bangEaseK = 1 - Math.exp(-(3 * BLOCK) / (BANG_EASE_S * this.sr));
    this.normG = 1;
  }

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

  /** Stress mode: held Full clouds on every generator, with no patch's overlap cap: all 23 sound. */
  private stressFill(): void {
    const notes = STRESS_NOTES;
    const lvl = decUnit(this.hdr(DHH.stressLevel));
    for (let v = 0; v < MAXV && this.pool.countFree() > 0; v++) {
      if (this.vOn[v] && this.vKind[v] === K_STRESS && this.pool.units[v] < 4) this.pool.borrowAny(v, 4 - this.pool.units[v]);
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
      this.startProgram(s, role, notes[k], 0.4, ((k % 3) - 1) * 0.5, 1, 1, false);
    }
  }

  setHold(on: boolean): void {
    this.hold = on;
  }

  /** Cross-Bus: grains may also read memory range [start, end), in this share. start < 0 closes it. Reads only. */
  setCrossBus(start: number, end: number, amount: number): void {
    const a = Math.floor(start);
    const b = Math.floor(end);
    if (!(a >= 0) || !(b > a) || !(a < 0x10000)) {
      this.cbStart = this.cbEnd = -1;
      this.cbAmount = 0;
      return;
    }
    this.cbStart = a;
    this.cbEnd = b > 0x10000 ? 0x10000 : b;
    this.cbAmount = amount > 0 ? (amount < 1 ? amount : 1) : 0;
  }

  reset(): void {
    for (let v = 0; v < MAXV; v++) {
      this.vOn[v] = 0;
      this.vInPool[v] = 0;
      this.vAmp[v] = 0;
      this.tm.stop(v);
    }
    this.pool.reset();
    this.gOn.fill(0);
    this.ring.fill(0);
    this.ringW = 0;
    this.histPeak = 0;
    this.eRole.fill(-1);
    this.eHead = 0;
    this.duckLeft = 0;
    this.duckG = 1;
    this.normG = 1;
    this.bangLeft = 0;
    this.bangEase = 0;
    this.lastRelSrc = -1;
    this.stress = false;
    this.dacVoice = -1;
    this.dacOwner = -1;
    this.capRole = -1;
    this.osXL = this.osXR = this.osYL = this.osYR = 0;
  }

  /** A page number from the ring, in range whatever it holds. */
  private pageIn(page: number): number {
    const p = Math.floor(page);
    return Number.isFinite(p) ? ((p % DAC_PAGES) + DAC_PAGES) % DAC_PAGES : 0;
  }

  captureInto(pageStart: number, pageCount: number, role: Role): void {
    const p = this.pageIn(pageStart);
    this.capAddr = DAC_BASE + p * DAC_PAGE;
    this.capLen = Math.max(1, Math.min(DAC_PAGES, pageCount | 0)) * DAC_PAGE;
    this.capPos = 0;
    this.capAcc = 0;
    this.capCount = 0;
    this.capRole = (role >>> 0) % 10;
  }

  /** DAC pages as a stream of grains: through a live voice's generators, or a 2-generator voice of its own. */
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
    const p = this.pageIn(pageStart);
    this.dacVoice = s;
    this.dacAddr = DAC_BASE + p * DAC_PAGE;
    this.dacLen = Math.max(1, Math.min(DAC_PAGES - p, pageCount | 0)) * DAC_PAGE;
    this.dacPos = 0;
    this.dacNext = 0;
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
    report[RH.noiseOwner] = -1;
    report[RH.dacOwner] = this.dacOwner;
    let echoes = 0;
    for (let v = 0; v < MAXV; v++) if (this.vOn[v] && this.vKind[v] === K_ECHO) echoes++;
    report[RH.echoCount] = echoes;
    for (let u = 0; u < pool.n && this.unitOffset + u < 23; u++) {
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
        // A pip lights when its generator really is playing a grain.
        if (this.gOn[u]) flags |= UnitFlag.Sounding;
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

  unitsInUse(): number {
    return this.pool.n - this.pool.countFree();
  }

  has(id: number): boolean {
    return this.find(id) >= 0;
  }

  /** Grains sounding right now. */
  grainsActive(): number {
    let c = 0;
    for (let u = 0; u < this.gN; u++) if (this.gOn[u]) c++;
    return c;
  }

  /** The history ring, for tests. */
  get historyRing(): Float32Array {
    return this.ring;
  }

  /** The source entry of the grain on generator u (−1 if it never played one). */
  grainSource(u: number): number {
    return this.gSrc[u];
  }
}

export const createDust = (): SoundChip => new Dust();
