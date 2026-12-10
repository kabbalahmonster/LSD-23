/**
 * Lab N0 (26-navigable-space.md): the camera, pure maths. THROWAWAY — N1 rebuilds this properly.
 *
 * Spaces:
 *  - css px:   top-left origin, y down (pointer events).
 *  - screen su: centre origin, y up, short side = 1 su (src/core/units pxToSu). What the recogniser speaks.
 *  - world su: the 3 × 3 field, centre origin, y up, Wrap edges (a torus). What the Sim speaks.
 *  - view su:  world su relative to the camera centre, wrapped into (−field/2, field/2]. screen su = view su × zoom.
 */
import { clamp, stereoWidth, worldSize } from '../../src/core/units';

export const ZOOM_MIN = 1 / 3;
export const ZOOM_MAX = 3;
/** Within this ratio of 1× the zoom eases back to exactly 1× once nobody is zooming. */
export const ZOOM_SNAP = 1.12;
export const HOME_S = 0.5;

/** Wrap v into [−size/2, size/2). */
export function wrap(v: number, size: number): number {
  if (!(size > 0)) return v;
  const h = size / 2;
  return ((((v + h) % size) + size) % size) - h;
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class Camera {
  x = 0;
  y = 0;
  zoom = 1;
  /** Momentum, world su/s. */
  vx = 0;
  vy = 0;
  /** Home screen in su (the screen at 1×) and the field (tiles × home). */
  screenW = 1;
  screenH = 1;
  fieldW = 3;
  fieldH = 3;
  cssW = 1;
  cssH = 1;
  /** CSS px per su at 1×. */
  short = 1;
  /** True while a gesture is panning / zooming (no momentum, no snap). */
  dragging = false;
  zooming = false;
  private home: { t: number; x0: number; y0: number; z0: number; dx: number; dy: number } | null = null;

  constructor(cssW = 1, cssH = 1, tiles = 3) {
    this.setScreen(cssW, cssH, tiles);
  }

  setScreen(cssW: number, cssH: number, tiles = 3): void {
    const ws = worldSize(cssW, cssH);
    this.cssW = Math.max(1, cssW);
    this.cssH = Math.max(1, cssH);
    this.short = ws.pxPerSu;
    this.screenW = ws.w;
    this.screenH = ws.h;
    this.fieldW = ws.w * tiles;
    this.fieldH = ws.h * tiles;
  }

  /** The part of the world on screen, in su. */
  get visW(): number {
    return this.screenW / this.zoom;
  }
  get visH(): number {
    return this.screenH / this.zoom;
  }
  get homing(): boolean {
    return this.home !== null;
  }

  /** Screen su (centre origin, y up) → world su, wrapped onto the field. */
  suToWorld(sx: number, sy: number, out: { x: number; y: number }): { x: number; y: number } {
    out.x = wrap(this.x + sx / this.zoom, this.fieldW);
    out.y = wrap(this.y + sy / this.zoom, this.fieldH);
    return out;
  }

  /** CSS px → world su. */
  screenToWorld(px: number, py: number, out: { x: number; y: number }): { x: number; y: number } {
    return this.suToWorld((px - this.cssW / 2) / this.short, (this.cssH / 2 - py) / this.short, out);
  }

  /** World su → view su (relative to the camera, the shortest way round the torus). */
  worldToView(wx: number, wy: number, out: { x: number; y: number }): { x: number; y: number } {
    out.x = wrap(wx - this.x, this.fieldW);
    out.y = wrap(wy - this.y, this.fieldH);
    return out;
  }

  /** World su → CSS px (may be off screen). */
  worldToPx(wx: number, wy: number, out: { x: number; y: number }): { x: number; y: number } {
    this.worldToView(wx, wy, out);
    const s = this.short * this.zoom;
    out.x = this.cssW / 2 + out.x * s;
    out.y = this.cssH / 2 - out.y * s;
    return out;
  }

  /** A drag of (dx, dy) CSS px moves the world with the finger. */
  panByPx(dx: number, dy: number): void {
    const s = this.short * this.zoom;
    this.x = wrap(this.x - dx / s, this.fieldW);
    this.y = wrap(this.y + dy / s, this.fieldH);
    this.home = null;
  }

  /** Zoom by `factor` keeping the world point under (px, py) where it is. */
  zoomAt(px: number, py: number, factor: number): void {
    const before = { x: 0, y: 0 };
    const sx = (px - this.cssW / 2) / this.short;
    const sy = (this.cssH / 2 - py) / this.short;
    const z0 = this.zoom;
    const z1 = clamp(z0 * factor, ZOOM_MIN, ZOOM_MAX);
    // The world point under the cursor: x + sx/z0. Keep it: x' = x + sx/z0 − sx/z1.
    before.x = sx / z0 - sx / z1;
    before.y = sy / z0 - sy / z1;
    this.zoom = z1;
    this.x = wrap(this.x + before.x, this.fieldW);
    this.y = wrap(this.y + before.y, this.fieldH);
    this.home = null;
  }

  /** Release with a finger velocity in CSS px/s: the world keeps sliding. */
  fling(vxPx: number, vyPx: number): void {
    const s = this.short * this.zoom;
    const max = 3 * this.visW; // capped: a fast flick crosses about three screens a second at most
    this.vx = clamp(-vxPx / s, -max, max);
    this.vy = clamp(vyPx / s, -max, max);
  }

  goHome(): void {
    this.vx = this.vy = 0;
    this.home = { t: 0, x0: this.x, y0: this.y, z0: this.zoom, dx: -wrap(this.x, this.fieldW), dy: -wrap(this.y, this.fieldH) };
  }

  /** Advance momentum, the 1× snap and the Home ease by dt seconds. */
  update(dt: number): void {
    if (this.home) {
      const h = this.home;
      h.t = Math.min(HOME_S, h.t + dt);
      const k = easeInOut(h.t / HOME_S);
      this.x = wrap(h.x0 + h.dx * k, this.fieldW);
      this.y = wrap(h.y0 + h.dy * k, this.fieldH);
      // Zoom eases in log space, so 0.33× → 1× doesn't rush the first half.
      this.zoom = Math.exp(Math.log(h.z0) * (1 - k));
      if (h.t >= HOME_S) {
        this.x = this.y = 0;
        this.zoom = 1;
        this.home = null;
      }
      return;
    }
    if (!this.dragging && (this.vx !== 0 || this.vy !== 0)) {
      this.x = wrap(this.x + this.vx * dt, this.fieldW);
      this.y = wrap(this.y + this.vy * dt, this.fieldH);
      const f = Math.exp(-dt * 3.5);
      this.vx *= f;
      this.vy *= f;
      if (Math.hypot(this.vx, this.vy) < 0.01 * this.visW) this.vx = this.vy = 0;
    }
    if (!this.zooming && this.zoom !== 1 && this.zoom < ZOOM_SNAP && this.zoom > 1 / ZOOM_SNAP) {
      const z = Math.exp(Math.log(this.zoom) * Math.exp(-dt * 8));
      this.zoom = Math.abs(z - 1) < 0.002 ? 1 : z;
    }
  }
}

// ───────────────────────── Sound: the listener is the camera ─────────────────────────

/** Distance of a view-space point outside the view rectangle, in su (0 inside). */
export function outsideDistance(vx: number, vy: number, visW: number, visH: number): number {
  const ox = Math.max(0, Math.abs(vx) - visW / 2);
  const oy = Math.max(0, Math.abs(vy) - visH / 2);
  return Math.hypot(ox, oy);
}

/**
 * Distance gain (26 "Sound"): 1 inside the view, falling linearly in dB to −18 dB at `fallWidths` home-screen
 * widths beyond it, then a short fade (a tenth of the distance again) to silence.
 */
export function distanceGain(dOut: number, screenW: number, fallWidths = 2): number {
  if (dOut <= 0) return 1;
  const d = dOut / (screenW * fallWidths);
  if (d <= 1) return Math.pow(10, (-18 * d) / 20);
  const tail = 1 - (d - 1) / 0.1;
  return tail <= 0 ? 0 : Math.pow(10, -18 / 20) * tail;
}

/**
 * Camera-relative pan: the view's width spans the stereo image as the screen does today (identical at Home, 1×).
 * Zoomed out it narrows a little (to 75% at 0.33×), so the whole field doesn't sound hard left and right.
 */
export function cameraPan(vx: number, visW: number, screenW: number, screenH: number, zoom: number): number {
  const narrow = zoom >= 1 ? 1 : 0.75 + 0.25 * clamp((zoom - ZOOM_MIN) / (1 - ZOOM_MIN), 0, 1);
  return clamp(((2 * vx) / visW) * stereoWidth(screenW / screenH) * narrow, -1, 1);
}

// ───────────────────────── Off-screen glints ─────────────────────────

/**
 * Where a glint for a view-space point outside the view sits: on the screen edge (inset px) along the line from
 * the centre, in CSS px, with the outward angle. Null when the point is on screen.
 */
export function glintAt(
  pxX: number,
  pxY: number,
  cssW: number,
  cssH: number,
  inset: number,
): { x: number; y: number; angle: number } | null {
  if (pxX >= 0 && pxX <= cssW && pxY >= 0 && pxY <= cssH) return null;
  const cx = cssW / 2;
  const cy = cssH / 2;
  const dx = pxX - cx;
  const dy = pxY - cy;
  const hx = cx - inset;
  const hy = cy - inset;
  const t = Math.min(dx !== 0 ? hx / Math.abs(dx) : Infinity, dy !== 0 ? hy / Math.abs(dy) : Infinity);
  return { x: cx + dx * t, y: cy + dy * t, angle: Math.atan2(dy, dx) };
}
