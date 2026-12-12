/**
 * Test helper (not shipped: only tests import it): moves a FrameRig frame into a camera's view the way the render
 * host does for N1 (26): snapshot and fired events through view.ts, touches from screen su into view su, and the
 * ScreenInfo camera fields. Plus `present`, a CPU stand-in for a pixel chip's output pass (nearest-neighbour, at the
 * placement PixelLattice gives), so Safe Light can judge the picture at a fixed screen size while the camera moves.
 */
import { EVT_SLOT, SNAP_SIZE, TS } from '../../core/protocol';
import { Camera } from '../../core/camera';
import { viewEvents, viewSnapshot } from '../../core/view';
import type { VideoFrame } from './types';
import type { PixelLattice } from './pixel-camera';

/** A camera on the rig's 16:9 screen (1280 × 720 CSS px = the rig's 720 px short side), field open (3 × 3). */
export function openCamera(cssW = 1280, cssH = 720): Camera {
  const c = new Camera(cssW, cssH);
  c.openField();
  // openField wraps x = 0 into ~4e−16 (wrap(0, 16/3)); the chips treat that as Home, but the snapshot would be moved
  // by it, so Home-identity tests start from an exact 0.
  c.x = 0;
  c.y = 0;
  return c;
}

/** The frame as the host hands it to a chip with this camera (allocates: tests only). */
export function camFrame(f: VideoFrame, cam: Camera): VideoFrame {
  const snap = new Float64Array(Math.max(SNAP_SIZE, f.snap.length));
  viewSnapshot(f.snap, snap, cam, 1);
  const fd = new Float64Array(f.fired.data.length);
  fd.set(f.fired.data);
  viewEvents(fd, f.fired.count, EVT_SLOT, cam, 1);
  const td = new Float64Array(f.touches.data.length);
  td.set(f.touches.data);
  for (let k = 0; k < f.touches.count; k++) {
    const o = TS.base + k * TS.stride;
    const v = cam.suToWorld(td[o + TS.x], td[o + TS.y], { x: 0, y: 0 });
    cam.worldToView(v.x, v.y, v);
    td[o + TS.x] = v.x;
    td[o + TS.y] = v.y;
  }
  const sc = f.screen;
  return {
    ...f,
    snap,
    fired: { count: f.fired.count, data: fd },
    touches: { ...f.touches, data: td },
    screen: {
      ...sc,
      worldW: cam.visW,
      worldH: cam.visH,
      pxPerSu: sc.pxPerSu * cam.zoom,
      cssPerSu: sc.cssPerSu * cam.zoom,
      zoom: cam.zoom,
      camX: cam.x,
      camY: cam.y,
      fieldW: cam.fieldW,
      fieldH: cam.fieldH,
    },
  };
}

/**
 * Scale a chip's RGBA buffer (bw × bh, one buffer pixel = `sub` × `sub` of a logical pixel: Glyph paints 8 × 8 per
 * cell) onto a tw × th screen the way its output pass does: centred at Home, at the lattice's placement elsewhere.
 */
export function present(
  src: Uint8Array | Uint8ClampedArray,
  bw: number,
  bh: number,
  lat: PixelLattice,
  homePx: number,
  sub: number,
  tw: number,
  th: number,
  out: Uint8Array,
): void {
  let px = homePx;
  let left = (tw - (bw / sub) * px) / 2;
  let top = (th - (bh / sub) * px) / 2;
  if (!lat.home) {
    const p = lat.place(tw, th, { left: 0, top: 0, px: 0 });
    px = p.px;
    left = p.left;
    top = p.top;
  }
  const q = px / sub;
  for (let y = 0; y < th; y++) {
    const sy = Math.floor((y + 0.5 - top) / q);
    for (let x = 0; x < tw; x++) {
      const sx = Math.floor((x + 0.5 - left) / q);
      const o = (y * tw + x) * 4;
      if (sx < 0 || sy < 0 || sx >= bw || sy >= bh) {
        out[o] = out[o + 1] = out[o + 2] = 0;
      } else {
        const i = (sy * bw + sx) * 4;
        out[o] = src[i];
        out[o + 1] = src[i + 1];
        out[o + 2] = src[i + 2];
      }
      out[o + 3] = 255;
    }
  }
}
