/**
 * Horizon's camera: a fixed, tilted pinhole over a floor plane (17 §Horizon "Camera tilt: fixed by
 * default, so touch stays predictable").
 *
 * The rule it has to keep (17 §Rules for all video chips): "the same position must always mean the
 * same place". Horizon keeps it exactly, by making the play plane the IMAGE plane:
 *
 *   - Every object is placed on the camera ray through its world position, at a depth that hovers it
 *     over the floor, and is scaled by that depth, so its on-screen position AND size are the world's.
 *     A touch therefore lands on the thing under the finger with no remapping in the input layer.
 *   - The floor is a real 3D plane under the camera. Each screen point has a floor point under it
 *     (`floorT`, the inverse mapping from touch to floor that 17 asks for), so ripples, shadows, light
 *     pools and touch guides sit on the floor exactly beneath the screen point they belong to, while
 *     the floor itself recedes with real perspective into fog and a horizon.
 *
 * View space: camera at the origin looking down −Z, x right, y up, units su. A screen point (sx, sy)
 * in su (centred, y up, short side = 1) is the ray d = (sx, sy, −F). Pure maths, allocation-free.
 */

/** Focal distance in su (short side = 1): about 44° across the short side. */
export const FOCAL = 1.25;
/** Camera height over the floor, su. */
export const CAM_H = 0.42;
/** The horizon sits this far up the screen, as a fraction of the half-height (0 = centre, 1 = top edge). */
export const HORIZON_FRAC = 0.62;
/** Hover: matter floats at least this fraction of the camera height above the floor. */
export const HOVER_FRAC = 0.1;
/** Matter is never placed further than this along its ray (so things over the horizon stay drawable). */
export const T_OBJ_MAX = 3.2;
/** The floor is drawn out to this ray parameter; beyond it there is only fog and the horizon band. */
export const T_FLOOR_MAX = 26;
export const NEAR = 0.04;
/** The floor grid's cell, in floor su (the floor shader's uCell). */
export const FLOOR_CELL = 0.125;
export const FAR = 120;

export class HorizonCamera {
  /** World size in su. */
  W = 16 / 9;
  H = 1;
  /** Tilt (pitch down), radians. */
  theta = 0;
  sinT = 0;
  cosT = 1;
  /** Screen height (su) of the horizon line. */
  horizonY = 0;
  /** Screen height (su) where the drawn floor ends (t = T_FLOOR_MAX). */
  floorTopY = 0;
  /** World "up" in view coordinates. */
  readonly up = new Float64Array(3);
  /** World "forward along the floor" in view coordinates. */
  readonly fwd = new Float64Array(3);

  constructor(W = 16 / 9, H = 1) {
    this.setWorld(W, H);
  }

  /** The tilt follows the screen shape so the horizon always sits at the same place on screen. */
  setWorld(W: number, H: number): void {
    this.W = W > 0 ? W : 1;
    this.H = H > 0 ? H : 1;
    this.horizonY = (this.H / 2) * HORIZON_FRAC;
    this.theta = Math.atan(this.horizonY / FOCAL);
    this.sinT = Math.sin(this.theta);
    this.cosT = Math.cos(this.theta);
    this.up[0] = 0;
    this.up[1] = this.cosT;
    this.up[2] = this.sinT;
    this.fwd[0] = 0;
    this.fwd[1] = this.sinT;
    this.fwd[2] = -this.cosT;
    this.floorTopY = (FOCAL * this.sinT - CAM_H / T_FLOOR_MAX) / this.cosT;
  }

  /** Ray parameter where the ray through screen point (·, sy) meets the floor; Infinity at or above the horizon. */
  floorT(sy: number): number {
    const den = FOCAL * this.sinT - sy * this.cosT;
    return den > 1e-9 ? CAM_H / den : Infinity;
  }

  /**
   * Ray parameter for matter at screen point sy with on-screen radius r (su): hovers at least
   * HOVER_FRAC of the camera height, and at least 1.3 × its own (3D) radius, above the floor.
   */
  objectT(sy: number, r: number): number {
    const tf = this.floorT(sy);
    const a = Number.isFinite(tf) ? tf * (1 - HOVER_FRAC) : Infinity;
    const b = CAM_H / ((Number.isFinite(tf) ? CAM_H / tf : 0) + 1.3 * Math.max(0, r));
    return Math.max(NEAR * 2, Math.min(a, b, T_OBJ_MAX));
  }

  /** The view-space point at ray parameter t through screen point (sx, sy). */
  point(sx: number, sy: number, t: number, out: Float64Array | Float32Array, o = 0): void {
    out[o] = sx * t;
    out[o + 1] = sy * t;
    out[o + 2] = -FOCAL * t;
  }

  /** Height of a view-space point above the floor (su). */
  heightOf(x: number, y: number, z: number): number {
    return x * this.up[0] + y * this.up[1] + z * this.up[2] + CAM_H;
  }

  /** Screen position (su) of a view-space point. Returns false behind the camera. */
  project(x: number, y: number, z: number, out: Float64Array | Float32Array, o = 0): boolean {
    if (z > -1e-6) return false;
    const k = FOCAL / -z;
    out[o] = x * k;
    out[o + 1] = y * k;
    return true;
  }

  /**
   * Floor coordinates (X across, Z away from the camera, in su) of the floor point under screen point
   * (sx, sy): the inverse mapping from a touch to the floor. Returns false above the horizon.
   */
  floorAt(sx: number, sy: number, out: Float64Array | Float32Array, o = 0): boolean {
    const t = this.floorT(sy);
    if (!Number.isFinite(t)) return false;
    const px = sx * t;
    const py = sy * t;
    const pz = -FOCAL * t;
    out[o] = px;
    out[o + 1] = px * this.fwd[0] + py * this.fwd[1] + pz * this.fwd[2];
    return true;
  }

  /** Screen point (su) of floor coordinates (X, Z): the forward mapping, for tests and the boot screen. */
  screenOfFloor(X: number, Z: number, out: Float64Array | Float32Array, o = 0): boolean {
    // p = X·right + Z·fwd − CAM_H·up
    const px = X;
    const py = Z * this.fwd[1] - CAM_H * this.up[1];
    const pz = Z * this.fwd[2] - CAM_H * this.up[2];
    return this.project(px, py, pz, out, o);
  }

  /**
   * The floor grid under the camera (26, N1), so the world isn't painted on glass: grid coordinates are
   * (X·sx + ox, Z·sz + oz) for the floor point (X, Z) under a screen point. Panning scrolls the grid with the world, as
   * it moves under the screen's centre (X by t0 per su across, Z by the floor's slope there per su up); zooming scales
   * it about the floor point under the screen's centre. `ax, ay`: the camera's anchor (chip-camera.ts), never
   * wrapped, so the grid doesn't jump at the field's seam. Offsets are reduced modulo the cell (the grid repeats).
   * Exactly (1, 1, 0, 0) at Home. Writes [sx, sz, ox, oz].
   */
  gridTransform(zoom: number, ax: number, ay: number, cell: number, out: Float64Array): Float64Array {
    const z = zoom > 0 && Number.isFinite(zoom) ? zoom : 1;
    const t0 = this.floorT(0);
    const tmp = this.gridTmp;
    this.floorAt(0, 0, tmp);
    const Z0 = tmp[1];
    const e = 1e-3;
    this.floorAt(0, e, tmp);
    const zp = tmp[1];
    this.floorAt(0, -e, tmp);
    const kz = (zp - tmp[1]) / (2 * e);
    let ox = (Number.isFinite(ax) ? ax : 0) * t0;
    let oz = Z0 - Z0 / z + (Number.isFinite(ay) ? ay : 0) * kz;
    ox -= Math.floor(ox / cell) * cell;
    oz -= Math.floor(oz / cell) * cell;
    out[0] = 1 / z;
    out[1] = 1 / z;
    out[2] = ox;
    out[3] = oz;
    return out;
  }
  private readonly gridTmp = new Float64Array(2);

  /** The shadow point (view space) of a view-space point: straight down onto the floor. */
  shadow(x: number, y: number, z: number, out: Float64Array | Float32Array, o = 0): void {
    const h = this.heightOf(x, y, z);
    out[o] = x - this.up[0] * h;
    out[o + 1] = y - this.up[1] * h;
    out[o + 2] = z - this.up[2] * h;
  }
}
