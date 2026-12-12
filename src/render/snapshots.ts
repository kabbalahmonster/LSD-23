/**
 * Snapshot history and interpolation (20-system-spec.md §2 Timing step 4).
 * The Sim runs ahead of the audible time (lookahead + output latency), so the renderer keeps a few
 * recent snapshots and draws the world at the audible time, interpolating the two that bracket it.
 * The output keeps the protocol layout (SH / OF / OE), so every video chip reads the same thing.
 */
import { SH, OF, OE, SNAP_HEADER, OBJ_STRIDE, SNAP_SIZE, SNAP_POINTS_BASE } from '../core/protocol';
import { Kind } from '../core/types';
import { wrap } from '../core/camera';

export const HISTORY = 8;

export class SnapshotHistory {
  private readonly frames: Float64Array[] = [];
  private count = 0;
  /** Index of the newest frame in `frames`. */
  private head = -1;
  private lastSeq = NaN;
  private lastTime = NaN;
  private readonly idsA = new Map<number, number>();
  private cachedA: Float64Array | null = null;
  /** Interpolation fraction used by the last `interpolate` (diagnostic). */
  alpha = 1;

  constructor(readonly size = SNAP_SIZE) {
    for (let i = 0; i < HISTORY; i++) this.frames.push(new Float64Array(size));
  }

  get length(): number {
    return this.count;
  }

  newest(): Float64Array | null {
    return this.head < 0 ? null : this.frames[this.head];
  }

  /** Store a snapshot if it is new (seq or time changed). Returns true if stored. */
  push(src: Float64Array): boolean {
    const seq = src[SH.seq];
    const time = src[SH.time];
    if (seq === this.lastSeq && time === this.lastTime) return false;
    if (seq === 0 && time === 0 && src[SH.objectCount] === 0 && src[SH.worldW] === 0) return false; // never written
    // A time jump backwards (world reset / reseat) clears the history.
    if (this.count > 0 && time < this.lastTime) this.count = 0;
    this.lastSeq = seq;
    this.lastTime = time;
    this.head = (this.head + 1) % HISTORY;
    this.cachedA = null;
    this.frames[this.head].set(src.subarray(0, this.size));
    if (this.count < HISTORY) this.count++;
    return true;
  }

  clear(): void {
    this.count = 0;
    this.head = -1;
    this.lastSeq = NaN;
    this.lastTime = NaN;
  }

  private at(k: number): Float64Array {
    // k = 0 newest, 1 previous…
    return this.frames[(this.head - k + HISTORY * 2) % HISTORY];
  }

  /**
   * Write the world at sample time `t` into `out`. NaN `t` (no audio clock yet) gives the newest.
   * Returns false if there is no snapshot at all. `wrapW`/`wrapH` (an open field, 26 N1): positions are interpolated
   * the short way round across the field's seam (the view wraps them later); 0 keeps the closed field's rule.
   */
  interpolate(t: number, out: Float64Array, wrapW = 0, wrapH = 0): boolean {
    if (this.count === 0) return false;
    const newest = this.at(0);
    if (this.count === 1 || Number.isNaN(t) || t >= newest[SH.time]) {
      out.set(newest);
      this.alpha = 1;
      return true;
    }
    // Find the bracketing pair, oldest → newest.
    let b = newest;
    let a = newest;
    let found = false;
    for (let k = 1; k < this.count; k++) {
      a = this.at(k);
      if (a[SH.time] <= t) {
        found = true;
        break;
      }
      b = a;
    }
    if (!found) {
      out.set(a); // older than everything we have: show the oldest
      this.alpha = 0;
      return true;
    }
    const ta = a[SH.time];
    const tb = b[SH.time];
    const u = tb > ta ? Math.min(1, Math.max(0, (t - ta) / (tb - ta))) : 1;
    this.alpha = u;
    lerpSnapshot(a, b, u, out, this.idsFor(a), wrapW, wrapH);
    return true;
  }

  private idsFor(a: Float64Array): Map<number, number> {
    if (this.cachedA === a && this.idsA.size > 0) return this.idsA;
    this.idsA.clear();
    const n = Math.min(a[SH.objectCount] | 0, (a.length - SNAP_HEADER) / OBJ_STRIDE);
    for (let i = 0; i < n; i++) this.idsA.set(a[SNAP_HEADER + i * OBJ_STRIDE + OF.id], i);
    this.cachedA = a;
    return this.idsA;
  }

  /** Invalidate the id cache (frames are reused in place). */
  invalidate(): void {
    this.cachedA = null;
  }
}

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
/** Lerp the short way round a field of `size` su. */
const lerpW = (a: number, b: number, u: number, size: number) => a + wrap(b - a, size) * u;

/**
 * out = b, with positions and continuous fields lerped from a (matched by object id).
 * Objects only in b appear at b; objects only in a are gone (they died).
 *
 * Closed field (wrapW = 0): an object that jumped more than half the world (a Wrap-edge teleport) isn't swept across
 * the screen, it just appears at b. Open field (wrapW, wrapH = the field in su): every position moves the short way
 * round the seam, so a wrapped object keeps gliding; the result may sit just past the seam, and the camera's view
 * (viewSnapshot) wraps it into place.
 */
export function lerpSnapshot(a: Float64Array, b: Float64Array, u: number, out: Float64Array, idsA?: Map<number, number>, wrapW = 0, wrapH = 0): void {
  out.set(b);
  out[SH.time] = lerp(a[SH.time], b[SH.time], u);
  out[SH.beat] = lerp(a[SH.beat], b[SH.beat], u);
  out[SH.crunch] = lerp(a[SH.crunch], b[SH.crunch], u);
  out[SH.ringAlpha] = lerp(a[SH.ringAlpha], b[SH.ringAlpha], u);
  const wHalf = b[SH.worldW] / 2;
  const hHalf = b[SH.worldH] / 2;
  let ids = idsA;
  if (!ids) {
    ids = new Map();
    const na = a[SH.objectCount] | 0;
    for (let i = 0; i < na; i++) ids.set(a[SNAP_HEADER + i * OBJ_STRIDE + OF.id], i);
  }
  const nb = b[SH.objectCount] | 0;
  for (let i = 0; i < nb; i++) {
    const ob = SNAP_HEADER + i * OBJ_STRIDE;
    const ia = ids.get(b[ob + OF.id]);
    if (ia === undefined) continue;
    const oa = SNAP_HEADER + ia * OBJ_STRIDE;
    if (a[oa + OF.kind] !== b[ob + OF.kind]) continue;
    const open = wrapW > 0 && wrapH > 0;
    const dx = open ? wrap(b[ob + OF.x] - a[oa + OF.x], wrapW) : b[ob + OF.x] - a[oa + OF.x];
    const dy = open ? wrap(b[ob + OF.y] - a[oa + OF.y], wrapH) : b[ob + OF.y] - a[oa + OF.y];
    // Wrap-edge teleports: don't sweep across the screen.
    if (!open && (Math.abs(dx) > wHalf || Math.abs(dy) > hHalf)) continue;
    out[ob + OF.x] = a[oa + OF.x] + dx * u;
    out[ob + OF.y] = a[oa + OF.y] + dy * u;
    out[ob + OF.vx] = lerp(a[oa + OF.vx], b[ob + OF.vx], u);
    out[ob + OF.vy] = lerp(a[oa + OF.vy], b[ob + OF.vy], u);
    out[ob + OF.radius] = lerp(a[oa + OF.radius], b[ob + OF.radius], u);
    out[ob + OF.temperature] = lerp(a[oa + OF.temperature], b[ob + OF.temperature], u);
    const kind = b[ob + OF.kind];
    if (kind === Kind.String) {
      out[ob + OE.string.x2] = open ? lerpW(a[oa + OE.string.x2], b[ob + OE.string.x2], u, wrapW) : lerp(a[oa + OE.string.x2], b[ob + OE.string.x2], u);
      out[ob + OE.string.y2] = open ? lerpW(a[oa + OE.string.y2], b[ob + OE.string.y2], u, wrapH) : lerp(a[oa + OE.string.y2], b[ob + OE.string.y2], u);
      out[ob + OE.string.amp] = lerp(a[oa + OE.string.amp], b[ob + OE.string.amp], u);
    } else if (kind === Kind.Mass) {
      out[ob + OE.mass.glow] = lerp(a[oa + OE.mass.glow], b[ob + OE.mass.glow], u);
    } else if (kind === Kind.Pulse) {
      out[ob + OE.pulse.strength] = lerp(a[oa + OE.pulse.strength], b[ob + OE.pulse.strength], u);
    } else if (kind === Kind.Void) {
      out[ob + OE.void.core] = lerp(a[oa + OE.void.core], b[ob + OE.void.core], u);
      out[ob + OE.void.rim] = lerp(a[oa + OE.void.rim], b[ob + OE.void.rim], u);
    } else if (kind === Kind.Stream) {
      const fa = a[oa + OE.stream.first] | 0;
      const fb = b[ob + OE.stream.first] | 0;
      const ca = a[oa + OE.stream.count] | 0;
      const cb = b[ob + OE.stream.count] | 0;
      if (ca === cb && cb > 0) {
        for (let p = 0; p < cb; p++) {
          const pa = SNAP_POINTS_BASE + (fa + p) * 2;
          const pb = SNAP_POINTS_BASE + (fb + p) * 2;
          if (pb + 1 >= out.length || pa + 1 >= a.length) break;
          out[pb] = open ? lerpW(a[pa], b[pb], u, wrapW) : lerp(a[pa], b[pb], u);
          out[pb + 1] = open ? lerpW(a[pa + 1], b[pb + 1], u, wrapH) : lerp(a[pa + 1], b[pb + 1], u);
        }
      }
    }
  }
}
