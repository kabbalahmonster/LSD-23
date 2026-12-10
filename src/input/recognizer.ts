/**
 * The gesture recogniser (22-input-and-physics-spec.md "Gesture recogniser"). Pure and DOM-free:
 * driven by (pointerId, x, y, timeMs, pressure) in CSS px, plus `tick(timeMs)` for time-based
 * transitions. Outputs Intents (positions in su) through a sink.
 *
 * Rule 1 (instant response): `down()` calls `sink.contact()` before anything else, before the
 * gesture is known. Rule 2: every pointer has its own state; only the two/three-finger windows
 * group pointers, and later fingers are always independent.
 *
 * Allocation: pointer records are pooled; hot paths don't allocate.
 */
import { Intent } from '../core/protocol';
import { Kind } from '../core/types';
import { G } from './params';
import { type Hit, type HitTest, newHit, copyHit } from './hittest';

export interface GestureSink {
  /** One Intent. Positions are su, velocities su/s. Unused payload slots are 0. */
  intent(code: number, handle: number, a?: number, b?: number, c?: number, d?: number, e?: number, f?: number): void;
  /** Instant contact (Contact Tick + glow). Called at pointer-down before any gesture logic. */
  contact?(pointerId: number, xPx: number, yPx: number, strength: number): void;
  /** Press-and-hold on an object for 500 ms. */
  inspect?(objectId: number, kind: number, xPx: number, yPx: number): void;
}

/** Per-pointer phase. */
export const Phase = {
  Free: -1,
  Pending: 0,
  Moving: 1,
  Drag: 2,
  Charging: 3,
  Two: 4,
  Three: 5,
  ObjPending: 6,
  ObjMove: 7,
  Inspecting: 8,
  Dial: 9,
  Ignored: 10,
  ArmedString: 11,
  ArmedVoid: 12,
  /** Holding a Surveyor marker (12 "Drag its markers"): picked up at press, dropped at lift. */
  Marker: 13,
} as const;
export type Phase = (typeof Phase)[keyof typeof Phase];

/** Touch-state codes (protocol TS.state). */
export const TouchVis = { pending: 0, moving: 1, charging: 2, two: 3, object: 4, dial: 5, crunch: 6 } as const;

const SAMPLES = 32;
const PATH_MAX = 96;
const MAX_POINTERS = 10;

interface Group {
  kind: 2 | 3;
  members: Ptr[];
  t0: number;
  d0: number;
  pinching: boolean;
  crunching: boolean;
  voidR: number;
  midX: number;
  midY: number;
  handle: number;
  done: boolean;
}

export class Ptr {
  id = -1;
  phase: Phase = Phase.Free;
  downT = 0;
  downX = 0;
  downY = 0;
  x = 0;
  y = 0;
  pressure = 0;
  handle = 0;
  /** Samples ring: x, y, t. */
  readonly s = new Float64Array(SAMPLES * 3);
  sN = 0;
  sHead = 0;
  /** Provisional Stream path (px). */
  readonly path = new Float64Array(PATH_MAX * 2);
  pathN = 0;
  readonly hit: Hit = newHit();
  hasDial = false;
  offX = 0;
  offY = 0;
  r = 0;
  sentR = 0;
  lastSentX = 0;
  lastSentY = 0;
  dialAngle = 0;
  dialAccum = 0;
  group: Group | null = null;

  reset(): void {
    this.phase = Phase.Free;
    this.id = -1;
    this.sN = 0;
    this.sHead = 0;
    this.pathN = 0;
    this.hasDial = false;
    this.group = null;
    this.r = 0;
    this.sentR = 0;
    this.hit.id = -1;
    this.hit.marker = -1;
  }

  addSample(x: number, y: number, t: number): void {
    const i = this.sHead * 3;
    this.s[i] = x;
    this.s[i + 1] = y;
    this.s[i + 2] = t;
    this.sHead = (this.sHead + 1) % SAMPLES;
    if (this.sN < SAMPLES) this.sN++;
  }

  /** Velocity (px/s) over the last 80 ms, written to `out`. */
  velocity(out: { vx: number; vy: number; speed: number }): void {
    out.vx = out.vy = out.speed = 0;
    if (this.sN < 2) return;
    const last = (this.sHead - 1 + SAMPLES) % SAMPLES;
    const lx = this.s[last * 3];
    const ly = this.s[last * 3 + 1];
    const lt = this.s[last * 3 + 2];
    let ox = lx;
    let oy = ly;
    let ot = lt;
    for (let k = 1; k < this.sN; k++) {
      const j = (last - k + SAMPLES) % SAMPLES;
      const t = this.s[j * 3 + 2];
      if (lt - t > G.velocityWindowMs) {
        // Nothing older than the newest one inside the window: use the first sample before it.
        if (ot === lt) {
          ox = this.s[j * 3];
          oy = this.s[j * 3 + 1];
          ot = t;
        }
        break;
      }
      ox = this.s[j * 3];
      oy = this.s[j * 3 + 1];
      ot = t;
    }
    const dtMs = lt - ot;
    if (dtMs <= 0) return;
    out.vx = ((lx - ox) * 1000) / dtMs;
    out.vy = ((ly - oy) * 1000) / dtMs;
    out.speed = Math.sqrt(out.vx * out.vx + out.vy * out.vy);
  }

  pushPath(x: number, y: number): void {
    if (this.pathN > 0) {
      const px = this.path[(this.pathN - 1) * 2];
      const py = this.path[(this.pathN - 1) * 2 + 1];
      if (Math.abs(x - px) + Math.abs(y - py) < 2) return;
    }
    if (this.pathN >= PATH_MAX) {
      // Decimate: keep every other point.
      let w = 0;
      for (let r = 0; r < PATH_MAX; r += 2) {
        this.path[w * 2] = this.path[r * 2];
        this.path[w * 2 + 1] = this.path[r * 2 + 1];
        w++;
      }
      this.pathN = w;
    }
    this.path[this.pathN * 2] = x;
    this.path[this.pathN * 2 + 1] = y;
    this.pathN++;
  }
}

export interface RecognizerOptions {
  width: number;
  height: number;
  hitTest?: HitTest;
  /** Shared handle allocator (so keys and touch never collide). */
  nextHandle?: () => number;
}

let globalHandle = 0;
export const defaultNextHandle = (): number => (globalHandle = (globalHandle + 1) & 0xfffff) || (globalHandle = 1);

const vel = { vx: 0, vy: 0, speed: 0 };
const tmpHit = newHit();

export class Recognizer {
  width: number;
  height: number;
  private short: number;
  hitTest: HitTest | undefined;
  readonly pointers: Ptr[] = [];
  private readonly nextHandle: () => number;
  /** Shift on desktop: ignore Beat Ring snap. */
  noSnap = false;
  /** Crunch held from outside (Space key, Action Row button). */
  externalCrunch = false;
  /** One-Finger Mode arm: 0 none, 1 String, 2 Void. */
  armed = 0;
  private armedA: { x: number; y: number } | null = null;
  private lastTap = { t: -1e9, x: 0, y: 0, valid: false };
  private groups: Group[] = [];

  constructor(private sink: GestureSink, opts: RecognizerOptions) {
    this.width = opts.width;
    this.height = opts.height;
    this.short = Math.max(1, Math.min(opts.width, opts.height));
    this.hitTest = opts.hitTest;
    this.nextHandle = opts.nextHandle ?? defaultNextHandle;
    for (let i = 0; i < MAX_POINTERS; i++) this.pointers.push(new Ptr());
  }

  setView(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.short = Math.max(1, Math.min(width, height));
  }

  /** Is a Big Crunch currently being held by fingers? */
  get crunching(): boolean {
    for (const g of this.groups) if (g.crunching && !g.done) return true;
    return false;
  }

  /**
   * Throw scale, su per px/s: never less than G.throwSuPerPx, and on a small screen the finger's own
   * speed in screen units (1 / short side), so matter leaves the finger as fast as the finger moved
   * (owner, 2026-12-10: thrown matter should clearly keep travelling on a phone).
   */
  private get throwK(): number {
    return Math.max(G.throwSuPerPx, 1 / this.short);
  }

  sx(px: number): number {
    return (px - this.width / 2) / this.short;
  }
  sy(py: number): number {
    return (this.height / 2 - py) / this.short;
  }

  private emit(code: number, h: number, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0): void {
    this.sink.intent(code, h, a, b, c, d, e, f);
  }

  private find(id: number): Ptr | null {
    for (const p of this.pointers) if (p.phase !== Phase.Free && p.id === id) return p;
    return null;
  }

  activeCount(): number {
    let n = 0;
    for (const p of this.pointers) if (p.phase !== Phase.Free) n++;
    return n;
  }

  /** Arm One-Finger Mode: 1 String, 2 Void, 0 disarm. */
  arm(kind: number): void {
    this.armed = kind;
    this.armedA = null;
    this.emit(Intent.oneFingerArm, 0, kind);
  }

  // ───────────────────────── events ─────────────────────────

  down(id: number, x: number, y: number, t: number, pressure = 0): void {
    this.tick(t);
    // Rule 1: instant response before anything is known.
    const strength = contactStrength(pressure);
    this.sink.contact?.(id, x, y, strength);
    this.emit(Intent.contact, 0, this.sx(x), this.sy(y), 1, id);

    if (this.find(id)) this.cancel(id, t);
    let p: Ptr | null = null;
    for (const q of this.pointers) if (q.phase === Phase.Free) { p = q; break; }
    if (!p) return; // more than 10 fingers: contact only
    p.reset();
    p.id = id;
    p.downT = t;
    p.downX = p.x = x;
    p.downY = p.y = y;
    p.pressure = pressure;
    p.addSample(x, y, t);
    p.handle = this.nextHandle();

    if (this.crunching || this.externalCrunch) {
      p.phase = Phase.Ignored;
      return;
    }

    if (this.armed === 1) {
      p.phase = Phase.ArmedString;
      return;
    }
    if (this.armed === 2) {
      p.phase = Phase.ArmedVoid;
      p.r = G.voidR0;
      this.emit(Intent.beginVoid, p.handle, this.sx(x), this.sy(y), p.r);
      p.sentR = p.r;
      return;
    }

    // Three fingers within 150 ms (all unresolved, on empty space).
    let c1: Ptr | null = null;
    let c2: Ptr | null = null;
    for (const q of this.pointers) {
      if (q === p || !this.unresolved(q) || t - q.downT > G.threeFingerMs) continue;
      if (!c1 || q.downT < c1.downT) {
        c2 = c1;
        c1 = q;
      } else if (!c2 || q.downT < c2.downT) c2 = q;
    }
    if (c1 && c2) {
      this.dissolve(c1);
      this.dissolve(c2);
      const g: Group = this.newGroup(3, [c1, c2, p], t);
      for (const m of g.members) m.phase = Phase.Three;
      return;
    }

    // Second finger within 120 ms of a lone unresolved first finger.
    let first: Ptr | null = null;
    for (const q of this.pointers) {
      if (q === p || q.group || !this.unresolved(q) || t - q.downT > G.twoFingerMs) continue;
      if (!first || q.downT > first.downT) first = q;
    }
    if (first) {
      const g = this.newGroup(2, [first, p], t);
      g.d0 = dist(first.x, first.y, p.x, p.y);
      first.phase = Phase.Two;
      p.phase = Phase.Two;
      return;
    }

    if (this.hitTest && this.hitTest(x, y, tmpHit)) {
      copyHit(tmpHit, p.hit);
      if (tmpHit.marker >= 0) {
        // Picked up at once (rule 2): the Surveyor shows it held from the next sim step.
        p.phase = Phase.Marker;
        p.offX = tmpHit.refX - x;
        p.offY = tmpHit.refY - y;
        this.emit(Intent.visitorControl, p.handle, tmpHit.id, 2, tmpHit.marker);
      } else if (tmpHit.dial) {
        p.hasDial = true;
        p.phase = Phase.Pending;
      } else {
        p.phase = Phase.ObjPending;
        p.offX = tmpHit.refX - x;
        p.offY = tmpHit.refY - y;
      }
      return;
    }
    p.phase = Phase.Pending;
  }

  move(id: number, x: number, y: number, t: number, pressure = 0): void {
    const p = this.find(id);
    if (!p) return;
    p.x = x;
    p.y = y;
    if (pressure) p.pressure = pressure;
    p.addSample(x, y, t);
    this.tick(t);
    this.onMove(p);
  }

  private onMove(p: Ptr): void {
    const x = p.x;
    const y = p.y;
    switch (p.phase) {
      case Phase.Pending: {
        if (dist(x, y, p.downX, p.downY) < G.movePx) return;
        if (p.hasDial && this.isAround(p)) {
          p.phase = Phase.Dial;
          p.dialAngle = Math.atan2(p.downY - p.hit.cy, p.downX - p.hit.cx);
          p.dialAccum = 0;
          this.dialUpdate(p);
          return;
        }
        p.phase = Phase.Moving;
        p.pathN = 0;
        p.pushPath(p.downX, p.downY);
        p.pushPath(x, y);
        return;
      }
      case Phase.Moving:
        p.pushPath(x, y);
        return;
      case Phase.Drag:
        if (Math.abs(x - p.lastSentX) + Math.abs(y - p.lastSentY) >= G.extendMinPx) this.sendExtend(p, x, y);
        return;
      case Phase.Charging:
        this.sendGrowMass(p, true);
        return;
      case Phase.Two:
        if (p.group) this.twoUpdate(p.group);
        return;
      case Phase.ObjPending:
        if (dist(x, y, p.downX, p.downY) >= G.movePx) {
          if (p.hit.kind === Kind.Stream) {
            // A Stream head is only held for the Inspector (27): a press that moves draws a new Stream, as on empty space.
            p.phase = Phase.Moving;
            p.pathN = 0;
            p.pushPath(p.downX, p.downY);
            p.pushPath(x, y);
            return;
          }
          p.phase = Phase.ObjMove;
          this.sendMoveObject(p);
        }
        return;
      case Phase.ObjMove:
        this.sendMoveObject(p);
        return;
      case Phase.Dial:
        this.dialUpdate(p);
        return;
      case Phase.ArmedVoid:
        this.emit(Intent.growVoid, p.handle, this.sx(x), this.sy(y), p.r);
        return;
      default:
        return;
    }
  }

  up(id: number, x: number, y: number, t: number): void {
    const p = this.find(id);
    if (!p) return;
    p.x = x;
    p.y = y;
    p.addSample(x, y, t);
    this.tick(t);
    p.velocity(vel);
    const sx = this.sx(x);
    const sy = this.sy(y);
    const elapsed = t - p.downT;
    const noSnap = this.noSnap ? 1 : 0;

    switch (p.phase) {
      case Phase.Pending: {
        // Tap (any still lift within 180 ms; later still lifts are Charging, see tick()).
        const lt = this.lastTap;
        if (lt.valid && p.downT - lt.t <= G.doubleTapMs && dist(x, y, lt.x, lt.y) <= G.doubleTapPx) {
          this.emit(Intent.createPulsar, p.handle, sx, sy, -1);
          lt.valid = false;
        } else {
          this.emit(Intent.createPulse, p.handle, sx, sy, 1);
          lt.valid = true;
          lt.t = t;
          lt.x = x;
          lt.y = y;
        }
        break;
      }
      case Phase.Moving: {
        if (elapsed <= G.flickMs && vel.speed >= G.flickPxPerS) this.flick(p);
        else {
          this.beginDrag(p);
          this.sendExtend(p, x, y);
          this.emit(Intent.endStream, p.handle, sx, sy);
        }
        break;
      }
      case Phase.Drag:
        this.sendExtend(p, x, y);
        this.emit(Intent.endStream, p.handle, sx, sy);
        break;
      case Phase.Charging: {
        this.growTo(p, t);
        const thrown = vel.speed >= G.throwPxPerS;
        this.emit(
          Intent.releaseMass,
          p.handle,
          sx,
          sy,
          p.r,
          thrown ? vel.vx * this.throwK : 0,
          thrown ? -vel.vy * this.throwK : 0,
          noSnap,
        );
        break;
      }
      case Phase.Two:
      case Phase.Three:
        if (p.group) this.groupLift(p.group);
        break;
      case Phase.ObjPending:
        if (elapsed <= G.tapMs) this.emit(Intent.strikeObject, p.handle, p.hit.id, contactStrength(p.pressure, 0.85));
        break;
      case Phase.ObjMove: {
        const rx = x + p.offX;
        const ry = y + p.offY;
        if (vel.speed >= G.deletePxPerS && this.headingOffscreen(x, y, vel.vx, vel.vy)) {
          this.emit(Intent.deleteObject, p.handle, p.hit.id, vel.vx * this.throwK, -vel.vy * this.throwK);
        } else {
          const thrown = vel.speed >= G.throwPxPerS;
          this.emit(
            Intent.releaseObject,
            p.handle,
            p.hit.id,
            this.sx(rx),
            this.sy(ry),
            thrown ? vel.vx * this.throwK : 0,
            thrown ? -vel.vy * this.throwK : 0,
            noSnap,
          );
        }
        break;
      }
      case Phase.Marker:
        // Dropped where the marker is under the finger: on its ring it moves there, off it it's removed.
        this.emit(Intent.visitorControl, p.handle, p.hit.id, 3, p.hit.marker, this.sx(x + p.offX), this.sy(y + p.offY));
        break;
      case Phase.ArmedString: {
        if (!this.armedA) this.armedA = { x: sx, y: sy };
        else {
          this.emit(Intent.createString, p.handle, this.armedA.x, this.armedA.y, sx, sy);
          this.armed = 0;
          this.armedA = null;
          this.emit(Intent.oneFingerArm, 0, 0);
        }
        break;
      }
      case Phase.ArmedVoid:
        this.growArmedVoid(p, t);
        this.emit(Intent.endVoid, p.handle, sx, sy, p.r);
        this.armed = 0;
        this.emit(Intent.oneFingerArm, 0, 0);
        break;
      default:
        break;
    }
    this.emit(Intent.contact, 0, sx, sy, 0, id);
    p.reset();
  }

  /** pointercancel: end gracefully, keeping whatever was made. */
  cancel(id: number, t: number): void {
    const p = this.find(id);
    if (!p) return;
    switch (p.phase) {
      case Phase.Charging:
        this.emit(Intent.releaseMass, p.handle, this.sx(p.x), this.sy(p.y), p.r, 0, 0, this.noSnap ? 1 : 0);
        break;
      case Phase.Drag:
        this.emit(Intent.endStream, p.handle, this.sx(p.x), this.sy(p.y));
        break;
      case Phase.ObjMove:
        this.emit(Intent.releaseObject, p.handle, p.hit.id, this.sx(p.x + p.offX), this.sy(p.y + p.offY), 0, 0, this.noSnap ? 1 : 0);
        break;
      case Phase.ArmedVoid:
        this.emit(Intent.endVoid, p.handle, this.sx(p.x), this.sy(p.y), p.r);
        break;
      case Phase.Marker:
        this.emit(Intent.visitorControl, p.handle, p.hit.id, 4, p.hit.marker);
        break;
      case Phase.Two:
      case Phase.Three:
        if (p.group) {
          const g = p.group;
          if (g.pinching) this.emit(Intent.endVoid, g.handle, this.sx(g.midX), this.sy(g.midY), g.voidR);
          if (g.crunching) this.emit(Intent.releaseCrunch, g.handle);
          this.finishGroup(g);
        }
        break;
      default:
        break;
    }
    void t;
    this.emit(Intent.contact, 0, this.sx(p.x), this.sy(p.y), 0, id);
    p.reset();
  }

  /** Advance time-based transitions for every pointer. */
  tick(t: number): void {
    for (const p of this.pointers) {
      if (p.phase === Phase.Free) continue;
      const elapsed = t - p.downT;
      switch (p.phase) {
        case Phase.Pending:
          if (elapsed > G.tapMs) {
            p.phase = Phase.Charging;
            p.r = G.massR0;
            p.sentR = p.r;
            p.lastSentX = p.x;
            p.lastSentY = p.y;
            this.emit(Intent.beginMass, p.handle, this.sx(p.x), this.sy(p.y), p.r);
            this.growTo(p, t);
            this.sendGrowMass(p, false);
          }
          break;
        case Phase.Moving:
          if (elapsed > G.flickMs) this.beginDrag(p);
          break;
        case Phase.Charging:
          this.growTo(p, t);
          this.sendGrowMass(p, false);
          break;
        case Phase.ObjPending:
          if (elapsed >= G.inspectMs) {
            p.phase = Phase.Inspecting;
            this.sink.inspect?.(p.hit.id, p.hit.kind, p.x, p.y);
          }
          break;
        case Phase.ArmedVoid: {
          const before = p.r;
          this.growArmedVoid(p, t);
          if (p.r - before >= G.growMinSu) this.emit(Intent.growVoid, p.handle, this.sx(p.x), this.sy(p.y), p.r);
          break;
        }
        case Phase.Three: {
          const g = p.group;
          if (g && !g.crunching && !g.done && t - g.t0 >= G.crunchHoldMs) {
            g.crunching = true;
            this.emit(Intent.beginCrunch, g.handle);
          }
          break;
        }
        default:
          break;
      }
    }
  }

  // ───────────────────────── helpers ─────────────────────────

  private unresolved(q: Ptr): boolean {
    if (q.phase === Phase.Pending || q.phase === Phase.Moving) return true;
    if (q.phase === Phase.Two && q.group && !q.group.pinching && !q.group.done) return true;
    return false;
  }

  private newGroup(kind: 2 | 3, members: Ptr[], t: number): Group {
    const g: Group = { kind, members, t0: t, d0: 0, pinching: false, crunching: false, voidR: 0, midX: 0, midY: 0, handle: this.nextHandle(), done: false };
    for (const m of members) m.group = g;
    this.groups.push(g);
    return g;
  }

  private dissolve(q: Ptr): void {
    const g = q.group;
    if (!g) return;
    g.done = true;
    for (const m of g.members) m.group = null;
    this.groups = this.groups.filter((x) => x !== g);
  }

  private finishGroup(g: Group): void {
    g.done = true;
    for (const m of g.members) {
      if (m.phase === Phase.Two || m.phase === Phase.Three) m.phase = Phase.Ignored;
      m.group = null;
    }
    this.groups = this.groups.filter((x) => x !== g);
  }

  private twoUpdate(g: Group): void {
    const [a, b] = g.members;
    const d = dist(a.x, a.y, b.x, b.y);
    g.midX = (a.x + b.x) / 2;
    g.midY = (a.y + b.y) / 2;
    const shrink = g.d0 > 0 ? 1 - d / g.d0 : 0;
    if (!g.pinching) {
      // ≥ 30% shrink (with a small epsilon so exactly 30% counts despite float rounding).
      if (g.d0 >= G.pinchMinPx && shrink >= G.pinchShrink - 1e-9) {
        g.pinching = true;
        g.voidR = pinchRadius(shrink);
        this.emit(Intent.beginVoid, g.handle, this.sx(g.midX), this.sy(g.midY), g.voidR);
      }
      return;
    }
    const r = Math.max(g.voidR, pinchRadius(shrink));
    g.voidR = r;
    this.emit(Intent.growVoid, g.handle, this.sx(g.midX), this.sy(g.midY), r);
  }

  private groupLift(g: Group): void {
    if (g.done) return;
    if (g.kind === 2) {
      const [a, b] = g.members;
      if (g.pinching) this.emit(Intent.endVoid, g.handle, this.sx(g.midX), this.sy(g.midY), g.voidR);
      else this.emit(Intent.createString, g.handle, this.sx(a.x), this.sy(a.y), this.sx(b.x), this.sy(b.y));
    } else if (g.crunching) {
      this.emit(Intent.releaseCrunch, g.handle);
    }
    this.finishGroup(g);
  }

  private beginDrag(p: Ptr): void {
    p.phase = Phase.Drag;
    const n = p.pathN;
    const x0 = n > 0 ? p.path[0] : p.downX;
    const y0 = n > 0 ? p.path[1] : p.downY;
    this.emit(Intent.beginStream, p.handle, this.sx(x0), this.sy(y0));
    p.lastSentX = x0;
    p.lastSentY = y0;
    for (let i = 1; i < n; i++) this.sendExtend(p, p.path[i * 2], p.path[i * 2 + 1]);
  }

  private sendExtend(p: Ptr, x: number, y: number): void {
    if (x === p.lastSentX && y === p.lastSentY) return;
    p.lastSentX = x;
    p.lastSentY = y;
    this.emit(Intent.extendStream, p.handle, this.sx(x), this.sy(y));
  }

  private flick(p: Ptr): void {
    // Collapse the provisional Stream into a spray at three points along its path.
    let total = 0;
    for (let i = 1; i < p.pathN; i++) total += dist(p.path[i * 2 - 2], p.path[i * 2 - 1], p.path[i * 2], p.path[i * 2 + 1]);
    const vx = vel.vx * this.throwK;
    const vy = -vel.vy * this.throwK;
    if (p.pathN < 2 || total <= 0) {
      this.emit(Intent.createSparks, p.handle, this.sx(p.x), this.sy(p.y), vx, vy, 4);
      return;
    }
    let target = 1;
    let acc = 0;
    for (let i = 1; i < p.pathN && target <= 3; i++) {
      const ax = p.path[i * 2 - 2];
      const ay = p.path[i * 2 - 1];
      const bx = p.path[i * 2];
      const by = p.path[i * 2 + 1];
      const seg = dist(ax, ay, bx, by);
      while (target <= 3 && acc + seg >= (total * target) / 3 - 1e-9) {
        const u = seg > 0 ? ((total * target) / 3 - acc) / seg : 1;
        this.emit(Intent.createSparks, p.handle, this.sx(ax + (bx - ax) * u), this.sy(ay + (by - ay) * u), vx, vy, 4);
        target++;
      }
      acc += seg;
    }
  }

  private growTo(p: Ptr, t: number): void {
    const k = Math.min(1, Math.max(0, (t - p.downT - G.tapMs) / G.massGrowMs));
    p.r = G.massR0 + (G.massR1 - G.massR0) * k;
  }

  private growArmedVoid(p: Ptr, t: number): void {
    const k = Math.min(1, Math.max(0, (t - p.downT) / G.voidGrowMs));
    p.r = G.voidR0 + (G.voidR1 - G.voidR0) * k;
  }

  private sendGrowMass(p: Ptr, moved: boolean): void {
    const dr = p.r - p.sentR;
    const dm = Math.abs(p.x - p.lastSentX) + Math.abs(p.y - p.lastSentY);
    if (dr < G.growMinSu && !(moved && dm >= 1)) return;
    p.sentR = p.r;
    p.lastSentX = p.x;
    p.lastSentY = p.y;
    this.emit(Intent.growMass, p.handle, this.sx(p.x), this.sy(p.y), p.r);
  }

  private sendMoveObject(p: Ptr): void {
    this.emit(Intent.moveObject, p.handle, p.hit.id, this.sx(p.x + p.offX), this.sy(p.y + p.offY), p.hit.part);
  }

  /** Has the press moved mostly around the Pulsar (tangential) rather than straight? */
  private isAround(p: Ptr): boolean {
    const cx = p.hit.cx;
    const cy = p.hit.cy;
    const r0 = dist(p.downX, p.downY, cx, cy);
    const r1 = dist(p.x, p.y, cx, cy);
    let da = Math.atan2(p.y - cy, p.x - cx) - Math.atan2(p.downY - cy, p.downX - cx);
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    const arc = Math.abs(da) * ((r0 + r1) / 2);
    return arc > Math.abs(r1 - r0);
  }

  private dialUpdate(p: Ptr): void {
    const a = Math.atan2(p.y - p.hit.cy, p.x - p.hit.cx);
    let da = a - p.dialAngle;
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    p.dialAngle = a;
    p.dialAccum += da;
    const step = (G.dialStepDeg * Math.PI) / 180;
    // Screen y is down, so a positive angle is clockwise: clockwise steps the rate up.
    while (p.dialAccum >= step - 1e-9) {
      p.dialAccum -= step;
      this.emit(Intent.dialPulsar, p.handle, p.hit.id, 1);
    }
    while (p.dialAccum <= -step + 1e-9) {
      p.dialAccum += step;
      this.emit(Intent.dialPulsar, p.handle, p.hit.id, -1);
    }
  }

  private headingOffscreen(x: number, y: number, vx: number, vy: number): boolean {
    let tx = Infinity;
    let ty = Infinity;
    if (vx > 0) tx = (this.width - x) / vx;
    else if (vx < 0) tx = -x / vx;
    if (vy > 0) ty = (this.height - y) / vy;
    else if (vy < 0) ty = -y / vy;
    return Math.min(tx, ty) * 1000 <= G.deleteExitMs;
  }

  /** Touch-state code for a pointer (protocol TS.state). */
  static visState(p: Ptr): number {
    switch (p.phase) {
      case Phase.Moving:
      case Phase.Drag:
        return TouchVis.moving;
      case Phase.Charging:
      case Phase.ArmedVoid:
        return TouchVis.charging;
      case Phase.Two:
        return TouchVis.two;
      case Phase.Three:
        return TouchVis.crunch;
      case Phase.ObjPending:
      case Phase.ObjMove:
      case Phase.Inspecting:
      case Phase.Marker:
        return TouchVis.object;
      case Phase.Dial:
        return TouchVis.dial;
      default:
        return TouchVis.pending;
    }
  }

  /** Provisional radius (su) to show under a pointer: charging Mass or pinched Void. */
  static visRadius(p: Ptr): number {
    if (p.phase === Phase.Charging || p.phase === Phase.ArmedVoid) return p.r;
    if (p.group && p.group.pinching) return p.group.voidR;
    return 0;
  }
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return Math.sqrt(dx * dx + dy * dy);
}

function pinchRadius(shrink: number): number {
  const k = Math.min(1, Math.max(0, (shrink - G.pinchShrink) / (G.pinchFull - G.pinchShrink)));
  return G.voidR0 + (G.voidR1 - G.voidR0) * k;
}

/**
 * Contact / strike strength from pressure. Many devices report a constant (0, 0.5 for mouse, 1),
 * which carries no information, so those get the base strength.
 */
export function contactStrength(pressure: number, base = 0.7): number {
  if (!(pressure > 0) || pressure === 0.5 || pressure === 1) return base;
  return Math.min(1, 0.4 + 0.6 * pressure);
}

