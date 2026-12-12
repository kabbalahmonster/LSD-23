/**
 * The camera for pixel chips (26 "Camera" and "Picture", phase N1): Glyph, Prism and Silt keep their pixels square.
 *
 * The render host has already moved the world into the view (positions relative to the camera centre, worldW/worldH
 * the visible world). What a pixel chip adds on top:
 *
 *  - **Whole-number pixel sizes.** A logical pixel (Glyph: a character cell; Prism: a picture pixel; Silt: an LCD
 *    dot) is `scale` = 1, 2 or 3 times its Home size on screen: the camera's zoom snapped to the nearest of
 *    PIXEL_ZOOM_STEPS, and never below 1. Zoomed in (2×, 3×) the pixels get bigger; zoomed out (1/2, 1/3) they keep
 *    their Home size and the objects get smaller in pixels instead. Mid-pinch the camera passes in-between zooms:
 *    the pixel size is the nearest step's, positions stay continuous.
 *  - **A world-anchored lattice.** The chip's buffer is laid on a grid fixed to the world (not to the camera centre),
 *    one pixel larger each way, and drawn at a sub-pixel offset. Panning moves the picture smoothly by whole
 *    lattice steps, so objects never shimmer against each other and world-space patterns (dither, tiles) scroll
 *    with the world instead of swimming.
 *  - **Persistent buffers follow.** `shiftX/shiftY` say how many whole pixels the lattice moved since the last frame
 *    (`kept`: same size and scale, so the chip can shift trails, tiles and crystal by that much), and `dx/dy` how far
 *    the camera moved in su (for particles and rings a chip stores in view su).
 *
 * At Home (zoom 1, camera at 0, 0, or no camera fields at all) `home` is true and every chip uses its own original
 * layout code untouched, so the picture is pixel-identical to the one before the camera existed (tested per chip).
 *
 * Pure TypeScript, allocation-free per frame. Nothing here reaches Safe Light (rule 10).
 */
import { PIXEL_ZOOM_STEPS, nearestStep, wrap } from '../../core/camera';
import type { ScreenInfo } from './types';
import type { ShockRings } from './shock';
import { SHOCK_CAP } from './shock';

/** The camera caps every pixel chip declares (26 "Chips declare what they support"). */
export const PIXEL_CAMERA = Object.freeze({ zoomSteps: PIXEL_ZOOM_STEPS, rotate: false });

/** Logical pixel size (× Home) for a zoom: the nearest pixel step, never below 1. */
export function pixelScale(zoom: number): number {
  if (!(zoom > 0) || !Number.isFinite(zoom)) return 1;
  return Math.max(1, Math.round(nearestStep(zoom, PIXEL_ZOOM_STEPS)));
}

/** A camera this close to 0, 0 (su) at 1× is Home (a billionth of a screen: float noise from the field's wrap). */
const HOME_EPS = 1e-9;

const num = (v: number | undefined, d: number): number => (v !== undefined && Number.isFinite(v) ? v : d);

export class PixelLattice {
  /** True at Home: the chip uses its original layout (pixel-identical). */
  home = true;
  zoom = 1;
  /** Logical pixel size on screen, × Home (1, 2 or 3). */
  scale = 1;
  /** Buffer pixels per view su (Home: the density). */
  k: number;
  /** Away from Home: buffer size, and the view position of its left and top edges (su). */
  w = 1;
  h = 1;
  x0 = 0;
  yTop = 0;
  /** Lattice index of column 0 and row 0 (world-anchored; x right, y down). Add to buffer x/y for world patterns. */
  ix = 0;
  iy = 0;
  /** Same size, scale and lattice as last frame: the buffer content can follow by (shiftX, shiftY). */
  kept = false;
  /** New column c shows what old column c + shiftX showed (likewise rows). */
  shiftX = 0;
  shiftY = 0;
  /** Camera motion since the last update, world su (things stored in view su move by −dx, −dy). */
  dx = 0;
  dy = 0;
  private odoX = 0;
  private odoY = 0;
  private prevCamX = NaN;
  private prevCamY = NaN;
  private prevK = NaN;
  private prevHome = true;

  /** `density`: buffer pixels along the Home screen's short side (Glyph 23 cells, Prism 224, Silt 144). */
  constructor(readonly density: number) {
    this.k = density;
  }

  /**
   * Lay the lattice for this frame's screen. `homeLayout`: lay it as if at Home over the whole screen without
   * touching the tracking (boot screens: screen-space text).
   */
  update(sc: ScreenInfo, homeLayout = false): void {
    const zRaw = num(sc.zoom, 1);
    const zoom = zRaw > 0 ? zRaw : 1;
    if (homeLayout) {
      this.home = true;
      this.zoom = 1;
      this.scale = 1;
      this.k = this.density;
      this.kept = false;
      this.dx = this.dy = 0;
      return;
    }
    const camX = num(sc.camX, 0);
    const camY = num(sc.camY, 0);
    const fw = num(sc.fieldW, 0);
    const fh = num(sc.fieldH, 0);
    this.dx = Number.isNaN(this.prevCamX) ? 0 : fw > 0 ? wrap(camX - this.prevCamX, fw) : camX - this.prevCamX;
    this.dy = Number.isNaN(this.prevCamY) ? 0 : fh > 0 ? wrap(camY - this.prevCamY, fh) : camY - this.prevCamY;
    this.prevCamX = camX;
    this.prevCamY = camY;
    // Home within a hair: opening the field wraps the camera's 0 into ~4e−16 su (wrap(0, 16/3) isn't exactly 0).
    const home = zoom === 1 && Math.abs(camX) < HOME_EPS && Math.abs(camY) < HOME_EPS;
    this.zoom = zoom;
    const pw = this.w;
    const ph = this.h;
    const pix = this.ix;
    const piy = this.iy;
    if (home) {
      this.home = true;
      this.scale = 1;
      this.k = this.density;
      this.odoX = this.odoY = 0;
      this.kept = false;
      this.shiftX = this.shiftY = 0;
      this.prevHome = true;
      this.prevK = this.k;
      return;
    }
    // The odometer: the camera's position without the field's wrap, so the lattice never jumps at the seam.
    if (this.prevHome) {
      this.odoX = camX;
      this.odoY = camY;
    } else {
      this.odoX += this.dx;
      this.odoY += this.dy;
    }
    const s = pixelScale(zoom);
    const k = (this.density * zoom) / s;
    const visW = sc.worldW > 0 ? sc.worldW : 1;
    const visH = sc.worldH > 0 ? sc.worldH : 1;
    const wl = Math.max(1, Math.ceil(visW * k - 1e-6));
    const hl = Math.max(1, Math.ceil(visH * k - 1e-6));
    // The same lattice phase as the Home layout (odd counts are centred on a pixel's middle).
    const phX = wl & 1 ? 0.5 : 0;
    const phY = hl & 1 ? 0.5 : 0;
    const j0 = Math.floor((this.odoX - visW / 2) * k - phX + 1e-9);
    const i0 = Math.floor(-(this.odoY + visH / 2) * k - phY + 1e-9);
    this.home = false;
    this.scale = s;
    this.k = k;
    this.w = wl + 1;
    this.h = hl + 1;
    this.x0 = (j0 + phX) / k - this.odoX;
    this.yTop = -(i0 + phY) / k - this.odoY;
    this.ix = j0;
    this.iy = i0;
    this.kept = !this.prevHome && k === this.prevK && this.w === pw && this.h === ph;
    this.shiftX = this.kept ? j0 - pix : 0;
    this.shiftY = this.kept ? i0 - piy : 0;
    this.prevHome = false;
    this.prevK = k;
  }

  /** The visible world over the Home screen's (1/zoom): Bang rings and other screen-wide effects scale by it. */
  get viewScale(): number {
    return 1 / this.zoom;
  }

  /**
   * Where the buffer lands in a target of tw × th px (top-down): its top-left corner and the target px per buffer
   * pixel. Away from Home only (at Home a chip keeps its own centred placement).
   */
  place(tw: number, th: number, out: { left: number; top: number; px: number }): { left: number; top: number; px: number } {
    const short = Math.min(tw, th);
    out.px = (short * this.scale) / this.density;
    out.left = tw / 2 + this.x0 * this.zoom * short;
    out.top = th / 2 - this.yTop * this.zoom * short;
    return out;
  }
}

type Grid = Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Uint32Array | Float32Array | Float64Array;

/** Move a w × h grid's content so new cell (c, r) holds old (c + sx, r + sy); uncovered cells get `fill`. In place. */
export function shiftGrid(a: Grid, w: number, h: number, sx: number, sy: number, fill = 0): void {
  if (sx === 0 && sy === 0) return;
  if (Math.abs(sx) >= w || Math.abs(sy) >= h) {
    a.fill(fill, 0, w * h);
    return;
  }
  const up = sy >= 0;
  for (let n = 0; n < h; n++) {
    const r = up ? n : h - 1 - n;
    const src = r + sy;
    const row = r * w;
    if (src < 0 || src >= h) {
      a.fill(fill, row, row + w);
      continue;
    }
    const s0 = src * w;
    a.copyWithin(row + Math.max(0, -sx), s0 + Math.max(0, sx), s0 + w + Math.min(0, sx));
    if (sx > 0) a.fill(fill, row + w - sx, row + w);
    else if (sx < 0) a.fill(fill, row, row - sx);
  }
}

/** Move `count` stored points (x at o, y at o + 1, `stride` apart, from `start`) by (−dx, −dy): view su follow the world. */
export function followPoints(a: Float32Array | Float64Array, count: number, stride: number, dx: number, dy: number, start = 0): void {
  if (dx === 0 && dy === 0) return;
  for (let i = 0; i < count; i++) {
    const o = start + i * stride;
    a[o] -= dx;
    a[o + 1] -= dy;
  }
}

/**
 * Annihilation rings (shock.ts) are stored where they started, in the view of that frame. This keeps each live ring
 * on its spot in the world as the camera moves: call `apply` right after the rings' own update.
 */
export class ShockFollow {
  private readonly ox = new Float64Array(SHOCK_CAP);
  private readonly oy = new Float64Array(SHOCK_CAP);
  private readonly lastAge = new Float64Array(SHOCK_CAP).fill(Infinity);

  apply(rings: ShockRings, dx: number, dy: number): void {
    for (let i = 0; i < rings.count; i++) {
      const sk = rings.list[i];
      const k = sk.slot;
      if (!(sk.age >= this.lastAge[k])) {
        // A new ring in this slot: it started in this frame's view.
        this.ox[k] = 0;
        this.oy[k] = 0;
      } else {
        this.ox[k] -= dx;
        this.oy[k] -= dy;
      }
      this.lastAge[k] = sk.age;
      sk.x += this.ox[k];
      sk.y += this.oy[k];
    }
  }
}
