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
 * Load measurement: `now()` is injected. In AudioWorkletGlobalScope, Chrome doesn't reliably expose
 * `performance.now()`; the worklet passes `performance.now` when present, else `Date.now`
 * (1 ms resolution — the 1,000-quantum average stays meaningful because quantisation error averages
 * out, but the per-quantum peak is coarse). Underruns are estimated: a gap between consecutive
 * `processQuantum` calls longer than 3 quantum budgets counts as one (worklet only).
 */
import { REQ_SLOT, Op, RF, TF, RH, REPORT_VOICES_BASE, REPORT_MAX_VOICES, REPORT_VOICE_STRIDE, VF, CK, REPORT_SIZE } from '../core/protocol';
import type { SpscRing, TripleBuffer, SharedBlock } from '../core/channels';
import { Role, Tier, SoundChipId } from '../core/types';
import { PATCH_A, PATCH_B } from '../memory/map';
import { L as LAWS } from '../memory/tables';
import { decUnit } from '../memory/decode';
import type { SoundChip, ChipFrame, SoundChipFactory } from './socket';
import { MasterBus } from './bus';
import { ContactTick } from './contact-tick';
import { Limiter } from '../safety/limiter';
import { QUANTUM } from './quantum';
import { SOUND_CHIPS } from '../chips/sound';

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
    }
    for (let i = 0; i < PEND_MAX; i++) this.freeSlots[i] = PEND_MAX - 1 - i;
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
        chip.sustain(id, d[a], d[a + 1], d[a + 2], d[a + 3], d[a + 4] > 0 ? d[a + 4] : 0);
        return;
      case Op.couple:
        if (!Number.isFinite(id) || !Number.isFinite(d[a])) return;
        chip.couple(id, d[a], d[a + 1], d[a + 2]);
        return;
      case Op.release:
        if (!Number.isFinite(id)) return;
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
      case Op.installChip: {
        const socket = d[a] | 0;
        const cid = d[a + 1] | 0;
        if (socket !== 0) return; // Daughterboard (socket B) arrives in a later session.
        const c = this.chips.get(cid);
        if (!c) return;
        this.chip.reset();
        this.chip = c;
        this.chipId = cid;
        c.reset();
        this.bus.singleWire = c.desc.singleWire;
        this.contact.setBrightness(c.desc.tickBrightness);
        if (this.stress) c.setStress(true);
        return;
      }
      case Op.holdAll:
        chip.setHold(d[a] === 1);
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
      case Op.stress:
        this.stress = d[a] === 1;
        chip.setStress(this.stress);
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
    this.chip.reset();
    this.bus.reset();
    this.contact.reset();
    this.wakeLeft = 0;
    if (this.stress) this.chip.setStress(true);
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
      this.apply(pd, slot * REQ_SLOT);
    }
    const c = this.chip; // may have been swapped by installChip
    if (pos < n) c.render(bus.roleBufs, pos, n, this.frameInfo);

    // Bus stages 1–6. At Crush, master gain drives the chip's Crush distortion.
    const crush = this.scratchReport[RH.pressure] === 4 ? 0.2 : 0;
    const cr = this.frameInfo.crunch + crush;
    bus.process(n, f0, c, cr > 1 ? 1 : cr);
    const L = bus.mixL;
    const R = bus.mixR;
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
