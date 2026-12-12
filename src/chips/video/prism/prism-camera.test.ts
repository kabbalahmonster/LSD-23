/**
 * Prism with the camera (26, N1): picture pixels 1, 2 or 3 times their Home size on a lattice fixed to the world;
 * the field tiles and the ring layer's dither scroll with the world; the 23-sprites-a-line limit is per picture line.
 */
import { describe, it, expect } from 'vitest';
import { cameraSuite } from '../camera-suite.testkit';
import { camFrame, openCamera } from '../camera-rig';
import { FrameRig, setWorld } from '../frame-rig';
import { Kind } from '../../../core/types';
import { PrismPPU, PRISM_SHORT, SPRITES_PER_LINE, resolveRGBA } from './ppu';

const planeL = (p: PrismPPU) => (p as unknown as { planeL: Float32Array }).planeL;

cameraSuite(
  'Prism',
  () => {
    const p = new PrismPPU();
    let rgba = new Uint8Array(4);
    return {
      frame: (f) => p.build(f),
      lat: p.lat,
      w: () => p.W,
      h: () => p.H,
      x0: () => p.x0,
      yTop: () => p.yTop,
      k: () => p.S,
      light: (i) => (p.out[i] !== 0 ? 1 : 0),
      sig: (i) => p.out[i],
      persist: (i) => planeL(p)[i],
      shock: () => p.shock,
      numbers: () => [planeL(p), p.scrollA, p.scrollB, p.out],
      snapshot: () => [p.out.slice(), p.cramRGBA.slice(), p.scrollA.slice(), p.scrollB.slice(), p.tileIdx.slice(), planeL(p).slice()],
      rgba: () => {
        if (rgba.length !== p.W * p.H * 4) rgba = new Uint8Array(p.W * p.H * 4);
        resolveRGBA(p, rgba);
        return { data: rgba, bw: p.W, bh: p.H, sub: 1 };
      },
      homePx: (short) => short / PRISM_SHORT,
    };
  },
  PRISM_SHORT,
);

describe('Prism: the sprite limit with the camera', () => {
  it('zoomed out, a crowd shares fewer lines: the 23-per-line limit still holds, and more sprites have to take turns', () => {
    const objs = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, kind: Kind.Spark, x: -2.2 + (i % 30) * 0.15, y: i < 30 ? 0.02 : -0.02, r: 0.01 }));
    const run = (zoom: number) => {
      const rig = new FrameRig();
      const cam = openCamera();
      cam.zoom = zoom;
      const p = new PrismPPU();
      for (let k = 0; k < 3; k++) p.build(camFrame(setWorld(rig.next(), objs), cam));
      return { ...p.stats };
    };
    const home = run(1);
    const out = run(1 / 3);
    expect(out.maxDrawn).toBeLessThanOrEqual(SPRITES_PER_LINE);
    expect(out.worstLine).toBeGreaterThan(home.worstLine);
    expect(out.dropped).toBeGreaterThan(0);
  });
});
