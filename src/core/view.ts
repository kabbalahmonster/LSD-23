/**
 * Moving data between world su and the camera's view (26, N1). Contract: owned by the lead.
 * Grown from the N0 lab (experiments/N-camera/transform.ts).
 *
 * viewSnapshot: a world snapshot → a view snapshot (positions relative to the camera, the short way round; × scale).
 *   The renderer uses scale 1 with SH.worldW/H set to the visible world (so every chip draws the view unchanged);
 *   the main thread's hit test uses scale = zoom (screen su, what the recogniser speaks).
 * viewEvents: the x, y of event records (EF layout) into the view.
 * intentToWorld: an Intent's screen-su payload → world su, through the camera (rule 2: on the main thread, before
 *   the Intent leaves).
 *
 * All three are identities at Home (camera at 0, 0, 1×, field closed): tested.
 */
import { EF, FX, FX_ARCS, FX_DROPS, FX_POOLS, Intent, OE, OF, OBJ_STRIDE, SH, SNAP_FX_BASE, SNAP_HEADER, SNAP_MAX_OBJECTS, SNAP_POINTS_BASE, SNAP_SIZE } from './protocol';
import { Kind } from './types';
import { wrap as wrapField, type CameraState } from './camera';

/** Closed field: plain subtraction (matter just past the screen edge must not jump to the other side). */
const noWrap = (v: number): number => v;
const wrapFor = (cam: CameraState): ((v: number, size: number) => number) => (cam.tiles > 1 ? wrapField : noWrap);

export function viewSnapshot(src: Float64Array, dst: Float64Array, cam: CameraState, scale: number): void {
  const wrap = wrapFor(cam);
  if (dst !== src) dst.set(src.subarray(0, Math.min(src.length, SNAP_SIZE, dst.length)));
  const fw = cam.fieldW;
  const fh = cam.fieldH;
  const cx = cam.x;
  const cy = cam.y;
  dst[SH.worldW] = cam.visW * scale;
  dst[SH.worldH] = cam.visH * scale;
  const n = Math.min(SNAP_MAX_OBJECTS, src[SH.objectCount] | 0);
  for (let i = 0; i < n; i++) {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    const x0 = src[o + OF.x];
    const y0 = src[o + OF.y];
    const vx = wrap(x0 - cx, fw);
    const vy = wrap(y0 - cy, fh);
    dst[o + OF.x] = vx * scale;
    dst[o + OF.y] = vy * scale;
    dst[o + OF.vx] = src[o + OF.vx] * scale;
    dst[o + OF.vy] = src[o + OF.vy] * scale;
    dst[o + OF.radius] = src[o + OF.radius] * scale;
    switch (src[o + OF.kind] | 0) {
      case Kind.String:
        // The far end follows the near one the short way round, so a String never spans the seam the long way.
        dst[o + OE.string.x2] = (vx + wrap(src[o + OE.string.x2] - x0, fw)) * scale;
        dst[o + OE.string.y2] = (vy + wrap(src[o + OE.string.y2] - y0, fh)) * scale;
        break;
      case Kind.Void:
        dst[o + OE.void.core] = src[o + OE.void.core] * scale;
        dst[o + OE.void.pull] = src[o + OE.void.pull] * scale;
        break;
      case Kind.Mass:
        dst[o + OE.mass.parkDist] = src[o + OE.mass.parkDist] * scale;
        break;
      case Kind.Stream: {
        dst[o + OE.stream.width] = src[o + OE.stream.width] * scale;
        const first = src[o + OE.stream.first] | 0;
        const count = src[o + OE.stream.count] | 0;
        let px = 0;
        let py = 0;
        let lx = 0;
        let ly = 0;
        for (let k = 0; k < count; k++) {
          const a = SNAP_POINTS_BASE + (first + k) * 2;
          if (a + 1 >= dst.length || a + 1 >= SNAP_FX_BASE) break;
          const wx = src[a];
          const wy = src[a + 1];
          // Each point follows the previous one the short way round (no line across the screen at the seam).
          // (lx, ly) keep the previous WORLD point: src may be dst (in place).
          const qx = k === 0 ? wrap(wx - cx, fw) : px + wrap(wx - lx, fw);
          const qy = k === 0 ? wrap(wy - cy, fh) : py + wrap(wy - ly, fh);
          lx = wx;
          ly = wy;
          px = qx;
          py = qy;
          dst[a] = qx * scale;
          dst[a + 1] = qy * scale;
        }
        break;
      }
    }
  }
  // Stream energy effects: pools, drops, arcs (27).
  const fx = SNAP_FX_BASE;
  if (fx + FX.arcs + FX_ARCS * 6 > dst.length) return;
  const pools = Math.min(FX_POOLS, src[fx + FX.poolCount] | 0);
  for (let i = 0; i < pools; i++) {
    const a = fx + FX.pools + i * 4;
    dst[a] = wrap(src[a] - cx, fw) * scale;
    dst[a + 1] = wrap(src[a + 1] - cy, fh) * scale;
    dst[a + 2] = src[a + 2] * scale;
  }
  const drops = Math.min(FX_DROPS, src[fx + FX.dropCount] | 0);
  for (let i = 0; i < drops; i++) {
    const a = fx + FX.drops + i * 4;
    dst[a] = wrap(src[a] - cx, fw) * scale;
    dst[a + 1] = wrap(src[a + 1] - cy, fh) * scale;
    dst[a + 2] = src[a + 2] * scale;
  }
  const arcs = Math.min(FX_ARCS, src[fx + FX.arcCount] | 0);
  for (let i = 0; i < arcs; i++) {
    const a = fx + FX.arcs + i * 6;
    const x0 = src[a];
    const y0 = src[a + 1];
    const vx = wrap(x0 - cx, fw);
    const vy = wrap(y0 - cy, fh);
    dst[a] = vx * scale;
    dst[a + 1] = vy * scale;
    dst[a + 2] = (vx + wrap(src[a + 2] - x0, fw)) * scale;
    dst[a + 3] = (vy + wrap(src[a + 3] - y0, fh)) * scale;
  }
}

/** Move the x, y of `count` event records (EF layout, `stride` f64 each) into the view, in place. */
export function viewEvents(data: Float64Array, count: number, stride: number, cam: CameraState, scale = 1): void {
  const wrap = wrapFor(cam);
  for (let i = 0; i < count; i++) {
    const o = i * stride;
    data[o + EF.x] = wrap(data[o + EF.x] - cam.x, cam.fieldW) * scale;
    data[o + EF.y] = wrap(data[o + EF.y] - cam.y, cam.fieldH) * scale;
  }
}

/**
 * Which payload slots (after the handle) hold a point, per Intent: [x, y] index pairs, moved through the camera.
 * Only positions go through the camera. Lengths and velocities (radii, throw and fling velocities) are NOT divided
 * by the zoom (lead, Session 8): zoom changes the view, not the instrument, so the same gesture makes the same-sized,
 * same-speed matter in world su, with the same pitch and musical result, at 0.33× and at 3×. On screen, a Mass made
 * at 3× looks three times the finger's circle; that's accepted.
 */
const PAYLOAD: Partial<Record<number, readonly (readonly [number, number])[]>> = {
  [Intent.createPulse]: [[0, 1]],
  [Intent.createSparks]: [[0, 1]],
  [Intent.beginMass]: [[0, 1]],
  [Intent.growMass]: [[0, 1]],
  [Intent.releaseMass]: [[0, 1]],
  [Intent.beginStream]: [[0, 1]],
  [Intent.extendStream]: [[0, 1]],
  [Intent.endStream]: [[0, 1]],
  [Intent.createPulsar]: [[0, 1]],
  [Intent.createString]: [[0, 1], [2, 3]],
  [Intent.beginVoid]: [[0, 1]],
  [Intent.growVoid]: [[0, 1]],
  [Intent.endVoid]: [[0, 1]],
  [Intent.moveObject]: [[1, 2]],
  [Intent.releaseObject]: [[1, 2]],
  [Intent.contact]: [[0, 1]],
};

const tmp = { x: 0, y: 0 };

/**
 * Rewrite an Intent payload's positions (the fields after the handle) from screen su to world su, in place.
 * Lengths and velocities pass through unchanged (see PAYLOAD).
 * visitorControl op 3 (Surveyor marker drop: step, x, y) is handled here too. Returns true if anything changed.
 */
export function intentToWorld(code: number, f: number[], cam: CameraState): boolean {
  if (code === Intent.visitorControl) {
    if (f[1] !== 3) return false;
    toWorld(f, 3, 4, cam);
    return true;
  }
  const spec = PAYLOAD[code];
  if (!spec) return false;
  for (const [ix, iy] of spec) toWorld(f, ix, iy, cam);
  return true;
}

function toWorld(f: number[], ix: number, iy: number, cam: CameraState): void {
  const wrap = wrapFor(cam);
  tmp.x = wrap(cam.x + f[ix] / cam.zoom, cam.fieldW);
  tmp.y = wrap(cam.y + f[iy] / cam.zoom, cam.fieldH);
  f[ix] = tmp.x;
  f[iy] = tmp.y;
}
