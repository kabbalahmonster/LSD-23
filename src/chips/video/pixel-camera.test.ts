/**
 * The pixel chips' camera helper (26, N1): whole-number pixel sizes, the world-anchored lattice, buffers that follow
 * the world, and shock rings that stay put while the camera moves.
 */
import { describe, it, expect } from 'vitest';
import { PIXEL_ZOOM_STEPS, wrap } from '../../core/camera';
import { EF, Evt, EVT_SLOT } from '../../core/protocol';
import type { ScreenInfo } from './types';
import { PIXEL_CAMERA, PixelLattice, ShockFollow, followPoints, pixelScale, shiftGrid } from './pixel-camera';
import { ShockRings } from './shock';
import { GLYPH_DESCRIPTOR } from './glyph';
import { PRISM_DESCRIPTOR } from './prism';
import { SILT_DESCRIPTOR } from './silt';

const SW = 16 / 9;
function screen(zoom: number, camX: number, camY: number, tiles = 3): ScreenInfo {
  return { pxW: 1280, pxH: 720, worldW: SW / zoom, worldH: 1 / zoom, pxPerSu: 720 * zoom, cssPerSu: 720 * zoom, zoom, camX, camY, fieldW: SW * tiles, fieldH: tiles };
}

describe('pixel scale', () => {
  it('settles on whole numbers: 1/3, 1/2 and 1 keep Home pixels; 2 and 3 double and triple them', () => {
    expect(PIXEL_ZOOM_STEPS.map(pixelScale)).toEqual([1, 1, 1, 2, 3]);
  });
  it('mid-pinch takes the nearest step (in log space), never below 1', () => {
    expect(pixelScale(0.4)).toBe(1);
    expect(pixelScale(1.3)).toBe(1);
    expect(pixelScale(1.5)).toBe(2);
    expect(pixelScale(2.4)).toBe(2);
    expect(pixelScale(2.5)).toBe(3);
    expect(pixelScale(NaN)).toBe(1);
    expect(pixelScale(0)).toBe(1);
  });
  it('Glyph, Prism and Silt declare the pixel steps and no rotation', () => {
    for (const d of [GLYPH_DESCRIPTOR, PRISM_DESCRIPTOR, SILT_DESCRIPTOR]) {
      expect(d.camera).toBe(PIXEL_CAMERA);
      expect(d.camera?.zoomSteps).toEqual(PIXEL_ZOOM_STEPS);
      expect(d.camera?.rotate).toBe(false);
    }
  });
});

describe('PixelLattice', () => {
  it('is Home with no camera fields, and with the camera at 0, 0, 1× (field open or closed)', () => {
    const L = new PixelLattice(224);
    L.update({ pxW: 1280, pxH: 720, worldW: SW, worldH: 1, pxPerSu: 720, cssPerSu: 720 });
    expect(L.home).toBe(true);
    L.update(screen(1, 0, 0));
    expect(L.home).toBe(true);
    expect(L.k).toBe(224);
    L.update(screen(1, 0, 0, 1));
    expect(L.home).toBe(true);
    // Opening the field wraps the camera's 0 into float noise: still Home.
    L.update(screen(1, wrap(0, SW * 3), wrap(0, 3)));
    expect(L.home).toBe(true);
    L.update(screen(1, 1e-6, 0));
    expect(L.home).toBe(false);
  });

  it('covers the view, one pixel spare each way, at k = density × zoom / scale', () => {
    for (const z of [1 / 3, 0.5, 0.8, 1.2, 2, 3]) {
      for (const cx of [0.013, -1.7, 2.2]) {
        const L = new PixelLattice(144);
        const sc = screen(z, cx, -0.31);
        L.update(sc);
        expect(L.home).toBe(false);
        expect(L.k).toBeCloseTo((144 * z) / pixelScale(z), 9);
        expect(L.x0).toBeLessThanOrEqual(-sc.worldW / 2 + 1e-9);
        expect(L.x0 + L.w / L.k).toBeGreaterThanOrEqual(sc.worldW / 2 - 1e-9);
        expect(L.yTop).toBeGreaterThanOrEqual(sc.worldH / 2 - 1e-9);
        expect(L.yTop - L.h / L.k).toBeLessThanOrEqual(-sc.worldH / 2 + 1e-9);
        // Logical pixel on screen: Home size × scale.
        const p = L.place(1280, 720, { left: 0, top: 0, px: 0 });
        expect(p.px).toBeCloseTo((720 / 144) * pixelScale(z), 9);
        expect(p.left).toBeLessThanOrEqual(1e-6);
        expect(p.top).toBeLessThanOrEqual(1e-6);
      }
    }
  });

  it('is fixed to the world: a pan moves the lattice by whole pixels and reports the shift', () => {
    const L = new PixelLattice(144);
    L.update(screen(2, 0.1, 0.1));
    const k = L.k;
    const ix0 = L.ix;
    const iy0 = L.iy;
    // World x of column 0's left edge.
    const edge0 = L.x0 + 0.1;
    L.update(screen(2, 0.1 + 5 / k, 0.1 - 3 / k));
    expect(L.kept).toBe(true);
    expect(L.shiftX).toBe(5);
    expect(L.shiftY).toBe(3);
    expect(L.ix - ix0).toBe(5);
    expect(L.iy - iy0).toBe(3);
    // The same lattice: column 0 now sits exactly 5 pixels further right in the world.
    expect(L.x0 + 0.1 + 5 / k - edge0).toBeCloseTo(5 / k, 9);
    expect(L.dx).toBeCloseTo(5 / k, 12);
    expect(L.dy).toBeCloseTo(-3 / k, 12);
  });

  it('has no jump at the field seam (the odometer unwraps the camera)', () => {
    const L = new PixelLattice(224);
    const fw = SW * 3;
    let x = fw / 2 - 0.05;
    L.update(screen(1 / 3, x, 0));
    let prevIx = L.ix;
    let prevX0 = L.x0;
    for (let i = 0; i < 20; i++) {
      const step = 0.0071;
      x = wrap(x + step, fw);
      L.update(screen(1 / 3, x, 0));
      expect(L.dx).toBeCloseTo(step, 9);
      // Content moves left by exactly the camera step: x0 + shift/k − x0' = step.
      expect((prevX0 + (L.ix - prevIx) / L.k) - L.x0).toBeCloseTo(step, 9);
      prevIx = L.ix;
      prevX0 = L.x0;
    }
  });

  it('a scale change or a resize is not "kept" (buffers can\'t follow exactly)', () => {
    const L = new PixelLattice(23);
    L.update(screen(2, 0.2, 0));
    L.update(screen(2, 0.21, 0));
    expect(L.kept).toBe(true);
    L.update(screen(1.9, 0.21, 0));
    expect(L.kept).toBe(false);
    L.update(screen(1, 0, 0));
    expect(L.home).toBe(true);
    expect(L.kept).toBe(false);
  });

  it('a Home layout for boot screens ignores the camera', () => {
    const L = new PixelLattice(23);
    L.update(screen(3, 1, 1));
    L.update(screen(3, 1, 1), true);
    expect(L.home).toBe(true);
    expect(L.scale).toBe(1);
  });
});

describe('shiftGrid and followPoints', () => {
  it('matches a naive shift for every direction', () => {
    const w = 7;
    const h = 5;
    for (const sx of [-8, -3, -1, 0, 1, 2, 7])
      for (const sy of [-5, -2, 0, 1, 4]) {
        const a = new Float32Array(w * h).map((_, i) => i + 1);
        const want = new Float32Array(w * h);
        for (let r = 0; r < h; r++)
          for (let c = 0; c < w; c++) {
            const oc = c + sx;
            const or = r + sy;
            want[r * w + c] = oc >= 0 && oc < w && or >= 0 && or < h ? a[or * w + oc] : -1;
          }
        shiftGrid(a, w, h, sx, sy, -1);
        expect(Array.from(a)).toEqual(Array.from(want));
      }
  });
  it('moves stored points against the camera', () => {
    const a = new Float64Array([1, 2, 9, 3, 4, 9]);
    followPoints(a, 2, 3, 0.5, -1);
    expect(Array.from(a)).toEqual([0.5, 3, 9, 2.5, 5, 9]);
  });
});

describe('ShockFollow', () => {
  it('keeps a ring where it started in the world while the camera moves, and starts new rings in place', () => {
    const rings = new ShockRings();
    const follow = new ShockFollow();
    const data = new Float64Array(EVT_SLOT * 2);
    data[EF.type] = Evt.collision;
    data[EF.b] = 1;
    data[EF.x] = 0.2;
    data[EF.y] = -0.1;
    rings.update({ count: 1, data }, 0, false);
    follow.apply(rings, 0, 0);
    expect(rings.list[0].x).toBeCloseTo(0.2, 12);
    // The camera moves right by 0.05 per frame: the ring drifts left in the view by as much.
    for (let i = 1; i <= 4; i++) {
      rings.update({ count: 0, data }, i / 60, false);
      follow.apply(rings, 0.05, 0.01);
      expect(rings.list[0].x).toBeCloseTo(0.2 - 0.05 * i, 12);
      expect(rings.list[0].y).toBeCloseTo(-0.1 - 0.01 * i, 12);
    }
    // A new ring in the same frame as a move starts where its event says.
    data[EF.x] = -0.3;
    rings.update({ count: 1, data }, 5 / 60, false);
    follow.apply(rings, 0.05, 0);
    const fresh = rings.list.slice(0, rings.count).find((r) => r.age === 0)!;
    expect(fresh.x).toBeCloseTo(-0.3, 12);
  });
});
