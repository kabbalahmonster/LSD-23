/**
 * Camera helpers for video chips (26, N1). Shared, not a chip: every chip may use these.
 *
 * The render host already moves the snapshot, the fired events and the fingers into the camera's view, so a chip
 * that only draws what's in this frame needs nothing here. These are for the two things the host can't do for a chip:
 *
 *  1. ANCHORS. Anything a chip remembers across frames at a position (a glow that lingers, a shock ring, the Bang's
 *     centre, a particle) was captured in the view of THAT frame. When the camera moves, it must move too, or it
 *     sticks to the glass. Keep it in world su: `ViewAnchor.toWorld*` when you capture it, `toView*` when you draw.
 *  2. THE SEAM. Wavefronts wrap with the field (the World measures distance the short way round), so a Beat Ring or a
 *     Pulse near the seam also shows on the far side of it. `seamImages` lists the copies of a ring that reach the
 *     view; draw the ring at each, and (if you can) clip each copy to its own cell (|p − centre| ≤ field / 2 on both
 *     axes), where that copy is the nearest one, so two copies never cross.
 *
 * Everything is an exact identity while the field is closed (one tile, camera at Home), so pictures stay identical.
 */
import type { ScreenInfo } from './types';

/** Wrap v into [−size/2, size/2). */
function wrapTo(v: number, size: number): number {
  const h = size / 2;
  return ((((v + h) % size) + size) % size) - h;
}

/** True when the field is open (more than one home screen): only then is anything moved. */
export function fieldOpen(s: ScreenInfo): boolean {
  const z = s.zoom ?? 1;
  const fw = s.fieldW ?? 0;
  const fh = s.fieldH ?? 0;
  // The field is a whole number of home screens (1 closed, 3 open); the home screen is worldW × zoom.
  return fw > s.worldW * z * 1.5 && fh > s.worldH * z * 1.5;
}

export class ViewAnchor {
  open = false;
  /** Camera centre, world su. */
  x = 0;
  y = 0;
  zoom = 1;
  fieldW = 0;
  fieldH = 0;
  /** Camera motion since the last update, world su (the short way round), and the zoom ratio (new / old). */
  dx = 0;
  dy = 0;
  zoomRatio = 1;
  private seen = false;

  /** Call once per frame with the frame's screen info. */
  update(s: ScreenInfo): this {
    const open = fieldOpen(s);
    const x = open ? (s.camX ?? 0) : 0;
    const y = open ? (s.camY ?? 0) : 0;
    const z = open ? (s.zoom ?? 1) : 1;
    const fw = open ? (s.fieldW ?? 0) : 0;
    const fh = open ? (s.fieldH ?? 0) : 0;
    if (this.seen && open && this.open) {
      this.dx = wrapTo(x - this.x, fw);
      this.dy = wrapTo(y - this.y, fh);
      this.zoomRatio = z / this.zoom;
    } else {
      this.dx = 0;
      this.dy = 0;
      this.zoomRatio = 1;
    }
    this.seen = true;
    this.open = open;
    this.x = x;
    this.y = y;
    this.zoom = z;
    this.fieldW = fw;
    this.fieldH = fh;
    return this;
  }

  /** View su (this frame) → world su. Identity while closed. */
  toWorldX(v: number): number {
    return this.open ? v + this.x : v;
  }
  toWorldY(v: number): number {
    return this.open ? v + this.y : v;
  }
  /** World su → view su (this frame), the short way round. Identity while closed. */
  toViewX(w: number): number {
    return this.open ? wrapTo(w - this.x, this.fieldW) : w;
  }
  toViewY(w: number): number {
    return this.open ? wrapTo(w - this.y, this.fieldH) : w;
  }
}

/**
 * The copies of a ring of radius up to `reach` su centred at view (x, y) that can show in the view (26 N1: wavefronts
 * wrap with the field). Writes (dx, dy) offsets into `out` (pairs; (0, 0) first) and returns how many. Closed field:
 * exactly one, (0, 0). A copy is listed when its own cell (where it's the nearest copy) meets the view and the ring
 * reaches the view.
 */
export function seamImages(x: number, y: number, reach: number, s: ScreenInfo, out: Float64Array | number[]): number {
  out[0] = 0;
  out[1] = 0;
  if (!fieldOpen(s)) return 1;
  const fw = s.fieldW!;
  const fh = s.fieldH!;
  const hw = s.worldW / 2;
  const hh = s.worldH / 2;
  let n = 1;
  for (let iy = -1; iy <= 1; iy++)
    for (let ix = -1; ix <= 1; ix++) {
      if (ix === 0 && iy === 0) continue;
      const cx = x + ix * fw;
      const cy = y + iy * fh;
      // Its cell: |p − c| ≤ field/2. Does the cell meet the view?
      if (Math.abs(cx) - fw / 2 > hw || Math.abs(cy) - fh / 2 > hh) continue;
      // Does the ring reach the view? (Distance from the centre to the view rectangle.)
      const ox = Math.max(0, Math.abs(cx) - hw);
      const oy = Math.max(0, Math.abs(cy) - hh);
      if (Math.hypot(ox, oy) > reach) continue;
      if (2 * n + 1 >= out.length) return n;
      out[2 * n] = ix * fw;
      out[2 * n + 1] = iy * fh;
      n++;
    }
  return n;
}

/** The half-size of a ring copy's cell (clip |p − centre| to this on each axis), or [0, 0] when closed (no clip). */
export function seamCell(s: ScreenInfo, out: [number, number]): [number, number] {
  if (!fieldOpen(s)) {
    out[0] = out[1] = 0;
    return out;
  }
  out[0] = s.fieldW! / 2;
  out[1] = s.fieldH! / 2;
  return out;
}

/** A camera this close to the world's centre (su) is on it: opening the field wraps 0 into ~4e−16. */
const CENTRE_EPS = 1e-9;

/**
 * Where the world's centre (Home, world 0, 0) is in this frame's view, su, the short way round the field: the
 * centre of the Bang's blast and the Crunch's pull, which the World puts there (rule 1: draw them where they happen).
 * Exactly (0, 0) while the field is closed or the camera is at Home; off screen when Home is.
 */
export function homeInView(s: ScreenInfo, out: { x: number; y: number }): { x: number; y: number } {
  if (!fieldOpen(s)) {
    out.x = out.y = 0;
    return out;
  }
  const x = wrapTo(-(s.camX ?? 0), s.fieldW!);
  const y = wrapTo(-(s.camY ?? 0), s.fieldH!);
  out.x = Math.abs(x) < CENTRE_EPS ? 0 : x;
  out.y = Math.abs(y) < CENTRE_EPS ? 0 : y;
  return out;
}
