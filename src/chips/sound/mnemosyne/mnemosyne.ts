/**
 * Mnemosyne: the wavetable and sample chip (design/15, 16). Its 23 are memory pages (DAC memory, 256 bytes each) and
 * it has four read heads, so there are two limits: only so much memory, and four sounds at a time.
 *
 * Pages. 8 are permanent: the shared kit, the chip's own drums pre-rendered at init (no sample library, ever), which
 * any voice may read. The other 15 are the pool. A voice's tier is how many pages of its own it holds:
 *   4 (Full)    four frames of its wave, swept by harshness and by its recipe (page sweep)
 *   2 (Medium)  two frames
 *   1 (Thin)    one fixed single-cycle page
 *   2 (Keeper)  a private copy of the top of its kick, or two frames
 * Kit voices need no page: they ride the kit and compete only for a head. Unit u is DAC page u in socket A and page
 * 22 − u in socket B, so the two sockets' shares of the 23 are always different pages, from either end of DAC memory.
 *
 * Heads. Each voice holds a read position; a head is the right to be heard. They go to the Keeper, then whatever was
 * just struck, then the loudest. A voice that wants a head and has none counts as Waiting in Pressure. From Share up,
 * heads hop one voice along per tick. Reads are nearest-neighbour by default, 8-bit, falling to 4 bits under Crunch.
 *
 * The universal laws (15 §How each law translates):
 *   collision  two waves spliced: part of each cycle reads the partner's page
 *   fusion     a voice re-claimed at a higher tier reads its pages joined, as one long sample
 *   thinning   pages go to someone else, who writes them while this voice still reads: wave tearing
 *   sharing    heads hop between sounds
 *   echo       the page again, quieter, on a spare head (no spare head: no echo)
 * Crunch high: sample rate and bit depth fall.
 * Captures (Void rim memory) take the oldest page not sounding. The Governor names pages by its own numbers; this
 * chip keeps a little map from those to the pages it chose, so a capture never touches the kit.
 *
 * Corruption: DAC bytes change (damage to sample bytes) and heads jump (read from the header's stage byte). DAC memory
 * isn't healed by Working Memory, so the chip heals its own: a cursor walks the pages, restoring kit bytes and
 * rewriting wave bytes from their recipes. Captures aren't restored: they get overwritten.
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
import { UnitPool, FREE, PERMANENT } from '../../../audio/pool';
import { M_HEADER, M_ROLEMAP, M_INTERVALS, M_ARPS, M_TIMBRE, M_PATCHES, M_PATCH_BYTES, M_WAVES, M_WAVE_BYTES, MHH, MPF, MWF, KIT_PAGES, KIT_WAVE_PAGE, dInterval, dOctave, dSweep, decEnum, decExp, decRange, decUnit } from './layout';
import { KIT_NAMES, kitImages } from './kit';
import { MNEMOSYNE_PATCH_TABLE } from './panel';

/** Voice slots (more than heads and pages, so Waiting can exceed the pool). Captured pages belong to pool slot MAXV. */
export const MAXV = 64;
const CAP_SLOT = MAXV;
/** Chip-internal id reported for pages holding captures. */
export const CAPTURE_ID = -8_100_000;
export const HEADS = 4;
const PERM_PAGES = 8;
/** Stress mode: A dorian. */
const STRESS_NOTES = [110, 164.81, 220, 261.63, 329.63, 392, 440, 493.88];
const MAP_PAGES = 8;
/** Bytes per tick the healing cursor restores. A full pass over 23 pages takes about 7 s at 50 Hz. */
const SCRUB_BYTES = 16;

const K_NORMAL = 0;
const K_ECHO = 1;
const K_SUB = 2;
const K_STRESS = 3;
const K_DAC = 4;
const K_UI = 5;
/** Inspector patch slots → Mnemosyne patch of that role. */
const PATCH_SLOT_ROLE = [Role.Lead, Role.Bell, Role.Bass, Role.Pad, Role.Pluck, Role.Clang, Role.Hat, Role.Tom] as const;
const ECHO_SLOT_RESERVE = 8;
const UI_MAX_STRENGTH = 0.1;
const CAPTURE_HZ = 4000;
const MAX_HZ = 10000;
const MAX_INC = 64;
/** A page's contents. */
const PG_NONE = 0;
const PG_WAVE = 1;
const PG_COPY = 2;
const PG_CAPTURE = 3;

const SIN = new Float32Array(256);
for (let i = 0; i < 256; i++) SIN[i] = Math.sin((2 * Math.PI * i) / 256);

export const MNEMOSYNE_DESC: SoundChipDescriptor = {
  id: SoundChipId.Mnemosyne,
  key: 'mnemosyne',
  name: 'Mnemosyne',
  revision: 1,
  unitName: 'memory page',
  tickRate: 50,
  tiers: { thin: 1, medium: 2, full: 4, keeper: 2 },
  keeperUnits: 2,
  pressureFree: 4,
  permanentUnits: PERM_PAGES,
  singleWire: false,
  aux: ['dac'],
  ownsDacPages: true,
  kits: KIT_NAMES,
  patchNames: ['WAVE', 'GLASS', 'SUB', 'HOLLOW', 'PLUCK', 'CLANG', 'TICK', 'THUD'],
  parameters: [
    { id: 'kit', label: 'Kit', addr: PATCH_A + M_HEADER + MHH.kit, min: 0, max: 2, decode: 'enum', options: [...KIT_NAMES] },
    { id: 'tick', label: 'Tick', addr: PATCH_A + M_HEADER + MHH.tickMode, min: 0, max: 1, decode: 'enum', options: ['50 Hz', '60 Hz'], bytes: [0, 128] },
    { id: 'interp', label: 'Smoothing', addr: PATCH_A + M_HEADER + MHH.interp, min: 0, max: 1, decode: 'enum', options: ['Off', 'On'], bytes: [0, 128] },
    { id: 'bits', label: 'Bits', addr: PATCH_A + M_HEADER + MHH.bitsClean, min: 4, max: 8, decode: 'range' },
    { id: 'rate', label: 'Head rate', addr: PATCH_A + M_HEADER + MHH.rateClean, min: 2000, max: 48000, decode: 'exp' },
    { id: 'tear', label: 'Write speed', addr: PATCH_A + M_HEADER + MHH.writeRate, min: 4, max: 256, decode: 'exp' },
    { id: 'echo', label: 'Echo level', addr: PATCH_A + M_HEADER + MHH.echoLevel, min: 0, max: 1, decode: 'range' },
  ],
  patchTable: MNEMOSYNE_PATCH_TABLE,
  tickBrightness: 170,
  crunchMap: { low: 'Fresh memory: 8 bits at full rate', high: 'Failing memory: sample rate and bit depth fall' },
  laws: {
    coupling: 'Two waves get spliced together',
    thinning: '4 → 2 → 1 pages: fewer frames of the wave, and pages overwritten while they play',
    sharing: 'Read heads hop between sounds',
    echo: 'Plays the page again, quieter, on a spare head (no spare head, no echo)',
  },
};

export class Mnemosyne implements SoundChip {
  readonly desc = MNEMOSYNE_DESC;

  private sr = 48000;
  private mem!: Uint8Array;
  private base = PATCH_A;
  private half: 0 | 1 = 0;
  tm!: TickMachine;
  pool!: UnitPool;

  private tickHz = 50;
  private spt = 960;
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
  private tickNo = 0;
  private hopAt = 0;
  private bitMask = 255;
  private holdInc = 1;
  private interp = false;

  // The kit: 3 × 8 pages, rendered once. kitMap: logical kit page → DAC page, folded on a share below 8.
  private kitImg: Uint8Array[] = [];
  private readonly kitMap = new Uint8Array(KIT_PAGES);
  private kitNow = -1;
  private kitDirty = true;
  private sharePages = -1;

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
  private vTier = new Uint8Array(MAXV);
  private vSubAllowed = new Uint8Array(MAXV);
  private vSince = new Uint16Array(MAXV);
  private vOneShot = new Int16Array(MAXV);
  private vPatch = new Int8Array(MAXV).fill(-1);
  private vFused = new Uint8Array(MAXV);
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
  private vCpl = new Int16Array(MAXV).fill(-1);
  private vCplTicks = new Int16Array(MAXV);
  private vCplDepth = new Float32Array(MAXV);
  private vAmp = new Float32Array(MAXV);
  private vHarsh = new Float32Array(MAXV);
  private vHz = new Float32Array(MAXV);
  private vTimbre = new Uint8Array(MAXV);
  private vTearPage = new Int8Array(MAXV).fill(-1);
  private vTearTicks = new Uint8Array(MAXV);
  private vEchoPage = new Int8Array(MAXV).fill(-1);
  private vLevel = new Float32Array(MAXV);
  /** Which head holds this voice (−1: none, so it's silent, though its read position still moves on). */
  private vHead = new Int8Array(MAXV).fill(-1);
  private vDac = new Uint8Array(MAXV);
  // reading
  private vMap = new Uint8Array(MAXV * MAP_PAGES);
  private vMapN = new Uint8Array(MAXV);
  private vPos = new Float64Array(MAXV);
  private vInc = new Float64Array(MAXV);
  private vEnd = new Float64Array(MAXV);
  private vLoopAt = new Float64Array(MAXV);
  private vLoopLen = new Float64Array(MAXV);
  private vDone = new Uint8Array(MAXV);
  private vSplice = new Int8Array(MAXV).fill(-1);
  private vSpliceAt = new Uint16Array(MAXV);
  private vAcc = new Float64Array(MAXV);
  private vY = new Float32Array(MAXV);
  private vG = new Float32Array(MAXV);
  private vGT = new Float32Array(MAXV);
  private vPL = new Float32Array(MAXV).fill(Math.SQRT1_2);
  private vPR = new Float32Array(MAXV).fill(Math.SQRT1_2);
  private vSubHp = new Float32Array(MAXV);
  private readonly heads = new Int16Array(HEADS).fill(-1);
  private readonly vScore = new Float64Array(MAXV);

  // pages (indexed by unit)
  private pgOwner = new Int16Array(DAC_PAGES).fill(FREE);
  private pgKind = new Uint8Array(DAC_PAGES);
  private pgWaveA = new Uint8Array(DAC_PAGES);
  private pgWaveB = new Uint8Array(DAC_PAGES);
  private pgMix = new Float32Array(DAC_PAGES);
  private pgCopyAt = new Int32Array(DAC_PAGES);
  private pgWrite = new Int16Array(DAC_PAGES).fill(DAC_PAGE);
  private pgStamp = new Float64Array(DAC_PAGES);
  /** Tick a head last read this DAC page. */
  private pgRead = new Int32Array(DAC_PAGES).fill(-10);
  /** The Governor's page number → the DAC page its capture went to (−1: gone). */
  private capMap = new Int8Array(DAC_PAGES).fill(-1);
  private scrubUnit = 0;
  private scrubPos = 0;

  // capture
  private capRole = -1;
  private readonly capPages = new Int8Array(DAC_PAGES);
  private capN = 0;
  private capPos = 0;
  private capAcc = 0;
  private capCount = 0;
  private capDiv = 12;
  private capLast = 0;
  private dacOwner = -1;

  // Cross-Bus: a Working Memory range the heads may also read.
  private cbStart = -1;
  private cbLen = 0;
  private cbAmount = 0;
  private vCb = new Int32Array(MAXV).fill(-1);

  // output stage
  private osXL = 0;
  private osXR = 0;
  private osYL = 0;
  private osYR = 0;

  setTables(mem: Uint8Array): void {
    this.mem = mem;
    this.tm.mem = mem;
  }

  init(ctx: ChipContext): void {
    this.sr = ctx.sampleRate;
    this.mem = ctx.mem;
    this.base = ctx.patchBase;
    this.half = ctx.half;
    this.tm = new TickMachine(MAXV, ctx.mem, ctx.poked, ctx.seed ^ 0x3e30);
    const pf = Math.max(1, Math.round((MNEMOSYNE_DESC.pressureFree * ctx.units) / 23));
    this.pool = new UnitPool({
      units: ctx.units,
      tiers: MNEMOSYNE_DESC.tiers,
      keeperUnits: Math.min(MNEMOSYNE_DESC.keeperUnits, ctx.units),
      pressureFree: pf,
      permanentUnits: PERM_PAGES,
      maxVoices: MAXV + 1,
      tickHz: 50,
    });
    this.pool.claim(CAP_SLOT, Tier.None, 0, false, false);
    this.pool.pinned[CAP_SLOT] = 1;
    this.kG = 1 - Math.exp(-1 / (0.00025 * this.sr));
    this.capDiv = Math.max(1, Math.round(this.sr / CAPTURE_HZ));
    this.rng = (0x9e3779b9 ^ (ctx.seed * 2654435761)) | 1;
    // The pre-render: once per thread, here at init, never on the audio path.
    this.kitImg = kitImages();
    this.updateTickRate();
    this.gTicks = 0;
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
    const base = this.hdr(MHH.tickMode) < 128 ? 50 : 60;
    this.tickHz = base * decodeTickDivider(this.mem[HDR.tickDivider]);
    this.spt = this.sr / this.tickHz;
  }

  /** Unit u is DAC page u in socket A, and page 22 − u in socket B: the shares grow from either end of DAC memory. */
  private pageOf(u: number): number {
    return this.half === 0 ? u : DAC_PAGES - 1 - u;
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
      if (!this.vOn[v] || (this.vKind[v] !== K_ECHO && this.vKind[v] !== K_SUB && this.vKind[v] !== K_DAC)) continue;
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

  private patchFor(role: number): number {
    const prole = this.mem[this.base + M_ROLEMAP + (role % 10)] % 10;
    return this.base + M_PATCHES + (this.kit() * 10 + prole) * M_PATCH_BYTES;
  }

  /** Does the share hold pages beyond the kit? If it doesn't, wave roles read the kit's own wave page. */
  private hasOwnPages(): boolean {
    return this.pool.n > PERM_PAGES;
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
    this.vTier[v] = Tier.Thin;
    this.vSubAllowed[v] = 1;
    this.vSince[v] = 0;
    this.vOneShot[v] = -1;
    this.vPatch[v] = -1;
    this.vFused[v] = 0;
    this.vStamp[v] = ++this.stamp;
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
    this.vCpl[v] = -1;
    this.vCplTicks[v] = 0;
    this.vAmp[v] = 0;
    this.vHarsh[v] = 0;
    this.vHz[v] = 220;
    this.vTimbre[v] = 0;
    this.vTearPage[v] = -1;
    this.vTearTicks[v] = 0;
    this.vEchoPage[v] = -1;
    this.vLevel[v] = 0;
    this.vHead[v] = -1;
    this.vDac[v] = 0;
    this.vMapN[v] = 0;
    this.vPos[v] = 0;
    this.vInc[v] = 0;
    this.vEnd[v] = DAC_PAGE;
    this.vLoopAt[v] = 0;
    this.vLoopLen[v] = DAC_PAGE;
    this.vDone[v] = 0;
    this.vSplice[v] = -1;
    this.vAcc[v] = 1;
    this.vY[v] = 0;
    this.vG[v] = 0;
    this.vGT[v] = 0;
    this.vPL[v] = Math.SQRT1_2;
    this.vPR[v] = Math.SQRT1_2;
    this.vSubHp[v] = 0;
    this.vCb[v] = -1;
    this.tm.stop(v);
  }

  private dropHead(v: number): void {
    const h = this.vHead[v];
    if (h >= 0) {
      this.heads[h] = -1;
      this.vHead[v] = -1;
    }
  }

  private finalize(v: number): void {
    if (this.vInPool[v]) this.pool.release(v);
    this.vInPool[v] = 0;
    this.vOn[v] = 0;
    this.vAmp[v] = 0;
    this.vLevel[v] = 0;
    this.vGT[v] = 0;
    this.dropHead(v);
    this.tm.stop(v);
    for (let u = 0; u < MAXV; u++) if (this.vCpl[u] === v) this.vCpl[u] = -1;
  }

  private beginRelease(v: number): void {
    if (this.vReleasing[v]) return;
    this.vReleasing[v] = 1;
    this.tm.release(v);
  }

  // ───────────── the kit in DAC memory ─────────────

  /** Write the current kit into its pages (a whole-kit change, or being seated). A 2 KB copy, no allocation. */
  private writeKit(): void {
    const n = Math.min(this.pool.n, PERM_PAGES);
    const k = this.kit();
    const img = this.kitImg[k];
    this.kitNow = k;
    this.sharePages = this.pool.n;
    for (let i = 0; i < KIT_PAGES; i++) this.kitMap[i] = n > 0 ? this.pageOf(Math.floor((i * n) / KIT_PAGES)) : this.pageOf(0);
    // A Keeper's private copies follow the kit.
    for (let u = PERM_PAGES; u < this.pool.n; u++) if (this.pgKind[u] === PG_COPY) this.pgKind[u] = PG_NONE;
    if (n === 0) return;
    // On a share below eight, the first logical page landing on each DAC page keeps it.
    for (let i = KIT_PAGES - 1; i >= 0; i--) {
      const at = DAC_BASE + this.kitMap[i] * DAC_PAGE;
      const from = i * DAC_PAGE;
      for (let b = 0; b < DAC_PAGE; b++) this.mem[at + b] = img[from + b];
    }
  }

  // ───────────── wave pages ─────────────

  /** One byte of a wave page, written from recipes `wa`, `wb` mixed by `m`. Every byte value of a recipe is safe. */
  private waveByte(wa: number, wb: number, m: number, i: number): number {
    const mem = this.mem;
    const W = this.base + M_WAVES;
    const A = W + (wa & 15) * M_WAVE_BYTES;
    const B = W + (wb & 15) * M_WAVE_BYTES;
    const n = 1 - m;
    let s = 0;
    let norm = 0;
    for (let k = 0; k < 8; k++) {
      const a = mem[A + k] * n + mem[B + k] * m;
      if (a > 0) {
        norm += a;
        s += a * SIN[(i * (k + 1)) & 255];
      }
    }
    s = norm > 0 ? s / (norm * 0.62) : 0;
    const pw = (mem[A + MWF.pulse] * n + mem[B + MWF.pulse] * m) / 255;
    if (pw > 0) s += pw * (i < 64 ? 1 : -0.33);
    const f = (mem[A + MWF.fold] * n + mem[B + MWF.fold] * m) / 255;
    if (f > 0) {
      // A triangle fold back into range.
      s *= 1 + 3 * f;
      let t = (s + 1) * 0.25;
      t -= Math.floor(t);
      s = t < 0.5 ? 4 * t - 1 : 3 - 4 * t;
    }
    s = s > 1 ? 1 : s < -1 ? -1 : s;
    return (Math.round(s * 127) + 128) & 255;
  }

  /** Bring a unit's page up to `count` more bytes of what it should hold. */
  private writePage(u: number, count: number): void {
    const end = Math.min(DAC_PAGE, this.pgWrite[u] + count);
    const at = DAC_BASE + this.pageOf(u) * DAC_PAGE;
    const kind = this.pgKind[u];
    if (kind === PG_WAVE) {
      const a = this.pgWaveA[u];
      const b = this.pgWaveB[u];
      const m = this.pgMix[u];
      for (let i = this.pgWrite[u]; i < end; i++) this.mem[at + i] = this.waveByte(a, b, m, i);
    } else if (kind === PG_COPY) {
      const img = this.kitImg[this.kitNow < 0 ? 0 : this.kitNow];
      const from = this.pgCopyAt[u];
      for (let i = this.pgWrite[u]; i < end; i++) this.mem[at + i] = img[from + i];
    }
    this.pgWrite[u] = end;
    this.pgStamp[u] = this.clock;
  }

  /** This unit should hold a wave. If nothing is reading it, it's written now; if something is, it tears. */
  private wantWave(u: number, a: number, b: number, m: number): void {
    if (this.pgKind[u] === PG_WAVE && this.pgWaveA[u] === a && this.pgWaveB[u] === b && Math.abs(this.pgMix[u] - m) < 1e-3) return;
    this.pgKind[u] = PG_WAVE;
    this.pgWaveA[u] = a;
    this.pgWaveB[u] = b;
    this.pgMix[u] = m;
    this.startWrite(u);
  }

  private startWrite(u: number): void {
    this.forgetCaptureAt(this.pageOf(u));
    this.pgWrite[u] = 0;
    if (this.pgRead[this.pageOf(u)] < this.tickNo - 1) this.writePage(u, DAC_PAGE);
  }

  private forgetCaptureAt(page: number): void {
    for (let i = 0; i < DAC_PAGES; i++) if (this.capMap[i] === page) this.capMap[i] = -1;
  }

  /** Per chip tick: writes in progress move on, and pages that changed hands tear whoever was reading them. */
  private pageUpkeep(): void {
    const pool = this.pool;
    const hdrRate = Math.round(decExp(this.hdr(MHH.writeRate), 4, 256));
    const tear = this.hdr(MHH.tearTicks) & 63;
    for (let u = 0; u < pool.n; u++) {
      const o = pool.owner[u];
      const was = this.pgOwner[u];
      if (o !== was) {
        this.pgOwner[u] = o;
        if (was >= 0 && was < MAXV && this.vOn[was] && o !== PERMANENT && tear > 0) {
          const pg = this.pageOf(u);
          if (this.pgRead[pg] >= this.tickNo - 1 && this.vHead[was] >= 0 && this.vMap[was * MAP_PAGES] === pg) {
            // The thinned voice keeps reading the page it lost, while its new owner writes over it.
            this.vTearPage[was] = pg;
            this.vTearTicks[was] = tear;
          }
        }
      }
      if (this.pgWrite[u] < DAC_PAGE) this.writePage(u, hdrRate);
    }
    this.scrub();
  }

  /** The healing cursor: DAC memory doesn't heal by itself, so the chip restores what it knows should be there. */
  private scrub(): void {
    const pool = this.pool;
    const n = pool.n;
    if (n === 0) return;
    let left = SCRUB_BYTES;
    let guard = DAC_PAGES + 1;
    while (left > 0 && guard-- > 0) {
      if (this.scrubUnit >= n) {
        this.scrubUnit = 0;
        this.scrubPos = 0;
      }
      const u = this.scrubUnit;
      const page = this.pageOf(u);
      const at = DAC_BASE + page * DAC_PAGE;
      const kit = u < PERM_PAGES && pool.owner[u] === PERMANENT;
      const kind = this.pgKind[u];
      if ((!kit && kind !== PG_WAVE && kind !== PG_COPY) || (!kit && this.pgWrite[u] < DAC_PAGE)) {
        this.scrubUnit++;
        this.scrubPos = 0;
        continue;
      }
      const take = Math.min(left, DAC_PAGE - this.scrubPos);
      const P = this.scrubPos;
      if (kit) {
        // The logical kit page this DAC page holds: the first one mapped to it.
        let li = 0;
        while (li < KIT_PAGES - 1 && this.kitMap[li] !== page) li++;
        const img = this.kitImg[this.kitNow < 0 ? 0 : this.kitNow];
        for (let i = 0; i < take; i++) this.mem[at + P + i] = img[li * DAC_PAGE + P + i];
      } else if (kind === PG_WAVE) {
        const a = this.pgWaveA[u];
        const b = this.pgWaveB[u];
        const m = this.pgMix[u];
        for (let i = 0; i < take; i++) this.mem[at + P + i] = this.waveByte(a, b, m, P + i);
      } else {
        const img = this.kitImg[this.kitNow < 0 ? 0 : this.kitNow];
        const from = this.pgCopyAt[u];
        for (let i = 0; i < take; i++) this.mem[at + P + i] = img[from + P + i];
      }
      left -= take;
      this.scrubPos += take;
      if (this.scrubPos >= DAC_PAGE) {
        this.scrubPos = 0;
        this.scrubUnit++;
      }
    }
  }

  // ───────────── captures ─────────────

  /**
   * Take the oldest page not sounding: free pages first, then ones voices hold but aren't playing (the voice is a page
   * thinner until Pressure gives it another), then older captures. Conserved: the page moves to the capture slot.
   */
  private takeCapturePage(): number {
    const pool = this.pool;
    let best = -1;
    let bestAge = Infinity;
    for (let u = PERM_PAGES; u < pool.n; u++) {
      if (pool.owner[u] === FREE && this.pgStamp[u] < bestAge) {
        bestAge = this.pgStamp[u];
        best = u;
      }
    }
    if (best < 0) {
      for (let u = PERM_PAGES; u < pool.n; u++) {
        const o = pool.owner[u];
        if (this.pgRead[this.pageOf(u)] >= this.tickNo - 1) continue;
        if (o >= 0 && o < MAXV && (pool.keeper[o] || pool.pinned[o] || this.vLevel[o] > 0.0005)) continue;
        if (o === CAP_SLOT && this.capUsesUnit(u)) continue;
        if (this.pgStamp[u] < bestAge) {
          bestAge = this.pgStamp[u];
          best = u;
        }
      }
    }
    if (best < 0) return -1;
    const was = pool.owner[best];
    if (was !== CAP_SLOT) {
      if (was >= 0) {
        pool.units[was]--;
        if (pool.borrowed[was] > pool.units[was]) pool.borrowed[was] = pool.units[was];
      }
      pool.owner[best] = CAP_SLOT;
      pool.units[CAP_SLOT]++;
      pool.borrowed[CAP_SLOT]++;
    }
    this.pgOwner[best] = CAP_SLOT;
    this.pgKind[best] = PG_CAPTURE;
    this.pgWrite[best] = DAC_PAGE;
    this.pgStamp[best] = this.clock;
    this.forgetCaptureAt(this.pageOf(best));
    return best;
  }

  /** Is this capture page being written right now? */
  private capUsesUnit(u: number): boolean {
    if (this.capRole < 0) return false;
    const page = this.pageOf(u);
    for (let i = 0; i < this.capN; i++) if (this.capPages[i] === page) return true;
    return false;
  }

  /** Captured pages go back to the pool after a while, or as soon as a voice is waiting for one. Oldest first. */
  private captureUpkeep(): void {
    const pool = this.pool;
    if (pool.units[CAP_SLOT] === 0 || this.capRole >= 0) return;
    const holdS = decRange(this.hdr(MHH.capHold), 0, 16);
    const unitWaiters = pool.waiting - pool.extraWaiting > 0;
    let old = -1;
    let at = Infinity;
    for (let u = 0; u < pool.n; u++) {
      if (pool.owner[u] === CAP_SLOT && this.pgStamp[u] < at) {
        at = this.pgStamp[u];
        old = u;
      }
    }
    if (old < 0) return;
    if (unitWaiters || this.clock - at >= holdS * this.sr) {
      pool.owner[old] = FREE;
      pool.units[CAP_SLOT]--;
      if (pool.borrowed[CAP_SLOT] > 0) pool.borrowed[CAP_SLOT]--;
    }
  }

  captureInto(pageStart: number, pageCount: number, role: Role): void {
    const n = Math.max(1, Math.min(DAC_PAGES, pageCount | 0));
    const start = ((pageStart % DAC_PAGES) + DAC_PAGES) % DAC_PAGES;
    this.capN = 0;
    this.capPos = 0;
    this.capAcc = 0;
    this.capCount = 0;
    for (let i = 0; i < n; i++) {
      const u = this.takeCapturePage();
      if (u < 0) break;
      const page = this.pageOf(u);
      this.capPages[this.capN++] = page;
      this.capMap[(start + i) % DAC_PAGES] = page;
    }
    this.capRole = this.capN > 0 ? (role >>> 0) % 10 : -1;
  }

  private capture(out: RoleBuffers, a: number, b: number): void {
    const L = out[this.capRole * 2];
    const R = out[this.capRole * 2 + 1];
    const len = this.capN * DAC_PAGE;
    for (let i = a; i < b && this.capPos < len; i++) {
      this.capAcc += (L[i] + R[i]) * 0.5;
      if (++this.capCount >= this.capDiv) {
        let s = (this.capAcc / this.capCount) * 3;
        s = s > 1 ? 1 : s < -1 ? -1 : s;
        const page = this.capPages[(this.capPos / DAC_PAGE) | 0];
        this.mem[DAC_BASE + page * DAC_PAGE + (this.capPos & 255)] = (Math.round(s * 127) + 128) & 255;
        this.capPos++;
        this.capAcc = 0;
        this.capCount = 0;
      }
    }
    if (this.capPos >= len) {
      this.capRole = -1;
      for (let u = 0; u < this.pool.n; u++) if (this.pool.owner[u] === CAP_SLOT) this.pgStamp[u] = this.clock;
    }
  }

  /** Play captured pages: a voice with no pages of its own, wanting a head like anyone else. */
  playDac(id: number, pageStart: number, pageCount: number, rateHz: number, level: number): void {
    const n = Math.max(1, Math.min(MAP_PAGES, pageCount | 0));
    const start = ((pageStart % DAC_PAGES) + DAC_PAGES) % DAC_PAGES;
    let s = this.alloc();
    if (s < 0) s = this.evictExpendable();
    if (s < 0) return;
    const owner = this.find(id);
    const role = owner >= 0 ? this.vRole[owner] : Role.Pad;
    let got = 0;
    for (let i = 0; i < n; i++) {
      const page = this.capMap[(start + i) % DAC_PAGES];
      if (page >= 0) this.vMap[s * MAP_PAGES + got++] = page;
    }
    if (got === 0) return; // Nothing's there: it was overwritten, or this chip never held it.
    this.initVoice(s, -(4e6 + (id > 0 ? id % 1e6 : 0) + this.echoCounter++ % 1000), role, K_DAC);
    this.vDac[s] = 1;
    this.vMapN[s] = got;
    const rate = rateHz > 500 ? (rateHz < 48000 ? rateHz : 48000) : 8000;
    this.vInc[s] = rate / this.sr;
    this.vEnd[s] = got * DAC_PAGE;
    this.vLoopLen[s] = 0;
    this.vLevel[s] = level > 0 ? (level < 1 ? level : 1) : 0;
    this.vGT[s] = this.vLevel[s];
    this.vPan[s] = owner >= 0 ? this.vPan[owner] : 0;
    this.setPan(s, 0);
    this.vAmp[s] = this.vGT[s];
    this.vTicks[s] = this.spt;
    this.dacOwner = id;
    this.requestHead(s);
  }

  // ───────────── heads ─────────────

  private wantsHead(v: number): boolean {
    if (!this.vOn[v] || this.vKind[v] === K_UI || this.vDelay[v] > 0 || this.vDone[v]) return false;
    return this.vLevel[v] > 0.0005 && this.vMapN[v] > 0;
  }

  /** Right now, on a strike: a free head, or the least important one that's taken. A Keeper always gets one. */
  private requestHead(v: number): void {
    if (this.vHead[v] >= 0) return;
    const kind = this.vKind[v];
    const keeper = this.vInPool[v] === 1 && this.pool.keeper[v] === 1;
    let at = -1;
    for (let h = 0; h < HEADS && at < 0; h++) if (this.heads[h] < 0) at = h;
    if (at < 0 && kind !== K_ECHO) {
      let low = Infinity;
      for (let h = 0; h < HEADS; h++) {
        const o = this.heads[h];
        if (this.vInPool[o] === 1 && this.pool.keeper[o] === 1) continue;
        const k = this.vKind[o];
        const s = k === K_ECHO ? -1 : this.vAmp[o] + (this.vSince[o] <= 2 ? 2 + this.vStamp[o] / (this.stamp + 1) : 0);
        if (s < low) {
          low = s;
          at = h;
        }
      }
      if (at >= 0 && !keeper && low > 2 && kind === K_DAC) at = -1;
      if (at >= 0) this.vHead[this.heads[at]] = -1;
    }
    if (at >= 0) {
      this.heads[at] = v;
      this.vHead[v] = at;
    }
  }

  /** Once a tick: who holds the four heads. Those who want one and miss out are Waiting. */
  private assignHeads(): void {
    const pool = this.pool;
    const hop = pool.stage >= Pressure.Share;
    let normals = 0;
    for (let v = 0; v < MAXV; v++) {
      if (this.vOn[v] && this.vKind[v] !== K_UI && this.vHead[v] >= 0 && !this.wantsHead(v)) this.dropHead(v);
    }
    let wanting = 0;
    for (let v = 0; v < MAXV; v++) {
      if (!this.wantsHead(v)) {
        this.vScore[v] = -Infinity;
        continue;
      }
      const kind = this.vKind[v];
      const keeper = this.vInPool[v] === 1 && pool.keeper[v] === 1;
      const cover = this.vInPool[v] === 1 && pool.suspended[v] > 0;
      if (keeper) this.vScore[v] = 1e6;
      else if (kind === K_ECHO || cover) this.vScore[v] = -1000 + this.vLevel[v];
      else if (this.vSince[v] <= 3) {
        this.vScore[v] = 1e4 - this.vSince[v];
        wanting++;
      } else {
        wanting++;
        normals++;
        this.vScore[v] = -2; // filled in below
      }
    }
    // Hopping: the heads step on through the other voices, one per tick. Otherwise the loud keep theirs.
    if (normals > 0) {
      const off = hop ? this.hopAt % normals : 0;
      let c = 0;
      for (let v = 0; v < MAXV; v++) {
        if (this.vScore[v] !== -2) continue;
        const rank = (c - off + normals) % normals;
        c++;
        this.vScore[v] = hop ? 100 - rank : this.vLevel[v] * 10 + (this.vHead[v] >= 0 ? 1 : 0);
      }
    }
    this.hopAt = hop ? this.hopAt + 1 : 0;
    for (let h = 0; h < HEADS; h++) this.heads[h] = -1;
    for (let v = 0; v < MAXV; v++) this.vHead[v] = -1;
    let served = 0;
    for (let h = 0; h < HEADS; h++) {
      let best = -1;
      let bs = -Infinity;
      for (let v = 0; v < MAXV; v++) {
        if (this.vHead[v] < 0 && this.vScore[v] > bs) {
          bs = this.vScore[v];
          best = v;
        }
      }
      if (best < 0) break;
      this.heads[h] = best;
      this.vHead[best] = h;
      if (bs > -500 && bs < 1e6) served++;
      const n = this.vMapN[best];
      for (let i = 0; i < n; i++) this.pgRead[this.vMap[best * MAP_PAGES + i]] = this.tickNo;
    }
    const miss = wanting - served;
    pool.extraWaiting = miss > 0 ? miss * pool.cfg.tiers.thin : 0;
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
    this.vTimbre[v] = 0;
    this.vDone[v] = 0;
    const holds = this.mem[TickMachine.slotBase(programSlotFor(this.half, role))] !== 0;
    const isKeeper = this.vInPool[v] === 1 && this.pool.keeper[v] === 1;
    this.vOneShot[v] = this.vHeld[v] || isKeeper ? -1 : holds ? Math.max(1, this.hdr(MHH.oneShotHold)) : Math.round(this.tickHz * 10);
    this.vTicks[v] = 0;
    this.vPos[v] = 0;
    this.vAcc[v] = 1;
    if (this.vDelay[v] > 0) {
      this.vTicks[v] = this.spt;
      return;
    }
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

  private setPan(v: number, tmPan: number): void {
    let p = this.vPan[v] + tmPan / 128;
    p = p < -1 ? -1 : p > 1 ? 1 : p;
    const x = (p + 1) * 0.5;
    // Heads ran through plain resistors: linear, centre a shade down.
    this.vPL[v] = (1 - x) * 1.2 < 1 ? (1 - x) * 1.2 : 1;
    this.vPR[v] = x * 1.2 < 1 ? x * 1.2 : 1;
  }

  /** A voice's own pages hold what its patch says, and its map points at them. Returns the pages it has. */
  private ownPages(v: number, pb: number, isWave: boolean): number {
    const pool = this.pool;
    const mem = this.mem;
    let k = 0;
    const own = pool.units[v];
    if (own === 0) return 0;
    const base = v * MAP_PAGES;
    const wa = mem[pb + MPF.waveA] & 15;
    const wb = mem[pb + MPF.waveB] & 15;
    const last = own > 1 ? own - 1 : 1;
    const kitAt = mem[pb + MPF.page] & 7;
    for (let u = PERM_PAGES; u < pool.n && k < MAP_PAGES; u++) {
      if (pool.owner[u] !== v) continue;
      if (isWave) this.wantWave(u, wa, wb, own > 1 ? k / last : 0);
      else {
        // A Keeper's private copy of the top of its sample.
        const from = ((kitAt + k) & 7) * DAC_PAGE;
        if (this.pgKind[u] !== PG_COPY || this.pgCopyAt[u] !== from) {
          this.pgKind[u] = PG_COPY;
          this.pgCopyAt[u] = from;
          this.startWrite(u);
        }
      }
      this.vScratch[k] = this.pageOf(u);
      k++;
    }
    for (let i = 0; i < k; i++) this.vMap[base + i] = this.vScratch[i];
    return k;
  }
  private readonly vScratch = new Uint8Array(MAP_PAGES);

  // ───────────────────────────── per-voice tick ─────────────────────────────

  private voiceTick(v: number, first = false): void {
    if (this.vDac[v]) {
      if (this.vDone[v]) this.finalize(v);
      return;
    }
    if (this.vDelay[v] > 0) {
      // An echo waiting for its moment.
      this.vDelay[v]--;
      this.vGT[v] = 0;
      this.vLevel[v] = 0;
      this.vAmp[v] = 0;
      if (this.vDelay[v] === 0) {
        this.vPos[v] = 0;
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
    if (this.vTearTicks[v] > 0 && --this.vTearTicks[v] === 0) this.vTearPage[v] = -1;

    const mem = this.mem;
    const hb = this.base;
    const timbre = tm.timbre[v] & 15;
    const tb = hb + M_TIMBRE + timbre * 4;
    const chopJump = mem[tb];
    const frameOv = mem[tb + 1];
    const arp = mem[tb + 2] & 7;
    const mix = mem[tb + 3] / 255;
    const po = this.vPatch[v];
    const prole = po >= 0 && this.vRole[v] === this.vHome[v] ? PATCH_SLOT_ROLE[po & 7] : mem[hb + M_ROLEMAP + (this.vRole[v] % 10)] % 10;
    const pb = hb + M_PATCHES + (this.kit() * 10 + prole) * M_PATCH_BYTES;
    const pool = this.pool;
    const inPool = this.vInPool[v] === 1;
    const kind = this.vKind[v];
    const keeper = inPool && pool.keeper[v] === 1;
    const isWave = decEnum(mem[pb + MPF.source], 2) === 1;

    // Pages: a wave needs its own (if the share has any); a kit sample only needs them if it's the Keeper's.
    if (inPool && (kind === K_NORMAL || kind === K_SUB) && !keeper) {
      if (isWave && this.hasOwnPages()) {
        if (pool.want[v] === Tier.None) pool.retier(v, this.vTier[v]);
      } else if (pool.want[v] !== Tier.None) {
        pool.retier(v, Tier.None);
        pool.returnBorrowed(v);
      }
    }
    const suspended = inPool && pool.suspended[v] > 0;

    // Harshness: which frame of the wave.
    let h = (tm.harsh[v] > this.vSusH[v] * 255 ? tm.harsh[v] / 255 : this.vSusH[v]) + (this.vStrength[v] - 0.5) * 0.2;
    h = h < 0 ? 0 : h > 1 ? 1 : h;
    this.vHarsh[v] = h;

    // Level, in 64 volume steps.
    const dm = tm.decayMul[v] > 0.05 ? tm.decayMul[v] : 0.05;
    const tickHz = this.tickHz;
    const held = this.vHeld[v] === 1 || keeper;
    // The Keeper's strike tick plays at the strike: its fall starts on the next tick. Otherwise a damaged decay byte
    // (patches are in reach even on a Locked Leash, as timbre) at 0.03 s took a kick to −80 dB before its first
    // sample, so the Keeper lost it (13: the Keeper is protected below Drift). Now it's a click, which is timbre.
    if (held && !(first && keeper)) this.vEnv[v] *= Math.exp(-6.907755 / (decExp(mem[pb + MPF.strikeDecay], 0.03, 8) * tickHz * dm));
    const env = held ? (this.vEnv[v] > this.vSus[v] ? this.vEnv[v] : this.vSus[v]) : this.vEnv[v];
    const prog = tm.level[v] / 255;
    const q = prog > 0.004 ? Math.max(1, Math.round(prog * 63)) / 63 : 0;
    const scale = env * decRange(mem[pb + MPF.trim], 0, 2) * decRange(this.hdr(MHH.trim), 0, 2) * this.vGainMul[v];
    let lvl = q * scale * mix;

    // Pitch, in semitones from the requested note.
    const track = decUnit(mem[pb + MPF.track]);
    const root = decExp(mem[pb + MPF.rootHz], 20, 8000);
    const lroot = Math.log(root);
    let lhz = Math.log(this.vBaseHz[v] > 8 ? this.vBaseHz[v] : 8);
    if (track < 0.999) lhz = lroot + (lhz - lroot) * track;
    const sweepTicks = mem[pb + MPF.sweepTicks] & 63;
    if (sweepTicks === 0 || this.vSweepN[v] < sweepTicks) {
      this.vSweepN[v]++;
      let sw = this.vSweep[v] + dSweep(mem[pb + MPF.sweep]);
      sw = sw > 48 ? 48 : sw < -48 ? -48 : sw;
      this.vSweep[v] = sw;
    }
    let semis = tm.pitch[v] + this.vSweep[v] + 12 * dOctave(mem[pb + MPF.octave]);
    if (arp !== 0) {
      const rate = 1 + (this.hdr(MHH.arpRate) & 7);
      const step = ((this.vArpN[v] / rate) | 0) & 3;
      semis += dInterval(mem[hb + M_INTERVALS + (mem[hb + M_ARPS + arp * 4 + step] & 7)]);
    }
    if (this.vArpN[v] < 65535) this.vArpN[v]++;
    semis += (this.lfoVal * decRange(mem[pb + MPF.vibCents], 0, 60)) / 100;
    if (this.sharedOff !== 0) semis += this.sharedOff * 0.25;
    const lt = lhz + (semis * Math.LN2) / 12;
    const gl = this.vGlide[v];
    const lc = first || gl <= 0 ? lt : this.vLogHz[v] + (lt - this.vLogHz[v]) * (1 - Math.exp(-1 / (gl * tickHz)));
    this.vLogHz[v] = lc;
    let hz = Math.exp(lc);
    if (!(hz > 8)) hz = 8;
    else if (hz > MAX_HZ) hz = MAX_HZ;
    this.vHz[v] = hz;

    // What it reads.
    const mb = v * MAP_PAGES;
    let inc: number;
    const kitWaveFallback = suspended || (isWave && (kind === K_UI || !inPool || !this.hasOwnPages()) && this.vEchoPage[v] < 0);
    if (kitWaveFallback || (isWave && !inPool && this.vEchoPage[v] >= 0)) {
      // No pages of its own: the kit's wave page (Crush cover, UI blips, a share with no pages to spare), or an echo's page.
      this.vMap[mb] = this.vEchoPage[v] >= 0 && !suspended ? this.vEchoPage[v] : this.kitMap[KIT_WAVE_PAGE];
      this.vMapN[v] = 1;
      this.vEnd[v] = DAC_PAGE;
      this.vLoopAt[v] = 0;
      this.vLoopLen[v] = DAC_PAGE;
      inc = (hz * DAC_PAGE) / this.sr;
      if (suspended) lvl = scale * 0.16;
    } else if (isWave) {
      const k = this.ownPages(v, pb, true);
      if (k === 0) {
        // Waiting for a page.
        this.vMapN[v] = 0;
        lvl = 0;
        inc = 0;
      } else if (this.vFused[v] && k > 1) {
        // Fusion: the pages join to form one longer sample, a different frame each cycle.
        this.vMapN[v] = k;
        this.vEnd[v] = k * DAC_PAGE;
        this.vLoopAt[v] = 0;
        this.vLoopLen[v] = k * DAC_PAGE;
        inc = (hz * DAC_PAGE) / this.sr;
      } else {
        // Page sweep: harshness (or the recipe) picks the frame, and the read carries on from where it was.
        const f = frameOv === 255 ? Math.min(k - 1, Math.floor(h * k)) : frameOv === 254 ? k - 1 : Math.min(k - 1, frameOv);
        this.vMap[mb] = this.vMap[mb + f];
        this.vMapN[v] = 1;
        this.vEnd[v] = DAC_PAGE;
        this.vLoopAt[v] = 0;
        this.vLoopLen[v] = DAC_PAGE;
        inc = (hz * DAC_PAGE) / this.sr;
      }
      if (this.vTearPage[v] >= 0 && k > 0) this.vMap[mb] = this.vTearPage[v];
    } else {
      // A kit sample: pages, a loop, a rate. A Keeper reads its private copy where it has one.
      const start = mem[pb + MPF.page] & 7;
      const count = 1 + (mem[pb + MPF.pages] & 7);
      const ownN = keeper ? this.ownPages(v, pb, false) : 0;
      for (let i = ownN; i < count; i++) this.vMap[mb + i] = this.kitMap[(start + i) & 7];
      const len = count * DAC_PAGE;
      this.vMapN[v] = count;
      this.vEnd[v] = len;
      if (decEnum(mem[pb + MPF.loop], 2) === 1) {
        const at = Math.floor(decUnit(mem[pb + MPF.loopAt]) * (len - 1));
        this.vLoopAt[v] = at;
        this.vLoopLen[v] = len - at;
      } else this.vLoopLen[v] = 0;
      inc = (decExp(mem[pb + MPF.rate], 1000, 24000) / this.sr) * Math.exp(lc - lroot);
      // Chop: this timbre sends the head to a slice.
      if (timbre !== this.vTimbre[v]) {
        if (chopJump > 0) {
          const slices = 1 + (mem[pb + MPF.chop] & 15);
          this.vPos[v] = (((chopJump - 1) % slices) * len) / slices;
          this.vDone[v] = 0;
        }
      }
    }
    this.vTimbre[v] = timbre;
    this.vInc[v] = inc > MAX_INC ? MAX_INC : inc;

    // A program's NOISE scatters the head; so does Corruption, the worse the stage.
    const noise = tm.noise[v];
    if (noise > 0 && this.vEnd[v] > 0) this.vPos[v] = (this.vPos[v] + ((this.rand() * noise) / 255) * DAC_PAGE) % this.vEnd[v];
    const stage = mem[HDR.corruptionStage];
    if (stage >= 2 && this.vEnd[v] > 0 && this.rand() < (decUnit(this.hdr(MHH.jumpChance)) * (stage > 5 ? 5 : stage)) / 5) this.vPos[v] = this.rand() * this.vEnd[v];

    // Cross-Bus: now and then a wave's head wanders into the picture's memory, reading it as the wave for a few ticks,
    // still at the note's pitch. Never a drum, never the Keeper: the beat stays where it is.
    if (this.cbStart >= 0 && isWave && !keeper) {
      if (this.vCb[v] >= 0) {
        if (this.rand() < 0.35) this.vCb[v] = -1;
      } else if (this.rand() < this.cbAmount * 0.03) this.vCb[v] = (this.rand() * this.cbLen) | 0;
    } else this.vCb[v] = -1;

    // Collision: the two waves spliced, part of each cycle read from the partner's page.
    const cp = this.vCpl[v];
    if (cp >= 0 && this.vOn[cp] && this.vMapN[cp] > 0 && lvl > 0) {
      this.vSplice[v] = this.vMap[cp * MAP_PAGES];
      this.vSpliceAt[v] = Math.round(DAC_PAGE * (1 - 0.5 * this.vCplDepth[v]));
    } else this.vSplice[v] = -1;

    if (this.vLoopLen[v] > 0) this.vDone[v] = 0;
    if (lvl > 4) lvl = 4;
    this.vLevel[v] = lvl;
    this.vGT[v] = lvl;
    this.setPan(v, tm.pan[v]);
    const audible = lvl > 1 ? 1 : lvl;
    this.vAmp[v] = this.vDone[v] ? 0 : audible;
    if (inPool) pool.loud[v] = this.vAmp[v];
    if (this.vStarted[v] && this.wantsHead(v) && this.vSince[v] <= 1) this.requestHead(v);
  }

  // ───────────────────────────── render ─────────────────────────────

  render(out: RoleBuffers, start: number, end: number, frame: ChipFrame): void {
    const c = frame.crunch < 0 ? 0 : frame.crunch > 1 ? 1 : frame.crunch;
    this.crunch = c;
    if (this.kitDirty) {
      this.kitDirty = false;
      this.writeKit();
    }
    let s = start;
    while (s < end) {
      if (this.gTicks <= 0) {
        this.globalTick();
        this.gTicks += this.spt;
      }
      let seg = Math.ceil(this.gTicks);
      if (seg > end - s) seg = end - s;
      for (let v = 0; v < MAXV; v++) if (this.vOn[v]) this.renderVoice(v, out, s, s + seg);
      this.gTicks -= seg;
      s += seg;
    }
    if (this.capRole >= 0) this.capture(out, start, end);
    this.clock += end - start;
  }

  private globalTick(): void {
    this.updateTickRate();
    this.tickNo++;
    this.tm.mutiny = this.mem[HDR.corruptionStage] >= 4;
    const m = this.mem;
    let acc = 0;
    for (let i = 1; i < SCRATCH_SHARED_DELTA_BYTES; i++) acc += ((m[SCRATCH_SHARED_DELTA + i] ^ 128) - 128) / 128;
    const off = ((m[SCRATCH_SHARED_DELTA] ^ 128) - 128) / 128 + (0.25 * acc) / (SCRATCH_SHARED_DELTA_BYTES - 1);
    this.sharedOff = off > 1 ? 1 : off < -1 ? -1 : off;
    // A kit change, or the share moved: the kit's pages are rewritten where they now belong.
    if (this.kit() !== this.kitNow || this.pool.n !== this.sharePages) this.writeKit();
    const c = this.crunch;
    const bc = decRange(this.hdr(MHH.bitsClean), 4, 8);
    const bx = decRange(this.hdr(MHH.bitsCrushed), 4, 8);
    const bits = Math.round(bc + (bx - bc) * c);
    this.bitMask = (0xff << (8 - (bits < 1 ? 1 : bits > 8 ? 8 : bits))) & 255;
    const rc = decExp(this.hdr(MHH.rateClean), 2000, 48000);
    const rx = decExp(this.hdr(MHH.rateCrushed), 2000, 48000);
    const rate = rc * Math.pow(rx / rc, c);
    this.holdInc = rate >= this.sr ? 1 : rate / this.sr;
    this.interp = this.hdr(MHH.interp) >= 128;
    this.pool.tick();
    this.pageUpkeep();
    this.captureUpkeep();
    this.lfoPh += decExp(this.hdr(MHH.lfoRate), 0.5, 12) / this.tickHz;
    if (this.lfoPh >= 1) this.lfoPh -= Math.floor(this.lfoPh);
    this.lfoVal = Math.sin(2 * Math.PI * this.lfoPh);
    if (this.stress && this.pool.countFree() > 0) this.stressFill();
    this.assignHeads();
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

  /** The read position moves on whether or not this voice has a head: heads chop sounds, they don't delay them. */
  private advance(v: number, n: number): void {
    if (this.vDone[v] || this.vMapN[v] === 0) return;
    let pos = this.vPos[v] + this.vInc[v] * n;
    if (pos >= this.vEnd[v]) {
      const ll = this.vLoopLen[v];
      if (ll > 0) pos = this.vLoopAt[v] + (pos - this.vLoopAt[v]) % ll;
      else {
        pos = this.vEnd[v];
        this.vDone[v] = 1;
      }
    }
    this.vPos[v] = pos;
  }

  private span(v: number, out: RoleBuffers, a: number, b: number): void {
    const kind = this.vKind[v];
    const silent = (this.vHead[v] < 0 && kind !== K_UI) || this.vMapN[v] === 0 || this.vDone[v] === 1;
    if (silent) {
      this.vG[v] = 0;
      this.advance(v, b - a);
      return;
    }
    let g = this.vG[v];
    const gT = this.vGT[v];
    if (g < 1e-5 && gT === 0) {
      this.vG[v] = 0;
      this.advance(v, b - a);
      return;
    }
    const role = this.vRole[v];
    const L = out[role * 2];
    const R = out[role * 2 + 1];
    const kG = this.kG;
    const mem = this.mem;
    const map = this.vMap;
    const mb = v * MAP_PAGES;
    const inc = this.vInc[v];
    const end = this.vEnd[v];
    const la = this.vLoopAt[v];
    const ll = this.vLoopLen[v];
    const mask = this.bitMask;
    const hI = this.holdInc;
    const sp = this.vSplice[v];
    const spAt = this.vSpliceAt[v];
    const pl = this.vPL[v];
    const pr = this.vPR[v];
    const interp = this.interp;
    const cbAt = this.vCb[v];
    const cbS = this.cbStart;
    const cbL = this.cbLen;
    const hpOn = role === Role.Bass && this.vSubAllowed[v] === 0;
    const hk = hpOn ? 1 - Math.exp((-2 * Math.PI * 120) / this.sr) : 0;
    let hs = this.vSubHp[v];
    let pos = this.vPos[v];
    let acc = this.vAcc[v];
    let y0 = this.vY[v];
    for (let i = a; i < b; i++) {
      pos += inc;
      if (pos >= end) {
        if (ll > 0) pos = la + (pos - la) % ll;
        else {
          this.vDone[v] = 1;
          pos = end;
          y0 = 0;
          break;
        }
      }
      acc += hI;
      if (acc >= 1) {
        acc -= 1;
        const p = pos | 0;
        let raw: number;
        if (cbAt >= 0 && cbS >= 0) raw = mem[cbS + (cbAt + p) % cbL];
        else {
          const o = p & 255;
          const pg = sp >= 0 && o >= spAt ? sp : map[mb + ((p >> 8) & 7)];
          raw = mem[DAC_BASE + pg * DAC_PAGE + o];
          if (interp) {
            const q = p + 1 >= end ? (ll > 0 ? la : p) : p + 1;
            const o2 = q & 255;
            const nextB = mem[DAC_BASE + (sp >= 0 && o2 >= spAt ? sp : map[mb + ((q >> 8) & 7)]) * DAC_PAGE + o2];
            raw = raw + (nextB - raw) * (pos - p);
          }
        }
        y0 = (((raw | 0) & mask) - 128) * 0.0078125;
      }
      g += (gT - g) * kG;
      let y = y0 * g;
      if (hpOn) {
        hs += (y - hs) * hk;
        y -= hs;
      }
      L[i] += y * pl;
      R[i] += y * pr;
    }
    this.vSubHp[v] = hs;
    this.vPos[v] = pos;
    this.vAcc[v] = acc;
    this.vY[v] = y0;
    this.vG[v] = g;
  }

  /** Output stage: the summed heads, a final word length, and the output coupling capacitor. */
  outputStage(l: Float32Array, r: Float32Array, start: number, end: number, crunch: number): void {
    void crunch;
    const bits = decRange(this.hdr(MHH.outBits), 4, 16);
    const step = Math.pow(2, 1 - bits);
    const inv = 1 / step;
    const k = Math.exp((-2 * Math.PI * decExp(this.hdr(MHH.dcHz), 5, 200)) / this.sr);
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
    const wave = decEnum(this.mem[this.patchFor(rl) + MPF.source], 2) === 1 && this.hasOwnPages();
    if (v >= 0) {
      // A live voice re-claimed at a higher tier (a fusion, or a Mass grown past Full): its pages join.
      if (this.vInPool[v] && !keeper && tier === Tier.Full && this.vTier[v] < Tier.Full && wave) this.vFused[v] = 1;
      this.vTier[v] = tier;
      if (this.vInPool[v]) this.pool.setKeeper(v, keeper, keeper || wave ? tier : Tier.None, priority);
      this.vHome[v] = rl;
      if (!this.vRecipe[v]) this.vRole[v] = rl;
      return;
    }
    v = this.alloc();
    if (v < 0) v = this.evictExpendable();
    if (v < 0) return;
    this.initVoice(v, id, rl, K_NORMAL);
    this.vInPool[v] = 1;
    this.vTier[v] = tier;
    // Kit voices read the shared kit: no pages of their own, no pages to wait for.
    this.pool.claim(v, keeper ? Tier.Keeper : wave ? tier : Tier.None, priority, keeper, visitor);
  }

  strike(id: number, role: Role, pitchHz: number, strength: number, pan: number, echo: boolean, decayMul: number, attackSoft: number): void {
    void attackSoft; // No soft attack: a head is either on the page or it isn't.
    const rl = (role >>> 0) % 10;
    const hz = pitchHz > 10 && pitchHz < 12000 ? pitchHz : pitchHz >= 12000 ? 12000 : pitchHz > 0 ? 10 : 220;
    const blip = isUiBlipId(id);
    const cap = blip ? UI_MAX_STRENGTH * decUnit(this.hdr(MHH.blipLevel)) : 1;
    const st = strength > 0 ? (strength < cap ? strength : cap) : 0;
    const pn = pan > -1 ? (pan < 1 ? pan : 1) : -1;
    const dm = decayMul > 0.1 ? (decayMul < 8 ? decayMul : 8) : decayMul > 0 ? 0.1 : 1;
    let v = this.find(id);
    if (echo && !blip) {
      // The page again, quieter, on a spare head. No spare head: no echo.
      let spare = 0;
      for (let h = 0; h < HEADS; h++) if (this.heads[h] < 0) spare++;
      if (spare > 0 && this.freeSlots() > ECHO_SLOT_RESERVE) {
        const e = this.alloc();
        if (e >= 0) {
          this.initVoice(e, -(1e6 + (this.echoCounter++ % 1e6)), rl, K_ECHO);
          if (v >= 0 && this.vMapN[v] > 0) this.vEchoPage[e] = this.vMap[v * MAP_PAGES];
          this.vDelay[e] = this.hdr(MHH.echoDelay) & 31;
          this.startProgram(e, rl, hz, st, pn, dm, decUnit(this.hdr(MHH.echoLevel)));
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
    // The anchor's X: a second role struck with a running recipe takes a sub-voice (it may need a page; the kit needs none).
    if (this.vStarted[v] && this.vSince[v] <= 2 && rl !== this.vRole[v] && this.tm.state[v] === TState.Running) {
      const s = this.alloc();
      if (s >= 0) {
        this.initVoice(s, -(2e6 + v), rl, K_SUB);
        this.vInPool[s] = 1;
        const wave = decEnum(this.mem[this.patchFor(rl) + MPF.source], 2) === 1 && this.hasOwnPages() && this.pool.countFree() >= 1;
        this.vTier[s] = wave ? Tier.Thin : Tier.None;
        this.pool.claim(s, wave ? Tier.Thin : Tier.None, 1, false, false);
        this.startProgram(s, rl, hz, st, pn, dm, 1);
      }
      return;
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
    if (d < decUnit(this.hdr(MHH.spliceDepth))) return;
    const t = durationS > 0 ? (durationS < 4 ? durationS : 4) : 0.1;
    const ticks = Math.max(1, Math.round(t * this.tickHz * (0.5 + d)));
    this.vCpl[a] = b;
    this.vCpl[b] = a;
    this.vCplTicks[a] = ticks;
    this.vCplTicks[b] = ticks;
    this.vCplDepth[a] = d;
    this.vCplDepth[b] = d;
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

  /** Cross-Bus (15 §The Cross-Bus: Mnemosyne + any): the heads may also read this Working Memory range. */
  setCrossBus(start: number, end: number, amount: number): void {
    const a = start | 0;
    const b = end | 0;
    if (a < 0 || b <= a || b > this.mem.length) {
      this.cbStart = -1;
      this.cbLen = 0;
      this.cbAmount = 0;
      return;
    }
    this.cbStart = a;
    this.cbLen = b - a;
    this.cbAmount = amount > 0 ? (amount < 1 ? amount : 1) : 0;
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

  /** Stress mode: held wave voices on every page (four of them also on the heads). */
  private stressFill(): void {
    const notes = STRESS_NOTES;
    const lvl = decUnit(this.hdr(MHH.stressLevel));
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
      this.vTier[s] = Tier.Full;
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
      this.vHead[v] = -1;
      this.tm.stop(v);
    }
    this.heads.fill(-1);
    this.pool.reset();
    this.pool.extraWaiting = 0;
    this.pool.claim(CAP_SLOT, Tier.None, 0, false, false);
    this.pool.pinned[CAP_SLOT] = 1;
    this.pgOwner.fill(FREE);
    this.pgKind.fill(PG_NONE);
    this.pgWrite.fill(DAC_PAGE);
    this.pgRead.fill(-10);
    this.pgStamp.fill(0);
    this.capMap.fill(-1);
    this.capRole = -1;
    this.capN = 0;
    this.stress = false;
    this.dacOwner = -1;
    this.osXL = this.osXR = this.osYL = this.osYR = 0;
    // Written on the next render: only a chip that's really seated (or playing its tail) touches DAC memory.
    this.kitDirty = true;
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
    let dacLive = false;
    let echoes = 0;
    for (let v = 0; v < MAXV; v++) {
      if (!this.vOn[v]) continue;
      if (this.vKind[v] === K_ECHO) echoes++;
      if (this.vDac[v]) dacLive = true;
    }
    report[RH.dacOwner] = dacLive ? this.dacOwner : -1;
    report[RH.echoCount] = echoes;
    for (let u = 0; u < pool.n && u < 23; u++) {
      const ow = pool.owner[u];
      let flags = 0;
      if (ow === PERMANENT) {
        report[REPORT_UNITS_BASE + u] = -1;
        flags |= UnitFlag.Permanent;
      } else if (ow === CAP_SLOT) {
        report[REPORT_UNITS_BASE + u] = CAPTURE_ID;
        if (this.capRole >= 0) flags |= UnitFlag.Sounding;
      } else if (ow >= 0) {
        report[REPORT_UNITS_BASE + u] = this.vId[ow];
        if (pool.keeper[ow]) flags |= UnitFlag.Keeper;
        if (pool.sharing[ow]) flags |= UnitFlag.Sharing;
        if (pool.visitor[ow]) flags |= UnitFlag.Visitor;
        if (this.vAmp[ow] > 0.003 && this.vHead[ow] >= 0) flags |= UnitFlag.Sounding;
      } else report[REPORT_UNITS_BASE + u] = -1;
      report[REPORT_UNIT_FLAGS_BASE + u] = flags;
    }
    let c = 0;
    for (let v = 0; v < MAXV && c < maxVoices; v++) {
      if (!this.vOn[v]) continue;
      const b = voiceBase + c * REPORT_VOICE_STRIDE;
      const heard = this.vHead[v] >= 0 || this.vKind[v] === K_UI;
      report[b + VF.id] = this.vId[v];
      report[b + VF.amp] = heard ? this.vAmp[v] : 0;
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

  /** Pages held by voices and captures. The kit's permanent pages aren't held by anyone, so they don't count. */
  unitsInUse(): number {
    let held = 0;
    const o = this.pool.owner;
    for (let u = 0; u < this.pool.n; u++) if (o[u] >= 0) held++;
    return held;
  }

  headsInUse(): number {
    let c = 0;
    for (let h = 0; h < HEADS; h++) if (this.heads[h] >= 0) c++;
    return c;
  }

  has(id: number): boolean {
    return this.find(id) >= 0;
  }

  /** The DAC page a kit page sits on (tests, diagnostics). */
  kitPage(i: number): number {
    return this.kitMap[i & 7];
  }

  /** Bytes the kit should hold (tests). */
  kitImage(kit: number): Uint8Array {
    return this.kitImg[kit];
  }
}

export const createMnemosyne = (): SoundChip => new Mnemosyne();
