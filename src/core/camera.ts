/**
 * The camera onto the field (26-navigable-space.md, D58, phase N1). Contract: owned by the lead.
 *
 * Grown from the N0 lab (experiments/N-camera/camera.ts). Pure maths plus the camera record the main thread
 * publishes to the Render Worker and the Sim Worker (CAM layout, src/core/protocol.ts).
 *
 * Spaces:
 *  - css px:    top-left origin, y down (pointer events).
 *  - screen su: centre origin, y up, short side = 1 su (units.ts pxToSu). What the recogniser speaks.
 *  - world su:  the field, centre origin, y up. What the Sim speaks. The home screen is the centre tile.
 *  - view su:   world su relative to the camera centre, the short way round when the field wraps.
 *               screen su = view su × zoom.
 *
 * The field is CLOSED (1 tile, exactly today's world: camera fixed at Home, 1×) until the player first navigates
 * (Map mode, desktop right-drag or wheel, or a Cartridge saved with an open field); then it OPENS to FIELD_TILES ×
 * FIELD_TILES home screens for the rest of the session (BUILD-LOG, Session 8: keeps the first minute as today).
 *
 * The camera is not in Working Memory and can't be corrupted (rule 9). Physics never reads it (rule 5).
 */
import { clamp, stereoWidth, worldSize } from './units';

/** Tiles per side once the field is open (owner decision 1 in 26: 3 × 3). */
export const FIELD_TILES = 3;
export const ZOOM_MIN = 1 / 3;
export const ZOOM_MAX = 3;
/** Within this ratio of 1× the zoom eases back to exactly 1× once nobody is zooming. */
export const ZOOM_SNAP = 1.12;
/** Home: back to centre, 1×, over this many seconds. */
export const HOME_S = 0.5;
/**
 * Distance fall-off: −18 dB at this many home-screen LONG sides beyond the view (26 "Sound"). The long side, not the
 * width, so the fall-off doesn't depend on how the screen is held (lead, Session 8: a portrait phone hears its 3 × 3
 * field as a landscape one does).
 */
export const FALL_WIDTHS = 2;
export const FALL_DB = -18;
/** Pixel chips (Glyph, Prism, Silt) settle on these zooms so pixels stay square (26 "Camera"). */
export const PIXEL_ZOOM_STEPS: readonly number[] = [1 / 3, 1 / 2, 1, 2, 3];

/** Wrap v into [−size/2, size/2). */
export function wrap(v: number, size: number): number {
  if (!(size > 0)) return v;
  const h = size / 2;
  // Already inside: unchanged, bit for bit (so opening the field at Home leaves the camera at exactly 0, 0).
  if (v >= -h && v < h) return v;
  return ((((v + h) % size) + size) % size) - h;
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Nearest step in log space. */
export function nearestStep(z: number, steps: readonly number[]): number {
  let best = steps[0] ?? 1;
  let bd = Infinity;
  for (const s of steps) {
    const d = Math.abs(Math.log(z / s));
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

/** What the camera's consumers need, as plain numbers (the CAM record, decoded). */
export interface CameraState {
  /** Camera centre in world su. */
  x: number;
  y: number;
  zoom: number;
  /** Radians; always 0 until N2. */
  rotation: number;
  /** 1 (closed) or FIELD_TILES. */
  tiles: number;
  /** Home screen in su (short side 1). */
  screenW: number;
  screenH: number;
  /** Field in su (tiles × home). */
  fieldW: number;
  fieldH: number;
  /** World visible on screen, su. */
  visW: number;
  visH: number;
  /** Home-screen long sides beyond the view to reach −18 dB. */
  fall: number;
}

export const HOME_CAMERA: Readonly<CameraState> = Object.freeze({
  x: 0,
  y: 0,
  zoom: 1,
  rotation: 0,
  tiles: 1,
  screenW: 1,
  screenH: 1,
  fieldW: 1,
  fieldH: 1,
  visW: 1,
  visH: 1,
  fall: FALL_WIDTHS,
});

/** True when the camera is exactly today's screen: everything downstream must be an identity then. */
export function atHome(c: CameraState): boolean {
  return c.x === 0 && c.y === 0 && c.zoom === 1 && c.rotation === 0;
}

export class Camera implements CameraState {
  x = 0;
  y = 0;
  zoom = 1;
  rotation = 0;
  tiles = 1;
  /** Momentum, world su/s. */
  vx = 0;
  vy = 0;
  screenW = 1;
  screenH = 1;
  fieldW = 1;
  fieldH = 1;
  cssW = 1;
  cssH = 1;
  /** CSS px per su at 1×. */
  short = 1;
  fall = FALL_WIDTHS;
  /** True while a gesture is panning / zooming (no momentum, no snap). */
  dragging = false;
  zooming = false;
  /** Zooms the installed video chip settles on (null: continuous, with the gentle 1× snap). */
  zoomSteps: readonly number[] | null = null;
  private home: { t: number; x0: number; y0: number; z0: number; dx: number; dy: number } | null = null;

  constructor(cssW = 1, cssH = 1, tiles = 1) {
    this.setScreen(cssW, cssH, tiles);
  }

  get open(): boolean {
    return this.tiles > 1;
  }

  /** Screen size in CSS px, and optionally the field's tiles. Keeps the camera where it is in the field. */
  setScreen(cssW: number, cssH: number, tiles = this.tiles): void {
    const ws = worldSize(cssW, cssH);
    this.cssW = Math.max(1, cssW);
    this.cssH = Math.max(1, cssH);
    this.short = ws.pxPerSu;
    this.screenW = ws.w;
    this.screenH = ws.h;
    this.tiles = Math.max(1, Math.round(tiles));
    this.fieldW = ws.w * this.tiles;
    this.fieldH = ws.h * this.tiles;
    if (!this.open) this.reset();
    else {
      this.x = wrap(this.x, this.fieldW);
      this.y = wrap(this.y, this.fieldH);
    }
  }

  /** Open the field (FIELD_TILES); the camera stays at Home until moved. */
  openField(tiles = FIELD_TILES): void {
    if (this.tiles === tiles) return;
    this.setScreen(this.cssW, this.cssH, tiles);
  }

  /** Straight to Home, no ease. */
  reset(): void {
    this.x = this.y = 0;
    this.vx = this.vy = 0;
    this.zoom = 1;
    this.rotation = 0;
    this.home = null;
  }

  get visW(): number {
    return this.screenW / this.zoom;
  }
  get visH(): number {
    return this.screenH / this.zoom;
  }
  get homing(): boolean {
    return this.home !== null;
  }
  /** Moving by itself (momentum, snap or Home ease): keep publishing frames. */
  get moving(): boolean {
    return this.home !== null || this.vx !== 0 || this.vy !== 0 || this.settleTarget() !== this.zoom;
  }

  /** Screen su (centre origin, y up) → world su. */
  suToWorld(sx: number, sy: number, out: { x: number; y: number }): { x: number; y: number } {
    out.x = this.x + sx / this.zoom;
    out.y = this.y + sy / this.zoom;
    if (this.open) {
      out.x = wrap(out.x, this.fieldW);
      out.y = wrap(out.y, this.fieldH);
    }
    return out;
  }

  /** CSS px → world su. */
  screenToWorld(px: number, py: number, out: { x: number; y: number }): { x: number; y: number } {
    return this.suToWorld((px - this.cssW / 2) / this.short, (this.cssH / 2 - py) / this.short, out);
  }

  /** World su → view su (relative to the camera, the short way round). */
  worldToView(wx: number, wy: number, out: { x: number; y: number }): { x: number; y: number } {
    out.x = this.open ? wrap(wx - this.x, this.fieldW) : wx - this.x;
    out.y = this.open ? wrap(wy - this.y, this.fieldH) : wy - this.y;
    return out;
  }

  /** World su → screen su (may be off screen). */
  worldToSu(wx: number, wy: number, out: { x: number; y: number }): { x: number; y: number } {
    this.worldToView(wx, wy, out);
    out.x *= this.zoom;
    out.y *= this.zoom;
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

  /** A drag of (dx, dy) CSS px moves the world with the finger. No-op while the field is closed. */
  panByPx(dx: number, dy: number): void {
    if (!this.open) return;
    const s = this.short * this.zoom;
    this.x = wrap(this.x - dx / s, this.fieldW);
    this.y = wrap(this.y + dy / s, this.fieldH);
    this.home = null;
  }

  /** Zoom by `factor` keeping the world point under (px, py) where it is. No-op while the field is closed. */
  zoomAt(px: number, py: number, factor: number): void {
    if (!this.open || !(factor > 0)) return;
    const sx = (px - this.cssW / 2) / this.short;
    const sy = (this.cssH / 2 - py) / this.short;
    const z0 = this.zoom;
    const z1 = clamp(z0 * factor, ZOOM_MIN, ZOOM_MAX);
    this.zoom = z1;
    this.x = wrap(this.x + sx / z0 - sx / z1, this.fieldW);
    this.y = wrap(this.y + sy / z0 - sy / z1, this.fieldH);
    this.home = null;
  }

  /** Release with a finger velocity in CSS px/s: the world keeps sliding. */
  fling(vxPx: number, vyPx: number): void {
    if (!this.open) return;
    const s = this.short * this.zoom;
    const max = 3 * this.visW; // a fast flick crosses about three screens a second at most
    this.vx = clamp(-vxPx / s, -max, max);
    this.vy = clamp(vyPx / s, -max, max);
  }

  goHome(): void {
    this.vx = this.vy = 0;
    this.home = { t: 0, x0: this.x, y0: this.y, z0: this.zoom, dx: -wrap(this.x, this.fieldW), dy: -wrap(this.y, this.fieldH) };
  }

  /** The zoom the camera is settling on when nobody is zooming. */
  settleTarget(): number {
    if (this.zoomSteps && this.zoomSteps.length) return nearestStep(this.zoom, this.zoomSteps);
    if (this.zoom !== 1 && this.zoom < ZOOM_SNAP && this.zoom > 1 / ZOOM_SNAP) return 1;
    return this.zoom;
  }

  /** Advance momentum, the zoom settle and the Home ease by dt seconds. */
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
    if (!this.zooming) {
      const target = this.settleTarget();
      if (target !== this.zoom) {
        // Ease in log space towards the target, keeping the screen centre fixed.
        const z = Math.exp(Math.log(target) + (Math.log(this.zoom) - Math.log(target)) * Math.exp(-dt * 8));
        this.zoom = Math.abs(Math.log(z / target)) < 0.002 ? target : z;
      }
    }
  }

  /** Write the CAM record (protocol.ts) into `out` at `o`. */
  write(out: Float64Array, o = 0): void {
    writeCamera(this, out, o);
  }
}

// ───────────────────────── The CAM record ─────────────────────────

/** Camera record layout (Main → Render, Main → Sim triple buffers). f64 slots. */
export const CAM = {
  seq: 0,
  x: 1,
  y: 2,
  zoom: 3,
  rotation: 4,
  tiles: 5,
  screenW: 6,
  screenH: 7,
  fieldW: 8,
  fieldH: 9,
  visW: 10,
  visH: 11,
  fall: 12,
} as const;
export const CAM_SIZE = 16;

let camSeq = 0;
export function writeCamera(c: CameraState, out: Float64Array, o = 0): void {
  out[o + CAM.seq] = ++camSeq;
  out[o + CAM.x] = c.x;
  out[o + CAM.y] = c.y;
  out[o + CAM.zoom] = c.zoom;
  out[o + CAM.rotation] = c.rotation;
  out[o + CAM.tiles] = c.tiles;
  out[o + CAM.screenW] = c.screenW;
  out[o + CAM.screenH] = c.screenH;
  out[o + CAM.fieldW] = c.fieldW;
  out[o + CAM.fieldH] = c.fieldH;
  out[o + CAM.visW] = c.visW;
  out[o + CAM.visH] = c.visH;
  out[o + CAM.fall] = c.fall;
}

/** Decode a CAM record safely (non-finite or empty → Home). Allocation-free with `out`. */
export function readCamera(src: ArrayLike<number>, o: number, out: CameraState): CameraState {
  const ok = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
  const z = src[o + CAM.zoom];
  const sw = src[o + CAM.screenW];
  const sh = src[o + CAM.screenH];
  if (!(src[o + CAM.seq] > 0) || !ok(z, ZOOM_MIN * 0.99, ZOOM_MAX * 1.01) || !ok(sw, 0.01, 100) || !ok(sh, 0.01, 100)) {
    Object.assign(out, HOME_CAMERA);
    return out;
  }
  const tiles = Math.max(1, Math.round(src[o + CAM.tiles]) || 1);
  out.zoom = z;
  out.rotation = Number.isFinite(src[o + CAM.rotation]) ? src[o + CAM.rotation] : 0;
  out.tiles = tiles;
  out.screenW = sw;
  out.screenH = sh;
  out.fieldW = sw * tiles;
  out.fieldH = sh * tiles;
  out.x = tiles > 1 && Number.isFinite(src[o + CAM.x]) ? wrap(src[o + CAM.x], out.fieldW) : 0;
  out.y = tiles > 1 && Number.isFinite(src[o + CAM.y]) ? wrap(src[o + CAM.y], out.fieldH) : 0;
  if (tiles <= 1) out.zoom = 1;
  out.visW = sw / out.zoom;
  out.visH = sh / out.zoom;
  out.fall = ok(src[o + CAM.fall], 0.25, 8) ? src[o + CAM.fall] : FALL_WIDTHS;
  return out;
}

// ───────────────────────── Sound: the listener is the camera ─────────────────────────

/** Distance of a view-space point outside the view rectangle, in su (0 inside). */
export function outsideDistance(vx: number, vy: number, visW: number, visH: number): number {
  const ox = Math.max(0, Math.abs(vx) - visW / 2);
  const oy = Math.max(0, Math.abs(vy) - visH / 2);
  return Math.hypot(ox, oy);
}

/**
 * Distance gain (26 "Sound"): 1 inside the view, falling linearly in dB to −18 dB at `fallWidths` × `span` beyond
 * it, then a short fade (a tenth of the distance again) to silence. `span` is the home screen's long side
 * (placeSound passes max(screenW, screenH)), so the fall-off is the same however the screen is held.
 */
export function distanceGain(dOut: number, span: number, fallWidths = FALL_WIDTHS): number {
  if (dOut <= 0) return 1;
  const d = dOut / (span * fallWidths);
  if (d <= 1) return Math.pow(10, (FALL_DB * d) / 20);
  const tail = 1 - (d - 1) / 0.1;
  return tail <= 0 ? 0 : Math.pow(10, FALL_DB / 20) * tail;
}

/**
 * Camera-relative pan: the view's width spans the stereo image as the screen does today (identical at Home, 1×).
 * Zoomed out it narrows a little (to 75% at 0.33×), so the whole field doesn't sound hard left and right.
 */
export function cameraPan(vx: number, visW: number, screenW: number, screenH: number, zoom: number): number {
  const narrow = zoom >= 1 ? 1 : 0.75 + 0.25 * clamp((zoom - ZOOM_MIN) / (1 - ZOOM_MIN), 0, 1);
  return clamp(((2 * vx) / visW) * stereoWidth(screenW / screenH) * narrow, -1, 1);
}

/** Pan and distance gain of a world point heard from the camera. Writes [pan, gain] into out. */
export function placeSound(wx: number, wy: number, c: CameraState, out: [number, number]): [number, number] {
  const vx = c.tiles > 1 ? wrap(wx - c.x, c.fieldW) : wx - c.x;
  const vy = c.tiles > 1 ? wrap(wy - c.y, c.fieldH) : wy - c.y;
  out[0] = cameraPan(vx, c.visW, c.screenW, c.screenH, c.zoom);
  // A closed field is today's world: nothing is turned down, even just past the edge.
  out[1] = c.tiles > 1 ? distanceGain(outsideDistance(vx, vy, c.visW, c.visH), Math.max(c.screenW, c.screenH), c.fall) : 1;
  return out;
}

// ───────────────────────── Off-screen glints ─────────────────────────

/**
 * Where a glint for a point outside the view sits: on the screen edge (inset px) along the line from the centre,
 * in px, with the outward angle. Null when the point is on screen.
 */
export function glintAt(pxX: number, pxY: number, w: number, h: number, inset: number): { x: number; y: number; angle: number } | null {
  if (pxX >= 0 && pxX <= w && pxY >= 0 && pxY <= h) return null;
  const cx = w / 2;
  const cy = h / 2;
  const dx = pxX - cx;
  const dy = pxY - cy;
  const hx = cx - inset;
  const hy = cy - inset;
  const t = Math.min(dx !== 0 ? hx / Math.abs(dx) : Infinity, dy !== 0 ? hy / Math.abs(dy) : Infinity);
  return { x: cx + dx * t, y: cy + dy * t, angle: Math.atan2(dy, dx) };
}
