/**
 * Psalm: the speech chip (design/15, 16). A pulse-and-noise source through up to 5 formant resonators in series,
 * running at about 8 kHz and sampled and held up to the output rate, driven by 40 Hz frames with deliberately
 * audible steps. It doesn't know what it's saying.
 *
 * Its 23 are formant resonators. Each one a voice holds is one more resonator in its chain:
 *   5 (Full, Keeper)  a clear vowel, a real consonant
 *   3 (Medium)        vaguer: the top of the spectrum is gone
 *   1 (Thin)          buzz through one formant. Every frame lists its most important formant first, so a Thin kick
 *                     is still low and a Thin hat is still high.
 * Four Full voices plus one Medium is exactly 23.
 *
 * The 23 phoneme frames, the vowel ladder and the mutter rows are all data in Working Memory, so Corruption scrambles
 * them. Height sings: a sung vowel comes from the ladder at the note's pitch, so a Stream changes vowel as well as pitch.
 *
 * The universal laws (15 §How each law translates):
 *   collision  the two voices trade vowels for the coupling's length, and each collision raises the room's babble.
 *              While it's up, every voice whose patch allows it walks the mutter rows instead of singing
 *   fusion     a voice re-claimed at a higher tier stacks a second singer on the same syllable when resonators are spare
 *   thinning   fewer resonators: vaguer speech, then buzz
 *   sharing    a voice that loses its resonators stops dead, and comes back on a new consonant: syllables cut each other off
 *   echo       repeats the last syllable, quieter, in spare resonators (none spare: no echo)
 * Crunch high: the internal rate and bit depth fall and the vowels collapse towards one mumble frame.
 *
 * It never speaks real words: see ROWS_DEFAULT in layout.ts for how the data makes sure of that.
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
import {
  S_HEADER, S_ROLEMAP, S_LADDER, S_ROWS, S_TIMBRE, S_FRAMES, S_PATCHES, S_PATCH_BYTES, S_FRAME_BYTES, S_TIMBRE_BYTES, S_ROW_STEPS, LADDER_LEN, FORMANTS,
  PHH, PPF, PFF, CLS_VOWEL, CLS_HISS, CLS_PLOSIVE,
  dFrameRate, dPhoneme, dOctave, dFreq, dBand, dClass, dFrames, dRowStep, dRows, decEnum, decExp, decRange, decUnit,
} from './layout';
import { KIT_NAMES } from './kit';
import { PSALM_PATCH_TABLE } from './panel';

/** Voice slots (more than resonators, so Waiting can exceed the pool). */
export const MAXV = 64;

const K_NORMAL = 0;
/** Stress mode: A dorian. */
const STRESS_NOTES = [110, 164.81, 220, 261.63, 329.63, 392, 440, 493.88];
const K_ECHO = 1;
const K_SUB = 2;
const K_STRESS = 3;
const K_DAC = 4;
const K_UI = 5;
/** Inspector patch slots → Psalm patch of that role. */
const PATCH_SLOT_ROLE = [Role.Lead, Role.Bell, Role.Bass, Role.Pad, Role.Pluck, Role.Clang, Role.Hat, Role.Tom] as const;
const ECHO_SLOT_RESERVE = 8;
const UI_MAX_STRENGTH = 0.1;
const CAPTURE_HZ = 4000;
/** A voice's resonator state: 5 in its chain, up to 3 for its second singer. */
const RES_PER_VOICE = 8;
const CHOIR_MAX = 3;
const MAX_HZ = 3000;
const MIN_HZ = 20;
/** The source, against a chain normalised to its highest formant. */
const BUZZ_K = 1.8;
const NOISE_K = 2.2;
/** A plosive's click, added after the chain: one internal sample, at this share of the voice's level. */
const CLICK_K = 0.5;
/** Above this a filter's output is taken as runaway and the chain is cleared. Series resonators can blow up when frames step. */
const GUARD = 8;
/** How much hotter a chain may get in one frame step before it's cleared. */
const HOT_JUMP = 2;
const BABBLE_ON = 0.5;
const BABBLE_MAX = 2;

export const PSALM_DESC: SoundChipDescriptor = {
  id: SoundChipId.Psalm,
  key: 'psalm',
  name: 'Psalm',
  revision: 1,
  unitName: 'formant resonator',
  tickRate: 40,
  tiers: { thin: 1, medium: 3, full: 5, keeper: 5 },
  keeperUnits: 5,
  pressureFree: 5,
  permanentUnits: 0,
  singleWire: false,
  aux: [],
  kits: KIT_NAMES,
  patchNames: ['SING', 'CHIME', 'HUM', 'CHOIR', 'SPIT', 'KLANG', 'HISS', 'THUD'],
  parameters: [
    { id: 'kit', label: 'Kit', addr: PATCH_A + S_HEADER + PHH.kit, min: 0, max: 2, decode: 'enum', options: [...KIT_NAMES] },
    { id: 'frames', label: 'Frame rate', addr: PATCH_A + S_HEADER + PHH.frameMode, min: 0, max: 2, decode: 'enum', options: ['40 Hz', '32 Hz', '25 Hz'] },
    { id: 'rate', label: 'Output rate', addr: PATCH_A + S_HEADER + PHH.rateClean, min: 2000, max: 12000, decode: 'range' },
    { id: 'mouth', label: 'Mouth', addr: PATCH_A + S_HEADER + PHH.mouth, min: 0.6, max: 1.6, decode: 'range' },
    { id: 'range', label: 'Sing range', addr: PATCH_A + S_HEADER + PHH.singOctaves, min: 0.5, max: 8, decode: 'range' },
    { id: 'babble', label: 'Babble', addr: PATCH_A + S_HEADER + PHH.babble, min: 0, max: 1, decode: 'range' },
    { id: 'speak', label: 'Mutter speed', addr: PATCH_A + S_HEADER + PHH.speak, min: 0.5, max: 3, decode: 'range' },
    { id: 'echo', label: 'Echo level', addr: PATCH_A + S_HEADER + PHH.echoLevel, min: 0, max: 1, decode: 'range' },
  ],
  patchTable: PSALM_PATCH_TABLE,
  tickBrightness: 120,
  crunchMap: { low: 'A clear voice at 8 kHz', high: 'The rate and the bits fall, and every vowel slides into one bitcrushed mumble' },
  laws: {
    coupling: 'The two voices trade vowels, and enough collisions set everyone muttering',
    thinning: '5 → 3 → 1 resonators: speech gets vaguer, then becomes buzz',
    sharing: 'Syllables cut each other off',
    echo: 'Repeats the last syllable in spare resonators (none spare, no echo)',
  },
};

export class Psalm implements SoundChip {
  readonly desc = PSALM_DESC;

  private sr = 48000;
  private mem!: Uint8Array;
  /** Cross-Bus: the text ring the seated video chip reads (src/data/cross-bus.ts), or −1. */
  private textAt = -1;
  private textLen = 0;
  private base = PATCH_A;
  private half: 0 | 1 = 0;
  private unitOffset = 0;
  tm!: TickMachine;
  pool!: UnitPool;

  private tickHz = 40;
  private spt = 1200;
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
  /** The room's babble: collisions raise it, it dies away, and above BABBLE_ON the willing voices mutter. */
  private babble = 0;
  /** The last syllable heard on each role, for the echo: [onset or −1, vowel or −1], and an onset waiting for its vowel. */
  private readonly rOnset = new Int8Array(10).fill(-1);
  private readonly rVowel = new Int8Array(10).fill(-1);
  private readonly rPending = new Int8Array(10).fill(-1);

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
  private vCpl = new Int16Array(MAXV).fill(-1);
  private vCplTicks = new Int16Array(MAXV);
  private vAmp = new Float32Array(MAXV);
  private vHarsh = new Float32Array(MAXV);
  private vHz = new Float32Array(MAXV);
  /** Phoneme this voice is on, −1 before its first frame. */
  private vPhon = new Int8Array(MAXV).fill(-1);
  /** Where this voice's pitch sits on the vowel ladder, 0..1: what a collision trades. */
  private vPos = new Float32Array(MAXV);
  // the mutter walker
  private vRow = new Uint8Array(MAXV);
  private vStep = new Uint8Array(MAXV);
  private vLeft = new Uint8Array(MAXV);
  private vWalk = new Int8Array(MAXV);
  private vMuttering = new Uint8Array(MAXV);
  // echo: the syllable it repeats
  private vEchoOnset = new Int8Array(MAXV).fill(-1);
  private vEchoVowel = new Int8Array(MAXV).fill(-1);
  private vEchoN = new Uint16Array(MAXV);
  // sharing: cut off, and coming back on a consonant
  private vOut = new Uint8Array(MAXV);
  private vCut = new Int8Array(MAXV).fill(-1);
  // render state
  private vN = new Uint8Array(MAXV);
  private vN2 = new Uint8Array(MAXV);
  private vPh = new Float64Array(MAXV);
  private vInc = new Float64Array(MAXV);
  private vPh2 = new Float64Array(MAXV);
  private vInc2 = new Float64Array(MAXV);
  private vW = new Float32Array(MAXV);
  private vBuzz = new Float32Array(MAXV);
  private vNoise = new Float32Array(MAXV);
  private vFloor = new Float32Array(MAXV);
  private vBurst = new Float32Array(MAXV);
  private vBurstK = new Float32Array(MAXV);
  private vImp = new Float32Array(MAXV);
  private vLfsr = new Uint16Array(MAXV).fill(0x4001);
  private vAcc = new Float64Array(MAXV);
  private vRateInc = new Float64Array(MAXV);
  private vHold = new Float32Array(MAXV);
  private vHold2 = new Float32Array(MAXV);
  private vG = new Float32Array(MAXV);
  private vGT = new Float32Array(MAXV);
  private vG2 = new Float32Array(MAXV);
  private vG2T = new Float32Array(MAXV);
  private vPL = new Float32Array(MAXV);
  private vPR = new Float32Array(MAXV);
  private vPL2 = new Float32Array(MAXV);
  private vPR2 = new Float32Array(MAXV);
  private vSubHp = new Float32Array(MAXV);
  private vHpK = new Float32Array(MAXV);
  private vHot = new Float32Array(MAXV).fill(1);
  // resonators: coefficients shared by a voice's two singers, state per singer
  private cA1 = new Float64Array(MAXV * FORMANTS);
  private cA2 = new Float64Array(MAXV * FORMANTS);
  private cB0 = new Float64Array(MAXV * FORMANTS);
  private y1 = new Float64Array(MAXV * RES_PER_VOICE);
  private y2 = new Float64Array(MAXV * RES_PER_VOICE);
  // scratch for one frame
  private readonly tF = new Float64Array(FORMANTS);
  private readonly tB = new Float64Array(FORMANTS);
  /** What the last setResonators came to: the chain's gain to a single sample. */
  private chainHot = 1;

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
    this.tm = new TickMachine(MAXV, ctx.mem, ctx.poked, ctx.seed ^ 0x9a17);
    // Built with all 23 whatever the share is: the host moves the share at run time with pool.setUnits, without
    // allocating, and pressureFree and the Keeper's reservation scale with it.
    this.pool = new UnitPool({
      units: 23,
      tiers: PSALM_DESC.tiers,
      keeperUnits: PSALM_DESC.keeperUnits,
      pressureFree: PSALM_DESC.pressureFree,
      permanentUnits: PSALM_DESC.permanentUnits,
      maxVoices: MAXV,
      tickHz: 40,
    });
    if (ctx.units < 23) this.pool.setUnits(ctx.units);
    this.kG = 1 - Math.exp(-1 / (0.001 * this.sr));
    this.capDiv = Math.max(1, Math.round(this.sr / CAPTURE_HZ));
    this.rng = (0x9e3779b9 ^ (ctx.seed * 2654435761)) | 1;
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
    this.tickHz = dFrameRate(this.hdr(PHH.frameMode)) * decodeTickDivider(this.mem[HDR.tickDivider]);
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
    return (decEnum(this.hdr(PHH.kit), 3) + this.kitSel) % 3;
  }

  private clearChain(v: number): void {
    const b = v * RES_PER_VOICE;
    for (let k = 0; k < RES_PER_VOICE; k++) {
      this.y1[b + k] = 0;
      this.y2[b + k] = 0;
    }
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
    this.vCpl[v] = -1;
    this.vCplTicks[v] = 0;
    this.vAmp[v] = 0;
    this.vHarsh[v] = 0;
    this.vHz[v] = 220;
    this.vPhon[v] = -1;
    this.vPos[v] = 0;
    this.vRow[v] = 0;
    this.vStep[v] = S_ROW_STEPS;
    this.vLeft[v] = 0;
    this.vWalk[v] = 0;
    this.vMuttering[v] = 0;
    this.vEchoOnset[v] = -1;
    this.vEchoVowel[v] = -1;
    this.vEchoN[v] = 0;
    this.vOut[v] = 0;
    this.vCut[v] = -1;
    this.vN[v] = 0;
    this.vN2[v] = 0;
    this.vPh[v] = 0;
    this.vInc[v] = 0;
    this.vPh2[v] = 0.37;
    this.vInc2[v] = 0;
    this.vW[v] = 0.3;
    this.vBuzz[v] = 0;
    this.vNoise[v] = 0;
    this.vFloor[v] = 1;
    this.vBurst[v] = 0;
    this.vBurstK[v] = 0;
    this.vImp[v] = 0;
    this.vLfsr[v] = 0x4001 + v;
    this.vAcc[v] = 0;
    this.vRateInc[v] = 1 / 6;
    this.vHold[v] = 0;
    this.vHold2[v] = 0;
    this.vG[v] = 0;
    this.vGT[v] = 0;
    this.vG2[v] = 0;
    this.vG2T[v] = 0;
    this.vPL[v] = Math.SQRT1_2;
    this.vPR[v] = Math.SQRT1_2;
    this.vPL2[v] = Math.SQRT1_2;
    this.vPR2[v] = Math.SQRT1_2;
    this.vSubHp[v] = 0;
    this.vHpK[v] = 0;
    this.vHot[v] = 1;
    this.clearChain(v);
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
    this.vPhon[v] = -1;
    this.vEchoN[v] = 0;
    const holds = this.mem[TickMachine.slotBase(programSlotFor(this.half, role))] !== 0;
    const isKeeper = this.vInPool[v] === 1 && this.pool.keeper[v] === 1;
    this.vOneShot[v] = this.vHeld[v] || isKeeper ? -1 : holds ? Math.max(1, this.hdr(PHH.oneShotHold)) : Math.round(this.tickHz * 10);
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

  // ───────────────────────────── the mutter walker ─────────────────────────────

  /** The next phoneme of this voice's walk through the mutter rows. Every byte of a row decodes to something legal. */
  private walk(v: number): number {
    if (this.vLeft[v] > 0) {
      this.vLeft[v]--;
      if (this.vLeft[v] > 0) return this.vWalk[v];
    }
    const mem = this.mem;
    const rows = this.base + S_ROWS;
    let step = this.vStep[v] + 1;
    let ph = step < S_ROW_STEPS ? dRowStep(mem[rows + this.vRow[v] * S_ROW_STEPS + step]) : -1;
    if (ph < 0) {
      this.vRow[v] = (this.rand() * dRows(this.hdr(PHH.rows))) | 0;
      step = 0;
      ph = dPhoneme(mem[rows + this.vRow[v] * S_ROW_STEPS]);
    }
    this.vStep[v] = step;
    this.vWalk[v] = ph;
    const n = dFrames(mem[this.base + S_FRAMES + ph * S_FRAME_BYTES + PFF.frames]) * decRange(this.hdr(PHH.speak), 0.5, 3);
    this.vLeft[v] = n < 1 ? 1 : n > 200 ? 200 : Math.round(n);
    return ph;
  }

  /** A consonant to come back on, after being cut off (the start of some mutter row). −1: none. */
  private cutOnset(): number {
    const row = (this.rand() * dRows(this.hdr(PHH.rows))) | 0;
    const ph = dRowStep(this.mem[this.base + S_ROWS + row * S_ROW_STEPS]);
    if (ph < 0) return -1;
    return dClass(this.mem[this.base + S_FRAMES + ph * S_FRAME_BYTES + PFF.cls]) === CLS_VOWEL ? -1 : ph;
  }

  // ───────────────────────────── per-voice tick (one frame) ─────────────────────────────

  private voiceTick(v: number, first = false): void {
    if (this.vDelay[v] > 0) {
      // An echo waiting in its spare resonators.
      this.vDelay[v]--;
      this.vGT[v] = 0;
      this.vG2T[v] = 0;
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
    const po = this.vPatch[v];
    const prole = po >= 0 && this.vRole[v] === this.vHome[v] ? PATCH_SLOT_ROLE[po & 7] : mem[hb + S_ROLEMAP + (this.vRole[v] % 10)] % 10;
    const pb = hb + S_PATCHES + (this.kit() * 10 + prole) * S_PATCH_BYTES;

    const inPool = this.vInPool[v] === 1;
    const kind = this.vKind[v];
    const own = inPool ? this.pool.units[v] - this.pool.borrowed[v] : kind === K_UI ? 1 : 0;
    const cells = inPool ? this.pool.units[v] : own;
    const suspended = inPool && this.pool.suspended[v] > 0;
    const out = cells <= 0 || suspended;
    const c = this.crunch;

    // Harshness: narrows the glottal pulse, so the buzz gets brighter.
    let h = (tm.harsh[v] > this.vSusH[v] * 255 ? tm.harsh[v] / 255 : this.vSusH[v]) + (this.vStrength[v] - 0.5) * 0.2;
    h = h < 0 ? 0 : h > 1 ? 1 : h;
    this.vHarsh[v] = h;

    // Level.
    const dm = tm.decayMul[v] > 0.05 ? tm.decayMul[v] : 0.05;
    const tickHz = this.tickHz;
    const held = this.vHeld[v] === 1 || (inPool && this.pool.keeper[v] === 1);
    if (held) this.vEnv[v] *= Math.exp(-6.907755 / (decExp(mem[pb + PPF.strikeDecay], 0.03, 8) * tickHz * dm));
    const env = held ? (this.vEnv[v] > this.vSus[v] ? this.vEnv[v] : this.vSus[v]) : this.vEnv[v];
    const prog = tm.level[v] / 255;
    const scale = env * decRange(mem[pb + PPF.trim], 0, 2) * decRange(this.hdr(PHH.trim), 0, 2) * this.vGainMul[v];

    // Pitch: program, octave, vibrato. The steps are 25 ms long, and meant to be heard.
    const track = decUnit(mem[pb + PPF.track]);
    const fixed = decExp(mem[pb + PPF.fixedHz], 20, 4000);
    let lhz = Math.log(this.vBaseHz[v] > 8 ? this.vBaseHz[v] : 8);
    if (track < 0.999) lhz = Math.log(fixed) + (lhz - Math.log(fixed)) * track;
    let semis = tm.pitch[v] + 12 * dOctave(mem[pb + PPF.octave]);
    if (own < PSALM_DESC.tiers.medium) semis = Math.round(semis);
    else semis += (this.lfoVal * decRange(mem[pb + PPF.vibCents], 0, 60)) / 100;
    const lt = lhz + (semis * Math.LN2) / 12;
    const gl = this.vGlide[v];
    const lc = first || gl <= 0 ? lt : this.vLogHz[v] + (lt - this.vLogHz[v]) * (1 - Math.exp(-1 / (gl * tickHz)));
    this.vLogHz[v] = lc;
    let hz = Math.exp(lc);
    if (!(hz > MIN_HZ)) hz = MIN_HZ;
    else if (hz > MAX_HZ) hz = MAX_HZ;
    this.vHz[v] = hz;

    // Height sings: where this pitch sits on the vowel ladder.
    let pos = Math.log(hz / decExp(this.hdr(PHH.singLo), 40, 800)) / (Math.LN2 * decRange(this.hdr(PHH.singOctaves), 0.5, 8));
    pos = pos < 0 ? 0 : pos > 1 ? 1 : pos;
    this.vPos[v] = pos;

    // Which phoneme: the program's timbre, unless this voice is echoing, coming back from a cut, or muttering.
    const tb = hb + S_TIMBRE + (tm.timbre[v] & 15) * S_TIMBRE_BYTES;
    const src = decEnum(mem[tb], 4);
    let ph = src < 3 ? dPhoneme(mem[pb + PPF.ph0 + src]) : dPhoneme(mem[tb + 1]);
    const toneMix = mem[tb + 2] / 255;
    const programVowel = dClass(mem[hb + S_FRAMES + ph * S_FRAME_BYTES + PFF.cls]) === CLS_VOWEL;
    // Sharing: on losing its resonators a voice stops dead; on getting them back it starts on a new consonant.
    if (out) {
      if (!this.vOut[v]) this.clearChain(v);
      this.vOut[v] = 1;
    } else if (this.vOut[v]) {
      this.vOut[v] = 0;
      if (programVowel && this.pool.stage >= Pressure.Share) this.vCut[v] = this.cutOnset();
    }
    let sung = programVowel;
    if (kind === K_ECHO && this.vEchoVowel[v] >= 0) {
      ph = this.vEchoOnset[v] >= 0 && this.vEchoN[v] === 0 ? this.vEchoOnset[v] : this.vEchoVowel[v];
      this.vEchoN[v]++;
      sung = false;
    } else if (this.vCut[v] >= 0) {
      ph = this.vCut[v];
      this.vCut[v] = -1;
      sung = false;
    } else if (programVowel && kind !== K_UI) {
      const mode = decEnum(mem[pb + PPF.mutter], 3);
      if (mode === 2 || (mode === 1 && this.babble >= BABBLE_ON)) {
        ph = this.hold ? this.vWalk[v] : this.walk(v);
        ph = dPhoneme(ph);
        this.vMuttering[v] = 1;
        sung = false;
      } else if (this.vMuttering[v]) {
        this.vMuttering[v] = 0;
        this.vStep[v] = S_ROW_STEPS;
        this.vLeft[v] = 0;
      }
    }

    // The frame: its formants, moved along the ladder if it's sung, or if a collision has traded its vowel.
    const fr = hb + S_FRAMES + ph * S_FRAME_BYTES;
    const cls = dClass(mem[fr + PFF.cls]);
    const F = this.tF;
    const B = this.tB;
    for (let k = 0; k < FORMANTS; k++) {
      F[k] = dFreq(mem[fr + PFF.f + k]);
      B[k] = dBand(mem[fr + PFF.b + k]);
    }
    let sing = sung ? decUnit(mem[pb + PPF.sing]) : 0;
    const cp = this.vCpl[v];
    if (cp >= 0 && this.vOn[cp] && cls === CLS_VOWEL && kind !== K_ECHO) {
      pos = this.vPos[cp];
      sing = 1;
    }
    let shown = ph;
    if (sing > 0) {
      const row = pos * (LADDER_LEN - 1);
      const i = row >= LADDER_LEN - 1 ? LADDER_LEN - 2 : row | 0;
      const t = row - i;
      const fa = hb + S_FRAMES + dPhoneme(mem[hb + S_LADDER + i]) * S_FRAME_BYTES;
      const fb = hb + S_FRAMES + dPhoneme(mem[hb + S_LADDER + i + 1]) * S_FRAME_BYTES;
      for (let k = 0; k < FORMANTS; k++) {
        F[k] += ((dFreq(mem[fa + PFF.f + k]) * (1 - t) + dFreq(mem[fb + PFF.f + k]) * t) - F[k]) * sing;
        B[k] += ((dBand(mem[fa + PFF.b + k]) * (1 - t) + dBand(mem[fb + PFF.b + k]) * t) - B[k]) * sing;
      }
      if (sing >= 0.5) shown = dPhoneme(mem[hb + S_LADDER + (t < 0.5 ? i : i + 1)]);
    }
    // Crunch: every vowel slides towards one mumble.
    if (cls === CLS_VOWEL && c > 0) {
      const m = c * c * decUnit(this.hdr(PHH.mumble));
      if (m > 0) {
        const fm = hb + S_FRAMES + dPhoneme(this.hdr(PHH.mumbleFrame)) * S_FRAME_BYTES;
        for (let k = 0; k < FORMANTS; k++) F[k] += (dFreq(mem[fm + PFF.f + k]) - F[k]) * m;
      }
    }
    // A new phoneme starts: the noise bursts, a plosive adds its click, and the echo learns the syllable.
    const rateClean = decRange(this.hdr(PHH.rateClean), 2000, 12000);
    const rateCrushed = decRange(this.hdr(PHH.rateCrushed), 2000, 12000);
    const rate = rateClean + (rateCrushed - rateClean) * c * Math.sqrt(c);
    let onset = false;
    if (shown !== this.vPhon[v]) {
      this.vPhon[v] = shown;
      this.vBurst[v] = 1;
      onset = cls === CLS_PLOSIVE;
      if (kind === K_NORMAL) {
        if (this.textAt >= 0) this.writeText(shown);
        const r = this.vRole[v] % 10;
        if (cls === CLS_VOWEL) {
          this.rOnset[r] = this.rPending[r];
          this.rVowel[r] = shown;
          this.rPending[r] = -1;
        } else this.rPending[r] = shown;
      }
    }
    this.vFloor[v] = cls === CLS_VOWEL ? 1 : cls === CLS_HISS ? 0.5 : 0;
    this.vBurstK[v] = Math.exp(-1 / (decExp(mem[fr + PFF.burst], 0.5, 80) * 0.001 * rate));

    // The mouth, and formant slot 0 riding the note (a swept resonator: kicks and basses).
    const mouth = decRange(this.hdr(PHH.mouth), 0.6, 1.6);
    const so = this.sharedOff;
    const shift = mouth * (1 + so * 0.08);
    const reso = decExp(mem[pb + PPF.reso], 0.25, 4);
    for (let k = 0; k < FORMANTS; k++) {
      F[k] *= shift;
      B[k] *= reso;
    }
    const fTrack = decUnit(mem[pb + PPF.fTrack]);
    if (fTrack > 0) F[0] = Math.exp(Math.log(F[0]) + (Math.log(hz) - Math.log(F[0])) * fTrack);

    const n = out ? 0 : own > FORMANTS ? FORMANTS : own;
    const norm = this.setResonators(v, n, rate);
    // A frame step into a much hotter chain (a vowel into a "k"): what's ringing in the old one would come out huge, so
    // it starts from silence. Speech closes its mouth there anyway.
    const hot = this.chainHot;
    if (hot > this.vHot[v] * HOT_JUMP) this.clearChain(v);
    this.vHot[v] = hot;
    this.vRateInc[v] = rate / this.sr > 1 ? 1 : rate / this.sr;

    // The source.
    const gain = decRange(mem[fr + PFF.gain], 0, 2);
    const wide = decRange(mem[pb + PPF.buzzW], 0.02, 0.5);
    let w = wide * (1 - 0.7 * h);
    let buzz = decUnit(mem[fr + PFF.buzz]) * gain * norm * BUZZ_K;
    const fNoise = decUnit(mem[fr + PFF.noise]);
    const pNoise = cls === CLS_VOWEL ? 0 : tm.noise[v] / 255;
    const breath = decUnit(mem[pb + PPF.breath]);
    let nAmt = fNoise > pNoise ? fNoise : pNoise;
    if (breath > nAmt) nAmt = breath;
    let noise = nAmt * gain * norm * NOISE_K * decRange(mem[pb + PPF.noiseTrim], 0, 2);
    // A plosive's click scales with its frame, so a damaged silent frame stays silent. It goes in after the chain,
    // where no pile-up of formants can make it big.
    if (onset) this.vImp[v] = CLICK_K * (gain > 1 ? 1 : gain) * (nAmt > decUnit(mem[fr + PFF.buzz]) ? nAmt : decUnit(mem[fr + PFF.buzz]));
    let tone = kind === K_DAC ? 0 : prog * scale * toneMix;
    if (cells <= 0 && !suspended) tone = 0;
    if (suspended) {
      // Crush cover: a quiet shadow of the voice, and with no resonators it's just buzz.
      tone = scale * 0.16;
      w = 0.125;
      buzz = 1;
      noise = 0;
    }
    this.vW[v] = w < 0.01 ? 0.01 : w;
    this.vBuzz[v] = buzz;
    this.vNoise[v] = noise;
    this.vGT[v] = tone;
    this.vInc[v] = hz / rate;

    // Stereo.
    let p = this.vPan[v] + tm.pan[v] / 128;
    p = p < -1 ? -1 : p > 1 ? 1 : p;
    this.vPL[v] = Math.cos(((p + 1) * Math.PI) / 4);
    this.vPR[v] = Math.sin(((p + 1) * Math.PI) / 4);

    // Bass voices that may not keep < 120 Hz (Auto-Engineer).
    this.vHpK[v] = this.vRole[v] === Role.Bass && this.vSubAllowed[v] === 0 ? 1 - Math.exp((-2 * Math.PI * 120) / rate) : 0;

    // Fusion: a fused Full voice stacks a second singer on the same syllable while resonators are spare.
    if (inPool && kind === K_NORMAL && this.vFused[v] && own >= FORMANTS && held && !suspended && tone > 0) {
      const pool = this.pool;
      const k = this.hdr(PHH.choirCells) & 3;
      if (pool.borrowed[v] === 0 && k > 0 && pool.stage === Pressure.Abundant && pool.countFree() >= pool.cfg.pressureFree + k) pool.borrow(v, k);
      else if (pool.borrowed[v] > 0 && pool.stage !== Pressure.Abundant) pool.returnBorrowed(v);
      const b = pool.borrowed[v] > CHOIR_MAX ? CHOIR_MAX : pool.borrowed[v];
      if (b !== this.vN2[v]) {
        const base = v * RES_PER_VOICE + FORMANTS;
        for (let i = 0; i < CHOIR_MAX; i++) this.y1[base + i] = this.y2[base + i] = 0;
      }
      this.vN2[v] = b;
      if (b > 0) {
        this.vG2T[v] = tone * 0.8;
        this.vInc2[v] = this.vInc[v] * Math.pow(2, decRange(mem[pb + PPF.choirCents], 0, 40) / 1200);
        const p2 = p >= 0 ? p - 0.8 : p + 0.8;
        this.vPL2[v] = Math.cos(((p2 + 1) * Math.PI) / 4);
        this.vPR2[v] = Math.sin(((p2 + 1) * Math.PI) / 4);
      } else this.vG2T[v] = 0;
    } else {
      if (inPool && this.pool.borrowed[v] > 0 && kind === K_NORMAL) this.pool.returnBorrowed(v);
      this.vG2T[v] = 0;
      this.vN2[v] = 0;
    }

    const amp = tone + this.vG2T[v];
    this.vAmp[v] = amp > 1 ? 1 : amp;
    if (inPool) this.pool.loud[v] = this.vAmp[v];
  }

  /**
   * This frame's coefficients for the voice's first `n` resonators, from tF and tB. Each is stable whatever the bytes
   * say: frequency and bandwidth are held against the rate, and the pole radius is always below 1. Returns the gain
   * that brings the chain's highest formant peak down to about 1, so vowels stay level whatever their shape.
   */
  private setResonators(v: number, n: number, rate: number): number {
    const prev = this.vN[v];
    const sb = v * RES_PER_VOICE;
    for (let k = prev; k < n; k++) {
      this.y1[sb + k] = 0;
      this.y2[sb + k] = 0;
    }
    this.vN[v] = n;
    this.chainHot = 1;
    if (n === 0) return 1;
    const cb = v * FORMANTS;
    const hiF = rate * 0.46;
    const hiB = rate * 0.4;
    const F = this.tF;
    const B = this.tB;
    for (let k = 0; k < n; k++) {
      // A formant above what this rate can hold is simply gone: at a low rate the top of the voice falls away. (Clamped
      // instead, they'd pile up on one frequency and take the whole voice's level with them.)
      if (F[k] > hiF) {
        F[k] = -1;
        this.cA1[cb + k] = 0;
        this.cA2[cb + k] = 0;
        this.cB0[cb + k] = 1;
        continue;
      }
      const f = F[k] < 30 ? 30 : F[k];
      const bw = B[k] < 15 ? 15 : B[k] > hiB ? hiB : B[k];
      F[k] = f;
      const r = Math.exp((-Math.PI * bw) / rate);
      const a1 = 2 * r * Math.cos((2 * Math.PI * f) / rate);
      const a2 = -r * r;
      this.cA1[cb + k] = a1;
      this.cA2[cb + k] = a2;
      this.cB0[cb + k] = 1 - a1 - a2;
    }
    // The chain's gain at each of its own formants: the highest of them sets the normalisation.
    let peak = 1;
    for (let i = 0; i < n; i++) {
      if (F[i] < 0) continue;
      const th = (2 * Math.PI * F[i]) / rate;
      const c1 = Math.cos(th);
      const s1 = Math.sin(th);
      const c2 = c1 * c1 - s1 * s1;
      const s2 = 2 * s1 * c1;
      let g = 1;
      for (let k = 0; k < n; k++) {
        const a1 = this.cA1[cb + k];
        const a2 = this.cA2[cb + k];
        const re = 1 - a1 * c1 - a2 * c2;
        const im = a1 * s1 + a2 * s2;
        g *= this.cB0[cb + k] / Math.sqrt(re * re + im * im + 1e-12);
      }
      if (g > peak) peak = g;
    }
    let hot = 1 / peak;
    for (let k = 0; k < n; k++) hot *= this.cB0[cb + k];
    this.chainHot = hot;
    return 1 / peak;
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
    this.tm.mutiny = this.mem[HDR.corruptionStage] >= 4;
    const m = this.mem;
    let acc = 0;
    for (let i = 1; i < SCRATCH_SHARED_DELTA_BYTES; i++) acc += ((m[SCRATCH_SHARED_DELTA + i] ^ 128) - 128) / 128;
    const off = ((m[SCRATCH_SHARED_DELTA] ^ 128) - 128) / 128 + (0.25 * acc) / (SCRATCH_SHARED_DELTA_BYTES - 1);
    this.sharedOff = off > 1 ? 1 : off < -1 ? -1 : off;
    this.pool.tick();
    this.lfoPh += decExp(this.hdr(PHH.lfoRate), 0.5, 12) / this.tickHz;
    if (this.lfoPh >= 1) this.lfoPh -= Math.floor(this.lfoPh);
    this.lfoVal = Math.sin(2 * Math.PI * this.lfoPh);
    if (this.babble > 0) {
      this.babble *= Math.exp(-1 / (decRange(this.hdr(PHH.babbleHold), 0.3, 8) * this.tickHz));
      if (this.babble < 0.001) this.babble = 0;
    }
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
    let g = this.vG[v];
    const gT = this.vGT[v];
    let g2 = this.vG2[v];
    const g2T = this.vG2T[v];
    if (g < 1e-5 && gT === 0 && g2 < 1e-5 && g2T === 0) {
      this.vG[v] = 0;
      this.vG2[v] = 0;
      this.vHold[v] = 0;
      this.vHold2[v] = 0;
      return;
    }
    const role = this.vRole[v] % 10;
    const L = out[role * 2];
    const R = out[role * 2 + 1];
    // Gains move at the internal rate, so they step with everything else.
    const rateInc = this.vRateInc[v];
    const kG = 1 - Math.pow(1 - this.kG, 1 / rateInc);
    const n = this.vN[v];
    const n2 = this.vN2[v] < n ? this.vN2[v] : n;
    const cb = v * FORMANTS;
    const sb = v * RES_PER_VOICE;
    const A1 = this.cA1;
    const A2 = this.cA2;
    const B0 = this.cB0;
    const Y1 = this.y1;
    const Y2 = this.y2;
    let acc = this.vAcc[v];
    let hold = this.vHold[v];
    let hold2 = this.vHold2[v];
    let ph = this.vPh[v];
    const inc = this.vInc[v];
    let ph2 = this.vPh2[v];
    const inc2 = this.vInc2[v];
    const w = this.vW[v];
    const hi = 1 - w;
    const lo = -w;
    const buzz = this.vBuzz[v];
    const noise = this.vNoise[v];
    const floor = this.vFloor[v];
    let burst = this.vBurst[v];
    const burstK = this.vBurstK[v];
    let imp = this.vImp[v];
    let lfsr = this.vLfsr[v] || 1;
    let hs = this.vSubHp[v];
    const hk = this.vHpK[v];
    const pl = this.vPL[v];
    const pr = this.vPR[v];
    const pl2 = this.vPL2[v];
    const pr2 = this.vPR2[v];
    const two = n2 > 0 || g2 > 1e-5 || g2T > 0;
    for (let i = a; i < b; i++) {
      acc += rateInc;
      if (acc >= 1) {
        acc -= 1;
        // One internal sample: the source…
        ph += inc;
        if (ph >= 1) ph -= Math.floor(ph);
        const bit = ((lfsr >> 14) ^ (lfsr >> 13)) & 1;
        lfsr = ((lfsr << 1) | bit) & 0x7fff;
        if (lfsr === 0) lfsr = 1;
        burst *= burstK;
        let x = buzz * (ph < w ? hi : lo) + (lfsr & 1 ? noise : -noise) * (floor + (1 - floor) * burst) + 1e-18;
        // …through the resonators, in series…
        for (let k = 0; k < n; k++) {
          const y = B0[cb + k] * x + A1[cb + k] * Y1[sb + k] + A2[cb + k] * Y2[sb + k];
          Y2[sb + k] = Y1[sb + k];
          Y1[sb + k] = y;
          x = y;
        }
        if (!(x > -GUARD && x < GUARD)) {
          this.clearChain(v);
          x = 0;
        }
        if (hk > 0) {
          hs += (x - hs) * hk;
          x -= hs;
        }
        // A soft ceiling: a frame step can still throw the chain, and it stays under 2 whatever the bytes say.
        if (x > 1) x = 2 - 1 / x;
        else if (x < -1) x = -2 - 1 / x;
        g += (gT - g) * kG;
        hold = x * g + imp * gT;
        imp = 0;
        // …and the second singer, on the same syllable with the same coefficients.
        if (two) {
          ph2 += inc2;
          if (ph2 >= 1) ph2 -= Math.floor(ph2);
          let z = buzz * (ph2 < w ? hi : lo) + 1e-18;
          const s2 = sb + FORMANTS;
          for (let k = 0; k < n2; k++) {
            const y = B0[cb + k] * z + A1[cb + k] * Y1[s2 + k] + A2[cb + k] * Y2[s2 + k];
            Y2[s2 + k] = Y1[s2 + k];
            Y1[s2 + k] = y;
            z = y;
          }
          if (!(z > -GUARD && z < GUARD)) z = 0;
          if (z > 1) z = 2 - 1 / z;
          else if (z < -1) z = -2 - 1 / z;
          g2 += (g2T - g2) * kG;
          hold2 = z * g2;
        }
      }
      // Sample and hold, up to the output rate.
      L[i] += hold * pl + hold2 * pl2;
      R[i] += hold * pr + hold2 * pr2;
    }
    this.vAcc[v] = acc;
    this.vHold[v] = hold;
    this.vHold2[v] = two ? hold2 : 0;
    this.vPh[v] = ph;
    this.vPh2[v] = ph2;
    this.vBurst[v] = burst;
    this.vImp[v] = imp;
    this.vLfsr[v] = lfsr;
    this.vSubHp[v] = hs;
    this.vG[v] = g;
    this.vG2[v] = g2;
  }

  private renderDac(out: RoleBuffers, a: number, b: number): void {
    const dv = this.dacVoice;
    const role = this.dacOwn ? Role.Pad : this.vRole[dv] % 10;
    const L = out[role * 2];
    const R = out[role * 2 + 1];
    const mem = this.mem;
    const lvl = !this.dacOwn && this.vInPool[dv] && this.pool.units[dv] === 0 ? 0 : this.dacLevel;
    const pl = this.vPL[dv];
    const pr = this.vPR[dv];
    for (let i = a; i < b; i++) {
      if (this.dacPos >= this.dacLen) {
        this.dacVoice = -1;
        this.dacOwner = -1;
        if (this.dacOwn) this.finalize(dv);
        return;
      }
      const addr = this.dacAddr + (this.dacPos | 0);
      const s = ((mem[DAC_BASE + ((addr - DAC_BASE) % (DAC_PAGES * DAC_PAGE))] - 128) / 128) * lvl;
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

  /** Output stage: the bit depth (falling with Crunch) and the output coupling capacitor. */
  outputStage(l: Float32Array, r: Float32Array, start: number, end: number, crunch: number): void {
    const c = crunch < 0 ? 0 : crunch > 1 ? 1 : crunch;
    const bc = decRange(this.hdr(PHH.bitsClean), 3, 16);
    const bx = decRange(this.hdr(PHH.bitsCrushed), 3, 16);
    const bits = bc + (bx - bc) * c;
    const step = Math.pow(2, 1 - bits);
    const inv = 1 / step;
    const k = Math.exp((-2 * Math.PI * decExp(this.hdr(PHH.dcHz), 5, 200)) / this.sr);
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
      // A live voice re-claimed at a higher tier (a fusion, or a Mass grown past Full): it may stack a second singer.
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
    void attackSoft; // A frame is a frame: Psalm has no soft attack.
    const rl = (role >>> 0) % 10;
    const hz = pitchHz > 10 && pitchHz < 12000 ? pitchHz : pitchHz >= 12000 ? 12000 : pitchHz > 0 ? 10 : 220;
    const blip = isUiBlipId(id);
    const cap = blip ? UI_MAX_STRENGTH * decUnit(this.hdr(PHH.blipLevel)) : 1;
    const st = strength > 0 ? (strength < cap ? strength : cap) : 0;
    const pn = pan > -1 ? (pan < 1 ? pan : 1) : -1;
    const dm = decayMul > 0.1 ? (decayMul < 8 ? decayMul : 8) : decayMul > 0 ? 0.1 : 1;
    let v = this.find(id);
    if (echo && !blip) {
      // It repeats the last syllable, in spare resonators. None spare: no echo.
      if (this.pool.countFree() >= 1 && this.freeSlots() > ECHO_SLOT_RESERVE) {
        const e = this.alloc();
        if (e >= 0) {
          const visitor = v >= 0 && this.vInPool[v] === 1 && this.pool.visitor[v] === 1;
          this.initVoice(e, -(1e6 + (this.echoCounter++ % 1e6)), rl, K_ECHO);
          this.vInPool[e] = 1;
          this.pool.claim(e, Tier.Medium, -1, false, visitor);
          this.vEchoOnset[e] = this.rOnset[rl];
          this.vEchoVowel[e] = this.rVowel[rl];
          this.vDelay[e] = this.hdr(PHH.echoDelay) & 31;
          this.startProgram(e, rl, hz, st, pn, dm, decUnit(this.hdr(PHH.echoLevel)));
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
    // The anchor's X: a second role struck with a running recipe takes a one-resonator sub-voice. With no resonator spare
    // that sub-voice is silent, so the Keeper's kick doesn't take one: it cuts off the anchor's own syllable and sounds.
    // (The test counts frames, so at a slow tick rate "just struck" can reach back over a whole off-beat.)
    if (this.vStarted[v] && this.vSince[v] <= 2 && rl !== this.vRole[v] && this.tm.state[v] === TState.Running) {
      const spare = this.pool.countFree() >= 1;
      const keeperKick = rl === Role.Kick && this.vInPool[v] === 1 && this.pool.keeper[v] === 1;
      const s = spare || !keeperKick ? this.alloc() : -1;
      if (s >= 0) {
        this.initVoice(s, -(2e6 + v), rl, K_SUB);
        if (spare) {
          this.vInPool[s] = 1;
          this.pool.claim(s, Tier.Thin, 1, false, false);
        }
        this.startProgram(s, rl, hz, st, pn, dm, 1);
        return;
      }
      if (!keeperKick) return;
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
    // Every contact adds to the room's babble, on a root curve: most contacts are tiny, and what counts is how many.
    this.babble += Math.sqrt(d) * decUnit(this.hdr(PHH.babble));
    if (this.babble > BABBLE_MAX) this.babble = BABBLE_MAX;
    // Only a real hit trades vowels.
    if (d < decUnit(this.hdr(PHH.swapDepth))) return;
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
      this.stressFill();
    } else {
      for (let v = 0; v < MAXV; v++) if (this.vOn[v] && this.vKind[v] === K_STRESS) this.finalize(v);
    }
  }

  /** Stress mode: held Full leads and pads on every resonator (four Full voices and one Medium). */
  private stressFill(): void {
    const notes = STRESS_NOTES;
    const lvl = decUnit(this.hdr(PHH.stressLevel));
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

  /** Cross-Bus: phonemes go to the text ring at [start, end). start < 0 closes it. Psalm writes only that ring. */
  setCrossBus(start: number, end: number, _amount: number): void {
    const a = Math.floor(start);
    const b = Math.min(Math.floor(end), 0x10000);
    this.textAt = a >= 0 && b - a >= 2 ? a : -1;
    this.textLen = this.textAt >= 0 ? b - a : 0;
  }

  private writeText(phoneme: number): void {
    const mem = this.mem;
    const at = this.textAt;
    // Byte 0 can hold anything by now: Corruption reaches scratch.
    const p = mem[at];
    const w = p >= 1 && p < this.textLen ? p : 1;
    mem[at + w] = phoneme + 1;
    const n = w + 1;
    mem[at] = n < this.textLen ? n : 1;
  }

  reset(): void {
    for (let v = 0; v < MAXV; v++) {
      this.vOn[v] = 0;
      this.vInPool[v] = 0;
      this.tm.stop(v);
      this.clearChain(v);
    }
    this.pool.reset();
    this.stress = false;
    this.babble = 0;
    this.rOnset.fill(-1);
    this.rVowel.fill(-1);
    this.rPending.fill(-1);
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

  /** DAC pages played back raw: through a live voice (rim memory), or a 3-resonator voice of its own. */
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
    report[RH.noiseOwner] = -1;
    report[RH.dacOwner] = this.dacOwner;
    let echoes = 0;
    for (let v = 0; v < MAXV; v++) if (this.vOn[v] && this.vKind[v] === K_ECHO) echoes++;
    report[RH.echoCount] = echoes;
    for (let u = 0; u < 23 && this.unitOffset + u < 23; u++) {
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

  /** Resonators held by voices. */
  unitsInUse(): number {
    return this.pool.n - this.pool.countFree();
  }

  has(id: number): boolean {
    return this.find(id) >= 0;
  }

  /** How much the room is muttering (diagnostic/tests). */
  get babbleLevel(): number {
    return this.babble;
  }
}

export const createPsalm = (): SoundChip => new Psalm();
