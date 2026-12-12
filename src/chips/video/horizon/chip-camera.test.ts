import { describe, it, expect } from 'vitest';
import { EF, OF, SH, SNAP_HEADER, TS } from '../../../core/protocol';
import { Kind } from '../../../core/types';
import { FrameRig, setWorld } from '../frame-rig';
import type { ScreenInfo, VideoFrame } from '../types';
import { AnchoredFrame, CameraTrack, ScreenFrame, zoomOf } from './chip-camera';

const scr = (o: Partial<ScreenInfo> = {}): ScreenInfo => ({ pxW: 1280, pxH: 720, worldW: 16 / 9, worldH: 1, pxPerSu: 720, cssPerSu: 720, ...o });

function frame(): VideoFrame {
  const f = setWorld(new FrameRig().next(), [{ id: 1, kind: Kind.Mass, x: 0.2, y: -0.1, r: 0.05 }]);
  f.fired.data[EF.x] = 0.3;
  f.fired.data[EF.y] = 0.4;
  f.fired.count = 1;
  f.touches.count = 1;
  f.touches.data[TS.base + TS.x] = -0.1;
  f.touches.data[TS.base + TS.y] = 0.2;
  f.touches.data[TS.base + TS.radius] = 0.07;
  return f;
}

describe('chip-camera: the camera as Cathode, Copper and Horizon see it', () => {
  it('zoomOf: absent or broken is 1, else the zoom (kept in range)', () => {
    expect(zoomOf(scr())).toBe(1);
    expect(zoomOf(scr({ zoom: NaN }))).toBe(1);
    expect(zoomOf(scr({ zoom: -2 }))).toBe(1);
    expect(zoomOf(scr({ zoom: 2 }))).toBe(2);
    expect(zoomOf(scr({ zoom: 100 }))).toBeLessThan(3.1);
  });

  it("CameraTrack: steps the short way round the seam, an anchor that never jumps, cuts on a jump or a big zoom", () => {
    const t = new CameraTrack();
    const fw = 16 / 3;
    t.update(scr({ camX: 0.3, camY: 0, fieldW: fw, fieldH: 3 }));
    expect(t.ax).toBe(0.3);
    expect(t.moved).toBe(false);
    t.update(scr({ camX: 0.3, camY: 0, fieldW: fw, fieldH: 3 }));
    expect(t.moved).toBe(false);
    // Across the seam: from just left of +fw/2 to just right of −fw/2 is a small step right.
    t.update(scr({ camX: fw / 2 - 0.01, fieldW: fw, fieldH: 3 }));
    expect(t.cut).toBe(true); // 2.37 su in one frame: a jump
    t.update(scr({ camX: -fw / 2 + 0.01, fieldW: fw, fieldH: 3 }));
    expect(t.dx).toBeCloseTo(0.02, 12);
    expect(t.ax).toBeCloseTo(fw / 2 + 0.01, 12);
    expect(t.cut).toBe(false);
    t.update(scr({ camX: -fw / 2 + 0.01, fieldW: fw, fieldH: 3, zoom: 2 }));
    expect(t.cut).toBe(true);
    expect(t.k).toBe(2);
    t.reset();
    t.update(scr());
    expect([t.ax, t.ay, t.zoom, t.moved]).toEqual([0, 0, 1, false]);
  });

  it('AnchoredFrame: the same frame at anchor 0; otherwise every position + anchor, the touch charge untouched', () => {
    const a = new AnchoredFrame();
    const t = new CameraTrack();
    const f = frame();
    expect(a.of(f, t.update(f.screen))).toBe(f);
    const t2 = new CameraTrack();
    t2.update(scr({ camX: 1, camY: -0.5, fieldW: 16 / 3, fieldH: 3 }));
    const g = a.of(f, t2);
    expect(g).not.toBe(f);
    expect(g.snap[SNAP_HEADER + OF.x]).toBeCloseTo(1.2, 12);
    expect(g.snap[SNAP_HEADER + OF.y]).toBeCloseTo(-0.6, 12);
    expect(g.snap[SNAP_HEADER + OF.radius]).toBe(0.05);
    expect(g.snap[SH.worldW]).toBe(f.snap[SH.worldW]);
    expect(g.fired.data[EF.x]).toBeCloseTo(1.3, 12);
    expect(g.touches.data[TS.base + TS.x]).toBeCloseTo(0.9, 12);
    expect(g.touches.data[TS.base + TS.radius]).toBe(0.07);
    // The source frame is untouched.
    expect(f.snap[SNAP_HEADER + OF.x]).toBe(0.2);
  });

  it('ScreenFrame: the same frame at 1×; otherwise positions and sizes × zoom, the screen its own size', () => {
    const s = new ScreenFrame();
    const f = frame();
    expect(s.of(f, 1)).toBe(f);
    f.screen = scr({ worldW: 16 / 9 / 2, worldH: 0.5, pxPerSu: 1440, zoom: 2 });
    const g = s.of(f, 2);
    expect(g.snap[SNAP_HEADER + OF.x]).toBeCloseTo(0.4, 12);
    expect(g.snap[SNAP_HEADER + OF.radius]).toBeCloseTo(0.1, 12);
    expect(g.screen.worldW).toBeCloseTo(16 / 9, 12);
    expect(g.screen.worldH).toBeCloseTo(1, 12);
    expect(g.screen.pxPerSu).toBeCloseTo(720, 9);
    expect(g.fired.data[EF.y]).toBeCloseTo(0.8, 12);
    expect(g.touches.data[TS.base + TS.y]).toBeCloseTo(0.4, 12);
    expect(g.touches.data[TS.base + TS.radius]).toBe(0.07);
  });
});
