/**
 * Reflow (22 §Screen changes): keep each anchored object's beat distance from its Pulsar across
 * screen shapes. Pure functions, no allocation (results written into `out`).
 */
import { SU_PER_BAR } from '../core/units';

export interface Placement {
  angle: number;
  dist: number;
  x: number;
  y: number;
  /** True if the angle had to change. */
  rotated: boolean;
  /** Whole bars subtracted from the distance. */
  barsRemoved: number;
}

export const newPlacement = (): Placement => ({ angle: 0, dist: 0, x: 0, y: 0, rotated: false, barsRemoved: 0 });

/** Is (x, y) inside the w × h world (centre origin), keeping `margin` from every edge? */
export function onScreen(x: number, y: number, w: number, h: number, margin: number): boolean {
  const hx = w / 2 - margin;
  const hy = h / 2 - margin;
  return x >= -hx && x <= hx && y >= -hy && y <= hy;
}

/** Distance from (px, py) to the farthest corner of the world shrunk by `margin`. */
export function farthestCorner(px: number, py: number, w: number, h: number, margin = 0): number {
  const hx = Math.max(0, w / 2 - margin);
  const hy = Math.max(0, h / 2 - margin);
  const dx = Math.max(Math.abs(px - hx), Math.abs(px + hx));
  const dy = Math.max(Math.abs(py - hy), Math.abs(py + hy));
  return Math.hypot(dx, dy);
}

const ANGLE_STEPS = 360;

/**
 * Steps 2–4: keep the distance; keep the angle if on screen; else rotate by the smallest angle that
 * fits; else subtract whole bars (0.5 su each) until a fit exists. If even that fails (distance under
 * one bar but no fit: only possible for a Pulsar outside the screen), the point is clamped on screen.
 */
export function placeAnchored(ax: number, ay: number, dist: number, angle: number, w: number, h: number, margin: number, out: Placement): Placement {
  out.rotated = false;
  out.barsRemoved = 0;
  let d = dist;
  for (let pass = 0; pass < 16; pass++) {
    // Try the original angle, then ±k degrees, smallest first.
    for (let k = 0; k <= ANGLE_STEPS / 2; k++) {
      for (let s = 0; s < (k === 0 ? 1 : 2); s++) {
        const a = angle + (s === 0 ? 1 : -1) * k * ((Math.PI * 2) / ANGLE_STEPS);
        const x = ax + Math.cos(a) * d;
        const y = ay + Math.sin(a) * d;
        if (onScreen(x, y, w, h, margin)) {
          out.angle = a;
          out.dist = d;
          out.x = x;
          out.y = y;
          out.rotated = k !== 0;
          return out;
        }
      }
    }
    if (d - SU_PER_BAR <= 1e-9) break;
    d -= SU_PER_BAR;
    out.barsRemoved++;
  }
  // No fit: clamp.
  const hx = w / 2 - margin;
  const hy = h / 2 - margin;
  const x = Math.min(hx, Math.max(-hx, ax + Math.cos(angle) * d));
  const y = Math.min(hy, Math.max(-hy, ay + Math.sin(angle) * d));
  out.x = x;
  out.y = y;
  out.dist = Math.hypot(x - ax, y - ay);
  out.angle = Math.atan2(y - ay, x - ax);
  out.rotated = true;
  return out;
}

/** World size in su from an aspect ratio w / h (short side 1). */
export function sizeFromShape(shape: number): { w: number; h: number } {
  const a = Number.isFinite(shape) && shape > 0 ? shape : 1;
  return a >= 1 ? { w: a, h: 1 } : { w: 1, h: 1 / a };
}
