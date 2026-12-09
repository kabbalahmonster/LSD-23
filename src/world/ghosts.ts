/**
 * Always-On Capture and Ghosts (23 §Capture and Ghosts, 21 §Ghost).
 *
 *  - CaptureBuffer: the last 16 bars of player matter Intents, with the beat each landed on, the object
 *    each one created (if any), and, for object references, the referenced object's kind and position.
 *  - buildGhost: a window of captured Intents → a Ghost's stored records (Cartridge format), positions
 *    normalised by width / height, handles renumbered to local handles, references resolved to local
 *    handles (objects the Ghost itself made) or ref groups (kind + position, matched within 0.05 su).
 *    Gestures that start outside the window are dropped; gestures still open at the end are closed there.
 *  - GhostBank: up to 23 Ghosts replaying on a loop from a downbeat. Ghost Intents go back through the
 *    host's normal Intent path with `source = ghost id`, so they are exactly player Intents in a loop.
 *
 * Stored record (CartridgeGhost.intents, 15 numbers): [beatOffset, code, localHandle, p0..p11].
 * For object-reference Intents: p0 = local creator handle (> 0) or ref group (< 0); p9 kind, p10 nx, p11 ny.
 * Nothing here allocates per step except Map bookkeeping when objects are born.
 */
import { capGhostIntents } from '../storage/cartridge';
import { Evt, IF, INTENT_SLOT, Intent } from '../core/protocol';
import { Flag, Kind } from '../core/types';
import type { Transport } from '../core/transport';
import type { CartridgeGhost } from '../storage/cartridge';

/** Tuned starting values. */
export const GHOST = {
  max: 23,
  /** Capture Past default length (bars) when the Time panel sends none. */
  defaultBars: 4,
  /** Always-On Capture history (bars). */
  historyBars: 16,
  maxBars: 16,
  /** Reference matching radius (su). */
  matchSu: 0.05,
  /** The 24th pip lights palely for Ghost touches (contact event strength; the player's is 1). */
  pipStrength: 0.3,
  /** A synthesised gesture close sits this many beats before the loop end. */
  closeEps: 1 / 64,
  /** Continuous gesture records are kept at most this often (beats): 62 ms at 120 bpm. */
  thinBeats: 1 / 8,
  /** Past this many records the gap doubles until it fits. About 44 B each in a Cartridge, whose limit is 64 KB. */
  maxRecords: 400,
  /** Ghost Intents more than this many beats late (e.g. after a suspend jump) are skipped, not played late. */
  staleBeats: 1,
} as const;

export const GHOST_REC = 15;
const R_BEAT = 0;
const R_CODE = 1;
const R_HANDLE = 2;
const R_P = 3;
const R_KIND = R_P + 9;
const R_NX = R_P + 10;
const R_NY = R_P + 11;

const CAPACITY = 4096;
/** Stored precision: 1/1000 beat (0.5 ms at 120 bpm) and 1/10000 of the screen. Whole numbers stay whole. */
const round = (v: number, k: number): number => Math.round(v * k) / k;
const THINNED = new Set<number>([Intent.growMass, Intent.extendStream, Intent.growVoid, Intent.moveObject]);

/**
 * Thin the continuous records of a gesture to at most one per `gap` beats, per gesture. Begins, ends and
 * strikes always stay, and an end carries the gesture's last position.
 */
function thinRecords(recs: readonly number[][], gap: number): number[][] {
  const last = new Map<number, number>();
  return recs.filter((r) => {
    const code = r[R_CODE] | 0;
    if (!THINNED.has(code)) return true;
    const key = code === Intent.moveObject ? r[R_P] * 256 + code : r[R_HANDLE] * 256 + code;
    const at = last.get(key);
    if (at !== undefined && r[R_BEAT] - at < gap) return false;
    last.set(key, r[R_BEAT]);
    return true;
  });
}

// ── Intent classes ──
const BEGIN = new Set<number>([Intent.beginMass, Intent.beginStream, Intent.beginVoid]);
const CONTINUE = new Set<number>([Intent.growMass, Intent.extendStream, Intent.growVoid]);
const END = new Set<number>([Intent.releaseMass, Intent.endStream, Intent.endVoid]);
const CREATE = new Set<number>([Intent.createPulse, Intent.createSparks, Intent.createPulsar, Intent.createString]);
const REF = new Set<number>([Intent.strikeObject, Intent.moveObject, Intent.releaseObject, Intent.setObjectValue, Intent.deleteObject, Intent.dialPulsar]);
/** Creators of persistent objects: reused each cycle while alive, recreated when not. */
const PERSISTENT_CREATE = new Set<number>([Intent.beginMass, Intent.beginVoid, Intent.createPulsar, Intent.createString]);
const CREATOR_KIND: Record<number, number> = {
  [Intent.createPulse]: Kind.Pulse,
  [Intent.createSparks]: Kind.Spark,
  [Intent.beginMass]: Kind.Mass,
  [Intent.beginStream]: Kind.Stream,
  [Intent.createPulsar]: Kind.Pulsar,
  [Intent.createString]: Kind.String,
  [Intent.beginVoid]: Kind.Void,
};
/** Payload indices holding x (y is the next one), per code. */
const XS: Record<number, readonly number[]> = {
  [Intent.createPulse]: [0],
  [Intent.createSparks]: [0],
  [Intent.beginMass]: [0],
  [Intent.growMass]: [0],
  [Intent.releaseMass]: [0],
  [Intent.beginStream]: [0],
  [Intent.extendStream]: [0],
  [Intent.endStream]: [0],
  [Intent.createPulsar]: [0],
  [Intent.createString]: [0, 2],
  [Intent.beginVoid]: [0],
  [Intent.growVoid]: [0],
  [Intent.endVoid]: [0],
  [Intent.moveObject]: [1],
  [Intent.releaseObject]: [1],
};
const NONE: readonly number[] = [];

/** True for codes a Ghost records (matter gestures only in v1). */
export function ghostRecords(code: number): boolean {
  return BEGIN.has(code) || CONTINUE.has(code) || END.has(code) || CREATE.has(code) || REF.has(code) || code === Intent.cancelGesture;
}

// ───────────────────────────── Always-On Capture ─────────────────────────────

export interface CapturedIntent {
  /** Absolute beat the Intent took effect on. */
  beat: number;
  /** The Intent record (IF layout, INTENT_SLOT numbers). */
  rec: Float64Array;
  /** Id of the object this Intent created, or −1. */
  created: number;
  /** For reference Intents: the referenced object's kind (−1 unknown) and position in su, before the Intent. */
  refKind: number;
  refX: number;
  refY: number;
}

/**
 * Always-On Capture (23 §Capture): the last 16 bars of player matter Intents, as full Intent records
 * with their effective sample time in IF.time. Fixed memory; oldest records are overwritten.
 */
export class CaptureBuffer {
  readonly data = new Float64Array(CAPACITY * INTENT_SLOT);
  readonly beats = new Float64Array(CAPACITY);
  readonly created = new Float64Array(CAPACITY);
  readonly refKind = new Float64Array(CAPACITY);
  readonly refX = new Float64Array(CAPACITY);
  readonly refY = new Float64Array(CAPACITY);
  private head = 0; // index of the oldest
  count = 0;
  /** Slot of the newest record (−1 none), for annotating it after it was applied. */
  last = -1;

  push(rec: Float64Array, off: number, time: number, beat = NaN): void {
    let i: number;
    if (this.count < CAPACITY) i = (this.head + this.count++) % CAPACITY;
    else {
      i = this.head;
      this.head = (this.head + 1) % CAPACITY;
    }
    const o = i * INTENT_SLOT;
    for (let k = 0; k < INTENT_SLOT; k++) this.data[o + k] = rec[off + k];
    this.data[o + IF.time] = time;
    this.beats[i] = beat;
    this.created[i] = -1;
    this.refKind[i] = -1;
    this.refX[i] = 0;
    this.refY[i] = 0;
    this.last = i;
  }
  /** Annotate the newest record. */
  annotate(created: number, refKind = -1, refX = 0, refY = 0): void {
    if (this.last < 0) return;
    if (created >= 0) this.created[this.last] = created;
    if (refKind >= 0) {
      this.refKind[this.last] = refKind;
      this.refX[this.last] = refX;
      this.refY[this.last] = refY;
    }
  }
  /** Drop records older than `before` (sample time). */
  prune(before: number): void {
    while (this.count > 0 && this.data[this.head * INTENT_SLOT + IF.time] < before) {
      if (this.last === this.head) this.last = -1;
      this.head = (this.head + 1) % CAPACITY;
      this.count--;
    }
  }
  /** Offset into `data` of the i-th oldest record. */
  offsetOf(i: number): number {
    return ((this.head + i) % CAPACITY) * INTENT_SLOT;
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
  /** The captured Intents with fromBeat ≤ beat < toBeat, oldest first (allocates; call when capturing). */
  window(fromBeat: number, toBeat: number): CapturedIntent[] {
    const out: CapturedIntent[] = [];
    for (let k = 0; k < this.count; k++) {
      const i = (this.head + k) % CAPACITY;
      const b = this.beats[i];
      if (!(b >= fromBeat && b < toBeat)) continue;
      const o = i * INTENT_SLOT;
      out.push({ beat: b, rec: this.data.slice(o, o + INTENT_SLOT), created: this.created[i], refKind: this.refKind[i], refX: this.refX[i], refY: this.refY[i] });
    }
    return out;
  }
  clear(): void {
    this.head = 0;
    this.count = 0;
    this.last = -1;
  }
}

// ───────────────────────────── Building a Ghost ─────────────────────────────

export interface BuiltGhost {
  /** Stored records, GHOST_REC numbers each, sorted by beat. */
  intents: number[];
  /** Colour: the main matter kind it contains (21 §Ghost). */
  colour: number;
}

/**
 * Turn a window of captured Intents into a Ghost (pure). `startBeat`..`endBeat` is the loop; `w`, `h`
 * the world size in su at capture time (positions are stored normalised).
 */
export function buildGhost(list: readonly CapturedIntent[], startBeat: number, endBeat: number, w: number, h: number): BuiltGhost {
  const len = endBeat - startBeat;
  const out: number[][] = [];
  const open = new Map<number, { local: number; code: number; x: number; y: number; r: number }>();
  const createdBy = new Map<number, number>(); // object id → local handle
  const groups = new Map<number, number>(); // object id → ref group (< 0)
  const grabs = new Map<number, number[]>(); // object id → last moveObject record (open drag)
  const kinds = new Array<number>(8).fill(0);
  let nextLocal = 1;
  let nextGroup = -1;
  const sorted = list.slice().sort((a, b) => a.beat - b.beat);

  const put = (beat: number, code: number, local: number, rec: Float64Array | null, p?: number[]): number[] => {
    const r = new Array<number>(GHOST_REC).fill(0);
    r[R_BEAT] = Math.min(len - GHOST.closeEps, Math.max(0, beat));
    r[R_CODE] = code;
    r[R_HANDLE] = local;
    for (let i = 0; i < 12; i++) r[R_P + i] = p ? (p[i] ?? 0) : rec ? fin(rec[IF.p0 + i]) : 0;
    for (const xi of XS[code] ?? NONE) {
      r[R_P + xi] = w > 0 ? r[R_P + xi] / w : 0;
      r[R_P + xi + 1] = h > 0 ? r[R_P + xi + 1] / h : 0;
    }
    out.push(r);
    return r;
  };

  for (const c of sorted) {
    if (!(c.beat >= startBeat && c.beat < endBeat)) continue;
    const rec = c.rec;
    const code = rec[IF.type] | 0;
    const handle = rec[IF.handle] | 0;
    const beat = c.beat - startBeat;
    const p = (i: number) => fin(rec[IF.p0 + i]);
    if (BEGIN.has(code)) {
      const local = nextLocal++;
      open.set(handle, { local, code, x: p(0), y: p(1), r: p(2) });
      if (c.created >= 0) createdBy.set(c.created, local);
      kinds[CREATOR_KIND[code]]++;
      put(beat, code, local, rec);
    } else if (CONTINUE.has(code) || END.has(code)) {
      const st = open.get(handle);
      if (!st) continue; // started outside the window
      st.x = p(0);
      st.y = p(1);
      if (code !== Intent.extendStream && code !== Intent.endStream) st.r = p(2);
      put(beat, code, st.local, rec);
      if (END.has(code)) open.delete(handle);
    } else if (code === Intent.cancelGesture) {
      const st = open.get(p(0) | 0);
      if (!st) continue;
      const r = put(beat, code, st.local, rec);
      r[R_P] = st.local;
      open.delete(p(0) | 0);
    } else if (CREATE.has(code)) {
      const local = nextLocal++;
      if (c.created >= 0) createdBy.set(c.created, local);
      kinds[CREATOR_KIND[code]]++;
      put(beat, code, local, rec);
    } else if (REF.has(code)) {
      const id = p(0);
      let ref = createdBy.get(id) ?? 0;
      if (ref === 0) {
        if (!(c.refKind >= 0)) continue; // nothing to match against later
        ref = groups.get(id) ?? 0;
        if (ref === 0) {
          ref = nextGroup--;
          groups.set(id, ref);
        }
      }
      if (code === Intent.releaseObject) {
        if (!grabs.has(id)) continue; // the drag started outside the window
        grabs.delete(id);
      }
      const r = put(beat, code, 0, rec);
      r[R_P] = ref;
      r[R_KIND] = c.refKind >= 0 ? c.refKind : -1;
      r[R_NX] = w > 0 ? c.refX / w : 0;
      r[R_NY] = h > 0 ? c.refY / h : 0;
      if (code === Intent.moveObject) grabs.set(id, r);
    }
  }
  // Close what is still open, at the loop end.
  const endAt = len - GHOST.closeEps;
  for (const st of open.values()) {
    if (st.code === Intent.beginMass) put(endAt, Intent.releaseMass, st.local, null, [st.x, st.y, st.r, 0, 0, 0]);
    else if (st.code === Intent.beginStream) put(endAt, Intent.endStream, st.local, null, [st.x, st.y]);
    else if (st.code === Intent.beginVoid) put(endAt, Intent.endVoid, st.local, null, [st.x, st.y, st.r]);
  }
  for (const g of grabs.values()) {
    const r = new Array<number>(GHOST_REC).fill(0);
    r[R_BEAT] = endAt;
    r[R_CODE] = Intent.releaseObject;
    r[R_P] = g[R_P];
    r[R_P + 1] = g[R_P + 1];
    r[R_P + 2] = g[R_P + 2];
    r[R_KIND] = g[R_KIND];
    r[R_NX] = g[R_P + 1];
    r[R_NY] = g[R_P + 2];
    out.push(r);
  }
  out.sort((a, b) => a[R_BEAT] - b[R_BEAT]);
  let colour: number = Kind.Pulse;
  for (let k = 0; k < 8; k++) if (kinds[k] > kinds[colour]) colour = k;
  let kept = thinRecords(out, GHOST.thinBeats);
  for (let gap = GHOST.thinBeats * 2; kept.length > GHOST.maxRecords && gap <= len; gap *= 2) kept = thinRecords(out, gap);
  return { intents: capGhostIntents(kept.flat()), colour };
}

function fin(v: number): number {
  return Number.isFinite(v) ? v : 0;
}

// ───────────────────────────── Replay ─────────────────────────────

/** What a Ghost needs from its host (SimCore). */
export interface GhostWorld {
  readonly w: number;
  readonly h: number;
  get(id: number): { kind: number; x: number; y: number; owner: number; flags: number; gone?: boolean } | undefined;
  forEach(cb: (m: { id: number; kind: number; x: number; y: number; flags: number }) => void): void;
}
export interface GhostHost {
  readonly transport: Transport;
  readonly world: GhostWorld;
  /** Queue an Intent record through the normal Intent path (copied). */
  push(rec: Float64Array): void;
  /** A renderer/main event (Evt). */
  event(type: number, time: number, x: number, y: number, strength: number, id: number, a: number, b: number): void;
}

export class Ghost {
  readonly id: number;
  lengthBars: number;
  readonly data: Float64Array;
  readonly n: number;
  muted = false;
  level = 1;
  colour: number;
  /** Absolute beat the current cycle started on; NaN = waiting for the next downbeat. */
  startBeat = NaN;
  cursor = 0;
  cycles = 0;
  /** local handle → live object id (persistent objects this Ghost made). */
  readonly live = new Map<number, number>();
  /** Local handles whose creation was skipped this cycle (object reused). */
  readonly skip = new Set<number>();
  /** Ref group → object id matched this cycle. */
  readonly groups = new Map<number, number>();

  constructor(id: number, lengthBars: number, intents: ArrayLike<number>, colour: number) {
    this.id = id;
    this.lengthBars = Math.max(1, Math.min(GHOST.maxBars, Math.round(lengthBars) || 1));
    // Keep whole, allowed records, sorted by beat.
    const recs: number[][] = [];
    const n = Math.floor(intents.length / GHOST_REC);
    for (let i = 0; i < n; i++) {
      const r = Array.from({ length: GHOST_REC }, (_, k) => {
        const v = fin(+intents[i * GHOST_REC + k]);
        return k === R_BEAT ? round(v, 1000) : k >= R_P ? round(v, 10000) : v;
      });
      if (ghostRecords(r[R_CODE] | 0) && r[R_BEAT] >= 0) recs.push(r);
    }
    recs.sort((a, b) => a[R_BEAT] - b[R_BEAT]);
    this.data = Float64Array.from(recs.flat());
    this.n = recs.length;
    this.colour = Math.max(0, Math.min(7, colour | 0));
  }

  toCartridge(): CartridgeGhost {
    return { lengthBars: this.lengthBars, muted: this.muted, level: this.level, colour: this.colour, intents: Array.from(this.data) };
  }
}

/** Capture state for the snapshot (SH.capture): 0 idle, 1 armed, 2 recording. */
export const CaptureState = { Idle: 0, Armed: 1, Recording: 2 } as const;

export class GhostBank {
  readonly capture = new CaptureBuffer();
  readonly ghosts: (Ghost | null)[] = new Array(GHOST.max + 1).fill(null);
  /** Capture Past length (bars) when the request carries none. */
  pastBars: number = GHOST.defaultBars;
  state: number = CaptureState.Idle;
  bars = 0;
  private winStart = NaN;
  private winEnd = NaN;
  /** The window closes in the future, so replay continues straight from its end (seamless loop). */
  private endAhead = false;
  private readonly rec = new Float64Array(INTENT_SLOT);
  // Matching scratch (no closures per call).
  private mKind = -1;
  private mX = 0;
  private mY = 0;
  private mBest = -1;
  private mBestD = Infinity;
  private readonly matcher = (m: { id: number; kind: number; x: number; y: number; flags: number }): void => {
    if (m.kind !== this.mKind || m.flags & Flag.Dying) return;
    const d = Math.hypot(m.x - this.mX, m.y - this.mY);
    if (d <= GHOST.matchSu && d < this.mBestD) {
      this.mBestD = d;
      this.mBest = m.id;
    }
  };

  constructor(private readonly host: GhostHost) {}

  get count(): number {
    let n = 0;
    for (let i = 1; i <= GHOST.max; i++) if (this.ghosts[i]) n++;
    return n;
  }
  /** Bit (id − 1) per Ghost present. */
  get mask(): number {
    let m = 0;
    for (let i = 1; i <= GHOST.max; i++) if (this.ghosts[i]) m |= 1 << (i - 1);
    return m;
  }
  get muteMask(): number {
    let m = 0;
    for (let i = 1; i <= GHOST.max; i++) if (this.ghosts[i]?.muted) m |= 1 << (i - 1);
    return m;
  }
  /** Anything to do this step (a capture in progress or a Ghost to replay)? */
  get busy(): boolean {
    if (this.state !== CaptureState.Idle) return true;
    for (let i = 1; i <= GHOST.max; i++) if (this.ghosts[i]) return true;
    return false;
  }
    get(id: number): Ghost | null {
    return id >= 1 && id <= GHOST.max ? this.ghosts[id] : null;
  }

  // ── Capture ──

  /**
   * Capture Past at `time`: the last `bars` bars (0 = the Time panel / default length). The window ends on
   * the last bar line, or the next one if the last is more than half a bar away (then it finishes there).
   */
  capturePast(time: number, bars: number): void {
    const tr = this.host.transport;
    const bpb = tr.beatsPerBar;
    if (bars > 0) this.pastBars = clampBars(bars);
    const n = bars > 0 ? clampBars(bars) : this.pastBars;
    const beat = tr.beatAt(time);
    const lastLine = Math.floor(beat / bpb + 1e-9) * bpb;
    const end = beat - lastLine > bpb / 2 ? lastLine + bpb : lastLine;
    this.winEnd = end;
    this.winStart = end - n * bpb;
    this.bars = n;
    this.state = CaptureState.Recording;
    this.endAhead = end > beat + 1e-9;
    this.updateCapture(time);
  }

  /** Capture Next: record `bars` (1, 2, 4 or 8) from the next downbeat. */
  armNext(time: number, bars: number): void {
    const tr = this.host.transport;
    const bpb = tr.beatsPerBar;
    const n = clampBars(bars > 0 ? bars : GHOST.defaultBars);
    const start = Math.floor(tr.beatAt(time) / bpb + 1e-9) * bpb + bpb;
    this.winStart = start;
    this.winEnd = start + n * bpb;
    this.bars = n;
    this.state = CaptureState.Armed;
    this.endAhead = true;
  }

  cancelCapture(): void {
    this.state = CaptureState.Idle;
    this.bars = 0;
  }

  /**
   * Advance the capture state machine; makes the Ghost once the window has closed. Call with the start
   * of the step (every Intent before `time` has been applied and captured).
   */
  updateCapture(time: number): void {
    if (this.state === CaptureState.Idle) return;
    const beat = this.host.transport.beatAt(time);
    if (this.state === CaptureState.Armed && beat >= this.winStart) this.state = CaptureState.Recording;
    if (this.state !== CaptureState.Recording || beat < this.winEnd - 1e-9) return;
    const built = buildGhost(this.capture.window(this.winStart, this.winEnd), this.winStart, this.winEnd, this.host.world.w, this.host.world.h);
    const bars = this.bars;
    this.state = CaptureState.Idle;
    this.bars = 0;
    if (built.intents.length === 0) {
      this.host.event(Evt.ghostCaptured, time, 0, 0, 0, -1, 0, bars); // nothing to replay
      return;
    }
    const id = this.add(bars, built.intents, built.colour);
    if (id < 0) {
      this.host.event(Evt.ghostCaptured, time, 0, 0, 0, -1, -1, bars); // all 23 are taken
      return;
    }
    const g = this.ghosts[id]!;
    // Replay starts on the next downbeat: the window's own end when it closed just now, else the next bar line.
    const bpb = this.host.transport.beatsPerBar;
    g.startBeat = this.endAhead ? this.winEnd : Math.floor(beat / bpb + 1e-9) * bpb + bpb;
    this.host.event(Evt.ghostCaptured, time, 0, 0, 0, -1, id, bars);
  }

  /** Add a Ghost in the lowest free slot. Returns its id, or −1 when all 23 are taken. */
  add(lengthBars: number, intents: ArrayLike<number>, colour: number): number {
    for (let i = 1; i <= GHOST.max; i++) {
      if (this.ghosts[i]) continue;
      this.ghosts[i] = new Ghost(i, lengthBars, intents, colour);
      return i;
    }
    return -1;
  }

  /** Mute (0), unmute (1), delete (2) or set level (3, value 0..1). Returns true if the Ghost exists. */
  control(id: number, op: number, value: number, time: number): boolean {
    const g = this.get(id);
    if (!g) return false;
    if (op === 0) g.muted = true;
    else if (op === 1) g.muted = false;
    else if (op === 3) g.level = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : g.level;
    else if (op === 2) this.remove(id, time);
    return true;
  }

  /** Delete a Ghost: its live persistent objects fade out (deleteObject from the Ghost), then it ends. */
  remove(id: number, time: number): void {
    const g = this.get(id);
    if (!g) return;
    const r = this.rec;
    for (const oid of g.live.values()) {
      if (!this.alive(g, oid)) continue;
      r.fill(0);
      r[IF.type] = Intent.deleteObject;
      r[IF.time] = time;
      r[IF.source] = id;
      r[IF.p0] = oid;
      this.host.push(r);
    }
    this.ghosts[id] = null;
    this.host.event(Evt.ghostEnded, time, 0, 0, 0, -1, id, 0);
  }

  clear(time: number): void {
    for (let i = 1; i <= GHOST.max; i++) if (this.ghosts[i]) this.remove(i, time);
  }

  /** The host reports the object an Intent from a Ghost created. */
  onCreated(source: number, handle: number, id: number): void {
    const g = this.get(source);
    if (g && handle > 0) g.live.set(handle, id);
  }

  // ── Replay ──

  /** Queue every Ghost Intent due in [t0, t1). Call once per step, before the step's Intents are applied. */
  update(t0: number, t1: number): void {
    const tr = this.host.transport;
    const b0 = tr.beatAt(t0);
    const b1 = tr.beatAt(t1);
    const bpb = tr.beatsPerBar;
    for (let i = 1; i <= GHOST.max; i++) {
      const g = this.ghosts[i];
      if (!g || g.n === 0) continue;
      if (Number.isNaN(g.startBeat)) g.startBeat = Math.ceil(b0 / bpb + 1e-6) * bpb;
      const len = g.lengthBars * bpb;
      for (let guard = 0; guard < 4096; guard++) {
        if (g.cursor >= g.n) {
          if (g.startBeat + len > b1) break;
          g.startBeat += len;
          g.cursor = 0;
          g.cycles++;
          g.skip.clear();
          g.groups.clear();
          // A long gap (suspend): jump to the cycle in progress rather than replaying the past.
          if (g.startBeat + len < b0) g.startBeat += Math.floor((b0 - g.startBeat) / len) * len;
          continue;
        }
        const ob = g.startBeat + g.data[g.cursor * GHOST_REC + R_BEAT];
        if (ob >= b1) break;
        if (ob >= b0 - GHOST.staleBeats) this.emit(g, g.cursor, ob);
        g.cursor++;
      }
    }
  }

  private alive(g: Ghost, id: number): boolean {
    const m = this.host.world.get(id);
    return !!m && !m.gone && !(m.flags & Flag.Dying) && m.owner === g.id;
  }

  private match(kind: number, x: number, y: number): number {
    this.mKind = kind;
    this.mX = x;
    this.mY = y;
    this.mBest = -1;
    this.mBestD = Infinity;
    this.host.world.forEach(this.matcher);
    return this.mBest;
  }

  private emit(g: Ghost, i: number, beat: number): void {
    const d = g.data;
    const o = i * GHOST_REC;
    const code = d[o + R_CODE] | 0;
    const local = d[o + R_HANDLE] | 0;
    const w = this.host.world.w;
    const h = this.host.world.h;
    const r = this.rec;
    r.fill(0);
    r[IF.type] = code;
    r[IF.time] = this.host.transport.sampleAtBeat(beat);
    r[IF.source] = g.id;
    r[IF.handle] = local;
    for (let k = 0; k < 12; k++) r[IF.p0 + k] = d[o + R_P + k];
    for (const xi of XS[code] ?? NONE) {
      r[IF.p0 + xi] *= w;
      r[IF.p0 + xi + 1] *= h;
    }
    if (PERSISTENT_CREATE.has(code)) {
      const id = g.live.get(local);
      if (id !== undefined && this.alive(g, id)) {
        g.skip.add(local);
        return; // reused: still alive from an earlier cycle
      }
    } else if (CONTINUE.has(code) || END.has(code)) {
      if (g.skip.has(local)) return;
    } else if (code === Intent.cancelGesture) {
      if (g.skip.has(r[IF.p0] | 0)) return;
    } else if (REF.has(code)) {
      const ref = d[o + R_P] | 0;
      let id = -1;
      if (ref > 0) {
        const lid = g.live.get(ref);
        if (lid !== undefined && this.alive(g, lid)) id = lid;
      } else if (ref < 0) id = g.groups.get(ref) ?? -1;
      if (id < 0 || !this.host.world.get(id) || this.host.world.get(id)!.gone) {
        const kind = d[o + R_KIND] | 0;
        id = kind >= 0 ? this.match(kind, d[o + R_NX] * w, d[o + R_NY] * h) : -1;
        if (id < 0) return; // nothing there: dropped
        if (ref < 0) g.groups.set(ref, id);
      }
      r[IF.p0] = id;
      r[IF.p0 + 9] = 0;
      r[IF.p0 + 10] = 0;
      r[IF.p0 + 11] = 0;
    }
    // The 24th pip, palely, where a Ghost "touches" (gesture starts and strikes). id = Ghost id marks it.
    if (BEGIN.has(code) || CREATE.has(code) || code === Intent.strikeObject) {
      const m = code === Intent.strikeObject ? this.host.world.get(r[IF.p0]) : undefined;
      const x = m ? m.x : r[IF.p0];
      const y = m ? m.y : r[IF.p0 + 1];
      this.host.event(Evt.contact, r[IF.time], x, y, GHOST.pipStrength, g.id, 1, -1);
    }
    this.host.push(r);
  }

  // ── Cartridges ──

  toCartridge(): CartridgeGhost[] {
    const out: CartridgeGhost[] = [];
    for (let i = 1; i <= GHOST.max; i++) {
      const g = this.ghosts[i];
      if (g) out.push(g.toCartridge());
    }
    return out;
  }

  /** Replace every Ghost with a Cartridge's (validated) list. Replay waits for the next downbeat. Returns the ids. */
  fromCartridge(list: readonly CartridgeGhost[]): number[] {
    this.ghosts.fill(null);
    const ids: number[] = [];
    for (const c of list.slice(0, GHOST.max)) {
      const id = this.add(c.lengthBars, c.intents, c.colour);
      if (id < 0) break;
      const g = this.ghosts[id]!;
      g.muted = !!c.muted;
      g.level = Number.isFinite(c.level) ? Math.max(0, Math.min(1, c.level)) : 1;
      ids.push(id);
    }
    return ids;
  }
}

function clampBars(b: number): number {
  return Math.max(1, Math.min(GHOST.maxBars, Math.round(b)));
}
