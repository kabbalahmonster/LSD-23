import { describe, it, expect } from 'vitest';
import { ViewAnchor, fieldOpen, homeInView, seamImages, seamCell } from './view-anchor';
import { ShockRings } from './shock';
import { EF, EVT_SLOT, Evt } from '../../core/protocol';
import type { ScreenInfo } from './types';

const W = 16 / 9;
const closed = (): ScreenInfo => ({ pxW: 1600, pxH: 900, worldW: W, worldH: 1, pxPerSu: 900, cssPerSu: 900, zoom: 1, camX: 0, camY: 0, fieldW: W, fieldH: 1 });
const open = (x: number, y: number, zoom: number): ScreenInfo => ({
  pxW: 1600,
  pxH: 900,
  worldW: W / zoom,
  worldH: 1 / zoom,
  pxPerSu: 900 * zoom,
  cssPerSu: 900 * zoom,
  zoom,
  camX: x,
  camY: y,
  fieldW: W * 3,
  fieldH: 3,
});

describe('camera helpers for chips (26 N1)', () => {
  it('closed (or no camera fields at all): exact identities, one ring copy, no clip', () => {
    for (const s of [closed(), { pxW: 10, pxH: 10, worldW: 1, worldH: 1, pxPerSu: 10, cssPerSu: 10 } as ScreenInfo]) {
      expect(fieldOpen(s)).toBe(false);
      const a = new ViewAnchor().update(s);
      expect(a.toWorldX(0.1234567)).toBe(0.1234567);
      expect(a.toViewY(-0.3)).toBe(-0.3);
      const out = new Float64Array(18);
      expect(seamImages(0.8, 0, 5, s, out)).toBe(1);
      expect(seamCell(s, [9, 9])).toEqual([0, 0]);
    }
  });

  it('open: anchors follow the camera the short way round, and report its motion', () => {
    const a = new ViewAnchor();
    a.update(open(0.2, 0, 1));
    const wx = a.toWorldX(0.5);
    a.update(open(W * 1.4, 0, 1));
    expect(a.toViewX(wx)).toBeCloseTo(0.7 - W * 1.4, 9);
    // Across the seam: the camera went right off the field's edge and came back on the left.
    a.update(open(-W * 1.4, 0, 0.5));
    expect(a.dx).toBeCloseTo(W * 0.2, 9);
    expect(a.zoomRatio).toBeCloseTo(0.5, 9);
    expect(a.toViewX(wx)).toBeCloseTo(0.7 - (-W * 1.4) - W * 3, 9);
  });

  it('a ring near the seam has a copy across it; far from the seam it does not', () => {
    const s = open(W * 1.3, 0, 1); // looking at the right edge of the field
    const out = new Float64Array(18);
    // A Pulsar 1.2 W to the LEFT of the camera (the short way): its copy across the seam is 1.8 W to the right.
    const n = seamImages(-1.2 * W, 0, 2.5, s, out);
    expect(n).toBe(2);
    expect(out[2]).toBeCloseTo(W * 3, 9);
    expect(out[3]).toBe(0);
    // Small reach: only itself.
    expect(seamImages(-1.2 * W, 0, 0.1, s, out)).toBe(1);
    // Zoomed right out, the view is the whole field: copies whose cells meet it (left, below, and both).
    expect(seamImages(0.5, 0.4, 6, open(0, 0, 1 / 3), out)).toBe(4);
    expect(seamCell(s, [0, 0])).toEqual([W * 1.5, 1.5]);
  });

  it('homeInView: the world centre (the Bang and the Crunch) in the view, the short way round; exactly 0 at Home', () => {
    const v = { x: 9, y: 9 };
    expect(homeInView(closed(), v)).toEqual({ x: 0, y: 0 });
    expect(homeInView({ pxW: 10, pxH: 10, worldW: 1, worldH: 1, pxPerSu: 10, cssPerSu: 10 }, v)).toEqual({ x: 0, y: 0 });
    // Opening the field leaves the camera ~4e-16 off Home: still exactly 0.
    expect(homeInView(open(4.4e-16, -2e-16, 1), v)).toEqual({ x: 0, y: 0 });
    homeInView(open(0.6, -0.25, 0.5), v);
    expect(v.x).toBeCloseTo(-0.6, 12);
    expect(v.y).toBeCloseTo(0.25, 12);
    // Near the field's edge Home is far off screen (a camera given past the seam is taken the short way round).
    homeInView(open(W * 1.4, 1.4, 1), v);
    expect(v.x).toBeCloseTo(-W * 1.4, 12);
    expect(v.y).toBeCloseTo(-1.4, 12);
    homeInView(open(W * 1.6, 1.6, 1), v);
    expect(v.x).toBeCloseTo(W * 1.4, 12);
    expect(v.y).toBeCloseTo(1.4, 12);
  });

  it('shock rings stay where they happened in the world while the camera pans', () => {
    const r = new ShockRings();
    const ev = new Float64Array(EVT_SLOT);
    ev[EF.type] = Evt.collision;
    ev[EF.b] = 1;
    ev[EF.x] = 0.3;
    ev[EF.y] = 0.1;
    r.update({ count: 1, data: ev }, 1, false, open(0, 0, 1));
    expect(r.list[0].x).toBeCloseTo(0.3, 9);
    r.update({ count: 0, data: ev }, 1.05, false, open(0.2, -0.1, 1));
    expect(r.count).toBe(1);
    expect(r.list[0].x).toBeCloseTo(0.1, 9);
    expect(r.list[0].y).toBeCloseTo(0.2, 9);
    // Without the screen info (older callers): positions as given.
    const q = new ShockRings();
    q.update({ count: 1, data: ev }, 1, false);
    q.update({ count: 0, data: ev }, 1.05, false);
    expect(q.list[0].x).toBe(0.3);
  });
});
