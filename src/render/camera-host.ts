/**
 * The camera in the render host (26 "Picture", N1). Owned by the render host, not by any chip.
 *
 * Every frame the host reads the CAM record (Main → Render), and while the field is OPEN it moves the world into the
 * camera's view before any chip sees it: the interpolated snapshot (interpolated in world su first, so both bracketing
 * snapshots are moved by the same camera), the fired events, and the fingers (which arrive in screen su). The screen
 * info then says how much world is visible (worldW/H = visible world, pxPerSu × zoom). A chip that ignores the camera
 * still draws the view correctly.
 *
 * While the field is CLOSED (one tile, camera at Home: today's world) nothing is touched at all: the same arrays go to
 * the chip and the screen info has the same numbers as before, so frames are pixel-identical to Session 7.
 *
 * Allocation-free per frame.
 */
import { readCamera, HOME_CAMERA, type CameraState } from '../core/camera';
import { viewSnapshot, viewEvents } from '../core/view';
import { TS, TOUCH_STATE_SIZE, TOUCH_STATE_MAX, SNAP_SIZE, EVT_SLOT } from '../core/protocol';
import type { ScreenInfo } from '../chips/video/types';

export class HostCamera {
  /** This frame's camera (decoded CAM record; Home before Main writes one). */
  readonly cam: CameraState = { ...HOME_CAMERA };
  /** The view snapshot (only used while the field is open). */
  readonly view = new Float64Array(SNAP_SIZE);
  /** The ghost's view snapshot (Déjà vu). */
  readonly ghostView = new Float64Array(SNAP_SIZE);
  private readonly touchBuf = new Float64Array(TOUCH_STATE_SIZE);

  /** True while the field is open (more than one tile): only then does the host move anything. */
  get open(): boolean {
    return this.cam.tiles > 1;
  }

  /** Decode the CAM record (non-finite or never written → Home, field closed). */
  read(src: ArrayLike<number>): CameraState {
    return readCamera(src, 0, this.cam);
  }

  /** Set the camera directly (tests, FrameRig, labs). */
  set(c: CameraState): void {
    Object.assign(this.cam, c);
  }

  /** The wrap sizes for interpolation the short way round (0: the field is closed, keep today's rule). */
  get wrapW(): number {
    return this.open ? this.cam.fieldW : 0;
  }
  get wrapH(): number {
    return this.open ? this.cam.fieldH : 0;
  }

  /** The world snapshot as the chips should see it: `world` itself when closed, else moved into `out`. */
  snapshot(world: Float64Array, out: Float64Array = this.view): Float64Array {
    if (!this.open) return world;
    viewSnapshot(world, out, this.cam, 1);
    return out;
  }

  /** Move `count` fired event records into the view, in place (nothing when closed). */
  events(data: Float64Array, count: number): void {
    if (!this.open || count <= 0) return;
    viewEvents(data, count, EVT_SLOT, this.cam, 1);
  }

  /** Fingers arrive in screen su; the frame speaks view su (screen su ÷ zoom). Returns `ts` itself when closed. */
  touches(ts: Float64Array<ArrayBufferLike>): Float64Array<ArrayBufferLike> {
    if (!this.open) return ts;
    const b = this.touchBuf;
    b.set(ts.subarray(0, Math.min(ts.length, TOUCH_STATE_SIZE)));
    const z = this.cam.zoom;
    if (z === 1) return b;
    const n = Math.max(0, Math.min(TOUCH_STATE_MAX, b[TS.count] | 0));
    for (let k = 0; k < n; k++) {
      const o = TS.base + k * TS.stride;
      b[o + TS.x] /= z;
      b[o + TS.y] /= z;
      b[o + TS.radius] /= z;
    }
    return b;
  }

  /**
   * Fill the camera fields of the screen info. Open: worldW/H become the visible world and the px/css per su scale by
   * the zoom (so CSS-px-sized things such as finger glows keep their size on screen). Closed: the numbers stay
   * exactly as they were; the camera fields say Home.
   */
  screen(s: ScreenInfo): ScreenInfo {
    const c = this.cam;
    if (!this.open) {
      s.zoom = 1;
      s.camX = 0;
      s.camY = 0;
      s.fieldW = s.worldW;
      s.fieldH = s.worldH;
      return s;
    }
    const z = c.zoom;
    s.fieldW = c.fieldW;
    s.fieldH = c.fieldH;
    s.worldW = s.worldW / z;
    s.worldH = s.worldH / z;
    s.pxPerSu *= z;
    s.cssPerSu *= z;
    s.zoom = z;
    s.camX = c.x;
    s.camY = c.y;
    return s;
  }
}
