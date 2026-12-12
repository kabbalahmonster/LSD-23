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
import { Intent, IF, INTENT_SLOT, Evt, SH, SNAP_HEADER, REPORT_SIZE, RH, Op } from '../core/protocol';
import { Edges, Law, Macro, Kind, ROLE_COUNT, Source } from '../core/types';
import type { RequestWriter, FlashWriter, WorldEvent } from '../core/sim-contract';
import type { SpscRing, TripleBuffer } from '../core/channels';
import type { WorkingMemory } from '../memory/working-memory';
import { soundRevision, videoRevision } from '../storage/chip-versions';
import { encodeLaws, encodeMacros, readLaws, readMacros, newLaws, newMacros, PARK_DEFAULT, L as LA, type LawsView, type MacrosView } from '../memory/tables';
import { HDR, PALETTE_BASE, PALETTE_BYTES, SCRATCH_SHARED_DELTA, SCRATCH_SHARED_DELTA_BYTES, STYLE_A } from '../memory/map';
import { G, GOV_BASE, GOV_END, STYLE_RECORD_BYTES, decBpm, decSwing, decKey, decScale } from '../governor/tables';
import { applyLoadPlan, noPins, planDimensionLoad } from '../governor/load';
import type { Cartridge, CartridgeGhost, CartridgeObject } from '../storage/cartridge';
import { World } from './world';
import { CaptureBuffer, GhostBank, GHOST } from './ghosts';
import { NullGovernor, type GovernorFactory, type GovernorLike } from './governor-like';
import { T } from './tuning';
import { ChipEdits } from '../memory/chip-edits';
import { SocketOp } from '../audio/ids';
import { CorruptionEngine } from '../memory/corruption'; // Corruption hook (src/memory/corruption.ts)
import { VisitorDirector } from '../visitors/director'; // Visitors hook (src/visitors)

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
  /**
   * A returning session whose restored world has no Pulsar gets the heartbeat too, so a tap is never only a click
   * (owner, 2026-12-09). The app turns this on; offline harnesses leave it off so their scripts start as before.
   */
  heartbeatIfEmpty?: boolean;
  /** Initial tempo before the Governor sets it. */
  bpm?: number;
  /** Sample time of the first step. */
  startTime?: number;
  /** Returning with an autosave (or a shared link): persistent matter to restore. */
  restore?: { matter: CartridgeObject[]; shape: number } | null;
  /**
   * A Cartridge saved with an open field (26, N1): the field's tiles, applied before `restore` so matter in the outer
   * tiles comes back where it was. The Edges law is NOT changed here: the Cartridge's own laws follow (restoreState).
   */
  tiles?: number;
  /** Working Memory bytes healed per step (≈ per chip tick). */
  healPerStep?: number;
  /** Video chip id for the snapshot header (−1 unknown). */
  videoChip?: number;
  /** Visitors hook: persisted first-visit flag and total play time (s), from settings. */
  firstSaucerDone?: boolean;
  playedS?: number;
}

const MAX_PENDING = 512;
/** Shared Zone delta summary refresh: every 15 steps (≈ 4 Hz at 60 Hz). */
const DELTA_EVERY = 15;

/**
 * The non-matter part of a Cartridge (21): restored before the first touch ('restoreState') and
 * returned with every 'save' reply, so autosave never reconstructs it from a snapshot.
 */
export type CartridgeState = Pick<Cartridge, 'macros' | 'laws' | 'levels' | 'mutes' | 'key' | 'tempo'> & {
  dimension: { slot: number; overrides?: Record<string, number> };
  /** Ghosts (Cartridge format), Flight Plan and chips with pins. Optional so older callers still type-check. */
  ghosts?: CartridgeGhost[];
  flightPlan?: Cartridge['flightPlan'];
  chips?: Cartridge['chips'];
  /** Chip panel edits (a Cartridge's `patchEdits`). */
  patchEdits?: Cartridge['patchEdits'];
  /** Edits on chips that aren't seated. */
  benchEdits?: Cartridge['benchEdits'];
  /** Video chip control edits (D55). */
  videoEdits?: Cartridge['videoEdits'];
  /** Threshold pair (slots, 0 = none). */
  threshold?: Cartridge['threshold'];
};

/** Optional Governor extras SimCore uses when present (see governor-like.ts). */
interface GovernorExtras {
  /** Load a Dimension now (not on the next downbeat). Preferred over the private fallback. */
  loadDimensionNow?: (slot: number, time: number) => void;
  /** Runtime fallback: the Governor's own (TS-private) immediate loader. */
  applyLoad?: (slot: number, time: number) => void;
  /** True if the Governor itself sends Op.holdAll / Op.fadeAll for Hold and full stop. */
  handlesHoldAudio?: boolean;
  // ── Groovebox (Session 3): snapshot fields and Cartridge state ──
  readonly thresholdA?: number;
  readonly thresholdB?: number;
  restoreThresholdPair?: (a: number, b: number, encodeA: boolean) => void;
  readonly thresholdVideoA?: number;
  readonly thresholdVideoB?: number;
  readonly flightStep?: number;
  readonly kit?: number;
  readonly pinned?: number;
  readonly soundChips?: { soundA: number; soundB: number; video: number; splitA: number };
  /** The sample the latest sound chip swap lands on. */
  readonly soundSwapAt?: number;
  readonly flightPlanState?: Cartridge['flightPlan'];
  loadFlightPlan?: (fp: Cartridge['flightPlan']) => void;
  restoreChips?: (sound: ReadonlyArray<{ id: number; pinned: boolean }>, video: { id: number; pinned: boolean }, split: number, time: number) => void;
}
const CAPTURE_BARS = GHOST.historyBars;
/** What a Dimension load writes besides laws and macros, which a Cartridge saves in their own right. */
const OVERRIDE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [STYLE_A, STYLE_A + STYLE_RECORD_BYTES],
  [GOV_BASE, GOV_END],
];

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

/** Always-On Capture lives in ghosts.ts with the Ghosts it feeds. */
export { CaptureBuffer } from './ghosts';

export class SimCore {
  readonly sampleRate: number;
  readonly transport: Transport;
  readonly world: World;
  readonly governor: GovernorLike;
  readonly wm: WorkingMemory;
  /** Always-On Capture (the Ghosts' rolling buffer). */
  readonly capture: CaptureBuffer;
  /** Ghosts: capture, replay through the normal Intent path, Cartridge state. */
  readonly ghosts: GhostBank;
  /** Corruption hook: damages Working Memory each step; scales healing by the Style; stage byte and snapshot fields. */
  readonly corruption: CorruptionEngine;
  /** Chip panel edits: legitimate writes to the seated chips' tables, kept per chip across swaps. */
  readonly chipEdits: ChipEdits;
  /** Visitors hook: the Visitor director (22 step 3). */
  readonly visitors: VisitorDirector;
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
  /** Player role levels and mutes as last set (for the 'save' state; the Governor owns the sound). */
  readonly roleLevels = new Float64Array(ROLE_COUNT).fill(1);
  readonly roleMutes = new Uint8Array(ROLE_COUNT);
  private readonly scratchRec = new Float64Array(INTENT_SLOT);
  /** A Dimension restored before the first touch asked for an anchor Pulsar: make it at the first downbeat. */
  private anchorOnStart = false;
  private readonly heartbeatIfEmpty: boolean;
  private lastStage = -1;

  constructor(o: SimCoreOptions) {
    this.sampleRate = o.sampleRate;
    this.wm = o.wm;
    this.transport = new Transport(o.sampleRate, o.bpm ?? 120);
    this.stepSamples = o.sampleRate / SIM_HZ;
    this.simTime = o.startTime ?? 0;
    this.firstVisit = o.firstVisit ?? true;
    this.heartbeatIfEmpty = o.heartbeatIfEmpty ?? false;
    this.requests = o.requests ?? new NullRequests();
    this.flash = o.flash ?? new NullFlash();
    this.intents = o.intents ?? null;
    this.snapshots = o.snapshots ?? [];
    this.report = o.report ?? null;
    this.healPerStep = o.healPerStep ?? 23;
    this.videoChip = o.videoChip ?? -1;
    this.chipEdits = new ChipEdits(this.wm, (time, addr, byte) => this.requests.system(time, SocketOp.chipByte, -1, addr, byte));
    this.corruption = new CorruptionEngine({ wm: this.wm, sampleRate: o.sampleRate, flash: this.flash, transport: this.transport, seed: o.seed ?? 23 }); // Corruption hook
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
    this.syncChipEdits();
    // Visitors hook: they act through queued Intents, at step 3 of each World step.
    this.visitors = new VisitorDirector({
      world: this.world,
      mem: this.wm.mem,
      wm: this.wm,
      seed: o.seed ?? 23,
      push: (code, time, payload, source) => void this.intent(code, time, payload, source),
      chipA: () => (this.lastReport && this.lastReport.length >= REPORT_SIZE ? this.lastReport[RH.chipA] : 0),
      firstSaucerDone: o.firstSaucerDone,
      playedS: o.playedS,
      corruption: this.corruption, // Visitors hook: a Parasite nearby raises Corruption by one (13)
    });
    this.world.onVisitors = (t0, t1) => this.visitors.step(t0, t1);
    this.ghosts = new GhostBank({
      transport: this.transport,
      world: this.world,
      push: (rec) => void this.pushIntent(rec),
      event: (type, time, x, y, strength, id, a, b) => this.flash.event(type, time, x, y, strength, id, a, b),
    });
    this.capture = this.ghosts.capture;
    if (o.tiles && o.tiles > 1) this.world.setField(o.tiles, this.simTime);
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
    this.visitors.noteInput(code, rec, off, time); // Visitors hook: Attract Mode's idle count, the finger, the Hive's cells; a Panic's clean slate
    if (this.visitors.drops(code, rec, off, time)) return; // Visitors hook: nothing from them during a Panic's sweep, no planting once they've left

    // First touch starts everything (22 §Startup): bar 1 at the touch, Governor start, a Pulse there.
    if (code === Intent.setLevel || code === Intent.setMute) this.mirrorLevel(code, num(0), num(1));
    if (code === Intent.stress) this.corruption.setStress(num(0) > 0); // Corruption hook (still routed on)
    if (code === Intent.reseat) this.corruption.onReseat(time); // Corruption hook: a Reseat ends a Fake Crash (still routed on)
    if (code === Intent.captureBars || code === Intent.ghostControl) return this.ghostIntent(code, num(0), num(1), num(2), time);
    if (code === Intent.chipEdit) {
      if (source === 0) this.chipEdits.edit(rec[p], rec[p + 1]); // the player's own hand: Ghosts and Visitors don't edit chips
      return;
    }
    // Navigable space (26, N1): the field opens (or closes). Not a touch: it doesn't start the music.
    if (code === Intent.setField) {
      this.setField(num(0), time);
      return;
    }

    if (!this.started) {
      const startsIt = (code === Intent.contact && num(2) > 0) || (this.isMatter(code) && code !== Intent.cancelGesture) || code === Intent.createPulsar;
      if (!startsIt) {
        if (code === Intent.setMacro || code === Intent.setLaw) this.controlIntent(code, rec, off, time);
        else {
          // Settings the World keeps (reduced motion, tilt) apply before the first touch too; the Governor takes its own (volume).
          if (code === Intent.setSetting) this.world.applyIntent(code, rec, off, time);
          this.governor.handleIntent(code, rec, off, time);
        }
        return;
      }
      this.start(time, clamp(num(0), -this.world.fieldW, this.world.fieldW), clamp(num(1), -this.world.fieldH, this.world.fieldH));
    }

    // Always-On Capture (player matter only), with what each Intent refers to (Ghost references).
    const matter = this.isMatter(code);
    const ev0 = this.world.events.count;
    if (source === 0 && matter) {
      const ref = code >= Intent.strikeObject && code <= Intent.deleteObject ? this.world.get(num(0)) : code === Intent.dialPulsar ? this.world.get(num(0)) : undefined;
      // Ghosts record matter gestures: a replayed drag must not take hold of a Visitor.
      if (!ref || ref.kind !== Kind.Visitor) {
        this.capture.push(rec, off, time, this.transport.beatAt(time));
        if (ref && !ref.gone) this.capture.annotate(-1, ref.kind, ref.x, ref.y);
      }
    }
    // Panic: "Ghosts are muted but not deleted" (22).
    if (code === Intent.panic) for (let id = 1; id <= GHOST.max; id++) this.ghostIntent(Intent.ghostControl, id, 0, 0, time);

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
    if (this.visitors.intercept(code, rec, off, time)) return; // Visitors hook: their own Intents, touches on Visitors
    if (this.world.applyIntent(code, rec, off, time)) {
      if (matter && (source === 0 || (source >= Source.GhostBase && source < Source.VisitorBase))) this.noteCreated(source, rec[off + IF.handle] | 0, ev0);
      return;
    }
    if (!this.governor.handleIntent(code, rec, off, time)) {
      if (code === Intent.reseat) this.wm.reseat();
    }
  }

  /** The first object an Intent created (objectBorn since `ev0`): for capture references and Ghost reuse. */
  private noteCreated(source: number, handle: number, ev0: number): void {
    const ev = this.world.events;
    for (let i = ev0; i < ev.count; i++) {
      const e = ev.at(i);
      if (e.type !== Evt.objectBorn) continue;
      const m = this.world.get(e.id);
      if (!m || m.owner !== source) continue;
      if (source === 0) this.capture.annotate(e.id);
      else this.ghosts.onCreated(source, handle, e.id);
      return;
    }
  }

  /** captureBars (bars, armNext: 0 past, 1 next, 2 cancel) and ghostControl (id, op, value). */
  private ghostIntent(code: number, a: number, b: number, c: number, time: number): void {
    const gh = this.ghosts;
    if (code === Intent.captureBars) {
      if (!this.started) return;
      if (b === 2) gh.cancelCapture();
      else if (b > 0) gh.armNext(time, a);
      else gh.capturePast(time, a);
      return;
    }
    const id = Math.round(a);
    const op = Math.round(b);
    if (!gh.control(id, op, c, time)) return;
    // The Governor owns Ghost sound (setLevel / setMute 100+n).
    if (op === 0 || op === 1) this.sendGov(Intent.setMute, time, Source.VisitorBase + id, op === 0 ? 1 : 0);
    else if (op === 3) this.sendGov(Intent.setLevel, time, Source.VisitorBase + id, gh.get(id)!.level);
    else if (op === 2) {
      this.sendGov(Intent.setMute, time, Source.VisitorBase + id, 0);
      this.sendGov(Intent.setLevel, time, Source.VisitorBase + id, 1);
    }
  }

  /** Mirror player levels / mutes (save state), Ghost mutes / levels (100+n) and kind-group mutes (snapshot dimming). */
  private mirrorLevel(code: number, target: number, v: number): void {
    const t = Math.round(target);
    if (t >= 0 && t < ROLE_COUNT) {
      if (code === Intent.setLevel) this.roleLevels[t] = clamp(v, 0, 1);
      else this.roleMutes[t] = v ? 1 : 0;
    } else if (t > Source.VisitorBase && t <= Source.VisitorBase + GHOST.max) {
      const g = this.ghosts.get(t - Source.VisitorBase);
      if (g && code === Intent.setLevel) g.level = clamp(v, 0, 1);
      else if (g) g.muted = !!v;
    } else if (code === Intent.setMute && t >= 200 && t < 208) {
      const bit = 1 << (t - 200);
      this.world.kindMuteMask = v ? this.world.kindMuteMask | bit : this.world.kindMuteMask & ~bit;
    }
  }

  /** setMacro / setLaw → legitimate Working Memory writes (healing keeps them). */
  private controlIntent(code: number, rec: Float64Array, off: number, time: number, demo = true): void {
    const p = off + IF.p0;
    const id = rec[p] | 0;
    const v = Number.isFinite(rec[p + 1]) ? rec[p + 1] : 0;
    const mem = this.wm.mem;
    // Self-demonstrating Laws (06): a player change of Gravity / its strength / Edges drops a test Spark.
    const demoAddr = code !== Intent.setLaw ? -1 : id === Law.Gravity ? LA.gravity : id === Law.GravityStrength ? LA.gravityStrength : id === Law.Edges ? LA.edges : -1;
    const before = demoAddr >= 0 ? mem[demoAddr] : -1;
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
        case Law.Park:
          l.park = v > 0;
          break;
      }
      encodeLaws(l, this.writeLegit);
      if (demo && demoAddr >= 0 && mem[demoAddr] !== before && this.started && (rec[off + IF.source] | 0) === Source.Player) {
        this.world.refreshTables();
        this.world.demoSpark(Math.min(this.simTime + this.stepSamples, Math.max(this.simTime, time)));
      }
    }
    this.world.refreshTables(); // the snapshot of this very step shows the new value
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
    // The heartbeat comes whenever nothing restored keeps time: a returning session with an empty (or Pulsar-less)
    // world would otherwise answer a tap with only a click (owner, 2026-12-09; rule 12). A Pulsar-less restore gets
    // it at full level; the −6 dB lead-in stays a first-visit thing (the Governor reads firstVisit).
    const hb = (this.firstVisit || (this.heartbeatIfEmpty && !this.anchorOnStart)) && this.world.count(Kind.Pulsar) === 0 ? this.world.reserveId() : -1;
    this.governor.start(time, hb >= 0 ? { firstVisit: this.firstVisit, heartbeatId: hb } : { firstVisit: this.firstVisit });
    // A restored world (autosave / shared link) resumes now: let the Governor claim its voices.
    this.world.reannounce(time);
    const at = Math.max(time, this.simTime);
    this.world.createPulse(x, y, 1, at, 0, time);
    this.firstPulseTime = time;
    this.firstPulseX = x;
    this.firstPulseY = y;
    if (hb >= 0) this.world.scheduleHeartbeat(this.transport.nextDownbeat(time), x, y, hb);
    else if (this.anchorOnStart && this.world.count(Kind.Pulsar) === 0) this.world.requestAnchor(this.transport.nextDownbeat(time), 0, 0);
    this.anchorOnStart = false;
  }

  // ───────────────────────────── Cartridge state ─────────────────────────────

  /**
   * Restore the non-matter part of a validated Cartridge, as legitimate Working Memory writes.
   * Before the first touch the Dimension loads at once (not on a future downbeat), then the
   * Cartridge's own laws and macros are written over the Dimension's defaults, so they win.
   * Tempo, swing, key, levels and mutes go through the Governor's handleIntent with the usual codes.
   * After the first touch it still works, but the Dimension waits for the downbeat as usual.
   */
  restoreState(s: CartridgeState): void {
    const t = this.simTime;
    const g = this.governor as GovernorLike & GovernorExtras;
    const slot = Math.round(s.dimension?.slot ?? 0);
    if (slot >= 1 && slot <= 23) {
      if (!this.started && (g.loadDimensionNow || g.applyLoad)) {
        if (g.loadDimensionNow) g.loadDimensionNow(slot, t);
        else g.applyLoad!.call(g, slot, t);
        // An anchor the load asked for appears at the first downbeat after the touch, not now.
        if (this.world.cancelPendingAnchor()) this.anchorOnStart = true;
      } else this.sendGov(Intent.loadDimension, t, slot);
    }
    this.applyOverrides(s.dimension?.overrides);
    // Chips (and pins) after the Dimension, before the first touch only (later they'd need the downbeat).
    if (s.chips && !this.started && g.restoreChips) g.restoreChips(s.chips.sound, s.chips.video, s.chips.split, t);
    this.syncChipEdits();
    if (s.patchEdits) {
      const seated = g.soundChips;
      this.chipEdits.restore(s.patchEdits, s.chips ? [s.chips.sound[0]?.id ?? -1, s.chips.sound[1]?.id ?? -1] : [seated?.soundA ?? 0, seated?.soundB ?? -1], g.soundSwapAt ?? t, s.benchEdits ?? []);
    }
    if (s.videoEdits) this.chipEdits.restoreVideo(s.videoEdits);
    if (s.flightPlan !== undefined && g.loadFlightPlan) g.loadFlightPlan(s.flightPlan);
    if (s.ghosts) {
      const ids = this.ghosts.fromCartridge(s.ghosts);
      for (const id of ids) {
        const gh = this.ghosts.get(id)!;
        this.sendGov(Intent.setMute, t, Source.VisitorBase + id, gh.muted ? 1 : 0);
        this.sendGov(Intent.setLevel, t, Source.VisitorBase + id, gh.level);
      }
    }
    const l = s.laws;
    if (l) {
      encodeLaws(
        {
          gravity: clamp(Math.round(l.gravity), 0, 4) as LawsView['gravity'],
          gravityStrength: clamp(l.gravityStrength, 0, 2),
          edges: clamp(Math.round(l.edges), 0, 2) as LawsView['edges'],
          reflections: clamp(l.reflections, 0, 8),
          viscosity: clamp(l.viscosity, 0, 1),
          elasticity: clamp(l.elasticity, 0, 1),
          timeMul: l.time,
          interference: l.interference > 0,
          park: (l.park ?? (PARK_DEFAULT ? 1 : 0)) > 0,
        },
        this.writeLegit,
      );
    }
    const m = s.macros;
    if (m) {
      encodeMacros(
        { leash: clamp(m.leash, 0, 1), crunch: clamp(m.crunch, 0, 1), heat: clamp(m.heat, 0, 1), threshold: clamp(m.threshold, 0, 1), strangeness: clamp(m.strangeness, 0, 1) },
        this.writeLegit,
      );
    }
    // After the macros: the pair takes its side from the restored Threshold.
    if (s.threshold && s.threshold.b > 0 && !this.started && g.restoreThresholdPair) {
      const a = s.threshold.a || slot;
      const saved = Object.keys(s.dimension?.overrides ?? {}).some((k) => {
        const addr = Number(k.slice(1));
        return addr >= STYLE_A && addr < STYLE_A + STYLE_RECORD_BYTES;
      });
      g.restoreThresholdPair(a, s.threshold.b, a !== slot && !saved);
    }
    if (s.tempo) {
      this.sendGov(Intent.setTempo, t, s.tempo.bpm);
      this.sendGov(Intent.setSwing, t, s.tempo.swing);
    }
    if (s.key) this.sendGov(Intent.setKey, t, s.key.root, s.key.scale);
    for (let r = 0; r < ROLE_COUNT; r++) {
      if (s.levels && Number.isFinite(s.levels[r])) this.sendGov(Intent.setLevel, t, r, clamp(s.levels[r], 0, 1));
      if (s.mutes) this.sendGov(Intent.setMute, t, r, s.mutes[r] ? 1 : 0);
    }
    this.world.refreshTables();
  }

  /** The current non-matter state for a Cartridge: from the Clean Image (never damage) and the Governor. */
  saveState(): CartridgeState {
    const c = this.wm.clean ?? this.wm.mem;
    const laws = readLaws(c, newLaws());
    const mac = readMacros(c, newMacros());
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    return {
      dimension: { slot: this.governor.dimension, overrides: this.overrides(c) },
      macros: { leash: r3(mac.leash), crunch: r3(mac.crunch), heat: r3(mac.heat), threshold: r3(mac.threshold), strangeness: r3(mac.strangeness) },
      laws: {
        gravity: laws.gravity,
        gravityStrength: r3(laws.gravityStrength),
        edges: laws.edges,
        reflections: laws.reflections,
        viscosity: r3(laws.viscosity),
        elasticity: r3(laws.elasticity),
        time: laws.timeMul,
        interference: laws.interference ? 1 : 0,
        park: laws.park ? 1 : 0,
      },
      levels: Array.from(this.roleLevels),
      mutes: Array.from(this.roleMutes),
      key: { root: decKey(c[G.key]), scale: decScale(c[G.scale]) },
      tempo: { bpm: decBpm(c[G.bpm]), swing: decSwing(c[G.swing]) },
      patchEdits: this.chipEdits.toCartridge(),
      benchEdits: this.chipEdits.benchToCartridge(),
      videoEdits: this.chipEdits.videoToCartridge(),
      ghosts: this.ghosts.toCartridge(),
      flightPlan: (this.governor as GovernorExtras).flightPlanState ?? null,
      threshold: { a: Math.max(0, (this.governor as GovernorExtras).thresholdA ?? 0), b: Math.max(0, (this.governor as GovernorExtras).thresholdB ?? 0) },
      ...this.chipsState(),
    };
  }

  /** Whichever sound chips are in the sockets now get their edits back (with no Governor to ask, socket A is chip 0). */
  private syncChipEdits(): void {
    const gx = this.governor as GovernorLike & GovernorExtras;
    const c = gx.soundChips;
    if (c) this.chipEdits.sync(c.soundA, c.soundB, gx.soundSwapAt ?? this.simTime, this.started);
    else this.chipEdits.sync(0, -1);
    // Video tables are installed on seat (28): the seated chip, or a crossing's two, in the video banks.
    this.chipEdits.syncVideo(c ? c.video : this.videoChip, gx.thresholdVideoA ?? -1, gx.thresholdVideoB ?? -1);
  }

  /**
   * Doc 21's Dimension overrides: Clean Image bytes of the Style and music tables that differ from what the
   * factory Dimension would write (a Dice roll, a Threshold blend). Key `b<address>`, value the byte.
   */
  private overrides(clean: Uint8Array): Record<string, number> {
    const out: Record<string, number> = {};
    const rom = this.wm.rom;
    const slot = this.governor.dimension;
    if (!rom || !(slot >= 1 && slot <= 23)) return out;
    const factory = rom.slice();
    applyLoadPlan(planDimensionLoad(slot, noPins(), true), (a, b) => (factory[a & 0xffff] = b & 255));
    for (const [start, end] of OVERRIDE_RANGES) for (let a = start; a < end; a++) if (clean[a] !== factory[a]) out[`b${a}`] = clean[a];
    return out;
  }

  /** Untrusted (a Cartridge): only those two tables, and every byte of them decodes safely (rule 8). */
  private applyOverrides(o: Record<string, number> | undefined): void {
    if (!o) return;
    for (const k of Object.keys(o)) {
      const a = Number(k.slice(1));
      if (k[0] === 'b' && OVERRIDE_RANGES.some(([start, end]) => a >= start && a < end)) this.writeLegit(a, Math.round(o[k]) & 255);
    }
  }

  /** Installed chips and pins, in Cartridge form (when the Governor knows them). */
  private chipsState(): { chips?: Cartridge['chips'] } {
    const g = this.governor as GovernorLike & GovernorExtras;
    const c = g.soundChips;
    if (!c) return {};
    const pin = g.pinned ?? 0;
    const sound = [{ id: c.soundA, revision: soundRevision(c.soundA), pinned: (pin & 1) !== 0 }];
    if (c.soundB >= 0) sound.push({ id: c.soundB, revision: soundRevision(c.soundB), pinned: (pin & 2) !== 0 });
    return { chips: { sound, video: { id: c.video, revision: videoRevision(c.video), pinned: (pin & 4) !== 0 }, split: c.soundB >= 0 ? clamp(c.splitA, 1, 22) : 16 } };
  }

  /** One Intent straight to the Governor (and the level/mute mirror). Allocation-free. */
  private sendGov(code: number, time: number, ...payload: number[]): void {
    const r = this.scratchRec;
    r.fill(0);
    r[IF.type] = code;
    r[IF.time] = time;
    r[IF.source] = Source.Player;
    for (let i = 0; i < payload.length; i++) r[IF.p0 + i] = payload[i];
    if (code === Intent.setLevel || code === Intent.setMute) this.mirrorLevel(code, payload[0], payload[1]);
    this.governor.handleIntent(code, r, 0, time);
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

  /**
   * Navigable space (26, N1): tiles per side of the field (1 closed, FIELD_TILES open). The World's bounds become
   * tiles × the home screen, centred on it; matter isn't moved. Opening sets the Edges law to Wrap (owner decision 1
   * in 26) through the player's own path (a legitimate Working Memory write, so the Laws panel and SH.edges show it
   * and the player can change it back), but without the self-demonstrating test Spark: opening the field is a
   * camera act, and a Spark dropping at Home while the player looks elsewhere would be noise (BUILD-LOG, Session 8).
   */
  setField(tiles: number, time = this.simTime): void {
    const was = this.world.tiles;
    const t = Number.isFinite(time) ? Math.min(this.simTime + this.stepSamples, Math.max(this.simTime, time)) : this.simTime;
    if (!this.world.setField(tiles, t)) return;
    if (was === 1 && this.world.tiles > 1) {
      const r = this.fieldRec;
      r.fill(0);
      r[IF.type] = Intent.setLaw;
      r[IF.time] = t;
      r[IF.source] = Source.Player;
      r[IF.p0] = Law.Edges;
      r[IF.p0 + 1] = Edges.Wrap;
      this.controlIntent(Intent.setLaw, r, 0, t, false);
    }
  }
  private fieldRec = new Float64Array(INTENT_SLOT);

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
    this.wm.heal(this.corruption.healBytes(this.healPerStep), t0); // Corruption hook: × the Style's heal multiplier
    if (this.report) {
      const f = this.report.read();
      this.lastReport = f;
      w.mirrorUnits(f);
    }
    const dv = this.corruption.dejaVuTime;
    this.corruption.step(t1, this.started && w.holdState === 0, this.lastReport); // Corruption hook: damage, stage, Déjà vu
    // Déjà vu sound: the socket replays its last bar from that downbeat (the renderer replays the light).
    if (this.corruption.dejaVuTime !== dv && this.requests) this.requests.system(this.corruption.dejaVuTime, Op.dejaVu, -1, this.transport.samplesPerBar, 1);
    this.corruption.drainRequests(this.requests); // Corruption hook: Fake Crash buzz and reboot chime
    w.beginStep(t0, t1);
    this.drainRing();
    if (this.started && this.ghosts.busy) {
      // Ghosts: close a capture window that has ended, then queue this step's replayed Intents.
      this.ghosts.updateCapture(t0);
      this.ghosts.update(t0, t1);
    }
    this.applyDue(t0, t1);
    if (this.started) w.step();
    const ev = w.events;
    ev.sort();
    for (let i = 0; i < ev.count; i++) this.dispatch(ev.at(i));
    if (this.started) this.governor.tick(t1);
    w.flushDead(t1);
    if (this.started) this.capture.prune(t1 - CAPTURE_BARS * this.transport.samplesPerBar);
    this.syncChipEdits();
    this.simTime = t1;
    this.seq++;
    if (this.seq % DELTA_EVERY === 0) this.writeSharedDelta();
    this.publish();
  }

  /** Lockstep: step until simTime ≥ sampleTime. */
  runUntil(sampleTime: number): void {
    let guard = 0;
    while (this.simTime < sampleTime && guard++ < 1e7) this.step();
  }

  /**
   * Shared Zone delta summary (13 §One memory map): for each of the 32 palettes at $6000 (96 bytes),
   * the average of (Working − Clean), rounded and clamped to a signed byte, at SCRATCH_SHARED_DELTA.
   * Zero when clean. Also the Corruption stage byte in the header (0 until Session 3), as a
   * legitimate write so healing never fights it.
   */
  writeSharedDelta(): void {
    const mem = this.wm.mem;
    const clean = this.wm.clean;
    for (let p = 0; p < SCRATCH_SHARED_DELTA_BYTES; p++) {
      let sum = 0;
      if (clean) {
        const a0 = PALETTE_BASE + p * PALETTE_BYTES;
        for (let a = a0; a < a0 + PALETTE_BYTES; a++) sum += mem[a] - clean[a];
      }
      const d = Math.max(-128, Math.min(127, Math.round(sum / PALETTE_BYTES)));
      mem[SCRATCH_SHARED_DELTA + p] = d & 255;
    }
    const stage = clamp(Math.round(this.corruption.stage), 0, 5); // Corruption hook
    if (stage !== this.lastStage || mem[HDR.corruptionStage] !== stage) {
      this.lastStage = stage;
      this.wm.writeLegit(HDR.corruptionStage, stage);
    }
  }

  private dispatch(e: WorldEvent): void {
    if (e.type === Evt.holdChanged && !(this.governor as GovernorExtras).handlesHoldAudio) {
      // Hold freezes voices (decays still run); a full stop fades everything over one bar (22 §Hold).
      this.requests.system(e.time, Op.holdAll, -1, e.a === 0 ? 0 : 1);
      if (e.a === 2) this.requests.system(e.time, Op.fadeAll, -1, this.transport.samplesPerBar / this.sampleRate);
    }
    this.governor.onEvent(e);
    this.visitors.onEvent(e); // Visitors hook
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
    // The field (the home screen while it's closed); tiles = SH.worldW ÷ the home width (26, N1).
    h[SH.worldW] = w.fieldW;
    h[SH.worldH] = w.fieldH;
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
    h[SH.park] = L.park ? 1 : 0;
    h[SH.ghostCount] = this.ghosts.count;
    h[SH.capture] = this.ghosts.state;
    h[SH.captureBars] = this.ghosts.bars;
    h[SH.firstVisit] = this.firstVisit ? 1 : 0;
    h[SH.captureBand] = g.captureBand();
    h[SH.ringAlpha] = g.ringAlpha();
    h[SH.sampleRate] = this.sampleRate;
    h[SH.lastKickTime] = rep ? rep[RH.lastKickTime] : -1;
    h[SH.visitorCount] = g.visitorCount ?? 0;
    this.visitors.writeSnapshot(h); // Visitors hook: SH.visitorCount, SH.visitorEnabledMask, firstSaucerDone (slot 58, requested)
    this.corruption.writeSnapshot(h); // Corruption hook: SH.corruptionStage, SH.stress, SH.dejaVuTime
    h[SH.soundA] = rep ? rep[RH.chipA] : -1;
    h[SH.soundB] = rep ? rep[RH.chipB] : -1;
    const gx = g as GovernorLike & GovernorExtras;
    h[SH.video] = gx.soundChips ? gx.soundChips.video : this.videoChip;
    // Ghosts, Dimensions and Flight Plan (bit id − 1 per Ghost).
    h[SH.ghostMask] = this.ghosts.mask;
    h[SH.ghostMuteMask] = this.ghosts.muteMask;
    h[SH.thresholdA] = gx.thresholdA ?? -1;
    h[SH.thresholdB] = gx.thresholdB ?? -1;
    h[SH.thresholdChipA] = (gx.thresholdVideoA ?? -1) + 1;
    h[SH.thresholdChipB] = (gx.thresholdVideoB ?? -1) + 1;
    h[SH.flightStep] = gx.flightStep ?? -1;
    h[SH.kit] = gx.kit ?? 0;
    h[SH.pinned] = gx.pinned ?? 0;
    h[SH.oneFingerArm] = 0;
  }
}
