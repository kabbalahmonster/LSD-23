/**
 * Cathode and the camera (26 "Picture", N1): identical at Home, objects where the camera says at any zoom, the
 * afterglow travels with the world, the 23 screen-lengths still hold zoomed out, Safe Light holds on a fast pan.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { EF, Evt, EVT_SLOT, OE, OF, SH, SNAP_HEADER } from '../../../core/protocol';
import { Kind, Flag } from '../../../core/types';
import { FrameRig, SR, setWorld } from '../frame-rig';
import { CathodeBeam, BEAM_SCREENS, CH } from './beam';
import { CathodeRef } from './ref';
import { CATHODE_DESCRIPTOR } from './index';
import { rigCamera, viewFrame, panSafety } from '../horizon/camera-rig.testkit';

function seedRandom(seed: number): void {
  let s = seed >>> 0;
  vi.spyOn(Math, 'random').mockImplementation(() => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}
afterEach(() => {
  vi.restoreAllMocks();
});

/** Bounding box of the struck segments (screen su), optionally only those on one phosphor channel. */
function bbox(b: CathodeBeam, ch = -1): { x0: number; x1: number; y0: number; y1: number; n: number } {
  const r = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, n: 0 };
  for (let k = 0; k < b.ne; k++) {
    const o = k * 8;
    if (ch >= 0 && b.emit[o + 5] !== ch) continue;
    if (!(b.emit[o + 4] > 0)) continue;
    r.n++;
    for (const [x, y] of [
      [b.emit[o], b.emit[o + 1]],
      [b.emit[o + 2], b.emit[o + 3]],
    ]) {
      r.x0 = Math.min(r.x0, x);
      r.x1 = Math.max(r.x1, x);
      r.y0 = Math.min(r.y0, y);
      r.y1 = Math.max(r.y1, y);
    }
  }
  return r;
}

const allFinite = (b: CathodeBeam) => {
  for (let i = 0; i < b.ne * 8; i++) if (!Number.isFinite(b.emit[i])) return false;
  return true;
};

describe('Cathode with the camera (26, N1)', () => {
  it('declares its camera: continuous zoom, no rotation yet', () => {
    expect(CATHODE_DESCRIPTOR.camera?.zoomSteps).toBeUndefined();
    expect(CATHODE_DESCRIPTOR.camera?.rotate).toBe(false);
  });

  it('at Home it is bit-identical to today: camera fields absent, or present at Home', () => {
    const run = (withCam: boolean) => {
      seedRandom(23);
      const rig = new FrameRig({ crowd: 12 }, 6.2);
      const b = new CathodeBeam();
      const ref = new CathodeRef(160, 90);
      const cam = rigCamera(720, 1);
      const emits: Float32Array[] = [];
      for (let k = 0; k < 60; k++) {
        const f = rig.next();
        b.build(withCam ? viewFrame(f, cam) : f);
        ref.frame(b, f);
        emits.push(b.emit.slice(0, b.ne * 8));
      }
      vi.restoreAllMocks();
      return { emits, rgba: ref.rgba.slice(), E: ref.E.slice() };
    };
    const same = (x: ArrayLike<number>, y: ArrayLike<number>) => {
      if (x.length !== y.length) return false;
      for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
      return true;
    };
    const a = run(false);
    const c = run(true);
    expect(a.emits.length).toBe(60);
    for (let k = 0; k < 60; k++) expect(same(c.emits[k], a.emits[k]), `frame ${k}`).toBe(true);
    expect(same(c.E, a.E)).toBe(true);
    expect(same(c.rgba, a.rgba)).toBe(true);
  }, 60000);

  for (const [zoom, cx, cy] of [
    [2, 0.1, -0.05],
    [1 / 3, -0.4, 0.2],
  ] as const) {
    it(`at ${zoom === 2 ? '2×' : '1/3×'} a Mass lands where the camera says, its stroke scaled, no NaNs`, () => {
      const rig = new FrameRig();
      const b = new CathodeBeam();
      const cam = rigCamera();
      cam.x = cx;
      cam.y = cy;
      cam.zoom = zoom;
      const wx = 0.3;
      const wy = 0.1;
      const r = 0.06;
      for (let k = 0; k < 4; k++) b.build(viewFrame(setWorld(rig.next(), [{ id: 1, kind: Kind.Mass, x: wx, y: wy, r }]), cam));
      const want = cam.worldToSu(wx, wy, { x: 0, y: 0 });
      const box = bbox(b);
      expect(box.n).toBeGreaterThan(8);
      expect(allFinite(b)).toBe(true);
      expect((box.x0 + box.x1) / 2).toBeCloseTo(want.x, 2);
      expect((box.y0 + box.y1) / 2).toBeCloseTo(want.y, 2);
      // The ring's size on screen is its world size × zoom (the beam's width isn't: that's the tube's, in px).
      expect((box.x1 - box.x0) / 2).toBeCloseTo(r * zoom, 2);
    });
  }

  it('panning moves the world under the beam, and the finger keeps its size on the screen', () => {
    const rig = new FrameRig();
    const b = new CathodeBeam();
    const cam = rigCamera();
    cam.zoom = 1 / 3;
    const f = viewFrame(setWorld(rig.next(), []), cam);
    f.touches.count = 1;
    f.touches.data.fill(0);
    f.touches.data[4] = 3;
    f.touches.data[5] = 0.1; // already view su (the host moved it)
    f.touches.data[6] = 0;
    b.build(f);
    const box = bbox(b, CH.b);
    // The cross: 0.03 su on screen at any zoom (its arms span about ±0.03).
    expect(box.x1 - box.x0).toBeGreaterThan(0.03);
    expect(box.x1 - box.x0).toBeLessThan(0.1);
    expect((box.x0 + box.x1) / 2).toBeCloseTo(0.1 / 3, 2);
    // A Mass at a fixed world point slides left on screen as the camera pans right.
    const xs: number[] = [];
    cam.zoom = 1;
    for (let k = 0; k < 5; k++) {
      cam.x = k * 0.05;
      b.build(viewFrame(setWorld(rig.next(), [{ id: 1, kind: Kind.Mass, x: 0.2, y: 0, r: 0.05 }]), cam));
      const bx = bbox(b);
      xs.push((bx.x0 + bx.x1) / 2);
    }
    for (let k = 1; k < 5; k++) expect(xs[k] - xs[k - 1]).toBeCloseTo(-0.05, 2);
  });

  it('a shock ring stays where it happened in the world while the camera pans and zooms', () => {
    const rig = new FrameRig();
    const b = new CathodeBeam();
    b.particleScale = 0; // only the ring
    const cam = rigCamera();
    const at = { x: 0.25, y: -0.1 };
    for (let k = 0; k < 18; k++) {
      cam.x = -0.2 + k * 0.03;
      cam.y = k * 0.01;
      cam.zoom = 1 + k * 0.05;
      const f = setWorld(rig.next(), []);
      if (k === 0) {
        const d = f.fired.data;
        d.fill(0, 0, EVT_SLOT);
        d[EF.type] = Evt.collision;
        d[EF.x] = at.x;
        d[EF.y] = at.y;
        d[EF.strength] = 1;
        d[EF.b] = 1;
        f.fired.count = 1;
      }
      b.build(viewFrame(f, cam));
      if (k < 3) continue;
      const box = bbox(b, CH.b);
      if (box.n < 12) continue;
      const want = cam.worldToSu(at.x, at.y, { x: 0, y: 0 });
      expect((box.x0 + box.x1) / 2, `frame ${k}`).toBeCloseTo(want.x, 2);
      expect((box.y0 + box.y1) / 2, `frame ${k}`).toBeCloseTo(want.y, 2);
    }
  });

  it("the afterglow travels with the world while panning: no smear across the screen (moving the world instead does smear)", () => {
    const W = 213;
    const H = 120;
    /** Energy outside a disc round the Mass's screen position, as a fraction of all of it. */
    const outside = (ref: CathodeRef, sx: number, sy: number, rPx: number) => {
      const S = Math.min(W, H);
      const cx = W / 2 + sx * S;
      const cy = H / 2 - sy * S;
      let all = 0;
      let out = 0;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const e = ref.E[(y * W + x) * 3] + ref.E[(y * W + x) * 3 + 1];
          all += e;
          if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > rPx) out += e;
        }
      return out / Math.max(1e-9, all);
    };
    const run = (cameraMoves: boolean) => {
      const rig = new FrameRig();
      const b = new CathodeBeam();
      b.particleScale = 0;
      const ref = new CathodeRef(W, H);
      const cam = rigCamera();
      let last = { x: 0, y: 0 };
      for (let k = 0; k < 40; k++) {
        cam.x = k < 10 ? 0 : (k - 10) * 0.02;
        const f = setWorld(rig.next(), [{ id: 1, kind: Kind.Mass, x: 0.1, y: 0, r: 0.03 }]);
        if (cameraMoves) viewFrame(f, cam);
        else f.snap[SNAP_HEADER + OF.x] -= cam.x; // the same picture, but the Mass itself moving (a real trail)
        b.build(f);
        ref.frame(b, f);
        last = cam.worldToSu(0.1, 0, { x: 0, y: 0 });
      }
      return outside(ref, last.x, last.y, 0.03 * Math.min(W, H) + 4);
    };
    const panned = run(true);
    const moving = run(false);
    expect(panned).toBeLessThan(0.05);
    expect(moving).toBeGreaterThan(panned * 3);
  });

  it('zoomed out with the whole field on screen, the beam still spends at most 23 screen-lengths a frame', () => {
    const rig = new FrameRig();
    const b = new CathodeBeam();
    const cam = rigCamera();
    cam.zoom = 1 / 3;
    // 200 rings over the 3 × 3 field: far more beam than a frame has.
    const objs = Array.from({ length: 200 }, (_, i) => ({ id: 10 + i, kind: Kind.Mass, x: -2.5 + (i % 20) * 0.26, y: -1.35 + Math.floor(i / 20) * 0.29, r: 0.1 }));
    let over = 0;
    for (let k = 0; k < 30; k++) {
      b.build(viewFrame(setWorld(rig.next(), objs), cam));
      expect(b.stats.drawn).toBeLessThanOrEqual(BEAM_SCREENS + 1e-6);
      expect(allFinite(b)).toBe(true);
      if (b.stats.needed > BEAM_SCREENS) over++;
      // Every struck point is on the tube (the screen's half-sizes plus the arc margin).
      const box = bbox(b);
      expect(Math.abs(box.x0)).toBeLessThan(16 / 9 / 2 + 0.05);
      expect(Math.abs(box.y1)).toBeLessThan(0.5 + 0.05);
    }
    expect(over).toBeGreaterThan(20);
    expect(b.stats.refresh).toBeLessThan(1);
  });

  it('a fast pan with the zoom swinging round the seam: no NaNs, and Safe Light holds from frame 0', () => {
    for (const [name, opts, t0] of [
      ['strobe', { strobe: true }, 3],
      ['annihilate', { annihilateEvery: 0.5, autoBang: false, crowd: 8 }, 6.2],
      ['crowd', { crowd: 40 }, 6.2],
      ['bang', {}, 8 * ((60 / 124) * 4) - 0.5],
    ] as const) {
      const b = new CathodeBeam();
      const ref = new CathodeRef(213, 120);
      const res = panSafety(
        new FrameRig(opts, t0),
        (f) => {
          b.build(f);
          expect(allFinite(b)).toBe(true);
          ref.frame(b, f);
          return { data: ref.rgba, width: ref.W, height: ref.H };
        },
        rigCamera(),
        120,
        7,
      );
      expect(res.outOver, `${name}: protected output over the limit (worst ${res.outMax.toFixed(3)})`).toBe(0);
    }
  }, 120000);

  it('Beat Rings and Pulses near the seam are struck across it with the field open, and not while it is closed', () => {
    // Zoomed right out (the view is the whole field), a Pulsar and a Pulse just inside the right-hand seam: their
    // copies come in at the left-hand edge of the screen, and only there.
    const leftStruck = (open: boolean, echo = false) => {
      const rig = new FrameRig();
      const b = new CathodeBeam();
      const cam = rigCamera();
      cam.zoom = 1 / 3;
      for (let k = 0; k < 3; k++) {
        const pulse = { id: 4, kind: Kind.Pulse, x: 2.5, y: -0.6, r: 0.45, flags: Flag.Strikes | (echo ? Flag.Echo : 0), e: { [OE.pulse.strength]: 1 } };
        const f = setWorld(rig.next(), echo ? [pulse] : [{ id: 3, kind: Kind.Pulsar, x: 2.45, y: 0.3, r: 0.03, flags: Flag.Anchor }, pulse]);
        f.snap[SH.ringAlpha] = 1;
        const v = viewFrame(f, cam);
        if (!open) v.screen = { ...v.screen, fieldW: undefined, fieldH: undefined };
        b.build(v);
      }
      let n = 0;
      for (let k = 0; k < b.ne; k++) if (b.emit[k * 8 + 4] > 0 && Math.max(b.emit[k * 8], b.emit[k * 8 + 2]) < -1.9 / 3) n++;
      expect(b.stats.drawn).toBeLessThanOrEqual(BEAM_SCREENS + 1e-6);
      return n;
    };
    expect(leftStruck(true)).toBeGreaterThan(8);
    expect(leftStruck(false)).toBe(0);
    // An echo's origin is a mirror image outside the world: it doesn't wrap.
    expect(leftStruck(true, true)).toBe(0);
  });

  it('the Bang centres on the world centre (Home) through the camera, at its world size', () => {
    for (const [zoom, cx, cy] of [
      [1 / 3, 0.9, 0],
      [1, -0.5, 0.2],
    ] as const) {
      const rig = new FrameRig();
      const b = new CathodeBeam();
      const cam = rigCamera();
      cam.zoom = zoom;
      cam.x = cx;
      cam.y = cy;
      const age = zoom === 1 ? 0.2 : 0.95;
      const f = setWorld(rig.next(), []);
      f.snap[SH.bangTime] = f.sample - age * SR;
      b.build(viewFrame(f, cam));
      const box = bbox(b, CH.b);
      const want = cam.worldToSu(0, 0, { x: 0, y: 0 });
      expect(box.n).toBeGreaterThan(20);
      expect((box.x0 + box.x1) / 2).toBeCloseTo(want.x, 2);
      expect((box.y0 + box.y1) / 2).toBeCloseTo(want.y, 2);
      expect((box.x1 - box.x0) / 2).toBeCloseTo(age * 1.45 * zoom, 2);
    }
  });
});
