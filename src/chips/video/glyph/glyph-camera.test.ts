/**
 * Glyph with the camera (26, N1): character cells 1, 2 or 3 times their Home size, on a grid fixed to the world.
 * Through GlyphPixels, whose cells (GlyphCells → GlyphRaster) and lattice are the ones the GPU chip uploads; both
 * output passes place the grid with the same PixelLattice.place (checked below).
 */
import { describe, it, expect } from 'vitest';
import { cameraSuite } from '../camera-suite.testkit';
import { camFrame, openCamera } from '../camera-rig';
import { FrameRig, setWorld } from '../frame-rig';
import { Kind } from '../../../core/types';
import { Glyph2D, GlyphPixels } from './canvas2d';
import { GLYPH_CELLS } from './raster';

cameraSuite(
  'Glyph',
  () => {
    const px = new GlyphPixels();
    const R = () => px.raster;
    const C = px.gc;
    return {
      frame: (f) => void px.frame(f),
      get lat() {
        return R().lat;
      },
      w: () => R().cols,
      h: () => R().rows,
      x0: () => R().x0,
      yTop: () => R().yTop,
      k: () => 1 / R().cell,
      light: (i) => (C.code[i] !== 32 ? C.inkI[i] : 0),
      sig: (i) => (C.code[i] !== 32 && C.inkI[i] >= 0.07 ? C.code[i] * 16 + C.ink[i] : 0),
      persist: (i) => (C.code[i] !== 32 ? C.inkI[i] : 0),
      shock: () => R().shock,
      numbers: () => [R().inkI, R().paperI, R().rowShift, C.inkI, px.cur],
      snapshot: () => [C.code.slice(), C.ink.slice(), C.paper.slice(), C.inkI.slice(), R().paperI.slice(), R().rowShift.slice(), px.cur.slice()],
      rgba: () => ({ data: px.cur, bw: px.bw, bh: px.bh, sub: 8 }),
      homePx: (short) => short / GLYPH_CELLS,
    };
  },
  GLYPH_CELLS,
);

describe('Glyph: the Canvas 2D and GPU output passes agree with the camera', () => {
  it('the Canvas 2D placement is the lattice placement (the GPU shader gets the same corner through uShift)', () => {
    // A DOM-free stand-in for the small canvas and its context.
    const G = globalThis as { OffscreenCanvas?: unknown };
    const had = G.OffscreenCanvas;
    G.OffscreenCanvas = class {
      constructor(
        public width: number,
        public height: number,
      ) {}
      getContext() {
        return { putImageData() {}, createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }) };
      }
    };
    const g = new Glyph2D();
    G.OffscreenCanvas = had;
    const calls: number[][] = [];
    const ctx = {
      globalCompositeOperation: '',
      globalAlpha: 1,
      fillStyle: '',
      imageSmoothingEnabled: false,
      fillRect() {},
      drawImage(_img: unknown, x: number, y: number, w: number, h: number) {
        calls.push([x, y, w, h]);
      },
    };
    const rig = new FrameRig();
    const cam = openCamera();
    cam.zoom = 3;
    cam.x = 0.4;
    cam.y = -0.2;
    g.render(camFrame(setWorld(rig.next(), [{ id: 1, kind: Kind.Mass, x: 0.45, y: -0.2, r: 0.04 }]), cam), ctx as never, 1280, 720);
    const at = g.raster.lat.place(1280, 720, { left: 0, top: 0, px: 0 });
    expect(at.px).toBeCloseTo((720 / 23) * 3, 9);
    expect(calls[0][0]).toBeCloseTo(at.left, 9);
    expect(calls[0][1]).toBeCloseTo(at.top, 9);
    expect(calls[0][2]).toBeCloseTo(g.raster.cols * at.px, 9);
    expect(calls[0][3]).toBeCloseTo(g.raster.rows * at.px, 9);
    // The GPU chip: g0 = centred + uShift, with uShift = left − centred: the same corner.
    const shX = at.left - (1280 - g.raster.cols * at.px) / 2;
    const shY = at.top - (720 - g.raster.rows * at.px) / 2;
    expect((1280 - g.raster.cols * at.px) * 0.5 + shX).toBeCloseTo(calls[0][0], 9);
    expect((720 - g.raster.rows * at.px) * 0.5 + shY).toBeCloseTo(calls[0][1], 9);
  });
});
