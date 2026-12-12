/**
 * Test helper (not shipped: only tests import it): does to a FrameRig frame what the render host does with the
 * camera (26, N1): the snapshot, the fired events and the touches moved into the view, and the ScreenInfo camera
 * fields filled in. In place.
 */
import { EVT_SLOT, TS } from '../../../core/protocol';
import { Camera, wrap as wrapField } from '../../../core/camera';
import { SafeLightCpu } from '../../../safety/safelight-cpu';
import { FlashAnalyser } from '../../../safety/flash-analyser';
import type { FrameRig } from '../frame-rig';
import { viewEvents, viewSnapshot } from '../../../core/view';
import type { VideoFrame } from '../types';

/** A camera over a FrameRig's world (16:9 at `short` px), the field open (3 × 3) unless `tiles` says otherwise. */
export function rigCamera(short = 720, tiles = 3, aspect = 16 / 9): Camera {
  return new Camera(Math.round(short * aspect), short, tiles);
}

/** Move a world frame into the camera's view, as the host does. Returns the frame. */
export function viewFrame(f: VideoFrame, cam: Camera): VideoFrame {
  viewSnapshot(f.snap, f.snap, cam, 1);
  viewEvents(f.fired.data as Float64Array, f.fired.count, EVT_SLOT, cam, 1);
  const td = f.touches.data;
  for (let k = 0; k < f.touches.count; k++) {
    const o = TS.base + k * TS.stride;
    const p = cam.worldToView(td[o + TS.x], td[o + TS.y], { x: 0, y: 0 });
    td[o + TS.x] = p.x;
    td[o + TS.y] = p.y;
  }
  const s = f.screen;
  const short = Math.min(s.pxW, s.pxH) / Math.min(cam.screenW, cam.screenH);
  f.screen = { ...s, worldW: cam.visW, worldH: cam.visH, pxPerSu: short * cam.zoom, cssPerSu: s.cssPerSu * cam.zoom, zoom: cam.zoom, camX: cam.x, camY: cam.y, fieldW: cam.fieldW, fieldH: cam.fieldH };
  return f;
}

/**
 * A fast camera for safety tests: pans at `screensPerS` home-screen widths a second (diagonally, round the field's
 * seam), and swings the zoom between 1/3 and 3 and back every `zoomPeriod` seconds. The worst the camera itself
 * allows (a fling is capped at three screens a second, camera.ts).
 */
export function fastCamera(cam: Camera, t: number, screensPerS = 3, zoomPeriod = 2): void {
  cam.x = wrapField(t * screensPerS * cam.screenW, cam.fieldW);
  cam.y = wrapField(t * screensPerS * 0.4 * cam.screenH, cam.fieldH);
  cam.zoom = Math.exp(Math.log(3) * Math.sin((t * Math.PI * 2) / zoomPeriod));
}

/** Picture in, through the real Safe Light at uneven frame rates; the protected output judged from frame 0. */
export interface PanSafety {
  frames: number;
  rawOver: number;
  outOver: number;
  outMax: number;
}
export function panSafety(rig: FrameRig, paint: (f: VideoFrame) => { data: Uint8Array | Uint8ClampedArray; width: number; height: number }, cam: Camera, frames: number, seed: number, extra: Partial<VideoFrame> = {}): PanSafety {
  let s = seed >>> 0;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const sl = new SafeLightCpu();
  const aIn = new FlashAnalyser();
  const aOut = new FlashAnalyser();
  let prev = new Uint8Array(0);
  let out = new Uint8Array(0);
  const r: PanSafety = { frames, rawOver: 0, outOver: 0, outMax: 0 };
  let t = 0;
  for (let k = 0; k < frames; k++) {
    const dt = 1 / 60 + rnd() * (1 / 8 - 1 / 60);
    t += dt;
    fastCamera(cam, t);
    const pic = paint(viewFrame(rig.next(extra, dt), cam));
    const n = pic.width * pic.height * 4;
    if (out.length !== n) {
      out = new Uint8Array(n);
      prev = new Uint8Array(n);
    }
    if (aIn.pushFrame(pic, dt) > aIn.areaLimit) r.rawOver++;
    sl.protect(prev, pic.data, out, pic.width, pic.height, dt);
    const fo = aOut.pushFrame({ width: pic.width, height: pic.height, data: out }, dt);
    if (fo > aOut.areaLimit) r.outOver++;
    r.outMax = Math.max(r.outMax, fo);
    prev.set(out);
  }
  return r;
}
