/**
 * Tin Whisker: the one-bit chip (design/15, 16). One speaker line, on or off. Everything it plays is made by
 * switching that line, and there is exactly one of it, so polyphony is time.
 *
 * Its 23 are time slots: a repeating scan of 23 turns on the wire (fewer on a Daughterboard share). At every sample
 * the wire belongs to whichever voice holds the current slot and shows that voice's bit, so a voice's loudness is its
 * share of the scan. Sharing never stops, because it's the only way this chip plays two notes.
 *   - A voice's bit is a pulse counter. Its level is its pulse width: a fading note gets thinner, not lower.
 *     Noise level is the density of noise bits.
 *   - Slots of a voice are scattered round the scan (a stride coprime with the ring), which pushes the scan's whine up
 *     and away from the notes. A share of the idle slots is lent to whoever is sounding, so a sparse scene isn't quiet
 *     and only a crowded chip feels the pinch.
 *   - Output is strictly two levels at any instant. A slow coupling capacitor at source keeps the DC out of the bus;
 *     the only other shaping is the optional speaker cone in the output stage.
 *   - Role attribution: each sample of the wire goes to the role buffer of the voice that drove it. The bus is
 *     single-wire (no per-role processing) so the buffers sum to the wire, but the kick bus still really is the kick.
 *     Role levels and mutes apply at source (setRoleLevel), since a bit has no gain.
 *
 * Drum mode: a struck drum whose patch has `pause` ticks takes the whole wire for them, and the music stops: other
 * voices keep their phase and Tick Programs frozen until it's over. That cut is the rhythmic stagger. Kick outranks
 * snare and tom, which outrank the rest. A drum needs a slot to call for the wire, so a Waiting drum doesn't stop anything;
 * the Keeper always has its 3, which is how the Keeper's kick survives Crush.
 *
 * The universal laws (15 §How each law translates):
 *   collision  for its length the two voices' bits are XORed on the wire: raw ring-mod
 *   fusion     a voice re-claimed at a higher tier merges a second pulse train into its own (OR), borrowing spare slots
 *   thinning   slots lost: its share falls and it gets quieter
 *   sharing    always; at Pressure stage 3 the slots also rotate between voices every tick
 *   echo       a copy holding one spare slot, thinner and noisier (no spare slot: no echo)
 * Crunch high: slots lengthen and jitter (a lower, unsteady whine) and bits flip.
 * Mix: XOR makes each slot latch its voice's bit onto a running XOR, so losing slots costs a voice resolution
 * rather than loudness, and everything held together grinds.
 *
 * Cross-Bus (15, Tin Whisker + Copper): while the link is open, the wire itself is tapped into a ring in scratch, one bit
 * per Copper line (src/data/cross-bus.ts), for Copper to flip its raster colours by. The tap only listens: it writes the
 * ring and never reads it, so the picture has no way back into the sound (rule 5).
 *
 * Everything musical is read from Working Memory each voice tick through safe decoders.
 * Real-time: no allocation after `init()`.
 */
import type { SoundChip, SoundChipDescriptor, ChipContext, RoleBuffers, ChipFrame } from '../../../audio/socket';
import { Role, Tier, SoundChipId, Pressure } from '../../../core/types';
import { RH, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, REPORT_VOICE_STRIDE, VF, UnitFlag } from '../../../core/protocol';
import { programSlotFor, HDR, PATCH_A, DAC_BASE, DAC_PAGE, DAC_PAGES } from '../../../memory/map';
import { isUiBlipId } from '../../../audio/ids';
import { decodeTickDivider } from '../../../memory/decode';
import { TickMachine, TState, CODE_START } from '../../../memory/tick-machine';
import { UnitPool, PERMANENT } from '../../../audio/pool';
import { W_HEADER, W_ROLEMAP, W_WIDTHS, W_INTERVALS, W_ARPS, W_TIMBRE, W_PATCHES, W_PATCH_BYTES, WHH, WPF, dWidth, dInterval, dOctave, dSweep, decEnum, decExp, decRange, decUnit } from './layout';
import { KIT_NAMES } from './kit';
import { TINWHISKER_PATCH_TABLE } from './panel';
import { CROSS_WIRE_DATA, CROSS_WIRE_HZ, CROSS_WIRE_MAGIC } from '../../../data/cross-bus';

/** Voice slots (more than time slots, so Waiting can exceed the pool). */
export const MAXV = 64;

const K_NORMAL = 0;
/** Stress mode: A dorian. */
const STRESS_NOTES = [110, 164.81, 220, 261.63, 329.63, 392, 440, 493.88];
const K_ECHO = 1;
const K_SUB = 2;
const K_STRESS = 3;
const K_DAC = 4;
const K_UI = 5;
/** Inspector patch slots → the patch of that role. */
const PATCH_SLOT_ROLE = [Role.Lead, Role.Bell, Role.Bass, Role.Pad, Role.Pluck, Role.Clang, Role.Hat, Role.Tom] as const;
const ECHO_SLOT_RESERVE = 8;
const UI_MAX_STRENGTH = 0.1;
const CAPTURE_HZ = 4000;
const MAX_HZ = 10000;
/** Strikes softer than this play in their slots: they don't stop the music. */
const PAUSE_MIN_STRENGTH = 0.15;
const COUPLED_MIN_WIDTH = 0.35;

export const TINWHISKER_DESC: SoundChipDescriptor = {
  id: SoundChipId.TinWhisker,
  key: 'tinwhisker',
  name: 'Tin Whisker',
  revision: 1,
  unitName: 'time slot',
  tickRate: 60,
  tiers: { thin: 1, medium: 2, full: 4, keeper: 3 },
  keeperUnits: 3,
  pressureFree: 7,
  permanentUnits: 0,
  singleWire: true,
  aux: ['noise', 'dac'],
  kits: KIT_NAMES,
  patchNames: ['THIN', 'NEEDLE', 'WIDE', 'SWING', 'SNAP', 'XOR', 'SPIT', 'STOP'],
  parameters: [
    { id: 'kit', label: 'Kit', addr: PATCH_A + W_HEADER + WHH.kit, min: 0, max: 2, decode: 'enum', options: [...KIT_NAMES] },
    { id: 'tick', label: 'Tick', addr: PATCH_A + W_HEADER + WHH.tickMode, min: 0, max: 1, decode: 'enum', options: ['60 Hz', '50 Hz'], bytes: [0, 128] },
    { id: 'slot', label: 'Slot length', addr: PATCH_A + W_HEADER + WHH.slotLen, min: 0, max: 7, decode: 'enum', options: ['1', '2', '3', '4', '5', '6', '7', '8'] },
    { id: 'mix', label: 'Mixing', addr: PATCH_A + W_HEADER + WHH.mix, min: 0, max: 1, decode: 'enum', options: ['Interleaved', 'XOR'] },
    { id: 'drums', label: 'Drum mode', addr: PATCH_A + W_HEADER + WHH.drumMode, min: 0, max: 1, decode: 'enum', options: ['Stops the music', 'Takes turns'] },
    { id: 'cone', label: 'Output', addr: PATCH_A + W_HEADER + WHH.cone, min: 0, max: 1, decode: 'enum', options: ['Speaker cone', 'Bare wire'] },
    { id: 'coneHz', label: 'Cone', addr: PATCH_A + W_HEADER + WHH.coneHz, min: 800, max: 18000, decode: 'exp' },
    { id: 'lend', label: 'Idle slots lent', addr: PATCH_A + W_HEADER + WHH.lend, min: 0, max: 1, decode: 'range' },
    { id: 'jitter', label: 'Slot jitter', addr: PATCH_A + W_HEADER + WHH.jitter, min: 0, max: 8, decode: 'range' },
    { id: 'filth', label: 'Filth', addr: PATCH_A + W_HEADER + WHH.filth, min: 0, max: 0.02, decode: 'range' },
  ],
  patchTable: TINWHISKER_PATCH_TABLE,
  tickBrightness: 235,
  crunchMap: { low: 'A fast, steady scan through the speaker cone', high: 'Slots lengthen and jitter, bits flip, the cone opens up' },
  laws: {
    coupling: 'The two bit streams are XORed: raw ring-mod',
    thinning: '4 → 2 → 1 slots: its share of the wire falls and it gets quieter',
    sharing: 'Always: sharing is all it does. At stage 3 the slots start to rotate',
    echo: 'A thinner, noisier copy holds a spare slot (no spare slot, no echo)',
  },
};

export class TinWhisker implements SoundChip {
  readonly desc = TINWHISKER_DESC;

  private sr = 48000;
  private mem!: Uint8Array;
  private base = PATCH_A;
  private half: 0 | 1 = 0;
  private unitOffset = 0;
  /** This chip's current share of the 23: the scan's length. Follows pool.n (Daughterboard, migration). */
  private units = 23;
  private capacity = 23;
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
  private echoCounter = 0;
  private stamp = 0;
  private rng = 0x2323;
  private kitSel = 0;
  private clock = 0;
  private readonly roleLvl = new Float32Array(10).fill(1);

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
  private vStamp = new Float64Array(MAXV);
  private vDelay = new Uint8Array(MAXV);
  private vBaseHz = new Float32Array(MAXV);
  private vGlide = new Float32Array(MAXV);
  private vLogHz = new Float64Array(MAXV);
  private vStrength = new Float32Array(MAXV);
  private vEnv = new Float32Array(MAXV);
  private vSus = new Float32Array(MAXV);
  private vSusH = new Float32Array(MAXV);
  private vGainMul = new Float32Array(MAXV);
  private vTicks = new Float64Array(MAXV);
  private vArpN = new Uint16Array(MAXV);
  private vSweep = new Float32Array(MAXV);
  private vSweepN = new Uint16Array(MAXV);
  private vCpl = new Int16Array(MAXV).fill(-1);
  private vCplTicks = new Int16Array(MAXV);
  private vAmp = new Float32Array(MAXV);
  private vLvl = new Float32Array(MAXV);
  private vHarsh = new Float32Array(MAXV);
  private vHz = new Float32Array(MAXV);
  private vSound = new Uint8Array(MAXV);
  /** Samples left of this voice's hold on the whole wire. */
  private vPauseS = new Float64Array(MAXV);
  private vRank = new Uint8Array(MAXV);
  // bit state
  private vPh = new Float64Array(MAXV);
  private vInc = new Float64Array(MAXV);
  private vW = new Float32Array(MAXV);
  private vPh2 = new Float64Array(MAXV);
  private vInc2 = new Float64Array(MAXV);
  private vND = new Float32Array(MAXV);
  private vNPh = new Float64Array(MAXV);
  private vNInc = new Float64Array(MAXV);
  private vNAcc = new Float32Array(MAXV);
  private vLfsr = new Uint16Array(MAXV);
  private vShort = new Uint8Array(MAXV);
  private vNOut = new Uint8Array(MAXV);
  private vBit = new Uint8Array(MAXV);
  private vXor = new Uint8Array(MAXV);
  private vLatch = new Uint8Array(MAXV);

  // the scan
  private ring = new Uint8Array(23);
  private sched = new Int16Array(23);
  private held = new Int16Array(23);
  private vCount = new Uint8Array(MAXV);
  private act = new Int16Array(MAXV);
  private na = 0;
  private ui = new Int16Array(MAXV);
  private nu = 0;
  private vInAct = new Uint8Array(MAXV);
  private dirty = true;
  private rot = 0;
  private pos = 0;
  private slotLeft = 1;
  private xorRun = 0;
  private lastRole = 0;
  private dc = 0;
  private wireHigh = 1;
  private drumTurn = 0;

  // output stage
  private c1L = 0;
  private c2L = 0;
  private c1R = 0;
  private c2R = 0;

  // DAC: pages played as a density of bits
  private dacVoice = -1;
  private dacAddr = 0;
  private dacLen = 0;
  private dacPos = 0;
  private dacInc = 0;
  private dacLevel = 0;
  private dacOwner = -1;
  private dacOwn = true;
  private dacAcc = 0;
  private dacDone = false;
  // capture
  private capRole = -1;
  private capAddr = 0;
  private capLen = 0;
  private capPos = 0;
  private capAcc = 0;
  private capCount = 0;
  private capDiv = 12;
  // Cross-Bus tap: the wire, one bit per line, into the ring at wireAt (−1: closed)
  private wireAt = -1;
  private wireLen = 0;
  private wireHead = CROSS_WIRE_DATA;
  /** Samples per bit (fractional) and how far into this bit we are. */
  private wireStep = 48000 / CROSS_WIRE_HZ;
  private wirePh = 0;
  /** Samples seen and high samples in this bit; bits packed so far in this byte. */
  private wireN = 0;
  private wireOnes = 0;
  private wireByte = 0;
  private wireBits = 0;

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
    this.units = ctx.units > 0 ? ctx.units : 1;
    this.tm = new TickMachine(MAXV, ctx.mem, ctx.poked, ctx.seed ^ 0x71d);
    const n = this.units;
    this.capacity = n;
    const pf = Math.max(1, Math.round((TINWHISKER_DESC.pressureFree * n) / 23));
    this.pool = new UnitPool({
      units: n,
      tiers: TINWHISKER_DESC.tiers,
      keeperUnits: Math.min(TINWHISKER_DESC.keeperUnits, n),
      pressureFree: pf,
      permanentUnits: TINWHISKER_DESC.permanentUnits,
      maxVoices: MAXV,
      tickHz: 60,
    });
    this.ring = new Uint8Array(n);
    this.sched = new Int16Array(n).fill(-1);
    this.held = new Int16Array(n);
    this.layRing(n);
    this.capDiv = Math.max(1, Math.round(this.sr / CAPTURE_HZ));
    this.wireStep = this.sr / CROSS_WIRE_HZ;
    this.rng = (0x9e3779b9 ^ (ctx.seed * 2654435761)) | 1;
    for (let v = 0; v < MAXV; v++) this.vLfsr[v] = 0x4001 + v;
    this.updateTickRate();
    this.gTicks = 0;
  }

  // ───────────────────────────── helpers ─────────────────────────────

  /** Scatter: consecutive units land far apart round the scan (a stride near the golden section, coprime with the ring). */
  private layRing(n: number): void {
    this.units = n;
    if (n <= 0) return;
    let stride = Math.max(1, Math.round(n * 0.382));
    for (;;) {
      let a = stride;
      let b = n;
      while (b !== 0) {
        const t = a % b;
        a = b;
        b = t;
      }
      if (a === 1) break;
      stride++;
    }
    for (let u = 0; u < n; u++) this.ring[u] = (u * stride) % n;
    if (this.pos >= n) this.pos = 0;
  }

  private hdr(f: number): number {
    return this.mem[this.base + W_HEADER + f];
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
    const base = this.hdr(WHH.tickMode) < 128 ? 60 : 50;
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
    return (decEnum(this.hdr(WHH.kit), 3) + this.kitSel) % 3;
  }

  /** Patch byte base for a role on the current kit. */
  private patchFor(role: number): number {
    const prole = this.mem[this.base + W_ROLEMAP + (role % 10)] % 10;
    return this.base + W_PATCHES + (this.kit() * 10 + prole) * W_PATCH_BYTES;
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
    this.vStamp[v] = ++this.stamp;
    this.vDelay[v] = 0;
    this.vBaseHz[v] = 220;
    this.vGlide[v] = 0;
    this.vLogHz[v] = Math.log(220);
    this.vStrength[v] = 0;
    this.vEnv[v] = 0;
    this.vSus[v] = 0;
    this.vSusH[v] = 0;
    this.vGainMul[v] = 1;
    this.vTicks[v] = 0;
    this.vArpN[v] = 0;
    this.vSweep[v] = 0;
    this.vSweepN[v] = 0;
    this.vCpl[v] = -1;
    this.vCplTicks[v] = 0;
    this.vAmp[v] = 0;
    this.vLvl[v] = 0;
    this.vHarsh[v] = 0;
    this.vHz[v] = 220;
    this.vSound[v] = 0;
    this.vPauseS[v] = 0;
    this.vPh[v] = 0;
    this.vInc[v] = 0;
    this.vW[v] = 0;
    this.vPh2[v] = 0.5;
    this.vInc2[v] = 0;
    this.vND[v] = 0;
    this.vNPh[v] = 0;
    this.vNInc[v] = 0.2;
    this.vNAcc[v] = 0;
    this.vShort[v] = 0;
    this.vNOut[v] = 0;
    this.vBit[v] = 0;
    this.vXor[v] = 0;
    this.vLatch[v] = 0;
    this.tm.stop(v);
    this.dirty = true;
  }

  private finalize(v: number): void {
    if (this.vInPool[v]) this.pool.release(v);
    this.vInPool[v] = 0;
    this.vOn[v] = 0;
    this.vAmp[v] = 0;
    this.vLvl[v] = 0;
    this.vSound[v] = 0;
    this.vPauseS[v] = 0;
    this.xorRun ^= this.vLatch[v];
    this.vLatch[v] = 0;
    this.tm.stop(v);
    for (let u = 0; u < MAXV; u++) if (this.vCpl[u] === v) this.vCpl[u] = -1;
    if (this.dacVoice === v) this.dacVoice = -1;
    this.dirty = true;
  }

  private beginRelease(v: number): void {
    if (this.vReleasing[v]) return;
    this.vReleasing[v] = 1;
    this.tm.release(v);
  }

  // ───────────────────────────── programs ─────────────────────────────

  private startProgram(v: number, role: number, pitchHz: number, strength: number, decayMul: number, gainMul: number): void {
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
    this.vGainMul[v] = gainMul;
    this.vArpN[v] = 0;
    this.vSweep[v] = 0;
    this.vSweepN[v] = 0;
    const holds = this.mem[TickMachine.slotBase(programSlotFor(this.half, role))] !== 0;
    const isKeeper = this.vInPool[v] === 1 && this.pool.keeper[v] === 1;
    this.vOneShot[v] = this.vHeld[v] || isKeeper ? -1 : holds ? Math.max(1, this.hdr(WHH.oneShotHold)) : Math.round(this.tickHz * 10);
    this.vTicks[v] = 0;
    this.dirty = true;
    if (this.vDelay[v] > 0) {
      this.vTicks[v] = this.spt;
      return;
    }
    this.vPh[v] = 0;
    this.voiceTick(v, true);
    this.vTicks[v] = this.spt;
    if (this.vOn[v]) this.callForWire(v, role, strength);
  }

  /** Drum mode: a drum with a slot to its name stops the music for its patch's ticks. */
  private callForWire(v: number, role: number, strength: number): void {
    const kind = this.vKind[v];
    if (kind !== K_NORMAL && kind !== K_SUB) return;
    if (decEnum(this.hdr(WHH.drumMode), 2) !== 0 || strength < PAUSE_MIN_STRENGTH) return;
    if (!this.vSound[v] || !this.vInPool[v] || this.pool.units[v] === 0 || this.pool.suspended[v] > 0) return;
    const ticks = this.mem[this.patchFor(role) + WPF.pause] & 15;
    if (ticks === 0) return;
    // Fewer slots, a shorter stop (a Thin hit is half of one). The Keeper's three, and the anchor's X, are as good as Full.
    const own = this.pool.units[v];
    const f = this.pool.keeper[v] || kind === K_SUB || own >= 4 ? 1 : own >= 2 ? 0.75 : 0.5;
    this.vPauseS[v] = Math.max(1, Math.round(ticks * f)) * this.spt;
    this.vRank[v] = role === Role.Kick ? 3 : role === Role.Snare || role === Role.Tom ? 2 : 1;
    this.dirty = true;
  }

  /** The drum holding the wire now (kick over snare and tom over the rest; newest breaks ties). */
  private pickDrum(): number {
    let best = -1;
    for (let v = 0; v < MAXV; v++) {
      if (!this.vOn[v] || this.vPauseS[v] <= 0) continue;
      if (best < 0 || this.vRank[v] > this.vRank[best] || (this.vRank[v] === this.vRank[best] && this.vStamp[v] > this.vStamp[best])) best = v;
    }
    return best;
  }

  /** A second drum on the wire at the same moment: the two split it, 2:1 to the higher (a kick and snare together are both there). */
  private pickSecond(first: number): number {
    if (first < 0) return -1;
    let best = -1;
    for (let v = 0; v < MAXV; v++) {
      if (!this.vOn[v] || this.vPauseS[v] <= 0 || v === first) continue;
      if (best < 0 || this.vRank[v] > this.vRank[best] || (this.vRank[v] === this.vRank[best] && this.vStamp[v] > this.vStamp[best])) best = v;
    }
    return best;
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
      // An echo waiting in its spare slot.
      this.vDelay[v]--;
      this.vW[v] = 0;
      this.vND[v] = 0;
      this.vLvl[v] = 0;
      this.vSound[v] = 0;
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
    const tb = hb + W_TIMBRE + (tm.timbre[v] & 15) * 4;
    const widthOv = mem[tb];
    const nOv = mem[tb + 1] & 3;
    const arp = mem[tb + 2] & 7;
    const toneMix = mem[tb + 3] / 255;
    const po = this.vPatch[v];
    const role = this.vRole[v];
    const prole = po >= 0 && role === this.vHome[v] ? PATCH_SLOT_ROLE[po & 7] : mem[hb + W_ROLEMAP + (role % 10)] % 10;
    const pb = hb + W_PATCHES + (this.kit() * 10 + prole) * W_PATCH_BYTES;

    const inPool = this.vInPool[v] === 1;
    const kind = this.vKind[v];
    const pool = this.pool;
    const isKeeper = inPool && pool.keeper[v] === 1;
    const own = inPool ? pool.units[v] - pool.borrowed[v] : 0;
    // Tier from own slots: 2 Full (4, or the Keeper's 3), 1 Medium (2), 0 Thin (1).
    const tier = isKeeper || own >= 4 ? 2 : own >= 2 ? 1 : 0;

    // Harshness moves the pulse width between the patch's two; a timbre may force one from the width table.
    let h = (tm.harsh[v] > this.vSusH[v] * 255 ? tm.harsh[v] / 255 : this.vSusH[v]) + (this.vStrength[v] - 0.5) * 0.2;
    h = h < 0 ? 0 : h > 1 ? 1 : h;
    this.vHarsh[v] = h;
    const wLo = dWidth(mem[pb + WPF.width]);
    let w = wLo + (dWidth(mem[pb + WPF.widthHi]) - wLo) * h;
    if (widthOv < 8) w = dWidth(mem[hb + W_WIDTHS + widthOv]);
    else w *= 1 + decUnit(mem[pb + WPF.pwm]) * 0.6 * this.lfoVal;

    // Level. A bit has no gain: the level becomes the pulse's width and the noise's density.
    const dm = tm.decayMul[v] > 0.05 ? tm.decayMul[v] : 0.05;
    const tickHz = this.tickHz;
    const held = this.vHeld[v] === 1 || isKeeper;
    if (held) this.vEnv[v] *= Math.exp(-6.907755 / (decExp(mem[pb + WPF.strikeDecay], 0.03, 8) * tickHz * dm));
    const env = held ? (this.vEnv[v] > this.vSus[v] ? this.vEnv[v] : this.vSus[v]) : this.vEnv[v];
    const prog = tm.level[v] / 255;
    let lvl = prog * env * decRange(mem[pb + WPF.trim], 0, 2) * this.vGainMul[v] * this.roleLvl[role];
    lvl = lvl > 1 ? 1 : lvl;
    if (kind === K_UI) lvl = prog * env;
    const tone = lvl * toneMix;
    const cp = this.vCpl[v];
    const coupled = cp >= 0 && this.vOn[cp] === 1;
    let W = tone > 0.004 ? w * tone : 0;
    if (W > 0) {
      if (coupled && W < COUPLED_MIN_WIDTH) W = COUPLED_MIN_WIDTH;
      W = W < 1 / 256 ? 1 / 256 : W > 255 / 256 ? 255 / 256 : W;
    }

    // Noise: its level is how many noise bits reach the wire.
    const pNoise = decEnum(mem[pb + WPF.noise], 3);
    const nMode = nOv === 3 ? 0 : nOv !== 0 ? nOv : pNoise === 0 ? 1 : pNoise;
    const bed = decUnit(mem[pb + WPF.noiseBed]);
    const nLvl = tm.noise[v] / 255 > bed ? tm.noise[v] / 255 : bed;
    let nd = nMode !== 0 && kind !== K_UI ? lvl * nLvl * decRange(mem[pb + WPF.noiseTrim], 0, 2) : 0;
    if (kind === K_ECHO) {
      const en = tone * decUnit(this.hdr(WHH.echoNoise));
      if (en > nd) nd = en;
    }
    nd = nd > 1 ? 1 : nd < 0.002 ? 0 : nd;

    // Pitch, in semitones from the requested note: program, patch sweep, octave, arpeggio.
    const track = decUnit(mem[pb + WPF.track]);
    const fixed = decExp(mem[pb + WPF.fixedHz], 20, 4000);
    let lhz = Math.log(this.vBaseHz[v] > 8 ? this.vBaseHz[v] : 8);
    if (track < 0.999) lhz = Math.log(fixed) + (lhz - Math.log(fixed)) * track;
    const sweepTicks = mem[pb + WPF.sweepTicks] & 63;
    if (sweepTicks === 0 || this.vSweepN[v] < sweepTicks) {
      this.vSweepN[v]++;
      let sw = this.vSweep[v] + dSweep(mem[pb + WPF.sweep]);
      sw = sw > 48 ? 48 : sw < -48 ? -48 : sw;
      this.vSweep[v] = sw;
    }
    let semis = tm.pitch[v] + this.vSweep[v] + 12 * dOctave(mem[pb + WPF.octave]);
    if (arp !== 0) {
      const rate = 1 + (this.hdr(WHH.arpRate) & 7);
      const step = ((this.vArpN[v] / rate) | 0) & 3;
      semis += dInterval(mem[hb + W_INTERVALS + (mem[hb + W_ARPS + arp * 4 + step] & 7)]);
    }
    if (this.vArpN[v] < 65535) this.vArpN[v]++;
    if (tier === 0) semis = Math.round(semis);
    else semis += (this.lfoVal * decRange(mem[pb + WPF.vibCents], 0, 60)) / 100;
    const lt = lhz + (semis * Math.LN2) / 12;
    // Glide (Sustain): stepped at tick rate, in log pitch.
    const gl = this.vGlide[v];
    const lc = first || gl <= 0 ? lt : this.vLogHz[v] + (lt - this.vLogHz[v]) * (1 - Math.exp(-1 / (gl * tickHz)));
    this.vLogHz[v] = lc;
    let hz = Math.exp(lc);
    if (!(hz > 8)) hz = 8;
    else if (hz > MAX_HZ) hz = MAX_HZ;
    // A bit can't be high-passed: a bass voice without the sub goes up an octave instead (Auto-Engineer).
    if (role === Role.Bass && this.vSubAllowed[v] === 0 && hz < 120) hz *= hz < 60 ? 4 : 2;

    this.vHz[v] = hz;
    this.vInc[v] = hz / this.sr;
    this.vW[v] = W;
    this.vND[v] = nd;
    let nHz = decExp(mem[pb + WPF.noiseHz], 30, 48000) * Math.exp((lt - Math.log(fixed)) * decUnit(mem[pb + WPF.noiseTrack]));
    if (!(nHz > 1)) nHz = 1;
    const nInc = nHz / this.sr;
    this.vNInc[v] = nInc > 1 ? 1 : nInc;
    this.vShort[v] = nMode === 2 ? 1 : 0;
    this.vXor[v] = kind !== K_UI && (decEnum(this.hdr(WHH.mix), 2) === 1 || (mem[pb + WPF.xor] & 1) === 1) ? 1 : 0;

    // Fusion: a fused Full voice merges a second, slightly detuned pulse train into its own, on spare slots if it can.
    if (inPool && kind === K_NORMAL && this.vFused[v] && tier === 2 && held && W > 0) {
      const k = this.hdr(WHH.stackSlots) & 3;
      if (pool.borrowed[v] === 0 && k > 0 && pool.stage === Pressure.Abundant && pool.countFree() >= pool.cfg.pressureFree + k) pool.borrow(v, k);
      else if (pool.borrowed[v] > 0 && pool.stage !== Pressure.Abundant) pool.returnBorrowed(v);
      this.vInc2[v] = this.vInc[v] * Math.pow(2, decRange(mem[pb + WPF.stackCents], 0, 40) / 1200);
    } else {
      if (inPool && pool.borrowed[v] > 0 && kind === K_NORMAL) pool.returnBorrowed(v);
      this.vInc2[v] = 0;
    }

    const lv = tone > nd ? tone : nd;
    this.vLvl[v] = lv;
    const sounding = W > 0 || nd > 0 || this.dacVoice === v ? 1 : 0;
    this.vSound[v] = sounding;
    if (!sounding) this.vPauseS[v] = 0; // the wire goes back as soon as the drum has nothing left to say
    this.dirty = true;
  }

  // ───────────────────────────── the scan ─────────────────────────────

  /** Who holds each turn of the scan, from the pool's owners. Runs when anything changes; no allocation. */
  private schedule(): void {
    this.dirty = false;
    const pool = this.pool;
    if (pool.n !== this.units) this.layRing(pool.n);
    const n = this.units;
    const owner = pool.owner;
    const sched = this.sched;
    const heldList = this.held;
    const count = this.vCount;
    const ring = this.ring;
    const vOn = this.vOn;
    const vSound = this.vSound;
    count.fill(0);
    sched.fill(-1);
    let h = 0;
    for (let u = 0; u < n; u++) {
      const o = owner[u];
      if (o >= 0 && o < MAXV && vOn[o] && vSound[o]) heldList[h++] = o;
    }
    // Stage 3 and up: the slots rotate, one voice on per tick, the Keeper's excepted.
    const rotating = pool.stage >= Pressure.Share;
    let j = 0;
    for (let u = 0; u < n; u++) {
      const o = owner[u];
      if (!(o >= 0 && o < MAXV && vOn[o] && vSound[o])) continue;
      let who = o;
      if (rotating && !pool.keeper[o]) {
        const r = heldList[(j + this.rot) % h];
        if (!pool.keeper[r]) who = r;
      }
      j++;
      sched[ring[u]] = who;
      count[who]++;
    }
    // Lend a share of the idle turns, evenly, in proportion to what each voice holds.
    if (h > 0) {
      const lend = decUnit(this.hdr(WHH.lend));
      let acc = 0;
      let k = 0;
      for (let p = 0; p < n; p++) {
        if (sched[p] >= 0) continue;
        acc += lend;
        if (acc >= 1) {
          acc -= 1;
          const who = heldList[k++ % h];
          sched[p] = who;
          count[who]++;
        }
      }
    }
    // Who needs their counters running: slot holders, the partners they XOR with, and UI blips (on top of the wire).
    let na = 0;
    let nu = 0;
    const inAct = this.vInAct;
    inAct.fill(0);
    const act = this.act;
    for (let v = 0; v < MAXV; v++) {
      if (!vOn[v]) continue;
      if (this.vKind[v] === K_UI) {
        if (vSound[v]) this.ui[nu++] = v;
      } else if (count[v] > 0 && !inAct[v]) {
        inAct[v] = 1;
        act[na++] = v;
        const c = this.vCpl[v];
        if (c >= 0 && vOn[c] && this.vKind[c] !== K_UI && !inAct[c]) {
          inAct[c] = 1;
          act[na++] = c;
        }
      }
    }
    this.na = na;
    this.nu = nu;
    // What the report and the Pressure engine hear: level × share of the wire. Drums on the wire have all of it.
    for (let v = 0; v < MAXV; v++) {
      if (!vOn[v]) continue;
      const share = this.vPauseS[v] > 0 || this.vKind[v] === K_UI ? 1 : n > 0 ? count[v] / n : 0;
      const a = this.vLvl[v] * share;
      this.vAmp[v] = a > 1 ? 1 : a;
      if (this.vInPool[v]) pool.loud[v] = this.vAmp[v];
    }
  }

  // ───────────────────────────── render ─────────────────────────────

  render(out: RoleBuffers, start: number, end: number, frame: ChipFrame): void {
    this.crunch = frame.crunch > 0 ? (frame.crunch < 1 ? frame.crunch : 1) : 0;
    const c = this.crunch;
    const c2 = c * c;
    const slotLen = 1 + (this.hdr(WHH.slotLen) & 7) + Math.round(decRange(this.hdr(WHH.slotCrunch), 0, 8) * c2);
    const jitter = decRange(this.hdr(WHH.jitter), 0, 8) * c2;
    const filth = decRange(this.hdr(WHH.filth), 0, 0.02) * c2 * c;
    this.wireHigh = decRange(this.hdr(WHH.trim), 0.5, 1.5);
    const kDc = 1 - Math.exp((-2 * Math.PI * decExp(this.hdr(WHH.dcHz), 5, 200)) / this.sr);
    let s = start;
    while (s < end) {
      if (this.gTicks <= 0) {
        this.globalTick();
        this.gTicks += this.spt;
      }
      let seg = Math.ceil(this.gTicks);
      if (seg > end - s) seg = end - s;
      let drum = this.pickDrum();
      for (let v = 0; v < MAXV; v++) {
        if (!this.vOn[v]) continue;
        if (drum < 0 || this.vPauseS[v] > 0 || this.vKind[v] === K_UI) {
          if (this.vTicks[v] <= 0) {
            this.voiceTick(v);
            if (!this.vOn[v]) continue;
            this.vTicks[v] += this.spt;
          }
          const n = Math.ceil(this.vTicks[v]);
          if (n < seg) seg = n;
        }
        if (this.vPauseS[v] > 0) {
          const n = Math.ceil(this.vPauseS[v]);
          if (n < seg) seg = n;
        }
      }
      drum = this.pickDrum();
      if (this.dirty || this.pool.n !== this.units) this.schedule();
      this.renderWire(out, s, s + seg, drum, slotLen, jitter, filth, kDc);
      for (let v = 0; v < MAXV; v++) {
        if (!this.vOn[v]) continue;
        if (drum < 0 || this.vPauseS[v] > 0 || this.vKind[v] === K_UI) this.vTicks[v] -= seg;
        if (this.vPauseS[v] > 0) {
          this.vPauseS[v] -= seg;
          if (this.vPauseS[v] <= 0) {
            this.vPauseS[v] = 0;
            this.dirty = true;
          }
        }
      }
      if (this.dacDone) this.endDac();
      this.gTicks -= seg;
      s += seg;
    }
    if (this.capRole >= 0) this.capture(out, start, end);
    this.clock += end - start;
  }

  private endDac(): void {
    const dv = this.dacVoice;
    this.dacDone = false;
    this.dacVoice = -1;
    this.dacOwner = -1;
    if (dv >= 0 && this.dacOwn) this.finalize(dv);
    this.dirty = true;
  }

  private globalTick(): void {
    this.updateTickRate();
    this.tm.mutiny = this.mem[HDR.corruptionStage] >= 4;
    this.pool.tick();
    if (this.pool.stage >= Pressure.Share) this.rot = (this.rot + 1) % 23;
    this.lfoPh += decExp(this.hdr(WHH.lfoRate), 0.5, 12) / this.tickHz;
    if (this.lfoPh >= 1) this.lfoPh -= Math.floor(this.lfoPh);
    this.lfoVal = Math.sin(2 * Math.PI * this.lfoPh);
    if (this.stress && this.pool.countFree() > 0) this.stressFill();
    this.dirty = true;
  }

  /** One sample of one voice's counters: leaves its bit in vBit. */
  private step(v: number): void {
    let ph = this.vPh[v] + this.vInc[v];
    if (ph >= 1) ph -= 1;
    this.vPh[v] = ph;
    const w = this.vW[v];
    let bit = ph < w ? 1 : 0;
    const inc2 = this.vInc2[v];
    if (inc2 > 0) {
      let ph2 = this.vPh2[v] + inc2;
      if (ph2 >= 1) ph2 -= 1;
      this.vPh2[v] = ph2;
      if (ph2 < w) bit = 1; // fusion: one merged pulse train
    }
    const nd = this.vND[v];
    if (nd > 0) {
      let np = this.vNPh[v] + this.vNInc[v];
      if (np >= 1) {
        np -= 1;
        let l = this.vLfsr[v] || 1;
        if (this.vShort[v]) l = ((l << 1) | (((l >> 6) ^ (l >> 5)) & 1)) & 0x7f;
        else l = ((l << 1) | (((l >> 14) ^ (l >> 13)) & 1)) & 0x7fff;
        if (l === 0) l = 1;
        this.vLfsr[v] = l;
        this.vNOut[v] = l & 1;
      }
      this.vNPh[v] = np;
      let acc = this.vNAcc[v] + nd;
      if (acc >= 1) {
        acc -= 1;
        if (this.vNOut[v]) bit ^= 1;
      }
      this.vNAcc[v] = acc;
    }
    if (v === this.dacVoice) {
      if (this.dacPos >= this.dacLen) this.dacDone = true;
      else {
        const off = ((this.dacAddr - DAC_BASE + (this.dacPos | 0)) % (DAC_PAGES * DAC_PAGE) + DAC_PAGES * DAC_PAGE) % (DAC_PAGES * DAC_PAGE);
        const x = (((this.mem[DAC_BASE + off] - 128) / 128) * this.dacLevel + 1) * 0.5;
        const acc = this.dacAcc + x;
        bit = acc >= 1 ? 1 : 0;
        this.dacAcc = bit ? acc - 1 : acc;
        this.dacPos += this.dacInc;
      }
    }
    this.vBit[v] = bit;
  }

  /**
   * The wire: one bit a sample. Goes to the role buffer of whoever drove it, minus the coupling capacitor's slow
   * offset. Two levels at any instant, whatever happens above.
   */
  private renderWire(out: RoleBuffers, a: number, b: number, drum: number, slotLen: number, jitter: number, filth: number, kDc: number): void {
    const na = this.na;
    const nu = this.nu;
    const hi = this.wireHigh;
    let dc = this.dc;
    let role = this.lastRole;
    let L = out[role * 2];
    let R = out[role * 2 + 1];
    if (drum < 0 && na === 0 && nu === 0) {
      // Nothing on the wire: only the capacitor settling.
      if (this.wireAt >= 0) this.tapLow(b - a);
      if (dc > -1e-5 && dc < 1e-5) {
        this.dc = 0;
        return;
      }
      for (let i = a; i < b; i++) {
        dc -= dc * kDc;
        const y = -dc;
        L[i] += y;
        R[i] += y;
      }
      this.dc = dc;
      return;
    }
    const act = this.act;
    const ui = this.ui;
    const sched = this.sched;
    const vBit = this.vBit;
    const n = this.units;
    let pos = this.pos;
    let left = this.slotLeft;
    let xorRun = this.xorRun;
    const drum2 = this.pickSecond(drum);
    let turn = this.drumTurn;
    const tap = this.wireAt >= 0;
    for (let i = a; i < b; i++) {
      if (--left <= 0) {
        pos = pos + 1 >= n ? 0 : pos + 1;
        left = jitter > 0 ? slotLen + ((this.rand() * jitter) | 0) : slotLen;
      }
      let bit = xorRun;
      if (drum >= 0) {
        this.step(drum);
        let who = drum;
        if (drum2 >= 0) {
          this.step(drum2);
          if (turn === 2) who = drum2;
          turn = turn === 2 ? 0 : turn + 1;
        }
        bit = vBit[who];
        const r = this.vRole[who];
        if (r !== role) {
          role = r;
          L = out[r * 2];
          R = out[r * 2 + 1];
        }
      } else {
        for (let k = 0; k < na; k++) this.step(act[k]);
        const o = sched[pos];
        if (o >= 0) {
          let own = vBit[o];
          const cp = this.vCpl[o];
          if (cp >= 0 && this.vOn[cp]) own ^= vBit[cp];
          if (this.vXor[o]) {
            xorRun ^= own ^ this.vLatch[o];
            this.vLatch[o] = own;
            bit = xorRun;
          } else bit = own;
          const r = this.vRole[o];
          if (r !== role) {
            role = r;
            L = out[r * 2];
            R = out[r * 2 + 1];
          }
        }
      }
      for (let k = 0; k < nu; k++) {
        this.step(ui[k]);
        bit ^= vBit[ui[k]];
      }
      if (filth > 0 && this.rand() < filth) bit ^= 1;
      if (tap) this.tap(bit);
      const raw = bit ? hi : 0;
      dc += (raw - dc) * kDc;
      const y = raw - dc;
      L[i] += y;
      R[i] += y;
    }
    this.pos = pos;
    this.slotLeft = left;
    this.xorRun = xorRun;
    this.drumTurn = turn;
    this.lastRole = role;
    this.dc = dc;
  }

  /** One sample of the wire into the Cross-Bus tap: a bit per line is the majority of that line's samples. */
  private tap(bit: number): void {
    this.wireN++;
    this.wireOnes += bit;
    if (++this.wirePh >= this.wireStep) {
      this.wirePh -= this.wireStep;
      this.tapBit(this.wireOnes * 2 > this.wireN ? 1 : 0);
    }
  }

  /** `n` samples of a silent wire. */
  private tapLow(n: number): void {
    for (let k = 0; k < n; k++) {
      this.wireN++;
      if (++this.wirePh >= this.wireStep) {
        this.wirePh -= this.wireStep;
        this.tapBit(this.wireOnes * 2 > this.wireN ? 1 : 0);
      }
    }
  }

  /** Pack a bit; every eighth one goes out as a byte. The head is ours, never read back from memory. */
  private tapBit(bit: number): void {
    this.wireN = 0;
    this.wireOnes = 0;
    this.wireByte |= bit << this.wireBits;
    if (++this.wireBits < 8) return;
    const at = this.wireAt;
    const m = this.mem;
    m[at + this.wireHead] = this.wireByte;
    const h = this.wireHead + 1;
    this.wireHead = h < this.wireLen ? h : CROSS_WIRE_DATA;
    m[at + 1] = this.wireHead;
    m[at] = CROSS_WIRE_MAGIC;
    this.wireByte = 0;
    this.wireBits = 0;
  }

  /**
   * Cross-Bus: the ring the wire is tapped into, [start, end); start < 0 closes it (and marks it closed). Tin Whisker
   * writes only that ring, and at most 256 bytes of it (byte 1 is the head).
   */
  setCrossBus(start: number, end: number, _amount: number): void {
    if (this.wireAt >= 0 && this.mem) this.mem[this.wireAt] = 0;
    const a = Math.floor(start);
    const b = Math.min(Math.floor(end), 0x10000, a + 256);
    const ok = a >= 0 && b - a >= CROSS_WIRE_DATA + 1;
    this.wireAt = ok ? a : -1;
    this.wireLen = ok ? b - a : 0;
    this.wireHead = CROSS_WIRE_DATA;
    this.wirePh = 0;
    this.wireN = 0;
    this.wireOnes = 0;
    this.wireByte = 0;
    this.wireBits = 0;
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

  /** Output stage: the speaker cone, a gentle two-pole low-pass that opens with Crunch. Bare wire: nothing at all. */
  outputStage(l: Float32Array, r: Float32Array, start: number, end: number, crunch: number): void {
    if (decEnum(this.hdr(WHH.cone), 2) !== 0) {
      this.c1L = this.c2L = this.c1R = this.c2R = 0;
      return;
    }
    const c = crunch < 0 ? 0 : crunch > 1 ? 1 : crunch;
    const f0 = decExp(this.hdr(WHH.coneHz), 800, 18000);
    const f1 = decExp(this.hdr(WHH.coneCrushHz), 800, 18000);
    const k = 1 - Math.exp((-2 * Math.PI * (f0 + (f1 - f0) * c)) / this.sr);
    let a1 = this.c1L;
    let a2 = this.c2L;
    let b1 = this.c1R;
    let b2 = this.c2R;
    for (let i = start; i < end; i++) {
      a1 += (l[i] - a1) * k;
      a2 += (a1 - a2) * k;
      l[i] = a2;
      b1 += (r[i] - b1) * k;
      b2 += (b1 - b2) * k;
      r[i] = b2;
    }
    if (!(a2 - a2 === 0) || !(b2 - b2 === 0) || !(a1 - a1 === 0) || !(b1 - b1 === 0)) a1 = a2 = b1 = b2 = 0;
    this.c1L = a1;
    this.c2L = a2;
    this.c1R = b1;
    this.c2R = b2;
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
      // A live voice re-claimed at a higher tier (a fusion, or a Mass grown past Full): its trains merge.
      if (this.vInPool[v] && !keeper && tier === Tier.Full && this.pool.want[v] < Tier.Full) this.vFused[v] = 1;
      if (this.vInPool[v]) this.pool.setKeeper(v, keeper, tier, priority);
      this.vHome[v] = rl;
      if (!this.vRecipe[v]) this.vRole[v] = rl;
      this.dirty = true;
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
    void pan; // one wire, one speaker
    void attackSoft; // a bit is on or off
    const rl = (role >>> 0) % 10;
    const hz = pitchHz > 10 && pitchHz < 12000 ? pitchHz : pitchHz >= 12000 ? 12000 : pitchHz > 0 ? 10 : 220;
    const blip = isUiBlipId(id);
    const cap = blip ? UI_MAX_STRENGTH * decUnit(this.hdr(WHH.blipLevel)) : 1;
    const st = strength > 0 ? (strength < cap ? strength : cap) : 0;
    const dm = decayMul > 0.1 ? (decayMul < 8 ? decayMul : 8) : decayMul > 0 ? 0.1 : 1;
    let v = this.find(id);
    if (echo && !blip) {
      // A thinner, noisier copy in one spare slot. No spare slot: no echo.
      if (this.pool.countFree() >= 1 && this.freeSlots() > ECHO_SLOT_RESERVE) {
        const e = this.alloc();
        if (e >= 0) {
          const visitor = v >= 0 && this.vInPool[v] === 1 && this.pool.visitor[v] === 1;
          this.initVoice(e, -(1e6 + (this.echoCounter++ % 1e6)), rl, K_ECHO);
          this.vInPool[e] = 1;
          this.pool.claim(e, Tier.Thin, -1, false, visitor);
          this.vDelay[e] = this.hdr(WHH.echoDelay) & 31;
          this.startProgram(e, rl, hz, st, dm, decUnit(this.hdr(WHH.echoLevel)));
        }
      }
      return;
    }
    if (v < 0 && blip) {
      v = this.alloc();
      if (v < 0) return;
      this.initVoice(v, id, rl, K_UI);
      this.startProgram(v, rl, hz, st, dm, 1);
      return;
    }
    if (v < 0) {
      this.claim(id, Tier.Medium, 0, rl as Role, false, false);
      v = this.find(id);
      if (v < 0) return;
    }
    if (this.vReleasing[v]) return;
    // The anchor's X: a second role struck with a running recipe takes a one-slot sub-voice.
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
          this.startProgram(s, rl, hz, st, dm, 1);
        }
        return;
      }
    }
    this.startProgram(v, rl, hz, st, dm, 1);
  }

  sustain(id: number, pitchHz: number, level: number, harshness: number, pan: number, glide: number): void {
    void pan;
    const v = this.find(id);
    if (v < 0) return;
    this.vHeld[v] = 1;
    this.vOneShot[v] = -1;
    const hz = pitchHz > 10 && pitchHz < 12000 ? pitchHz : pitchHz >= 12000 ? 12000 : pitchHz > 0 ? 10 : this.vBaseHz[v];
    this.vBaseHz[v] = hz;
    this.vGlide[v] = glide > 0 ? (glide < 4 ? glide : 4) : 0;
    this.vSus[v] = level > 0 ? (level < 1 ? level : 1) : 0;
    this.vSusH[v] = harshness > 0 ? (harshness < 1 ? harshness : 1) : 0;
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
    if (d < decUnit(this.hdr(WHH.xorDepth))) return;
    const t = durationS > 0 ? (durationS < 4 ? durationS : 4) : 0.1;
    const ticks = Math.max(1, Math.round(t * this.tickHz * (0.5 + d)));
    this.vCpl[a] = b;
    this.vCpl[b] = a;
    this.vCplTicks[a] = ticks;
    this.vCplTicks[b] = ticks;
    this.dirty = true;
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

  /** Role level and mute, at source (a bit has no gain, and the bus can't split a single wire): width and density scale. */
  setRoleLevel(role: number, level: number, muted: boolean): void {
    const r = role | 0;
    if (r < 0 || r >= 10) return;
    const l = Number.isFinite(level) ? (level > 0 ? (level < 1.5 ? level : 1.5) : 0) : 1;
    this.roleLvl[r] = muted ? 0 : l;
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

  /** Stress mode: held leads and pads on every slot. */
  private stressFill(): void {
    const notes = STRESS_NOTES;
    const lvl = decUnit(this.hdr(WHH.stressLevel));
    for (let n = 0; n < 23 && this.pool.countFree() > 0; n++) {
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
      this.startProgram(s, role, notes[k], 0.4, 1, 1);
    }
  }

  setHold(on: boolean): void {
    this.hold = on;
  }

  reset(): void {
    for (let v = 0; v < MAXV; v++) {
      this.vOn[v] = 0;
      this.vInPool[v] = 0;
      this.vPauseS[v] = 0;
      this.vLatch[v] = 0;
      this.vSound[v] = 0;
      this.vCpl[v] = -1;
      this.tm.stop(v);
    }
    this.pool.reset();
    this.stress = false;
    this.dacVoice = -1;
    this.dacOwner = -1;
    this.dacDone = false;
    this.capRole = -1;
    this.xorRun = 0;
    this.dc = 0;
    this.pos = 0;
    this.slotLeft = 1;
    this.na = 0;
    this.nu = 0;
    this.sched.fill(-1);
    this.dirty = true;
    this.c1L = this.c2L = this.c1R = this.c2R = 0;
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

  /** DAC pages played as a density of bits: through a live voice (rim memory), or a 2-slot voice of its own. */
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
    this.dacAcc = 0;
    this.dacDone = false;
    const rate = rateHz > 500 ? (rateHz < 48000 ? rateHz : 48000) : 8000;
    this.dacInc = rate / this.sr;
    this.dacLevel = level > 0 ? (level < 1 ? level : 1) : 0;
    this.dacOwner = id;
    this.vSound[s] = 1;
    this.vLvl[s] = this.dacLevel > this.vLvl[s] ? this.dacLevel : this.vLvl[s];
    this.dirty = true;
  }

  // ───────────────────────────── report ─────────────────────────────

  writeReport(report: Float64Array, voiceBase: number, maxVoices: number): number {
    const pool = this.pool;
    pool.measure();
    report[RH.pressure] = pool.stage;
    report[RH.pool] = pool.pool;
    report[RH.free] = pool.free;
    report[RH.waiting] = pool.waiting;
    const drum = this.pickDrum();
    report[RH.noiseOwner] = drum >= 0 && this.vND[drum] > 0 ? this.vId[drum] : -1;
    report[RH.dacOwner] = this.dacOwner;
    let echoes = 0;
    for (let v = 0; v < MAXV; v++) if (this.vOn[v] && this.vKind[v] === K_ECHO) echoes++;
    report[RH.echoCount] = echoes;
    // The strip shows the slots rotating at stage 3 and up.
    const shift = pool.stage >= Pressure.Share ? this.rot : 0;
    const n = pool.n;
    for (let u = 0; u < this.capacity; u++) {
      const ow = pool.owner[u];
      const idx = this.unitOffset + (u < n ? (u + shift) % n : u);
      if (idx >= 23) continue;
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

  /** Time slots held by voices. */
  unitsInUse(): number {
    return this.pool.n - this.pool.countFree();
  }

  has(id: number): boolean {
    return this.find(id) >= 0;
  }

  /** The drum holding the whole wire right now, as a socket id, or −1 (diagnostic/tests). */
  get wireHolder(): number {
    const d = this.pickDrum();
    return d >= 0 ? this.vId[d] : -1;
  }
}

export const createTinWhisker = (): SoundChip => new TinWhisker();
