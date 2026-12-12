/**
 * The N1 camera tests every pixel chip runs (26 "Camera", "Picture"), written once (not shipped: only tests import
 * it). A chip supplies a probe: how to draw a frame and how to read its buffer, lattice and picture.
 *
 *  - Home identity: with the camera at Home (field open), the chip's buffers equal the same chip's without any
 *    camera fields, frame by frame, through a scripted scene with events, Bang included.
 *  - Placement: at zoom 2 and 1/3 a Mass lands where Camera.worldToPx says, and a logical pixel is 2× / 1× Home.
 *  - World anchoring: a pan by one home screen draws the same object identically on the world-anchored lattice
 *    (dither and tile phase included).
 *  - Persistence follows: a trail left on the buffer moves with the world when the camera pans.
 *  - Shock rings, the Bang and Beat Rings still draw zoomed, and the shock ring stays on its world spot.
 *  - No NaNs through a fling, a pinch through in-between zooms and the field seam.
 *  - Beat Rings and Pulses wrap across the field's seam (copies show with the field open, none while closed).
 *  - The Bang centres on the world's centre (Home) through the camera, at its world size.
 *  - Safe Light holds on a fast pan and zoom scene (the chip's picture presented at a fixed screen size, through the
 *    real CPU Safe Light, judged from frame 0).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Kind, Flag } from '../../core/types';
import { OE, SH, Evt, EF, EVT_SLOT } from '../../core/protocol';
import { SR } from './frame-rig';
import type { Camera } from '../../core/camera';
import { SafeLightCpu } from '../../safety/safelight-cpu';
import { FlashAnalyser } from '../../safety/flash-analyser';
import { FrameRig, setWorld, type ObjSpec } from './frame-rig';
import { camFrame, openCamera, present } from './camera-rig';
import type { PixelLattice } from './pixel-camera';
import type { ShockRings } from './shock';
import type { VideoFrame } from './types';

export interface PixelProbe {
  frame(f: VideoFrame): void;
  readonly lat: PixelLattice;
  /** Buffer in logical pixels and its view placement (su). */
  w(): number;
  h(): number;
  x0(): number;
  yTop(): number;
  k(): number;
  /** What this frame drew at logical pixel i (for centroids). */
  light(i: number): number;
  /** A per-pixel signature that must follow the world exactly (symbol, colour index, dither shade). */
  sig(i: number): number;
  /** Persistent level at logical pixel i (phosphor, ring-layer trail, crystal). */
  persist(i: number): number;
  shock(): ShockRings;
  /** Every number in the chip's buffers (finite check). */
  numbers(): ArrayLike<number>[];
  /** Everything the chip shows (Home identity), copied. */
  snapshot(): ArrayLike<number>[];
  /** The picture as RGBA, `sub` buffer px per logical pixel, and the Home logical pixel size on a target of `short`. */
  rgba(): { data: Uint8Array | Uint8ClampedArray; bw: number; bh: number; sub: number };
  homePx(short: number): number;
}

const SW = 16 / 9;
const BANG_AT = 8 * ((60 / 124) * 4);

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/** Math.random, seeded the same for every chip instance drawing the same frame. */
function seededRandom(): (seed: number) => void {
  let r = lcg(1);
  vi.spyOn(Math, 'random').mockImplementation(() => r());
  return (seed) => {
    r = lcg(seed);
  };
}

function key(L: PixelLattice, c: number, r: number): string {
  return `${L.home ? c : c + L.ix},${L.home ? r : r + L.iy}`;
}

/** Light-weighted centroid in buffer coordinates (pixel centres). */
function centroid(p: PixelProbe): { c: number; r: number; n: number } {
  let sx = 0;
  let sy = 0;
  let sw = 0;
  let n = 0;
  const w = p.w();
  for (let i = 0; i < w * p.h(); i++) {
    const v = p.light(i);
    if (!(v > 0)) continue;
    sx += ((i % w) + 0.5) * v;
    sy += (Math.floor(i / w) + 0.5) * v;
    sw += v;
    n++;
  }
  return { c: sx / sw, r: sy / sw, n };
}

/** World-lattice → value for every pixel where `pick` is non-zero. */
function footprint(p: PixelProbe, pick: (i: number) => number): Map<string, number> {
  const m = new Map<string, number>();
  const w = p.w();
  for (let i = 0; i < w * p.h(); i++) {
    const v = pick(i);
    if (v !== 0) m.set(key(p.lat, i % w, Math.floor(i / w)), v);
  }
  return m;
}

const massAt = (x: number, y: number, r = 0.15): ObjSpec => ({ id: 1, kind: Kind.Mass, x, y, r, temp: 0.9 });
const pulseAt = (x: number, y: number, r = 0.12): ObjSpec => ({ id: 2, kind: Kind.Pulse, x, y, r, flags: Flag.Strikes, e: { [OE.pulse.strength]: 1 } });

function setCam(c: Camera, zoom: number, x: number, y: number): Camera {
  c.zoom = zoom;
  c.x = x;
  c.y = y;
  return c;
}

export function cameraSuite(name: string, make: () => PixelProbe, density: number): void {
  describe(`${name} with the camera (26, N1)`, () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('Home: identical to the chip without a camera, frame by frame (events and the Bang included)', () => {
      const reseed = seededRandom();
      for (const [opts, t0] of [
        [{ crowd: 12 }, 6.2],
        [{}, BANG_AT - 0.3],
        [{ annihilateEvery: 0.5, autoBang: false, crowd: 6 }, 6.2],
      ] as const) {
        const rig = new FrameRig(opts, t0);
        const a = make();
        const b = make();
        const cam = openCamera();
        for (let k = 0; k < 50; k++) {
          const f = rig.next({}, 1 / 45);
          reseed(k + 1);
          a.frame(f);
          reseed(k + 1);
          b.frame(camFrame(f, cam));
          expect(b.lat.home).toBe(true);
          const sa = a.snapshot();
          const sb = b.snapshot();
          for (let j = 0; j < sa.length; j++) expect(Array.from(sb[j])).toEqual(Array.from(sa[j]));
        }
      }
    }, 120_000);

    for (const zoom of [2, 1 / 3]) {
      it(`zoom ${zoom === 2 ? 2 : '1/3'}: a Mass lands where worldToPx says; a logical pixel is ${zoom === 2 ? '2' : '1'}× Home`, () => {
        const rig = new FrameRig();
        const cam = setCam(openCamera(), zoom, 0.31, -0.12);
        const p = make();
        const wx = 0.47;
        const wy = -0.03;
        for (let k = 0; k < 4; k++) p.frame(camFrame(setWorld(rig.next(), [massAt(wx, wy, 0.06)]), cam));
        expect(p.lat.home).toBe(false);
        expect(p.lat.scale).toBe(zoom === 2 ? 2 : 1);
        const at = p.lat.place(1280, 720, { left: 0, top: 0, px: 0 });
        expect(at.px).toBeCloseTo(p.homePx(720) * p.lat.scale, 9);
        expect(at.px).toBeCloseTo((720 / density) * (zoom === 2 ? 2 : 1), 9);
        const c = centroid(p);
        expect(c.n).toBeGreaterThan(0);
        const want = cam.worldToPx(wx, wy, { x: 0, y: 0 });
        expect(Math.abs(at.left + c.c * at.px - want.x)).toBeLessThan(at.px * 0.75);
        expect(Math.abs(at.top + c.r * at.px - want.y)).toBeLessThan(at.px * 0.75);
        // The same in view su (buffer → view): the camera's own transform.
        const v = cam.worldToView(wx, wy, { x: 0, y: 0 });
        expect(Math.abs(p.x0() + c.c / p.k() - v.x)).toBeLessThan(0.75 / p.k());
        expect(Math.abs(p.yTop() - c.r / p.k() - v.y)).toBeLessThan(0.75 / p.k());
      });
    }

    it('objects get smaller in pixels zoomed out, never the pixels: a Mass covers fewer logical pixels at 1/3', () => {
      const count = (zoom: number) => {
        const rig = new FrameRig();
        const cam = setCam(openCamera(), zoom, 0.2, 0.1);
        const p = make();
        for (let k = 0; k < 4; k++) p.frame(camFrame(setWorld(rig.next(), [massAt(0.2, 0.1, 0.12)]), cam));
        return { n: centroid(p).n, scale: p.lat.scale, px: p.lat.place(1280, 720, { left: 0, top: 0, px: 0 }).px };
      };
      const one = count(1.0001);
      const third = count(1 / 3);
      expect(third.scale).toBe(1);
      expect(third.px).toBeCloseTo(one.px, 9);
      expect(third.n).toBeLessThan(one.n);
    });

    it('a pan by one home screen draws the same object identically on the world lattice (patterns scroll with the world)', () => {
      const reseed = seededRandom();
      const rig = new FrameRig();
      const a = make();
      const b = make();
      const camA = setCam(openCamera(), 1 / 3, 0.05, 0.02);
      const camB = setCam(openCamera(), 1 / 3, 0.05 + SW, 0.02 + 0.5);
      for (let k = 0; k < 5; k++) {
        const f = setWorld(rig.next(), [massAt(0.9, 0.3), pulseAt(0.4, -0.2)]);
        reseed(k + 7);
        a.frame(camFrame(f, camA));
        reseed(k + 7);
        b.frame(camFrame(f, camB));
      }
      expect(a.lat.k).toBe(b.lat.k);
      const fa = footprint(a, (i) => a.sig(i));
      const fb = footprint(b, (i) => b.sig(i));
      expect(fa.size).toBeGreaterThan(4);
      expect([...fb.entries()].sort()).toEqual([...fa.entries()].sort());
    });

    it('trails follow the world: what persists after a pan sits on the world spots it was drawn on', () => {
      const rig = new FrameRig();
      const cam = setCam(openCamera(), 2, 0.2, 0.05);
      const p = make();
      for (let k = 0; k < 6; k++) p.frame(camFrame(setWorld(rig.next(), [pulseAt(0.25, 0.08, 0.1), massAt(0.12, 0.0, 0.05)]), cam));
      const before = footprint(p, (i) => (p.persist(i) > 0 ? 1 : 0));
      expect(before.size).toBeGreaterThan(4);
      // The objects vanish and the camera moves by whole and part pixels.
      const k = p.lat.k;
      setCam(cam, 2, 0.2 + 3.4 / k, 0.05 - 2.2 / k);
      p.frame(camFrame(setWorld(rig.next(), []), cam));
      expect(p.lat.kept).toBe(true);
      const after = footprint(p, (i) => (p.persist(i) > 0 ? 1 : 0));
      expect(after.size).toBeGreaterThan(0);
      for (const kk of after.keys()) expect(before.has(kk)).toBe(true);
    });

    it('shock rings stay on their world spot while the camera pans; the Bang, shock and Beat Rings still draw zoomed', () => {
      for (const zoom of [3, 1 / 3]) {
        const rig = new FrameRig({ annihilateEvery: 0.5, crowd: 6 }, BANG_AT - 1.2);
        const cam = setCam(openCamera(), zoom, 0, 0);
        const p = make();
        let lit = 0;
        let ringsSeen = 0;
        const v = { x: 0, y: 0 };
        // Where each live ring started, in world su, by slot.
        const startedAt = new Map<number, { x: number; y: number }>();
        for (let k = 0; k < 140; k++) {
          cam.x += 0.004 / zoom;
          cam.y -= 0.002 / zoom;
          const f = rig.next({}, 1 / 60);
          // Annihilations in this frame, in world su.
          for (let e = 0; e < f.fired.count; e++) {
            const o = e * EVT_SLOT;
            if (f.fired.data[o + EF.type] === Evt.collision && f.fired.data[o + EF.b] >= 0.5) ringsSeen++;
          }
          p.frame(camFrame(f, cam));
          const sh = p.shock();
          for (let i = 0; i < sh.count; i++) {
            const s = sh.list[i];
            if (s.age === 0) startedAt.set(s.slot, { x: s.x + cam.x, y: s.y + cam.y });
            const w0 = startedAt.get(s.slot);
            if (!w0) continue;
            cam.worldToView(w0.x, w0.y, v);
            expect(s.x).toBeCloseTo(v.x, 9);
            expect(s.y).toBeCloseTo(v.y, 9);
          }
          for (let i = 0; i < p.w() * p.h(); i++) if (p.light(i) > 0) lit++;
          for (const a of p.numbers()) for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) throw new Error(`${name}: non-finite at zoom ${zoom}`);
        }
        expect(ringsSeen).toBeGreaterThan(0);
        expect(lit).toBeGreaterThan(0);
        expect(rig.snap[SH.bangTime]).toBeGreaterThan(0);
      }
    }, 120_000);

    it('no NaNs through a fling, a pinch through in-between zooms, the field seam and Home', () => {
      const rig = new FrameRig({ crowd: 20 }, 6.2);
      const cam = openCamera();
      const p = make();
      for (let k = 0; k < 120; k++) {
        if (k < 40) cam.panByPx(37, -11);
        else if (k < 80) cam.zoomAt(300, 200, k < 60 ? 1.045 : 0.93);
        else if (k === 80) cam.goHome();
        cam.update(1 / 60);
        p.frame(camFrame(rig.next({}, 1 / 60), cam));
        expect(Number.isFinite(p.x0()) && Number.isFinite(p.yTop()) && Number.isFinite(p.k())).toBe(true);
        for (const a of p.numbers()) for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) throw new Error(`${name}: non-finite at frame ${k}`);
      }
      expect(p.lat.home).toBe(true);
    }, 60_000);

    it('Beat Rings and Pulses near the seam show across it with the field open, and not while it is closed', () => {
      // Zoomed right out (the view is the whole field), a Pulsar and a Pulse just inside the right-hand seam: their
      // copies come in at the left-hand edge of the view, and only there.
      const objs: ObjSpec[] = [
        { id: 3, kind: Kind.Pulsar, x: 2.45, y: 0.3, r: 0.03, flags: Flag.Anchor },
        { id: 4, kind: Kind.Pulse, x: 2.5, y: -0.6, r: 0.45, flags: Flag.Strikes, e: { [OE.pulse.strength]: 1 } },
      ];
      const leftLit = (open: boolean, echo = false) => {
        const rig = new FrameRig();
        const cam = setCam(openCamera(), 1 / 3, 0, 0);
        const p = make();
        let n = 0;
        for (let k = 0; k < 4; k++) {
          const f = setWorld(rig.next(), echo ? [{ ...objs[1], flags: Flag.Strikes | Flag.Echo }] : objs);
          f.snap[SH.ringAlpha] = 1;
          const cf = camFrame(f, cam);
          if (!open) cf.screen = { ...cf.screen, fieldW: undefined, fieldH: undefined };
          p.frame(cf);
        }
        const w = p.w();
        for (let i = 0; i < w * p.h(); i++) if (p.light(i) > 0 && p.x0() + ((i % w) + 0.5) / p.k() < -1.9) n++;
        return n;
      };
      expect(leftLit(true)).toBeGreaterThan(8);
      expect(leftLit(false)).toBe(0);
      // An echo's origin is a mirror image outside the world: it doesn't wrap.
      expect(leftLit(true, true)).toBe(0);
    });

    it('the Bang centres on the world centre (Home) through the camera, at its world size', () => {
      for (const [zoom, cx, cy] of [
        [1 / 3, 0.9, 0],
        [1 / 3, -1.1, 0.1],
      ] as const) {
        const rig = new FrameRig();
        const cam = setCam(openCamera(), zoom, cx, cy);
        const p = make();
        // One frame a little under a second after the Bang landed (its screen-wide bloom has gone): the ring is
        // 1.45 su a second out, all of it in view.
        const f = setWorld(rig.next(), []);
        f.snap[SH.bangTime] = f.sample - 0.95 * SR;
        p.frame(camFrame(f, cam));
        const c = centroid(p);
        expect(c.n).toBeGreaterThan(20);
        const at = p.lat.place(1280, 720, { left: 0, top: 0, px: 0 });
        const want = cam.worldToPx(0, 0, { x: 0, y: 0 });
        const tol = 0.06 * zoom * 720;
        expect(Math.abs(at.left + c.c * at.px - want.x)).toBeLessThan(tol);
        expect(Math.abs(at.top + c.r * at.px - want.y)).toBeLessThan(tol);
        // Its size is the world's: the outermost lit pixel is about 1.45 × 0.95 su from Home.
        const v = cam.worldToView(0, 0, { x: 0, y: 0 });
        let far = 0;
        const w = p.w();
        for (let i = 0; i < w * p.h(); i++) {
          if (!(p.light(i) > 0)) continue;
          const x = p.x0() + ((i % w) + 0.5) / p.k();
          const y = p.yTop() - (Math.floor(i / w) + 0.5) / p.k();
          far = Math.max(far, Math.hypot(x - v.x, y - v.y));
        }
        expect(far).toBeGreaterThan(1.45 * 0.95 * 0.9);
        expect(far).toBeLessThan(1.45 * 0.95 * 1.15);
      }
    });

    it('Safe Light holds on a fast pan and zoom (protected output judged from frame 0)', () => {
      const TW = 320;
      const TH = 180;
      const scenes: Array<[Record<string, unknown>, number]> = [
        [{ strobe: true }, 3],
        [{}, BANG_AT - 0.5],
        [{ annihilateEvery: 0.5, autoBang: false, crowd: 8 }, 6.2],
        [{ crowd: 40 }, 6.2],
      ];
      let flagged = 0;
      for (const [opts, t0] of scenes) {
        const rig = new FrameRig(opts, t0);
        const cam = openCamera();
        const p = make();
        const sl = new SafeLightCpu();
        const an = new FlashAnalyser();
        const r = lcg(23);
        const pic = new Uint8Array(TW * TH * 4);
        const prev = new Uint8Array(TW * TH * 4);
        const out = new Uint8Array(TW * TH * 4);
        let bad = 0;
        for (let k = 0; k < 120; k++) {
          const dt = 1 / 60 + r() * (1 / 8 - 1 / 60);
          // A fast fling across the field, a pinch out and in through every step, then Home.
          if (k % 40 < 20) cam.panByPx(90 * (k % 80 < 40 ? 1 : -1), 40);
          else cam.zoomAt(640, 360, k % 80 < 60 ? 0.9 : 1.12);
          if (k === 100) cam.goHome();
          cam.update(dt);
          p.frame(camFrame(rig.next({}, dt), cam));
          const img = p.rgba();
          present(img.data, img.bw, img.bh, p.lat, p.homePx(Math.min(TW, TH)), img.sub, TW, TH, pic);
          sl.protect(prev, pic, out, TW, TH, dt);
          if (an.pushFrame({ width: TW, height: TH, data: out }, dt) > an.areaLimit) bad++;
          prev.set(out);
        }
        if (bad) flagged++;
      }
      expect(flagged).toBe(0);
    }, 300_000);
  });
}
