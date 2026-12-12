/**
 * The camera, as Cathode, Copper and Horizon see it (26 "Picture", phase N1). Pure TypeScript, allocation-free in
 * steady state. (Lives here because Horizon was first to need it; nothing in it is Horizon's own.)
 *
 * The render host hands every chip the VIEW: positions relative to the camera centre, `screen.worldW/H` the visible
 * world, `screen.zoom/camX/camY/fieldW/fieldH` the rest (types.ts ScreenInfo). Three tools on top of that:
 *
 *  - CameraTrack: the camera from frame to frame. Its step since the last frame (wrapped the short way round the
 *    field), the zoom ratio, and the ANCHOR: the camera centre summed from those steps, never wrapped. View + anchor
 *    is a world position that doesn't move while the camera does (and doesn't jump at the field's seam).
 *  - AnchoredFrame (Cathode, Copper): the frame moved by the anchor, so everything a chip or a shared reader keeps
 *    from one frame to the next (sparks, shock rings, the panic sweep, event lights) stays put in the world while the
 *    camera moves. The chip subtracts the anchor where it draws.
 *  - ScreenFrame (Horizon): the frame scaled by the zoom into SCREEN su (short side 1), the units Horizon's pinhole
 *    camera speaks (its play plane is the image plane).
 *
 * At Home (zoom 1, the camera never moved, or the fields absent) every tool returns the frame it was given: the
 * picture is the same, bit for bit (the N1 gate).
 *
 * The touch-state radius (TS.radius, a Mass's charge) is SCREEN su: the recogniser speaks screen su and the host
 * only moves touch positions into the view. ScreenFrame leaves it alone; the anchored chips divide it by the zoom.
 */
import { EVT_SLOT, SNAP_SIZE, TS } from '../../../core/protocol';
import { wrap, ZOOM_MIN, ZOOM_MAX, type CameraState } from '../../../core/camera';
import { viewEvents, viewSnapshot } from '../../../core/view';
import type { FiredEvents, ScreenInfo, TouchView, VideoFrame } from '../types';

/** The frame's zoom: finite and in range, else 1 (absent = Home). */
export function zoomOf(s: ScreenInfo): number {
  const z = s.zoom;
  if (typeof z !== 'number' || !Number.isFinite(z) || z <= 0) return 1;
  return Math.min(ZOOM_MAX * 1.01, Math.max(ZOOM_MIN * 0.99, z));
}

const finite = (v: number | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
/** A step the short way round a field of `size` (exact when it's already short: core wrap(0) isn't exactly 0). */
const shortWay = (d: number, size: number): number => (size > 0 && Math.abs(d) > size / 2 ? wrap(d, size) : d);

export class CameraTrack {
  /** Zoom this frame and last frame. */
  zoom = 1;
  prevZoom = 1;
  /** The anchor: the camera centre where first seen, plus its wrapped steps since (world su). 0 at Home. */
  ax = 0;
  ay = 0;
  /** The step since the last frame, world su, the short way round the field. */
  dx = 0;
  dy = 0;
  /** True when the view changed since the last frame (pan or zoom). */
  moved = false;
  /** True when the change is a jump (over half a screen in one frame, a zoom of 1.5× or more, a new field). */
  cut = false;
  private camX = 0;
  private camY = 0;
  private fieldW = 0;
  private fieldH = 0;
  private seen = false;

  update(s: ScreenInfo): this {
    const z = zoomOf(s);
    const x = finite(s.camX);
    const y = finite(s.camY);
    const fw = finite(s.fieldW);
    const fh = finite(s.fieldH);
    this.prevZoom = this.seen ? this.zoom : z;
    this.zoom = z;
    if (!this.seen) {
      // The first frame anchors at the camera itself, so anchored su are world su (until the field's seam is crossed,
      // after which they run on past it instead of jumping back).
      this.seen = true;
      this.dx = this.dy = 0;
      this.ax = x;
      this.ay = y;
    } else {
      this.dx = shortWay(x - this.camX, fw);
      this.dy = shortWay(y - this.camY, fh);
    }
    const newField = this.seen && (fw !== this.fieldW || fh !== this.fieldH) && this.fieldW > 0;
    this.camX = x;
    this.camY = y;
    this.fieldW = fw;
    this.fieldH = fh;
    this.ax += this.dx;
    this.ay += this.dy;
    this.moved = this.dx !== 0 || this.dy !== 0 || z !== this.prevZoom;
    const r = z / this.prevZoom;
    // Half a screen in one frame (the camera eases; only a jump does this), or a big zoom step.
    const big = Math.abs(this.dx) > 0.5 * finite(s.worldW) || Math.abs(this.dy) > 0.5 * finite(s.worldH);
    this.cut = this.moved && (newField || big || r > 1.5 || r < 1 / 1.5);
    return this;
  }

  /** Forget the camera (a new chip, the boot screen): the next frame starts afresh at anchor 0. */
  reset(): void {
    this.seen = false;
    this.zoom = this.prevZoom = 1;
    this.ax = this.ay = this.dx = this.dy = 0;
    this.moved = this.cut = false;
    this.camX = this.camY = this.fieldW = this.fieldH = 0;
  }

  /** Last frame's screen-su point → this frame's: x' = x·k + ox (k is the zoom ratio, o the pan). */
  get k(): number {
    return this.zoom / this.prevZoom;
  }
  get ox(): number {
    return -this.dx * this.zoom;
  }
  get oy(): number {
    return -this.dy * this.zoom;
  }
}

/** A camera that only offsets (closed field: no wrap) and scales, for core/view.ts. */
function shiftCam(): CameraState {
  return { x: 0, y: 0, zoom: 1, rotation: 0, tiles: 1, screenW: 1, screenH: 1, fieldW: 1, fieldH: 1, visW: 1, visH: 1, fall: 2 };
}

/** Copies of the frame's positional parts, moved by (x + ox) × scale. Shared by the two frame tools. */
class FrameCopy {
  readonly snap = new Float64Array(SNAP_SIZE);
  private ev = new Float64Array(EVT_SLOT * 64);
  private touch = new Float64Array(84);
  private readonly cam = shiftCam();
  private readonly fired: FiredEvents = { count: 0, data: this.ev };
  private readonly touches: TouchView = { count: 0, data: this.touch, nowMs: 0 };
  private readonly first = { active: false, x: 0, y: 0, age: 0 };
  private readonly screen: ScreenInfo = { pxW: 1, pxH: 1, worldW: 1, worldH: 1, pxPerSu: 1, cssPerSu: 1 };
  private readonly frame = {} as VideoFrame;

  /** The frame with every position p → (p + o) × scale; the radius of a touch's charge × chargeScale. */
  make(f: VideoFrame, ox: number, oy: number, scale: number, chargeScale: number): VideoFrame {
    const cam = this.cam;
    // core/view subtracts the camera centre; a closed field never wraps.
    cam.x = -ox;
    cam.y = -oy;
    cam.visW = f.screen.worldW;
    cam.visH = f.screen.worldH;
    cam.fieldW = cam.visW;
    cam.fieldH = cam.visH;
    if (f.hasWorld) viewSnapshot(f.snap, this.snap, cam, scale);
    else this.snap.set(f.snap.subarray(0, Math.min(f.snap.length, SNAP_SIZE)));
    // Events.
    const n = Math.max(0, f.fired.count | 0);
    const need = n * EVT_SLOT;
    if (this.ev.length < need) this.ev = new Float64Array(Math.ceil(need * 1.5));
    this.ev.set(f.fired.data.subarray(0, need));
    viewEvents(this.ev, n, EVT_SLOT, cam, scale);
    this.fired.count = n;
    this.fired.data = this.ev;
    // Touches.
    const td = f.touches.data;
    if (this.touch.length < td.length) this.touch = new Float64Array(td.length);
    this.touch.set(td);
    const tc = Math.max(0, Math.min(f.touches.count | 0, Math.floor((td.length - TS.base) / TS.stride)));
    for (let k = 0; k < tc; k++) {
      const o = TS.base + k * TS.stride;
      this.touch[o + TS.x] = (td[o + TS.x] + ox) * scale;
      this.touch[o + TS.y] = (td[o + TS.y] + oy) * scale;
      this.touch[o + TS.radius] = td[o + TS.radius] * chargeScale;
    }
    this.touches.count = f.touches.count;
    this.touches.data = this.touch;
    this.touches.nowMs = f.touches.nowMs;
    const ft = f.firstTouch;
    this.first.active = ft.active;
    this.first.age = ft.age;
    this.first.x = (ft.x + ox) * scale;
    this.first.y = (ft.y + oy) * scale;
    const out = Object.assign(this.frame, f);
    out.snap = this.snap;
    out.fired = this.fired;
    out.touches = this.touches;
    out.firstTouch = this.first;
    out.screen = Object.assign(this.screen, f.screen);
    return out;
  }
}

/**
 * Cathode and Copper: the frame with every position moved by the anchor (view + anchor), in world su. Returns `f`
 * itself while the anchor is 0 (Home, or a camera that hasn't moved since the chip started).
 */
export class AnchoredFrame {
  private readonly copy = new FrameCopy();
  of(f: VideoFrame, t: CameraTrack): VideoFrame {
    if (t.ax === 0 && t.ay === 0) return f;
    return this.copy.make(f, t.ax, t.ay, 1, 1);
  }
}

/**
 * Horizon: the frame in SCREEN su (positions and sizes × zoom; the screen's size, not the visible world's). Returns
 * `f` itself at 1×. Touch charges are already screen su.
 */
export class ScreenFrame {
  private readonly copy = new FrameCopy();
  of(f: VideoFrame, zoom: number): VideoFrame {
    if (zoom === 1) return f;
    const out = this.copy.make(f, 0, 0, zoom, 1);
    const s = out.screen;
    s.worldW = f.screen.worldW * zoom;
    s.worldH = f.screen.worldH * zoom;
    s.pxPerSu = f.screen.pxPerSu / zoom;
    s.cssPerSu = f.screen.cssPerSu / zoom;
    return out;
  }
}
