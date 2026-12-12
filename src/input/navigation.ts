/**
 * Navigation (26-navigable-space.md, D58, phase N1): Map mode, desktop pan and zoom, Home, and the camera's
 * publication to the Render and Sim workers. Grown from the N0 lab's listeners (experiments/N-camera/main.ts).
 *
 * Pure: driven by down/move/up/wheel/tick with explicit times (ms) and CSS px; pointer.ts feeds it from the DOM.
 *
 *  - **Map mode** (26 option A, owner decision 2): while it's lit, one finger pans (with momentum on release), a
 *    pinch zooms about the pinch centre, a double-tap goes Home. Nothing reaches the recogniser, so no matter can
 *    be made. The MAP key in the Action Row and M on desktop toggle it.
 *  - **Desktop, without Map mode:** right-drag or middle-drag starting on empty space pans; the wheel on empty
 *    space zooms. Starting on an object, both keep today's meaning (a String, the object's value).
 *  - **Home:** back to the centre at 1× over half a second (camera.ts HOME_S).
 *  - **The field opens on first navigation** (BUILD-LOG, Session 8): the first Map mode, desktop pan or wheel zoom
 *    opens the 3 × 3 field and sends Intent.setField before any Intent in world coordinates from the new field.
 *    A desktop pan only counts once the drag has moved `NAV.dragPx` (the recogniser's movement threshold): a plain
 *    right or middle click on empty space opens nothing and moves nothing (lead, Session 8).
 *
 * Gesture thresholds are in px and ms, the same at every zoom (26 "Rule 2").
 */
import { Intent } from '../core/protocol';
import { Camera, FIELD_TILES } from '../core/camera';
import { G } from './params';

export const NAV = {
  /** A Map-mode tap: lifted within this many ms, having moved less than this (the recogniser's double-tap numbers). */
  tapMs: G.doubleTapMs,
  tapPx: G.movePx,
  /** A second tap within this long and this close goes Home. */
  doubleTapMs: 350,
  doubleTapPx: G.doubleTapPx,
  /** Velocity window for the fling (ms), and how fresh the last sample must be to fling at all. */
  flingWindowMs: 90,
  flingFreshMs: 60,
  /** Wheel zoom: factor = exp(−deltaPx × this). One notch (100 px) ≈ 14%. */
  wheelPerPx: 0.0015,
  /** The wheel counts as "zooming" (no 1× snap) until this long after the last notch. */
  wheelIdleMs: 180,
  /** Pinch distances under this (px) don't zoom (two fingers landing on top of each other). */
  pinchMinPx: 10,
  /** A desktop right/middle drag pans (and first opens the field) only once it has moved this far (px). */
  dragPx: G.movePx,
} as const;

/** What navigation needs from the Intent writer: setField goes out through the same ring, ahead of what follows. */
export interface NavWriter {
  write(code: number, handle: number, a?: number, b?: number, c?: number, d?: number, e?: number, f?: number): boolean;
  nextHandle(): number;
}

export interface NavHooks {
  /** Map mode turned on or off (from the MAP key, M, or the code). */
  map?(on: boolean): void;
  /** The field just opened (after setField went out). */
  opened?(): void;
}

interface NavPtr {
  x: number;
  y: number;
  x0: number;
  y0: number;
  t0: number;
  /** [t, x, y] ring of recent samples for the fling. */
  samples: Array<[number, number, number]>;
  /** A desktop right/middle press that hasn't yet moved NAV.dragPx: it owns the pointer but moves nothing. */
  pending: boolean;
}

/** Minimal frame target: a TripleBuffer (camRender, camSim). */
export interface FrameTarget {
  writeFrame(): Float64Array;
  publish(): unknown;
}

export class Navigator {
  /** Map mode is lit. */
  map = false;
  /** Full pause: no navigation starts, and momentum stops. */
  private pausedFlag = false;
  private ptrs = new Map<number, NavPtr>();
  private pinch: { d: number; mx: number; my: number } | null = null;
  /** This gesture had two fingers at some point: its last lift is not a tap. */
  private multi = false;
  private lastTap = { t: -1e9, x: 0, y: 0 };
  private wheelEndAt = -1;

  constructor(
    readonly camera: Camera,
    private writer: NavWriter | null,
    private hooks: NavHooks = {},
  ) {}

  get paused(): boolean {
    return this.pausedFlag;
  }
  set paused(on: boolean) {
    this.pausedFlag = on;
    if (on) {
      // The world is frozen: the view stops where it is (a Home ease still finishes).
      this.camera.vx = this.camera.vy = 0;
    }
  }

  /** The field is open (the player has navigated, or a Cartridge brought an open field). */
  get open(): boolean {
    return this.camera.open;
  }

  /** The camera is somewhere other than Home (centre, 1×). */
  get away(): boolean {
    const c = this.camera;
    return c.open && (c.x !== 0 || c.y !== 0 || c.zoom !== 1 || c.rotation !== 0);
  }

  /** Pointers navigation owns right now. */
  get activeCount(): number {
    return this.ptrs.size;
  }

  owns(id: number): boolean {
    return this.ptrs.has(id);
  }

  /**
   * Open the field (FIELD_TILES × FIELD_TILES home screens) and tell the World, once. setField leaves before any
   * Intent from the new field: it's written to the ring here, synchronously, before the camera can move.
   * Also the hook for a Cartridge saved with an open field. Returns true if it opened now.
   */
  openField(tiles = FIELD_TILES): boolean {
    if (this.camera.open) return false;
    this.camera.openField(tiles);
    this.writer?.write(Intent.setField, this.writer.nextHandle(), this.camera.tiles);
    this.hooks.opened?.();
    return true;
  }

  setMap(on: boolean): void {
    if (on === this.map) return;
    if (on) this.openField();
    this.map = on;
    this.hooks.map?.(on);
  }

  toggleMap(): void {
    this.setMap(!this.map);
  }

  /** Back to the centre at 1×, over half a second. Nothing to do while the field is closed. */
  home(): boolean {
    if (!this.camera.open) return false;
    this.camera.goHome();
    return true;
  }

  /**
   * Should a pointer-down start navigation? In Map mode every press does; otherwise only a mouse's right or
   * middle button on empty space. Never while paused.
   */
  wantsDown(mouse: boolean, button: number, overObject: boolean): boolean {
    if (this.pausedFlag) return false;
    if (this.map) return true;
    return mouse && (button === 1 || button === 2) && !overObject;
  }

  down(id: number, x: number, y: number, t: number): void {
    if (this.ptrs.size === 0) this.multi = false;
    if (!this.map) {
      // A desktop right/middle press: nothing happens until it moves past NAV.dragPx (a plain click opens no field).
      this.ptrs.set(id, { x, y, x0: x, y0: y, t0: t, samples: [[t, x, y]], pending: true });
      return;
    }
    const c = this.camera;
    this.ptrs.set(id, { x, y, x0: x, y0: y, t0: t, samples: [[t, x, y]], pending: false });
    c.vx = c.vy = 0;
    c.dragging = true;
    if (this.ptrs.size >= 2) {
      this.multi = true;
      this.pinch = this.midDist();
      c.zooming = true;
    }
  }

  /** Returns true if the pointer is navigation's. */
  move(id: number, x: number, y: number, t: number): boolean {
    const p = this.ptrs.get(id);
    if (!p) return false;
    const c = this.camera;
    if (p.pending) {
      if (Math.hypot(x - p.x0, y - p.y0) < NAV.dragPx) return true;
      // A real drag: open the field (the first time) and pan from the press, so the world stays under the cursor.
      p.pending = false;
      this.openField();
      c.vx = c.vy = 0;
      c.dragging = true;
    }
    if (this.ptrs.size >= 2 && this.pinch) {
      p.x = x;
      p.y = y;
      const m = this.midDist();
      c.panByPx(m.mx - this.pinch.mx, m.my - this.pinch.my);
      if (this.pinch.d > NAV.pinchMinPx && m.d > NAV.pinchMinPx) c.zoomAt(m.mx, m.my, m.d / this.pinch.d);
      this.pinch = m;
      return true;
    }
    c.panByPx(x - p.x, y - p.y);
    p.x = x;
    p.y = y;
    p.samples.push([t, x, y]);
    while (p.samples.length > 2 && t - p.samples[0][0] > NAV.flingWindowMs) p.samples.shift();
    return true;
  }

  /** Returns true if the pointer was navigation's. */
  up(id: number, x: number, y: number, t: number): boolean {
    const p = this.ptrs.get(id);
    if (!p) return false;
    this.ptrs.delete(id);
    const c = this.camera;
    if (p.pending) {
      // A click that never became a drag: nothing moved, nothing opened, no fling, no tap.
      if (this.ptrs.size === 0) c.dragging = false;
      return true;
    }
    if (this.ptrs.size === 1) {
      // Pinch → one finger: carry on panning from where that finger is, no jump.
      this.pinch = null;
      c.zooming = false;
      for (const q of this.ptrs.values()) q.samples = [[t, q.x, q.y]];
      return true;
    }
    if (this.ptrs.size > 0) {
      this.pinch = this.ptrs.size >= 2 ? this.midDist() : null;
      return true;
    }
    this.pinch = null;
    c.zooming = false;
    c.dragging = false;
    const s0 = p.samples[0];
    const last = p.samples[p.samples.length - 1];
    const dt = (t - s0[0]) / 1000;
    if (!this.multi && dt > 0.01 && t - last[0] < NAV.flingFreshMs) c.fling((x - s0[1]) / dt, (y - s0[2]) / dt);
    // Double-tap (Map mode): Home.
    const moved = Math.hypot(x - p.x0, y - p.y0);
    if (this.map && !this.multi && moved < NAV.tapPx && t - p.t0 <= NAV.tapMs) {
      if (t - this.lastTap.t <= NAV.doubleTapMs && Math.hypot(x - this.lastTap.x, y - this.lastTap.y) <= NAV.doubleTapPx) {
        this.home();
        this.lastTap.t = -1e9;
      } else {
        this.lastTap.t = t;
        this.lastTap.x = x;
        this.lastTap.y = y;
      }
    }
    return true;
  }

  /** Pointer cancelled: stop where it is, no fling, no tap. */
  cancel(id: number, _t: number): boolean {
    if (!this.ptrs.delete(id)) return false;
    if (this.ptrs.size < 2) {
      this.pinch = null;
      this.camera.zooming = false;
    }
    if (this.ptrs.size === 0) this.camera.dragging = false;
    return true;
  }

  /** Let go of everything (window blur). */
  releaseAll(): void {
    this.ptrs.clear();
    this.pinch = null;
    this.camera.dragging = false;
    this.camera.zooming = false;
  }

  /**
   * Wheel at (x, y) CSS px, deltaY in px. In Map mode it zooms anywhere; otherwise only on empty space (on an
   * object it keeps its meaning, so the caller hands it on). Returns true if it zoomed.
   */
  wheel(x: number, y: number, deltaY: number, t: number, overObject: boolean): boolean {
    if (this.pausedFlag) return false;
    if (!this.map && overObject) return false;
    if (!Number.isFinite(deltaY) || deltaY === 0) return true;
    this.openField();
    const c = this.camera;
    c.zooming = true;
    c.zoomAt(x, y, Math.exp(-deltaY * NAV.wheelPerPx));
    this.wheelEndAt = t + NAV.wheelIdleMs;
    return true;
  }

  /** Advance the camera by dt seconds at time t (ms). */
  tick(t: number, dt: number): void {
    if (this.wheelEndAt > 0 && t >= this.wheelEndAt) {
      this.wheelEndAt = -1;
      if (!this.pinch) this.camera.zooming = false;
    }
    if (dt > 0) this.camera.update(Math.min(0.1, dt));
  }

  private midDist(): { d: number; mx: number; my: number } {
    let a: NavPtr | null = null;
    let b: NavPtr | null = null;
    for (const p of this.ptrs.values()) {
      if (!a) a = p;
      else if (!b) b = p;
    }
    if (!a || !b) return { d: 0, mx: a?.x ?? 0, my: a?.y ?? 0 };
    return { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
  }
}

/**
 * Publishes the CAM record to the Render and Sim triple buffers whenever the camera changed (or when forced).
 * Allocation-free per frame. `version` counts publications (main-thread caches key on it).
 */
export class CameraPublisher {
  version = 0;
  private last = new Float64Array(8).fill(NaN);

  constructor(private targets: readonly FrameTarget[]) {}

  publish(c: Camera, force = false): boolean {
    const l = this.last;
    if (!force && l[0] === c.x && l[1] === c.y && l[2] === c.zoom && l[3] === c.rotation && l[4] === c.tiles && l[5] === c.screenW && l[6] === c.screenH && l[7] === c.fall) return false;
    l[0] = c.x;
    l[1] = c.y;
    l[2] = c.zoom;
    l[3] = c.rotation;
    l[4] = c.tiles;
    l[5] = c.screenW;
    l[6] = c.screenH;
    l[7] = c.fall;
    for (const tgt of this.targets) {
      c.write(tgt.writeFrame());
      tgt.publish();
    }
    this.version++;
    return true;
  }
}
