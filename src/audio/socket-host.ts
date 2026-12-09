/**
 * The Sound Socket host: the engine core shared by the AudioWorklet and the offline renderer.
 * Owns the chip, master bus, limiter and Contact Tick; drains the Note ring sample-accurately and
 * the Touch ring each quantum; handles socket-level ops; writes the Chip Report to all three report
 * triple buffers at the chip's tick rate; advances the audio clock; measures load.
 *
 * Signal path per quantum (design/23 §master bus):
 *   chip.render → role buffers → bus stages 1–6 → + Contact Tick → LIMITER (stage 7) → [recording
 *   tap] → master volume and fade (stage 8, gain ≤ 1) → output.
 *
 * Rule 4: after construction nothing here allocates, locks or waits.
 *
 * Hot-swap (15 §Hot-swap): Op.installChip lands on its sample (the Governor schedules it on a downbeat).
 * The host keeps a claim table of every live Governor voice (claim fields, patch slot, last Sustain), so
 * on a swap every voice is re-claimed on the incoming chip — held voices move across and keep sounding, the
 * Keeper keeps its kick. The swap plays a clunk (host-side, like the Contact Tick) and a short boot chime in the
 * new chip's own voice. The outgoing chip's voices are released and it keeps rendering for at most TAIL_END_S,
 * fading out, so its tails finish instead of being cut: it reads a private snapshot of Working Memory, and the
 * incoming chip's tables (images built at start-up) are written to live memory on the swap's own sample, so
 * neither chip ever reads the other's tables. Nothing allocates: the snapshot, images and buffers are preallocated.
 *
 * Déjà vu (13): a preallocated ring holds the last few seconds of the post-chip mix (after bus stage 6,
 * before the Contact Tick and the limiter). SocketOp.dejaVu replays the last bar over the live mix for
 * one bar, then lets go. The limiter still follows it.
 *
 * Load measurement: `now()` is injected. In AudioWorkletGlobalScope, Chrome doesn't reliably expose
 * `performance.now()`; the worklet passes `performance.now` when present, else `Date.now`
 * (1 ms resolution — the 1,000-quantum average stays meaningful because quantisation error averages
 * out, but the per-quantum peak is coarse). Underruns are estimated: a gap between consecutive
 * `processQuantum` calls longer than 3 quantum budgets counts as one (worklet only).
 */
import { REQ_SLOT, Op, RF, TF, RH, REPORT_VOICES_BASE, REPORT_MAX_VOICES, REPORT_VOICE_STRIDE, VF, CK, REPORT_SIZE } from '../core/protocol';
import type { SpscRing, TripleBuffer, SharedBlock } from '../core/channels';
import { Role, ROLE_COUNT, Tier, SoundChipId } from '../core/types';
import { MEM_SIZE, PATCH_A, PATCH_B, PROGRAM_BASE } from '../memory/map';
import { L as LAWS } from '../memory/tables';
import { decUnit } from '../memory/decode';
import type { SoundChip, ChipFrame, SoundChipFactory } from './socket';
import { MasterBus } from './bus';
import { ContactTick } from './contact-tick';
import { Limiter } from '../safety/limiter';
import { QUANTUM } from './quantum';
import { SOUND_CHIPS, SOUND_CHIP_INSTALLERS, soundChipRanges } from '../chips/sound';
import { isChipEditable } from '../memory/chip-edits';
import { SocketOp, BOOT_IDS } from './ids';

export interface HostChannels {
  shared: boolean;
  notes: SpscRing;
  touch: SpscRing;
  reportSim: TripleBuffer;
  reportMain: TripleBuffer;
  reportRender: TripleBuffer;
  clock: SharedBlock;
}

export interface SocketHostOptions {
  sampleRate: number;
  channels: HostChannels;
  mem: Uint8Array;
  poked: Uint8Array;
  /** Millisecond clock for load measurement. */
  now?: () => number;
  seed?: number;
  chipId?: number;
  /** Extra chip factories (tests); falls back to the registry. */
  factories?: Partial<Record<number, SoundChipFactory>>;
  /** First-run master volume (0..1). */
  volume?: number;
  /** Phone speaker voicing on at start (coarse pointer). */
  phoneMode?: boolean;
}

const WAKE_IDS = [-5001, -5002, -5003, -5004] as const;
/** Requests waiting for their sample (the ring is FIFO; the Sim writes future-timed Strikes, so the host re-orders). */
const PEND_MAX = 2048;
const FIELD_MAX = 9;
/** Claim table: live Governor voices the host re-claims on a hot-swap. */
const CLAIM_MAX = 256;
/** Déjà vu ring: up to this many seconds (a bar longer than this replays its last part). */
const DEJAVU_MAX_S = 6;
/** Boot chime: notes (× root), spacing and length. */
/** Outgoing chip's tail after a hot-swap: full level for this long… */
const TAIL_HOLD_S = 0.25;
/** …then a fade, gone by this long (a bound on the double render, and on what can outlast the swap). */
const TAIL_END_S = 0.6;
/** Quieter than this for TAIL_QUIET_S, and the tail ends early. */
const TAIL_QUIET = 1e-4;
const TAIL_QUIET_S = 0.05;

const BOOT_STEPS = [1, 1.5, 2, 3] as const;
const BOOT_STEP_S = 0.075;
const BOOT_NOTE_S = 0.45;
const BOOT_LEVEL = 0.42;
/** Clunk: a low thump plus a short click, host-side (no chip, no units). */
const CLUNK_HZ = 58;
const CLUNK_LEVEL = 0.32;

type ChipWithKit = SoundChip & { setKit?: (kit: number) => void };

export class SocketHost {
  readonly sr: number;
  readonly ch: HostChannels;
  readonly mem: Uint8Array;
  readonly poked: Uint8Array;
  readonly bus: MasterBus;
  readonly limiter: Limiter;
  readonly contact: ContactTick;
  chip: SoundChip;
  chipId: number;
  private readonly chips = new Map<number, SoundChip>();
  private readonly frameInfo: ChipFrame = { crunch: 0.3, bpm: 120, beatsPerBar: 4 };
  private readonly now: () => number;

  /** Absolute frame of the next quantum's first sample. */
  frame = 0;
  quanta = 0;
  volume: number;
  private vol: number;
  private fade = 1;
  private fadeK = 0;
  private fading = false;
  stress = false;
  /** Chip resets triggered by the non-finite guard. */
  guardResets = 0;

  // report
  private seq = 0;
  private reportCountdown = 0;
  private peakAcc = 0;
  private grAcc = 0;
  private readonly scratchReport = new Float64Array(REPORT_SIZE);
  private lastSubId = Number.NaN;
  private voiceCount = 0;

  // load
  private loadSum = 0;
  private loadN = 0;
  private loadMax = 0;
  load = 0;
  peakLoad = 0;
  underruns = 0;
  private lastEnd = -1;

  // wake chord
  private wakeLeft = 0;
  private wakeTotal = 0;
  private wakeLevel = 0;
  private readonly wakeHz = new Float64Array(4);

  // pending requests, kept in time order (stable): slot storage + sorted index list + free list
  private readonly pend = new Float64Array(PEND_MAX * REQ_SLOT);
  private readonly pendTime = new Float64Array(PEND_MAX);
  private readonly pendSeq = new Float64Array(PEND_MAX);
  private readonly order = new Int32Array(PEND_MAX);
  private readonly freeSlots = new Int32Array(PEND_MAX);
  private nFree = PEND_MAX;
  private nPend = 0;
  private pendCounter = 0;
  /** Requests applied immediately because the pending queue was full (diagnostic). */
  pendOverflow = 0;

  // claim table (struct of arrays)
  private readonly cOn = new Uint8Array(CLAIM_MAX);
  private readonly cId = new Float64Array(CLAIM_MAX);
  private readonly cTier = new Uint8Array(CLAIM_MAX);
  private readonly cPri = new Float64Array(CLAIM_MAX);
  private readonly cRole = new Uint8Array(CLAIM_MAX);
  private readonly cKeeper = new Uint8Array(CLAIM_MAX);
  private readonly cVisitor = new Uint8Array(CLAIM_MAX);
  /** Patch slot 0..7, or −1 for the role's own. */
  private readonly cPatch = new Int8Array(CLAIM_MAX).fill(-1);
  private readonly cSus = new Uint8Array(CLAIM_MAX);
  /** Last Sustain: pitch, level, harshness, pan, glide. */
  private readonly cSusF = new Float64Array(CLAIM_MAX * 5);
  /** Voices in the claim table (diagnostic). */
  claimCount = 0;
  /** Kit selection for the installed chip(s) (SocketOp.setKit). */
  kit = 0;
  /** Hot-swaps applied (diagnostic). */
  swaps = 0;

  // outgoing chip's tail
  /** The chip playing out its release after a swap, or null. */
  private tail: SoundChip | null = null;
  private tailT = 0;
  private tailQuiet = 0;
  /** Where the current quantum's render had got to when the swap landed. */
  private renderPos = 0;
  private tailFrom = 0;
  private readonly tailMem = new Uint8Array(MEM_SIZE);
  private readonly tailBufs: Float32Array[] = [];
  /** Per chip: its tables in socket A's half, in soundChipRanges(0) order. */
  /** Each chip's tables, one view per range of `tailRanges`: made here, so the swap doesn't allocate (rule 4). */
  private readonly images = new Map<number, Uint8Array[]>();
  private readonly tailRanges: [number, number][];
  /** Op.holdAll in force on socket A. */
  private held = false;

  // boot chime
  private bootStep = -1;
  private bootNext = 0;
  private bootOff = new Float64Array(BOOT_STEPS.length);
  private bootRoot = 523.25;
  private bootClock = 0;
  // clunk
  private clunkT = 1e9;
  private clunkPh = 0;
  private clunkRng = 0x1234567;
  private readonly clunkKd: number;
  private readonly clunkKc: number;

  // déjà vu
  private readonly dvL: Float32Array;
  private readonly dvR: Float32Array;
  private readonly dvCap: number;
  private dvW = 0;
  private dvRead = 0;
  private dvLeft = 0;
  private dvLen = 0;
  private dvLevel = 0;
  private readonly dvFade: number;
  /** Déjà vu replays started (diagnostic). */
  dejaVuCount = 0;

  /** Post-limiter, pre-volume tap (recording). Set by the worklet. */
  tap: ((l: Float32Array, r: Float32Array, frames: number) => void) | null = null;

  constructor(o: SocketHostOptions) {
    this.sr = o.sampleRate;
    this.ch = o.channels;
    this.mem = o.mem;
    this.poked = o.poked;
    this.now = o.now ?? (() => 0);
    this.bus = new MasterBus(o.sampleRate);
    this.limiter = new Limiter(o.sampleRate);
    this.contact = new ContactTick(o.sampleRate);
    this.volume = o.volume ?? 0.7;
    this.vol = this.volume;
    this.bus.phoneMode = o.phoneMode ?? false;
    this.frameInfo.crunch = decUnit(o.mem[LAWS.crunch]);
    // Build every registered chip once, so hot-swaps never allocate on the audio thread.
    const factories = { ...SOUND_CHIPS, ...(o.factories ?? {}) };
    for (const key of Object.keys(factories)) {
      const id = Number(key);
      const f = factories[id];
      if (!f) continue;
      const chip = f();
      chip.init({ sampleRate: o.sampleRate, mem: o.mem, poked: o.poked, patchBase: PATCH_A, half: 0, units: 23, unitOffset: 0, seed: (o.seed ?? 23) + id });
      this.chips.set(id, chip);
      const inst = SOUND_CHIP_INSTALLERS[id];
      if (inst && !o.factories?.[id]) {
        const rom = new Uint8Array(MEM_SIZE);
        inst(rom, 0);
        const ranges = soundChipRanges(0);
        this.images.set(id, ranges.map(([a, b]) => rom.slice(a, b)));
      }
    }
    for (let i = 0; i < ROLE_COUNT * 2; i++) this.tailBufs.push(new Float32Array(QUANTUM));
    this.tailRanges = soundChipRanges(0);
    for (let i = 0; i < PEND_MAX; i++) this.freeSlots[i] = PEND_MAX - 1 - i;
    this.dvCap = Math.ceil(DEJAVU_MAX_S * o.sampleRate);
    this.dvL = new Float32Array(this.dvCap);
    this.dvR = new Float32Array(this.dvCap);
    this.dvFade = Math.max(1, Math.round(0.008 * o.sampleRate));
    this.clunkKd = Math.exp(-1 / (0.05 * o.sampleRate));
    this.clunkKc = Math.exp(-1 / (0.004 * o.sampleRate));
    this.chipId = o.chipId ?? SoundChipId.Halcyon;
    const c = this.chips.get(this.chipId) ?? this.chips.values().next().value;
    if (!c) throw new Error('no sound chip registered');
    this.chip = c;
    this.bus.singleWire = c.desc.singleWire;
    this.contact.setBrightness(c.desc.tickBrightness);
    void PATCH_B;
  }

  // ───────────────────────────── requests ─────────────────────────────

  /** Apply one request record (Note-ring layout) found at `d[o]`. */
  apply(d: Float64Array, o: number): void {
    const op = d[o + RF.op];
    const id = d[o + RF.id];
    const a = o + RF.a;
    const chip = this.chip;
    switch (op) {
      case Op.claim:
        if (!Number.isFinite(id)) return;
        this.noteClaim(d, o);
        chip.claim(id, (d[a] | 0) as Tier, Number.isFinite(d[a + 1]) ? d[a + 1] : 0, ((d[a + 2] >>> 0) % 10) as Role, d[a + 3] === 1, d[a + 4] === 1);
        // Field f (a + 5): patch slot override — 0 unchanged, 1..8 slot 0..7, −1 clear (Inspector timbre).
        if (d[a + 5] !== 0 && Number.isFinite(d[a + 5])) {
          const c = chip as SoundChip & { setPatch?: (id: number, slot: number) => void };
          if (c.setPatch) c.setPatch(id, d[a + 5] > 0 ? ((d[a + 5] - 1) | 0) & 7 : -1);
        }
        return;
      case Op.strike: {
        if (!Number.isFinite(id)) return;
        const dm = d[a + 5];
        chip.strike(id, ((d[a] >>> 0) % 10) as Role, d[a + 1], d[a + 2], d[a + 3], d[a + 4] === 1, dm > 0 ? dm : 1, d[a + 6] > 0 ? d[a + 6] : 0);
        return;
      }
      case Op.sustain:
        if (!Number.isFinite(id)) return;
        this.noteSustain(id, d, a);
        chip.sustain(id, d[a], d[a + 1], d[a + 2], d[a + 3], d[a + 4] > 0 ? d[a + 4] : 0);
        return;
      case Op.couple:
        if (!Number.isFinite(id) || !Number.isFinite(d[a])) return;
        chip.couple(id, d[a], d[a + 1], d[a + 2]);
        return;
      case Op.release:
        if (!Number.isFinite(id)) return;
        this.forget(id);
        chip.release(id);
        return;
      case Op.setLevel:
        this.bus.setRole(d[a] | 0, d[a + 1], d[a + 2] === 1);
        return;
      case Op.setCrunch: {
        const c = d[a];
        this.frameInfo.crunch = c > 0 ? (c < 1 ? c : 1) : 0;
        return;
      }
      case Op.setVolume: {
        const v = d[a];
        this.volume = v > 0 ? (v < 1 ? v : 1) : 0;
        return;
      }
      case Op.setSpeakerVoicing:
        this.bus.phoneMode = d[a] === 1;
        return;
      case Op.duck:
        this.bus.setDuck(d[a] | 0, d[a + 1], d[a + 2]);
        return;
      case Op.installChip:
        // Field d (a + 3, optional): boot chime root in Hz (0 → the last Wake root, else C5).
        if ((d[a] | 0) === 0) this.swapChip(d[a + 1] | 0, d[a + 3]);
        // Daughterboard (socket B) arrives in a later session.
        return;
      case Op.holdAll:
        this.held = d[a] === 1;
        chip.setHold(this.held);
        return;
      case Op.fadeAll: {
        if (d[a] < 0) {
          // Cancel a full-stop fade (a touch resumed before it finished).
          this.fading = false;
          this.fade = 1;
          return;
        }
        const s = d[a] > 0.01 ? (d[a] < 30 ? d[a] : 30) : 0.01;
        this.fadeK = 1 - Math.exp(-1 / (s * 0.25 * this.sr));
        this.fading = true;
        return;
      }
      case Op.captureVoid:
        if (chip.captureInto) chip.captureInto(d[a + 1] | 0, d[a + 2] | 0, ((d[a] >>> 0) % 10) as Role);
        return;
      case Op.playDac: {
        const c = chip as SoundChip & { playDac?: (id: number, p: number, n: number, rate: number, lvl: number) => void };
        if (c.playDac && Number.isFinite(id)) c.playDac(id, d[a] | 0, d[a + 1] | 0, d[a + 2], d[a + 3]);
        return;
      }
      case Op.reset:
        this.resetAll();
        return;
      case Op.wake:
        this.wake(d[a], d[a + 1] | 0, d[a + 2] > 0 ? d[a + 2] : 0.6);
        return;
      case Op.tickBrightness:
        this.contact.setBrightness(d[a]);
        return;
      case Op.setTempoInfo:
        if (d[a] >= 20 && d[a] <= 400) this.frameInfo.bpm = d[a];
        if (d[a + 1] >= 1 && d[a + 1] <= 16) this.frameInfo.beatsPerBar = d[a + 1] | 0;
        return;
      case Op.busTone:
        this.bus.setTone(d[a], d[a + 1]);
        return;
      case Op.stress:
        this.stress = d[a] === 1;
        chip.setStress(this.stress);
        return;
      case SocketOp.chipByte: {
        const b = d[a + 1];
        if (isChipEditable(d[a]) && b >= 0 && b <= 255) this.mem[d[a]] = b;
        return;
      }
      case SocketOp.setKit: {
        if ((d[a] | 0) !== 0) return;
        const k = Math.round(d[a + 1]);
        this.kit = Number.isFinite(k) ? ((k % 3) + 3) % 3 : 0;
        const c = chip as ChipWithKit;
        if (c.setKit) c.setKit(this.kit);
        return;
      }
      case SocketOp.dejaVu:
        this.dejaVu(d[a], d[a + 1]);
        return;
      default:
        return;
    }
  }

  /** Copy a ring record into the pending queue at its time-ordered place. False if the queue is full. */
  private enqueue(d: Float64Array, o: number): boolean {
    if (this.nFree === 0) return false;
    const slot = this.freeSlots[--this.nFree];
    const base = slot * REQ_SLOT;
    for (let i = 0; i < REQ_SLOT; i++) this.pend[base + i] = d[o + i];
    const raw = d[o + RF.time];
    // "As soon as possible" (−1) and non-finite times sort first.
    const t = raw >= 0 && raw < Infinity ? raw : -1;
    this.pendTime[slot] = t;
    const seq = ++this.pendCounter;
    this.pendSeq[slot] = seq;
    // Stable insert: after every entry with time ≤ t (scan from the end; new records are usually latest).
    let i = this.nPend;
    while (i > 0 && this.pendTime[this.order[i - 1]] > t) i--;
    this.order.copyWithin(i + 1, i, this.nPend);
    this.order[i] = slot;
    this.nPend++;
    return true;
  }

  /** Requests waiting for their sample (diagnostic). */
  get pending(): number {
    return this.nPend;
  }

  /** Scratch record for direct calls (offline renderer, lab, tests). */
  private readonly rec = new Float64Array(12);

  /** Apply a request immediately (not through the ring). */
  applyNow(op: number, id: number, f0 = 0, f1 = 0, f2 = 0, f3 = 0, f4 = 0, f5 = 0, f6 = 0, f7 = 0, f8 = 0): void {
    const r = this.rec;
    r[RF.op] = op;
    r[RF.time] = -1;
    r[RF.id] = id;
    r[3] = f0;
    r[4] = f1;
    r[5] = f2;
    r[6] = f3;
    r[7] = f4;
    r[8] = f5;
    r[9] = f6;
    r[10] = f7;
    r[11] = f8;
    void FIELD_MAX;
    this.apply(r, 0);
  }

  /** Reseat / non-finite recovery: kill every voice, clear bus state (not the limiter). */
  resetAll(): void {
    this.endTail();
    this.chip.reset();
    this.bus.reset();
    this.contact.reset();
    this.wakeLeft = 0;
    this.cOn.fill(0);
    this.claimCount = 0;
    this.dvLeft = 0;
    this.bootStep = -1;
    if (this.stress) this.chip.setStress(true);
  }

  // ───────────────────────────── claim table ─────────────────────────────

  private findClaim(id: number): number {
    const on = this.cOn;
    const ids = this.cId;
    for (let k = 0; k < CLAIM_MAX; k++) if (on[k] && ids[k] === id) return k;
    return -1;
  }

  private noteClaim(d: Float64Array, o: number): void {
    const id = d[o + RF.id];
    const a = o + RF.a;
    let k = this.findClaim(id);
    if (k < 0) {
      for (let j = 0; j < CLAIM_MAX; j++) {
        if (!this.cOn[j]) {
          k = j;
          break;
        }
      }
      if (k < 0) return; // full: the Governor's own re-claim still covers a swap
      this.cOn[k] = 1;
      this.cId[k] = id;
      this.cSus[k] = 0;
      this.cPatch[k] = -1;
      this.claimCount++;
    }
    this.cTier[k] = (d[a] | 0) & 7;
    this.cPri[k] = Number.isFinite(d[a + 1]) ? d[a + 1] : 0;
    this.cRole[k] = (d[a + 2] >>> 0) % 10;
    this.cKeeper[k] = d[a + 3] === 1 ? 1 : 0;
    this.cVisitor[k] = d[a + 4] === 1 ? 1 : 0;
    const pf = d[a + 5];
    if (pf !== 0 && Number.isFinite(pf)) this.cPatch[k] = pf > 0 ? ((pf - 1) | 0) & 7 : -1;
  }

  private noteSustain(id: number, d: Float64Array, a: number): void {
    const k = this.findClaim(id);
    if (k < 0) return;
    this.cSus[k] = 1;
    const f = this.cSusF;
    const b = k * 5;
    for (let i = 0; i < 5; i++) f[b + i] = Number.isFinite(d[a + i]) ? d[a + i] : 0;
  }

  private forget(id: number): void {
    const k = this.findClaim(id);
    if (k < 0) return;
    this.cOn[k] = 0;
    this.claimCount--;
  }

  // ───────────────────────────── hot-swap ─────────────────────────────

  /** Swap the chip in socket A: reset the old one, re-claim every live voice on the new one, clunk, boot chime. */
  private swapChip(cid: number, rootHz: number): void {
    const c = this.chips.get(cid);
    if (!c) return;
    const old = this.chip;
    this.endTail();
    old.setHold(false); // Hold belongs to the socket: it goes with whichever chip is seated
    if (c === old || this.stress || !old.setTables) old.reset();
    else {
      // The outgoing chip keeps its own tables from here on, and lets go of its voices.
      this.tailMem.set(this.mem);
      old.setTables(this.tailMem);
      for (let k = 0; k < CLAIM_MAX; k++) if (this.cOn[k]) old.release(this.cId[k]);
      this.tail = old;
      this.tailT = 0;
      this.tailQuiet = 0;
      this.tailFrom = this.renderPos;
    }
    if (c !== old) {
      this.installImage(cid);
      c.reset();
    }
    this.chip = c;
    this.chipId = cid;
    c.setHold(this.held);
    this.bus.singleWire = c.desc.singleWire;
    this.contact.setBrightness(c.desc.tickBrightness);
    const ck = c as ChipWithKit;
    if (ck.setKit) ck.setKit(this.kit);
    if (this.stress) c.setStress(true);
    this.wakeLeft = 0;
    // Voices move across: claim (with the Keeper first, so its reservation is made before the rest), patch, Sustain.
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < CLAIM_MAX; k++) {
        if (!this.cOn[k] || (this.cKeeper[k] === 1) !== (pass === 0)) continue;
        const id = this.cId[k];
        c.claim(id, this.cTier[k] as Tier, this.cPri[k], this.cRole[k] as Role, this.cKeeper[k] === 1, this.cVisitor[k] === 1);
        if (this.cPatch[k] >= 0 && c.setPatch) c.setPatch(id, this.cPatch[k]);
        if (this.cSus[k]) {
          const b = k * 5;
          const f = this.cSusF;
          c.sustain(id, f[b], f[b + 1], f[b + 2], f[b + 3], f[b + 4]);
        }
      }
    }
    this.swaps++;
    // Clunk now; the boot chime starts a moment later, in the new chip's voice.
    this.clunkT = 0;
    let root = rootHz > 20 && rootHz < 4000 ? rootHz : this.wakeHz[0] > 0 ? this.wakeHz[0] * 2 : 523.25;
    while (root < 392) root *= 2;
    while (root > 784) root /= 2;
    this.bootRoot = root;
    for (let i = 0; i < BOOT_STEPS.length; i++) this.bootOff[i] = Math.round((0.03 + i * BOOT_STEP_S) * this.sr);
    this.bootStep = 0;
    this.bootNext = 0;
    this.bootClock = 0;
  }

  /** The incoming chip's tables into live Working Memory, on the swap's sample (the Sim has updated its Clean Image). */
  private installImage(cid: number): void {
    const img = this.images.get(cid);
    if (!img) return; // a chip without a built-in image brings its own tables (tests)
    for (let i = 0; i < this.tailRanges.length; i++) {
      const a = this.tailRanges[i][0];
      const b = this.tailRanges[i][1];
      this.mem.set(img[i], a);
      // Marks on those bytes were the outgoing chip's.
      if (a >= PROGRAM_BASE) this.poked.fill(0, a >> 3, (b + 7) >> 3);
    }
  }

  /** Render the outgoing chip into its own buffers, fade it, and add it to the role buffers. */
  private renderTail(out: Float32Array[], n: number): void {
    const t = this.tail;
    if (!t) return;
    const from = this.tailFrom;
    this.tailFrom = 0;
    const bufs = this.tailBufs;
    for (let i = 0; i < bufs.length; i++) bufs[i].fill(0, from, n);
    t.render(bufs, from, n, this.frameInfo);
    const hold = TAIL_HOLD_S * this.sr;
    const span = (TAIL_END_S - TAIL_HOLD_S) * this.sr;
    const x0 = (this.tailT - hold) / span;
    const k = 1 / span;
    let peak = 0;
    for (let c = 0; c < bufs.length; c++) {
      const src = bufs[c];
      const dst = out[c];
      for (let i = from; i < n; i++) {
        const x = x0 + (i - from) * k;
        const g = x <= 0 ? 1 : x >= 1 ? 0 : 1 - x;
        const y = src[i] * g;
        dst[i] += y;
        const ay = y < 0 ? -y : y;
        if (ay > peak) peak = ay;
      }
    }
    this.tailT += n - from;
    this.tailQuiet = peak < TAIL_QUIET ? this.tailQuiet + (n - from) : 0;
    if (this.tailT >= TAIL_END_S * this.sr || this.tailQuiet >= TAIL_QUIET_S * this.sr) this.endTail();
  }

  /** Done (or cut short): silence the outgoing chip and give it Working Memory back. */
  private endTail(): void {
    const t = this.tail;
    if (!t) return;
    this.tail = null;
    t.reset();
    if (t.setTables) t.setTables(this.mem);
  }

  /** Boot chime: a quick rising arpeggio on the bell role, one Thin unit per note, released after it rings. */
  private bootTick(n: number): void {
    if (this.bootStep < 0) return;
    const chip = this.chip;
    const t = this.bootClock;
    while (this.bootStep < BOOT_STEPS.length && t >= this.bootOff[this.bootStep]) {
      const i = this.bootStep;
      const id = BOOT_IDS[i];
      const hz = this.bootRoot * BOOT_STEPS[i];
      chip.release(id);
      chip.claim(id, Tier.Thin, 0.5, Role.Bell, false, false);
      chip.strike(id, Role.Bell, hz, BOOT_LEVEL * (1 - i * 0.12), (i - 1.5) * 0.5, false, 0.6, 0);
      this.bootStep++;
    }
    const end = this.bootOff[BOOT_STEPS.length - 1] + BOOT_NOTE_S * this.sr;
    if (this.bootStep >= BOOT_STEPS.length && t >= end) {
      for (let i = 0; i < BOOT_IDS.length; i++) chip.release(BOOT_IDS[i]);
      this.bootStep = -1;
    }
    this.bootClock = t + n;
  }

  private clunk(L: Float32Array, R: Float32Array, n: number): void {
    if (this.clunkT > 0.2 * this.sr) return;
    let t = this.clunkT;
    let ph = this.clunkPh;
    let rng = this.clunkRng;
    const inc = (2 * Math.PI * CLUNK_HZ) / this.sr;
    const kd = this.clunkKd;
    const kc = this.clunkKc;
    let ed = Math.pow(kd, t);
    let ec = Math.pow(kc, t);
    for (let i = 0; i < n; i++) {
      // Thump: a sine falling an octave; click: a burst of noise.
      ph += inc * (1 + ed);
      rng ^= rng << 13;
      rng ^= rng >>> 17;
      rng ^= rng << 5;
      const y = (Math.sin(ph) * ed * 0.8 + (rng / 2147483648) * ec * 0.45) * CLUNK_LEVEL;
      L[i] += y;
      R[i] += y;
      ed *= kd;
      ec *= kc;
      t++;
    }
    this.clunkT = t;
    this.clunkPh = ph;
    this.clunkRng = rng;
  }

  // ───────────────────────────── déjà vu ─────────────────────────────

  private dejaVu(barSamples: number, level: number): void {
    let len = barSamples > 0 && Number.isFinite(barSamples) ? Math.round(barSamples) : Math.round(((60 / this.frameInfo.bpm) * this.frameInfo.beatsPerBar) * this.sr);
    if (len > this.dvCap) len = this.dvCap;
    if (len < QUANTUM) len = QUANTUM;
    this.dvLen = len;
    this.dvLeft = len;
    this.dvRead = (this.dvW - len + this.dvCap) % this.dvCap;
    this.dvLevel = level > 0 && Number.isFinite(level) ? (level < 1 ? level : 1) : 0.9;
    this.dejaVuCount++;
  }

  /** Record the live post-chip mix, then (while replaying) add the last bar over it. */
  private dejaVuMix(L: Float32Array, R: Float32Array, n: number): void {
    const cap = this.dvCap;
    const bl = this.dvL;
    const br = this.dvR;
    let w = this.dvW;
    for (let i = 0; i < n; i++) {
      bl[w] = L[i];
      br[w] = R[i];
      if (++w === cap) w = 0;
    }
    this.dvW = w;
    if (this.dvLeft <= 0) return;
    let r = this.dvRead;
    let left = this.dvLeft;
    const len = this.dvLen;
    const fade = this.dvFade;
    const lvl = this.dvLevel;
    for (let i = 0; i < n && left > 0; i++) {
      const done = len - left;
      const e = done < fade ? done / fade : left < fade ? left / fade : 1;
      const g = lvl * e;
      L[i] += bl[r] * g;
      R[i] += br[r] * g;
      if (++r === cap) r = 0;
      left--;
    }
    this.dvRead = r;
    this.dvLeft = left;
  }

  /** True while a déjà vu replay is playing (diagnostic). */
  get dejaVuActive(): boolean {
    return this.dvLeft > 0;
  }

  /** Wake Chord: a warm chord in key, in the chip's own voice, ~2 bars with a slow fade. */
  private wake(rootHz: number, type: number, level: number): void {
    let root = rootHz > 20 && rootHz < 4000 ? rootHz : 220;
    while (root < 130) root *= 2;
    while (root > 262) root /= 2;
    // Open voicing: root, fifth, tenth, twelfth.
    const iv = type === 1 ? [0, 7, 15, 19] : [0, 7, 16, 19];
    const lvl = level > 0 ? (level < 1 ? level : 1) : 0.6;
    const chip = this.chip;
    for (let k = 0; k < 4; k++) {
      const id = WAKE_IDS[k];
      const hz = root * Math.pow(2, iv[k] / 12);
      this.wakeHz[k] = hz;
      const pan = (k - 1.5) * 0.25;
      chip.release(id);
      chip.claim(id, Tier.Medium, 0.5, Role.Pad, false, false);
      chip.sustain(id, hz, lvl * 0.55, 0.12, pan, 0);
      chip.strike(id, Role.Pad, hz, lvl * 0.8, pan, false, 1.5, 0.7);
    }
    const bars = 2;
    this.wakeTotal = Math.round(((60 / this.frameInfo.bpm) * this.frameInfo.beatsPerBar * bars * this.sr) / QUANTUM);
    this.wakeLeft = this.wakeTotal;
    this.wakeLevel = lvl;
  }

  private wakeStep(): void {
    if (this.wakeLeft <= 0) return;
    this.wakeLeft--;
    const t = 1 - this.wakeLeft / this.wakeTotal;
    if ((this.wakeLeft & 7) === 0) {
      const lvl = this.wakeLevel * 0.55 * Math.pow(1 - t, 1.6);
      for (let k = 0; k < 4; k++) this.chip.sustain(WAKE_IDS[k], this.wakeHz[k], lvl, 0.12, (k - 1.5) * 0.25, 0);
    }
    if (this.wakeLeft === 0) for (let k = 0; k < 4; k++) this.chip.release(WAKE_IDS[k]);
  }

  // ───────────────────────────── render ─────────────────────────────

  /** Render one quantum (frames ≤ QUANTUM) into outL/outR. */
  processQuantum(outL: Float32Array, outR: Float32Array, frames: number): void {
    const t0 = this.now();
    if (this.lastEnd >= 0 && t0 - this.lastEnd > (3 * frames * 1000) / this.sr) this.underruns++;
    const n = frames > QUANTUM ? QUANTUM : frames;
    const bus = this.bus;
    const chip = this.chip;
    bus.begin(n);

    // Touch ring: Contact Ticks play on this quantum.
    const touch = this.ch.touch;
    const td = touch.data;
    for (let k = 0; k < 64; k++) {
      const o = touch.peek();
      if (o < 0) break;
      this.contact.trigger(td[o + TF.strength], td[o + TF.pan], td[o + TF.kind]);
      touch.release();
    }

    this.wakeStep();
    this.bootTick(n);

    // Note ring → time-ordered pending queue (a future Strike must not hold back what follows it).
    const notes = this.ch.notes;
    const nd = notes.data;
    const f0 = this.frame;
    for (let k = 0; k < 4096; k++) {
      const o = notes.peek();
      if (o < 0) break;
      if (!this.enqueue(nd, o)) {
        this.pendOverflow++;
        this.apply(nd, o);
      }
      notes.release();
    }
    // Split the render at each due request's sample; late requests apply now.
    let pos = 0;
    const pd = this.pend;
    while (this.nPend > 0) {
      const slot = this.order[0];
      const t = this.pendTime[slot];
      const rel = t - f0;
      if (rel >= n) break;
      const at = rel > pos ? Math.floor(rel) : pos;
      if (at > pos) {
        this.chip.render(bus.roleBufs, pos, at, this.frameInfo);
        pos = at;
      }
      // Pop first (apply may not re-enter the queue, but keep the structure consistent anyway).
      this.order.copyWithin(0, 1, this.nPend);
      this.nPend--;
      this.freeSlots[this.nFree++] = slot;
      this.renderPos = pos;
      this.apply(pd, slot * REQ_SLOT);
    }
    this.renderPos = 0;
    const c = this.chip; // may have been swapped by installChip
    if (pos < n) c.render(bus.roleBufs, pos, n, this.frameInfo);
    this.renderTail(bus.roleBufs, n);

    // Bus stages 1–6. At Crush, master gain drives the chip's Crush distortion.
    const crush = this.scratchReport[RH.pressure] === 4 ? 0.2 : 0;
    const cr = this.frameInfo.crunch + crush;
    bus.process(n, f0, c, cr > 1 ? 1 : cr);
    const L = bus.mixL;
    const R = bus.mixR;
    this.dejaVuMix(L, R, n);
    this.clunk(L, R, n);
    this.contact.render(L, R, 0, n);

    // Stage 7: limiter. Always on.
    const lim = this.limiter;
    lim.process(L, R, 0, n);
    if (lim.resetRequested) {
      lim.resetRequested = false;
      this.guardResets++;
      this.resetAll();
    }
    if (lim.peak > this.peakAcc) this.peakAcc = lim.peak;
    if (lim.gainReductionDb > this.grAcc) this.grAcc = lim.gainReductionDb;
    if (this.tap) this.tap(L, R, n);

    // Stage 8: master volume (≤ 1, smoothed) and the full-stop fade.
    const vT = this.volume;
    let vol = this.vol;
    let fade = this.fade;
    const fK = this.fadeK;
    const fading = this.fading;
    for (let i = 0; i < n; i++) {
      vol += (vT - vol) * 0.002;
      if (fading) fade -= fade * fK;
      const g = vol * fade;
      outL[i] = L[i] * g;
      outR[i] = R[i] * g;
    }
    this.vol = vol;
    this.fade = fade;
    if (fading && fade < 0.001) {
      this.fading = false;
      this.fade = 1;
      this.resetAll();
    }
    for (let i = n; i < frames; i++) {
      outL[i] = 0;
      outR[i] = 0;
    }

    this.frame = f0 + n;
    this.quanta++;
    const clock = this.ch.clock;
    clock.store(CK.frame, this.frame | 0);
    clock.store(CK.quanta, this.quanta | 0);

    // Chip Report at the chip's tick rate.
    this.reportCountdown -= n;
    if (this.reportCountdown <= 0) {
      this.reportCountdown += this.sr / this.chip.desc.tickRate;
      this.writeReports();
    }

    // Load over 1,000 quanta.
    const t1 = this.now();
    const dt = t1 - t0;
    this.lastEnd = t1;
    const budget = (n * 1000) / this.sr;
    this.loadSum += dt;
    this.loadN++;
    if (dt > this.loadMax) this.loadMax = dt;
    if (this.loadN >= 1000) {
      this.load = this.loadSum / this.loadN / budget;
      this.peakLoad = this.loadMax / budget;
      this.loadSum = 0;
      this.loadN = 0;
      this.loadMax = 0;
    } else if (this.quanta < 1000) {
      this.load = this.loadSum / this.loadN / budget;
      this.peakLoad = this.loadMax / budget;
    }
  }

  private writeReports(): void {
    const f = this.scratchReport;
    const chip = this.chip;
    f[RH.seq] = ++this.seq;
    f[RH.time] = this.frame;
    const nv = chip.writeReport(f, REPORT_VOICES_BASE, REPORT_MAX_VOICES);
    this.voiceCount = nv;
    f[RH.voiceCount] = nv;
    f[RH.peak] = this.peakAcc;
    f[RH.loudness] = this.bus.loudness;
    f[RH.clipping] = this.grAcc > 3 ? 1 : 0;
    f[RH.gainReduction] = this.grAcc;
    f[RH.lastKickTime] = this.bus.lastKickTime;
    f[RH.kickLevel] = this.bus.kickLevel;
    f[RH.bassEnergy] = this.bus.bassEnergy;
    f[RH.chipA] = this.chipId;
    f[RH.chipB] = -1;
    f[RH.splitA] = 23;
    f[RH.sampleRate] = this.sr;
    f[RH.load] = this.load;
    f[RH.peakLoad] = this.peakLoad;
    f[RH.shared] = this.ch.shared ? 1 : 0;
    f[RH.stress] = this.stress ? 1 : 0;
    f[RH.underruns] = this.underruns;
    f[RH.tickRate] = chip.desc.tickRate;
    this.peakAcc = 0;
    this.grAcc = 0;

    // Auto-Engineer: one sub at a time (loudest bass voice), and the effective voice count.
    let best = -1;
    let bestAmp = 0.0005;
    let load = 0;
    for (let k = 0; k < nv; k++) {
      const b = REPORT_VOICES_BASE + k * REPORT_VOICE_STRIDE;
      const amp = f[b + VF.amp];
      load += amp > 0.25 ? 1 : amp / 0.25;
      if (f[b + VF.role] === Role.Bass && amp > bestAmp) {
        bestAmp = amp;
        best = k;
      }
    }
    this.bus.voiceLoad = load;
    const subId = best >= 0 ? f[REPORT_VOICES_BASE + best * REPORT_VOICE_STRIDE + VF.id] : Number.NaN;
    for (let k = 0; k < nv; k++) {
      const b = REPORT_VOICES_BASE + k * REPORT_VOICE_STRIDE;
      if (f[b + VF.role] === Role.Bass) chip.allowSub(f[b + VF.id], f[b + VF.id] === subId);
    }
    this.lastSubId = subId;

    // Publish to all three readers.
    const ch = this.ch;
    ch.reportSim.writeFrame().set(f);
    ch.reportSim.publish();
    ch.reportMain.writeFrame().set(f);
    ch.reportMain.publish();
    ch.reportRender.writeFrame().set(f);
    ch.reportRender.publish();
  }

  /** The latest report this host wrote (local view; diagnostics and offline tests). */
  get report(): Float64Array {
    return this.scratchReport;
  }
}
