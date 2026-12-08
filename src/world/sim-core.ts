/**
 * SimCore: the Audible World's host (20 §2, 22 "Step order"). Owns the World, the Transport and the
 * Governor, and runs one fixed 60 Hz step at a time, in sample time. Used by the Sim Worker in real
 * time and directly (lockstep) by offline renders and tests — `runUntil` is fully deterministic for
 * a given seed, screen and Intent list.
 *
 * Each step:
 *   1. heal Working Memory; mirror unit ownership from the Chip Report (never used by physics)
 *   2. take Intents from the ring; apply those due (setMacro / setLaw → legitimate WM writes;
 *      matter and world controls → World; everything else → governor.handleIntent)
 *   3. world.step() (forces … cooling)
 *   4. sort World Events by exact sample time → governor.onEvent and the FlashWriter (render + main)
 *   5. governor.tick(); remove dead matter; publish the snapshot to every snapshot buffer
 */
import { Transport } from '../core/transport';
import { SIM_HZ, clamp, worldSize } from '../core/units';
import { Intent, IF, INTENT_SLOT, Evt, SH, SNAP_HEADER, REPORT_SIZE, RH } from '../core/protocol';
import { Law, Macro, Kind } from '../core/types';
import type { RequestWriter, FlashWriter, WorldEvent } from '../core/sim-contract';
import type { SpscRing, TripleBuffer } from '../core/channels';
import type { WorkingMemory } from '../memory/working-memory';
import { encodeLaws, encodeMacros, type LawsView, type MacrosView } from '../memory/tables';
import type { CartridgeObject } from '../storage/cartridge';
import { World } from './world';
import { NullGovernor, type GovernorFactory, type GovernorLike } from './governor-like';
import { T } from './tuning';

export interface SimCoreOptions {
  sampleRate: number;
  /** Sim-side Working Memory (built from the ROM installers). */
  wm: WorkingMemory;
  /** Socket request writer (Note ring); defaults to a null writer. */
  requests?: RequestWriter;
  /** Flash / event writer to the renderer and main; defaults to a null writer. */
  flash?: FlashWriter;
  /** Intent ring (Main → Sim). Optional: offline callers use `pushIntent`. */
  intents?: SpscRing | null;
  /** Snapshot triple buffers to publish into (snapRender, snapMain). */
  snapshots?: TripleBuffer[];
  /** Chip Report triple buffer (reportSim), for the units mirror. */
  report?: TripleBuffer | null;
  /** Builds the Governor; defaults to a silent NullGovernor. */
  governor?: GovernorFactory;
  /** Seed for every random choice (default 23). */
  seed?: number;
  /** World size in su (short side 1). Default 1 × 1. */
  w?: number;
  h?: number;
  /** First ever visit: the heartbeat anchor appears at the next downbeat after the first touch. */
  firstVisit?: boolean;
  /** Initial tempo before the Governor sets it. */
  bpm?: number;
  /** Sample time of the first step. */
  startTime?: number;
  /** Returning with an autosave (or a shared link): persistent matter to restore. */
  restore?: { matter: CartridgeObject[]; shape: number } | null;
  /** Working Memory bytes healed per step (≈ per chip tick). */
  healPerStep?: number;
  /** Video chip id for the snapshot header (−1 unknown). */
  videoChip?: number;
}

const MAX_PENDING = 512;
const CAPTURE_CAPACITY = 4096;
const CAPTURE_BARS = 16;

class NullRequests implements RequestWriter {
  claim(): void {}
  strike(): void {}
  sustain(): void {}
  couple(): void {}
  release(): void {}
  setLevel(): void {}
  system(): void {}
}
class NullFlash implements FlashWriter {
  flash(): void {}
  event(): void {}
}

/** The ring FlashWriter accepts role and kind too; use them when present. */
type FlashEventFn = (type: number, time: number, x: number, y: number, strength: number, id: number, a: number, b: number, role?: number, kind?: number) => void;

/**
 * Always-On Capture (23 §Capture): the last 16 bars of player matter Intents, as full Intent records
 * with their effective sample time in IF.time. Fixed memory; oldest records are overwritten.
 */
export class CaptureBuffer {
  readonly data = new Float64Array(CAPTURE_CAPACITY * INTENT_SLOT);
  private head = 0; // index of the oldest
  count = 0;
  push(rec: Float64Array, off: number, time: number): void {
    let i: number;
    if (this.count < CAPTURE_CAPACITY) i = (this.head + this.count++) % CAPTURE_CAPACITY;
    else {
      i = this.head;
      this.head = (this.head + 1) % CAPTURE_CAPACITY;
    }
    const o = i * INTENT_SLOT;
    for (let k = 0; k < INTENT_SLOT; k++) this.data[o + k] = rec[off + k];
    this.data[o + IF.time] = time;
  }
  /** Drop records older than `before` (sample time). */
  prune(before: number): void {
    while (this.count > 0 && this.data[this.head * INTENT_SLOT + IF.time] < before) {
      this.head = (this.head + 1) % CAPTURE_CAPACITY;
      this.count--;
    }
  }
  /** Offset into `data` of the i-th oldest record. */
  offsetOf(i: number): number {
    return ((this.head + i) % CAPTURE_CAPACITY) * INTENT_SLOT;
  }
  /** Copy of the records with time ≥ `from` (allocates: call when capturing, not per step). */
  since(from: number): Float64Array[] {
    const out: Float64Array[] = [];
    for (let i = 0; i < this.count; i++) {
      const o = this.offsetOf(i);
      if (this.data[o + IF.time] >= from) out.push(this.data.slice(o, o + INTENT_SLOT));
    }
    return out;
  }
  clear(): void {
    this.head = 0;
    this.count = 0;
  }
}

export class SimCore {
  readonly sampleRate: number;
  readonly transport: Transport;
  readonly world: World;
  readonly governor: GovernorLike;
  readonly wm: WorkingMemory;
  readonly capture = new CaptureBuffer();
  /** Samples per step (sampleRate / 60, not rounded: exact sample times are floats). */
  readonly stepSamples: number;

  /** Start of the next step (sample time). */
  simTime: number;
  seq = 0;
  started = false;
  firstVisit: boolean;
  /** Sample time of bar 1 beat 0, or −1 before the first touch. */
  originTime = -1;
  suspended = false;

  private requests: RequestWriter;
  private flash: FlashWriter;
  private intents: SpscRing | null;
  private snapshots: TripleBuffer[];
  private report: TripleBuffer | null;
  private healPerStep: number;
  private videoChip: number;

  private pending: Float64Array[] = [];
  private pendingCount = 0;
  private due: number[] = [];
  private dueMark = new Uint8Array(MAX_PENDING);
  private firstPulseTime = -1;
  private firstPulseX = 0;
  private firstPulseY = 0;
  private lastReport: Float64Array | null = null;
  private scratchLaws: Partial<LawsView> = {};
  private scratchMacros: Partial<MacrosView> = {};
  private readonly writeLegit = (a: number, b: number) => this.wm.writeLegit(a, b);

  constructor(o: SimCoreOptions) {
    this.sampleRate = o.sampleRate;
    this.wm = o.wm;
    this.transport = new Transport(o.sampleRate, o.bpm ?? 120);
    this.stepSamples = o.sampleRate / SIM_HZ;
    this.simTime = o.startTime ?? 0;
    this.firstVisit = o.firstVisit ?? true;
    this.requests = o.requests ?? new NullRequests();
    this.flash = o.flash ?? new NullFlash();
    this.intents = o.intents ?? null;
    this.snapshots = o.snapshots ?? [];
    this.report = o.report ?? null;
    this.healPerStep = o.healPerStep ?? 23;
    this.videoChip = o.videoChip ?? -1;
    for (let i = 0; i < MAX_PENDING; i++) this.pending.push(new Float64Array(INTENT_SLOT));
    this.world = new World({ transport: this.transport, mem: this.wm.mem, w: o.w ?? 1, h: o.h ?? 1, seed: o.seed ?? 23 });
    const factory = o.governor ?? ((g) => new NullGovernor(g));
    this.governor = factory({
      world: this.world,
      wm: this.wm,
      requests: this.requests,
      flash: this.flash,
      seed: o.seed ?? 23,
      onRequestAnchor: (time, x, y) => this.world.requestAnchor(time, x, y),
    });
    this.world.hooks = this.governor;
    if (o.restore && o.restore.matter.length) {
      this.world.fromCartridgeMatter(o.restore.matter, o.restore.shape, this.simTime);
      this.world.events.clear();
    }
  }

  // ───────────────────────────── Input ─────────────────────────────

  /** Queue an Intent record directly (offline / tests / fallback). Copies it. */
  pushIntent(rec: ArrayLike<number>, off = 0): boolean {
    if (this.pendingCount >= MAX_PENDING) return false;
    const dst = this.pending[this.pendingCount++];
    for (let i = 0; i < INTENT_SLOT; i++) dst[i] = i < rec.length - off ? +rec[off + i] : 0;
    return true;
  }

  /** Convenience: queue an Intent by code. `time` −1 = as soon as possible. */
  intent(code: number, time: number, payload: number[] = [], source = 0, handle = 0): boolean {
    const r = this.pending[this.pendingCount];
    if (!r) return false;
    r.fill(0);
    r[IF.type] = code;
    r[IF.time] = time;
    r[IF.source] = source;
    r[IF.handle] = handle;
    for (let i = 0; i < payload.length && i < INTENT_SLOT - IF.p0; i++) r[IF.p0 + i] = payload[i];
    this.pendingCount++;
    return true;
  }

  private drainRing(): void {
    const ring = this.intents;
    if (!ring) return;
    for (let guard = 0; guard < MAX_PENDING; guard++) {
      const off = ring.peek();
      if (off < 0) break;
      if (!this.pushIntent(ring.data, off)) break;
      ring.release();
    }
  }

  private applyDue(t0: number, t1: number): void {
    const due = this.due;
    due.length = 0;
    for (let i = 0; i < this.pendingCount; i++) {
      const t = this.pending[i][IF.time];
      if (!(t >= 0) || t < t1) due.push(i);
    }
    if (!due.length) return;
    // Stable by time ("as soon as possible" counts as t0).
    const key = (i: number) => {
      const t = this.pending[i][IF.time];
      return t >= 0 ? t : t0;
    };
    for (let i = 1; i < due.length; i++) {
      const v = due[i];
      const kv = key(v);
      let j = i - 1;
      while (j >= 0 && key(due[j]) > kv) {
        due[j + 1] = due[j];
        j--;
      }
      due[j + 1] = v;
    }
    const n = this.pendingCount;
    const mark = this.dueMark;
    for (const i of due) mark[i] = 1;
    for (const i of due) this.route(this.pending[i], 0, t0);
    // Compact: keep the not-yet-due records (swap buffers to stay allocation-free).
    // Intents queued while routing (pushIntent from a Governor) sit after `n` and are kept.
    let w = 0;
    for (let i = 0; i < this.pendingCount; i++) {
      if (i < n && mark[i]) {
        mark[i] = 0;
        continue;
      }
      if (w !== i) {
        const tmp = this.pending[w];
        this.pending[w] = this.pending[i];
        this.pending[i] = tmp;
      }
      w++;
    }
    this.pendingCount = w;
  }

  private isMatter(code: number): boolean {
    return (code >= Intent.createPulse && code <= Intent.deleteObject) || code === Intent.dialPulsar || code === Intent.cancelGesture;
  }

  /** Route one Intent record. */
  private route(rec: Float64Array, off: number, t0: number): void {
    const code = rec[off + IF.type] | 0;
    const raw = rec[off + IF.time];
    const time = raw >= 0 && Number.isFinite(raw) ? raw : t0;
    const source = rec[off + IF.source] | 0;
    const p = off + IF.p0;
    const num = (i: number) => (Number.isFinite(rec[p + i]) ? rec[p + i] : 0);

    // First touch starts everything (22 §Startup): bar 1 at the touch, Governor start, a Pulse there.
    if (!this.started) {
      const startsIt = (code === Intent.contact && num(2) > 0) || (this.isMatter(code) && code !== Intent.cancelGesture) || code === Intent.createPulsar;
      if (!startsIt) {
        if (code === Intent.setMacro || code === Intent.setLaw) this.controlIntent(code, rec, off, time);
        else this.governor.handleIntent(code, rec, off, time);
        return;
      }
      this.start(time, clamp(num(0), -this.world.w, this.world.w), clamp(num(1), -this.world.h, this.world.h));
    }

    if (source === 0 && this.isMatter(code)) {
      this.capture.push(rec, off, time);
    }

    if (code === Intent.setMacro || code === Intent.setLaw) {
      this.controlIntent(code, rec, off, time);
      return;
    }
    if (code === Intent.createPulse && this.firstPulseTime >= 0) {
      const near = Math.hypot(num(0) - this.firstPulseX, num(1) - this.firstPulseY) <= T.firstPulseDedupeSu;
      const soon = Math.abs(time - this.firstPulseTime) <= T.firstPulseDedupeS * this.sampleRate;
      this.firstPulseTime = -1;
      if (near && soon) return; // the first-touch Pulse already fired for this tap
    }
    if (this.world.applyIntent(code, rec, off, time)) return;
    if (!this.governor.handleIntent(code, rec, off, time)) {
      if (code === Intent.reseat) this.wm.reseat();
    }
  }

  /** setMacro / setLaw → legitimate Working Memory writes (healing keeps them). */
  private controlIntent(code: number, rec: Float64Array, off: number, time: number): void {
    const p = off + IF.p0;
    const id = rec[p] | 0;
    const v = Number.isFinite(rec[p + 1]) ? rec[p + 1] : 0;
    if (code === Intent.setMacro) {
      const m = this.scratchMacros;
      for (const k in m) delete (m as Record<string, unknown>)[k];
      const u = clamp(v, 0, 1);
      if (id === Macro.Leash) m.leash = u;
      else if (id === Macro.Crunch) m.crunch = u;
      else if (id === Macro.Heat) m.heat = u;
      else if (id === Macro.Threshold) m.threshold = u;
      else if (id === Macro.Strangeness) m.strangeness = u;
      encodeMacros(m, this.writeLegit);
    } else {
      const l = this.scratchLaws;
      for (const k in l) delete (l as Record<string, unknown>)[k];
      switch (id) {
        case Law.Gravity:
          l.gravity = clamp(Math.round(v), 0, 4) as LawsView['gravity'];
          break;
        case Law.GravityStrength:
          l.gravityStrength = clamp(v, 0, 2);
          break;
        case Law.Edges:
          l.edges = clamp(Math.round(v), 0, 2) as LawsView['edges'];
          break;
        case Law.Reflections:
          l.reflections = clamp(v, 0, 8);
          break;
        case Law.Viscosity:
          l.viscosity = clamp(v, 0, 1);
          break;
        case Law.Elasticity:
          l.elasticity = clamp(v, 0, 1);
          break;
        case Law.Time:
          // Accepts the multiplier (0.5 / 1 / 2) or the index (0 / 1 / 2).
          l.timeMul = v;
          break;
        case Law.Interference:
          l.interference = v > 0;
          break;
      }
      encodeLaws(l, this.writeLegit);
    }
    // Let the Governor know too (e.g. Leash curves, Inspector state); it must not write these bytes again.
    this.governor.handleIntent(code, rec, off, time);
  }

  // ───────────────────────────── Lifecycle ─────────────────────────────

  /** The first touch (22 §Startup). Called automatically by the first touch Intent. */
  start(time: number, x: number, y: number): void {
    if (this.started) return;
    this.started = true;
    this.transport.start(time);
    this.originTime = time;
    const hb = this.firstVisit && this.world.count(Kind.Pulsar) === 0 ? this.world.reserveId() : -1;
    this.governor.start(time, hb >= 0 ? { firstVisit: this.firstVisit, heartbeatId: hb } : { firstVisit: this.firstVisit });
    // A restored world (autosave / shared link) resumes now: let the Governor claim its voices.
    this.world.reannounce(time);
    const at = Math.max(time, this.simTime);
    this.world.createPulse(x, y, 1, at, 0, time);
    this.firstPulseTime = time;
    this.firstPulseX = x;
    this.firstPulseY = y;
    if (hb >= 0) this.world.scheduleHeartbeat(this.transport.nextDownbeat(time), x, y, hb);
  }

  /** Tab hidden / phone locked: physics stops with audio (20 §4). */
  suspend(): void {
    this.suspended = true;
  }

  /**
   * Back: resume physics; the groove restarts at the next downbeat (Pulsars are quiet until then).
   * `frame` is the current audio frame; a large jump is skipped rather than simulated.
   */
  resume(frame = this.simTime): void {
    this.suspended = false;
    if (frame > this.simTime + 0.25 * this.sampleRate) this.simTime = frame;
    if (this.started) this.world.quietUntil = this.transport.nextDownbeat(this.simTime, true);
  }

  setScreen(w: number, h: number): void {
    this.world.setScreen(w, h, this.simTime);
  }

  /** Screen size in CSS px → su. */
  setScreenPx(cssW: number, cssH: number): void {
    const s = worldSize(cssW, cssH);
    this.setScreen(s.w, s.h);
  }

  toCartridgeMatter(): { matter: CartridgeObject[]; shape: number } {
    return this.world.toCartridgeMatter();
  }

  /** Restore persistent matter, reflowed onto this screen. Born events go out with the next step. */
  fromCartridgeMatter(list: readonly CartridgeObject[], shape: number): void {
    this.world.fromCartridgeMatter(list, shape, this.simTime);
    const n = this.world.events.count;
    for (let i = 0; i < n; i++) this.dispatch(this.world.events.at(i));
    this.world.events.clear();
  }

  // ───────────────────────────── Step ─────────────────────────────

  /** One fixed step. */
  step(): void {
    const t0 = this.simTime;
    const t1 = t0 + this.stepSamples;
    const w = this.world;
    if (this.started) this.transport.update(t0);
    this.wm.heal(this.healPerStep, t0);
    if (this.report) {
      const f = this.report.read();
      this.lastReport = f;
      w.mirrorUnits(f);
    }
    w.beginStep(t0, t1);
    this.drainRing();
    this.applyDue(t0, t1);
    if (this.started) w.step();
    const ev = w.events;
    ev.sort();
    for (let i = 0; i < ev.count; i++) this.dispatch(ev.at(i));
    if (this.started) this.governor.tick(t1);
    w.flushDead(t1);
    if (this.started) this.capture.prune(t1 - CAPTURE_BARS * this.transport.samplesPerBar);
    this.simTime = t1;
    this.seq++;
    this.publish();
  }

  /** Lockstep: step until simTime ≥ sampleTime. */
  runUntil(sampleTime: number): void {
    let guard = 0;
    while (this.simTime < sampleTime && guard++ < 1e7) this.step();
  }

  private dispatch(e: WorldEvent): void {
    this.governor.onEvent(e);
    const fe = this.flash.event as FlashEventFn;
    let a = e.a;
    let b = e.b;
    switch (e.type) {
      case Evt.strike:
        a = e.other;
        b = e.a;
        break;
      case Evt.pulsarFire:
        a = e.b;
        b = e.a;
        break;
      case Evt.collision:
      case Evt.fuse:
      case Evt.split:
      case Evt.swallow:
        // a = the other object (protocol.ts Evt comments); b = WorldEvent.a (kind of B / DAC page).
        a = e.other;
        b = e.a;
        break;
    }
    fe.call(this.flash, e.type, e.time, e.x, e.y, e.strength, e.id, a, b, -1, e.kind);
  }

  // ───────────────────────────── Snapshot ─────────────────────────────

  private publish(): void {
    const bufs = this.snapshots;
    if (!bufs.length) return;
    const first = bufs[0].writeFrame();
    this.writeSnapshot(first);
    bufs[0].publish();
    for (let i = 1; i < bufs.length; i++) {
      const f = bufs[i].writeFrame();
      f.set(first.subarray(0, Math.min(first.length, f.length)));
      bufs[i].publish();
    }
  }

  /** Fill a snapshot frame (protocol.ts SH / OF / OE / SNAP_*). */
  writeSnapshot(f: Float64Array): void {
    const w = this.world;
    const tr = this.transport;
    const g = this.governor;
    const n = w.writeObjects(f);
    const h = f;
    for (let i = 0; i < SNAP_HEADER; i++) h[i] = 0;
    const L = w.laws;
    const M = w.macros;
    const rep = this.lastReport && this.lastReport.length >= REPORT_SIZE ? this.lastReport : null;
    h[SH.seq] = this.seq;
    h[SH.time] = this.simTime;
    h[SH.beat] = this.started ? tr.beatAt(this.simTime) : 0;
    h[SH.bpm] = tr.bpm;
    h[SH.beatsPerBar] = tr.beatsPerBar;
    h[SH.worldW] = w.w;
    h[SH.worldH] = w.h;
    h[SH.timeMul] = L.timeMul;
    h[SH.leash] = M.leash;
    h[SH.crunch] = M.crunch;
    h[SH.heat] = M.heat;
    h[SH.threshold] = M.threshold;
    h[SH.strangeness] = M.strangeness;
    h[SH.objectCount] = n;
    h[SH.pointCount] = w.lastPointCount;
    h[SH.anchorId] = w.anchorId();
    h[SH.hold] = w.holdState;
    h[SH.crunchPhase] = w.crunchPhase;
    h[SH.bangTime] = w.bangTime;
    h[SH.dimension] = g.dimension;
    h[SH.originTime] = this.originTime;
    h[SH.started] = this.started ? 1 : 0;
    h[SH.swing] = tr.swing;
    h[SH.key] = g.key ?? 0;
    h[SH.scale] = g.scale ?? 0;
    h[SH.tideRoot] = g.tideRoot ?? 0;
    h[SH.gravity] = L.gravity;
    h[SH.gravityStrength] = L.gravityStrength;
    h[SH.edges] = L.edges;
    h[SH.reflections] = L.reflections;
    h[SH.viscosity] = L.viscosity;
    h[SH.elasticity] = L.elasticity;
    h[SH.interference] = L.interference ? 1 : 0;
    h[SH.ghostCount] = g.ghostCount ?? 0;
    h[SH.capture] = 0;
    h[SH.captureBars] = 0;
    h[SH.firstVisit] = this.firstVisit ? 1 : 0;
    h[SH.captureBand] = g.captureBand();
    h[SH.ringAlpha] = g.ringAlpha();
    h[SH.sampleRate] = this.sampleRate;
    h[SH.lastKickTime] = rep ? rep[RH.lastKickTime] : -1;
    h[SH.visitorCount] = g.visitorCount ?? 0;
    h[SH.corruptionStage] = g.corruptionStage ?? 0;
    h[SH.soundA] = rep ? rep[RH.chipA] : -1;
    h[SH.soundB] = rep ? rep[RH.chipB] : -1;
    h[SH.video] = this.videoChip;
    h[SH.ghostMask] = 0;
    h[SH.oneFingerArm] = 0;
  }
}
