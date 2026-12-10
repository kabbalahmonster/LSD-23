/**
 * Lab N0: moving data between world su and the camera's view. THROWAWAY.
 *
 * transformSnap: a world snapshot → a view snapshot (positions relative to the camera, wrapped; × `scale`).
 *   The renderer gets scale 1 (its screen info says how much world is visible); the hit test gets scale = zoom
 *   (screen su, what the recogniser speaks).
 * intentToWorld: an Intent's screen-su payload → world su, through the camera (rule 2: converted on the main
 *   thread before the Intent leaves).
 */
import { Intent, OE, OF, OBJ_STRIDE, SH, SNAP_HEADER, SNAP_MAX_OBJECTS, SNAP_POINTS_BASE, SNAP_SIZE } from '../../src/core/protocol';
import { Kind } from '../../src/core/types';
import { wrap, type Camera } from './camera';

export function transformSnap(src: Float64Array, dst: Float64Array, cam: Camera, scale: number): void {
  if (dst !== src) dst.set(src.subarray(0, Math.min(src.length, SNAP_SIZE)));
  const fw = cam.fieldW;
  const fh = cam.fieldH;
  dst[SH.worldW] = cam.visW * scale;
  dst[SH.worldH] = cam.visH * scale;
  const n = Math.min(SNAP_MAX_OBJECTS, src[SH.objectCount] | 0);
  for (let i = 0; i < n; i++) {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    const x0 = src[o + OF.x];
    const y0 = src[o + OF.y];
    const vx = wrap(x0 - cam.x, fw);
    const vy = wrap(y0 - cam.y, fh);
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
          if (a + 1 >= dst.length) break;
          const wx = src[a];
          const wy = src[a + 1];
          // Each point follows the previous one the short way round (no line across the screen at the seam).
          // (lx, ly) keep the previous WORLD point: src may be dst (in-place).
          const qx = k === 0 ? wrap(wx - cam.x, fw) : px + wrap(wx - lx, fw);
          const qy = k === 0 ? wrap(wy - cam.y, fh) : py + wrap(wy - ly, fh);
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
}

/** Translate x, y fields of event records in place (10 f64 each, x at 2, y at 3). */
export function transformEvents(data: Float64Array, count: number, stride: number, cam: Camera, scale = 1): void {
  for (let i = 0; i < count; i++) {
    const o = i * stride;
    data[o + 2] = wrap(data[o + 2] - cam.x, cam.fieldW) * scale;
    data[o + 3] = wrap(data[o + 3] - cam.y, cam.fieldH) * scale;
  }
}

/**
 * Which payload slots (after the handle) hold a point, a length or a velocity, per Intent.
 * p = [x, y] index pairs, l = lengths / velocities (scaled by 1/zoom only).
 */
const PAYLOAD: Record<number, { p: number[][]; l: number[] }> = {
  [Intent.createPulse]: { p: [[0, 1]], l: [] },
  [Intent.createSparks]: { p: [[0, 1]], l: [2, 3] },
  [Intent.beginMass]: { p: [[0, 1]], l: [2] },
  [Intent.growMass]: { p: [[0, 1]], l: [2] },
  [Intent.releaseMass]: { p: [[0, 1]], l: [2, 3, 4] },
  [Intent.beginStream]: { p: [[0, 1]], l: [] },
  [Intent.extendStream]: { p: [[0, 1]], l: [] },
  [Intent.endStream]: { p: [[0, 1]], l: [] },
  [Intent.createPulsar]: { p: [[0, 1]], l: [] },
  [Intent.createString]: { p: [[0, 1], [2, 3]], l: [] },
  [Intent.beginVoid]: { p: [[0, 1]], l: [2] },
  [Intent.growVoid]: { p: [[0, 1]], l: [2] },
  [Intent.endVoid]: { p: [[0, 1]], l: [2] },
  [Intent.moveObject]: { p: [[1, 2]], l: [] },
  [Intent.releaseObject]: { p: [[1, 2]], l: [3, 4] },
  [Intent.deleteObject]: { p: [], l: [1, 2] },
  [Intent.contact]: { p: [[0, 1]], l: [] },
};

/** Rewrite a six-field Intent payload from screen su to world su, in place. Returns true if anything changed. */
export function intentToWorld(code: number, f: number[], cam: Camera): boolean {
  const spec = PAYLOAD[code];
  if (!spec) return false;
  const tmp = { x: 0, y: 0 };
  for (const [ix, iy] of spec.p) {
    cam.suToWorld(f[ix], f[iy], tmp);
    f[ix] = tmp.x;
    f[iy] = tmp.y;
  }
  for (const i of spec.l) f[i] /= cam.zoom;
  return true;
}
