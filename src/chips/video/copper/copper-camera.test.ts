/**
 * Copper and the camera (26 "Picture", N1): identical at Home, 240 lines at any zoom, matter and raster bars where
 * the camera says, the wobble and the trail move with the world, the raster stays the screen's, and Safe Light holds on
 * a fast pan.
 */
import { describe, it, expect } from 'vitest';
import { RH, Evt, OE, SH } from '../../../core/protocol';
import { Kind, Flag } from '../../../core/types';
import { FrameSignals } from '../signals';
import type { VideoFrame } from '../types';
import { FrameRig, SR, setWorld } from '../frame-rig';
import { CopperList, COPPER_LINES, COPPER_WRITES } from './list';
import { COPPER_DESCRIPTOR, TrailCarry } from './index';
import { newCopperProgram, readCopperProgram } from './program';
import { World } from './testkit';
import { CameraTrack } from '../chip-camera';
import { rigCamera, viewFrame, fastCamera, panSafety } from '../horizon/camera-rig.testkit';
import type { Camera } from '../../../core/camera';

/** Build the list for a frame the way the chip does (camera first, then the signals, then the list) and paint it. */
class Copper {
  list = new CopperList();
  prog = newCopperProgram();
  sig = new FrameSignals();
  px = new Uint8Array(4);
  frame(f: VideoFrame): this {
    readCopperProgram(f.memory, this.prog);
    const af = this.list.view(f);
    this.sig.update(af);
    this.list.build(af, this.prog, this.sig);
    const n = this.list.width * this.list.lines * 4;
    if (this.px.length !== n) this.px = new Uint8Array(n);
    this.list.paint(this.px);
    return this;
  }
  /** Bounding box (low-res px, lines) of lit pixels. */
  box(): { x0: number; x1: number; l0: number; l1: number; n: number } {
    const r = { x0: Infinity, x1: -Infinity, l0: Infinity, l1: -Infinity, n: 0 };
    const W = this.list.width;
    for (let l = 0; l < this.list.lines; l++)
      for (let x = 0; x < W; x++) {
        const o = (l * W + x) * 4;
        if (this.px[o] + this.px[o + 1] + this.px[o + 2] <= 24) continue;
        r.n++;
        r.x0 = Math.min(r.x0, x);
        r.x1 = Math.max(r.x1, x + 1);
        r.l0 = Math.min(r.l0, l);
        r.l1 = Math.max(r.l1, l + 1);
      }
    return r;
  }
  /** Brightness down one pixel column. */
  column(c: number): number[] {
    const out: number[] = [];
    for (let l = 0; l < this.list.lines; l++) {
      const o = (l * this.list.width + c) * 4;
      out.push(this.px[o] + this.px[o + 1] + this.px[o + 2]);
    }
    return out;
  }
}

/** Screen pixel and line of a world point through the camera (the list is 240 lines on the screen's short side). */
function screenPx(list: CopperList, cam: Camera, wx: number, wy: number): { x: number; l: number } {
  const p = cam.worldToSu(wx, wy, { x: 0, y: 0 });
  return { x: p.x * COPPER_LINES + list.width / 2, l: list.lines / 2 - p.y * COPPER_LINES };
}

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
};

describe('Copper with the camera (26, N1)', () => {
  it('declares its camera: continuous zoom, no rotation (a per-line program)', () => {
    expect(COPPER_DESCRIPTOR.camera?.zoomSteps).toBeUndefined();
    expect(COPPER_DESCRIPTOR.camera?.rotate).toBe(false);
  });

  it('at Home it is bit-identical to today: camera fields absent, or present at Home', () => {
    const run = (withCam: boolean) => {
      const rig = new FrameRig({ crowd: 14 }, 6.2);
      const c = new Copper();
      const cam = rigCamera(720, 1);
      const out: Uint8Array[] = [];
      for (let k = 0; k < 40; k++) {
        const f = rig.next();
        // The old way (no view call) and the new one.
        if (withCam) c.frame(viewFrame(f, cam));
        else {
          readCopperProgram(f.memory, c.prog);
          c.sig.update(f);
          c.list.build(f, c.prog, c.sig);
          const n = c.list.width * c.list.lines * 4;
          if (c.px.length !== n) c.px = new Uint8Array(n);
          c.list.paint(c.px);
        }
        out.push(c.px.slice(), c.list.col.slice(), new Uint8Array(c.list.pos.buffer.slice(0)));
      }
      return out;
    };
    const a = run(false);
    const b = run(true);
    expect(b.length).toBe(a.length);
    for (let i = 0; i < a.length; i++) expect(same(a[i], b[i]), `buffer ${i}`).toBe(true);
  }, 60_000);

  it('the list is 240 lines on the screen at any zoom', () => {
    for (const z of [1 / 3, 0.5, 1, 2, 3]) {
      const w = new World();
      const cam = rigCamera();
      cam.zoom = z;
      const c = new Copper().frame(viewFrame(w.step(), cam));
      expect(c.list.lines).toBe(COPPER_LINES);
      expect(c.list.width).toBe(427);
      expect(c.list.k).toBeCloseTo(COPPER_LINES * z, 9);
    }
  });

  for (const [zoom, cx, cy] of [
    [2, 0.1, -0.05],
    [1 / 3, -0.4, 0.2],
  ] as const) {
    it(`at ${zoom === 2 ? '2×' : '1/3×'} a Mass lands where the camera says, at its zoomed size`, () => {
      const w = new World();
      w.audio = false;
      const r = 0.06;
      w.objs.push({ id: 1, kind: Kind.Mass, x: 0.3, y: 0.1, r });
      const cam = rigCamera();
      cam.x = cx;
      cam.y = cy;
      cam.zoom = zoom;
      const c = new Copper();
      for (let k = 0; k < 3; k++) c.frame(viewFrame(w.step(), cam));
      const b = c.box();
      const want = screenPx(c.list, cam, 0.3, 0.1);
      expect(b.n).toBeGreaterThan(4);
      expect(Math.abs((b.x0 + b.x1) / 2 - want.x)).toBeLessThan(1.5);
      expect(Math.abs((b.l0 + b.l1) / 2 - want.l)).toBeLessThan(1.5);
      // Its size on screen: world radius × zoom × 240 (at least the chip's 2-px minimum).
      expect(Math.abs((b.x1 - b.x0) / 2 - Math.max(2.2, r * zoom * COPPER_LINES))).toBeLessThan(2);
    });
  }

  it("the raster bars sit at their voice's world height (they scroll with the camera) and zoom spaces them", () => {
    const bars = (camY: number, zoom: number) => {
      const w = new World();
      w.objs.push({ id: 1, kind: Kind.Mass, x: -0.6, y: 0, r: 0.01 });
      w.vox.push({ id: 1, amp: 0.8, pitch: 110 });
      const cam = rigCamera();
      cam.y = camY;
      cam.zoom = zoom;
      const c = new Copper().frame(viewFrame(w.step(), cam));
      const col = c.column(Math.round(c.list.width * 0.8));
      // Each bar: where the column rises out of the black between bars.
      const pk: number[] = [];
      for (let i = 1; i < col.length; i++) if (col[i] > 6 && col[i - 1] <= 6) pk.push(i);
      const gaps = pk.slice(1).map((p, i) => p - pk[i]);
      return { pk, gap: gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length), mid: (pk[0] + pk[pk.length - 1]) / 2, c, cam };
    };
    const home = bars(0, 1);
    const up = bars(0.1, 1);
    const near = bars(0, 2);
    expect(home.pk.length).toBeGreaterThanOrEqual(3);
    // The camera rises 0.1 su: the voice's bars move 24 lines down the screen.
    expect(up.mid - home.mid).toBeCloseTo(0.1 * COPPER_LINES, -0.5);
    // Zoomed in 2×, the group's bars are twice as far apart.
    expect(near.gap / home.gap).toBeGreaterThan(1.7);
    expect(near.gap / home.gap).toBeLessThan(2.3);
  });

  it('the bass wobble follows world height: panning moves it by the pan, line for line', () => {
    const offsets = (camY: number) => {
      const w = new World();
      w.objs.push({ id: 1, kind: Kind.Mass, x: 0.6, y: 0.3, r: 0.01 });
      w.vox.push({ id: 1, amp: 0.8, pitch: 110 });
      w.report[RH.bassEnergy] = 0.9;
      const cam = rigCamera();
      cam.y = camY;
      const c = new Copper().frame(viewFrame(w.step({}, 1 / 60), cam));
      return Float32Array.from((c.list as unknown as { offset: Float32Array }).offset);
    };
    const a = offsets(0);
    const b = offsets(0.05); // 12 lines
    let err = 0;
    let amp = 0;
    for (let l = 20; l < 200; l++) {
      err = Math.max(err, Math.abs(b[l + 12] - a[l]));
      amp = Math.max(amp, Math.abs(a[l]));
    }
    expect(amp).toBeGreaterThan(0.3);
    expect(err).toBeLessThan(amp * 0.05);
  });

  it('a shock ring stays where it happened in the world while the camera pans', () => {
    const w = new World();
    w.audio = false;
    const cam = rigCamera();
    const c = new Copper();
    const at = { x: 0.25, y: -0.1 };
    let checked = 0;
    for (let k = 0; k < 16; k++) {
      cam.x = -0.2 + k * 0.03;
      cam.y = k * 0.01;
      if (k === 0) {
        w.event(Evt.collision, at.x, at.y, 1);
        w.fired[9] = 1; // EF.b: an annihilation
      }
      c.frame(viewFrame(w.step(), cam));
      if (k < 4) continue;
      const b = c.box();
      if (b.n < 20) continue;
      const want = screenPx(c.list, cam, at.x, at.y);
      expect(Math.abs((b.x0 + b.x1) / 2 - want.x), `frame ${k}`).toBeLessThan(2.5);
      expect(Math.abs((b.l0 + b.l1) / 2 - want.l), `frame ${k}`).toBeLessThan(2.5);
      checked++;
    }
    expect(checked).toBeGreaterThan(3);
  });

  it('the touch guide and charge stay screen-sized: the guide is a full-width line, the charge the screen radius', () => {
    const w = new World();
    w.audio = false;
    const cam = rigCamera();
    cam.zoom = 1 / 3;
    const f = viewFrame(w.step(), cam);
    f.touches.count = 1;
    f.touches.data.fill(0);
    f.touches.data[4] = 1; // id
    f.touches.data[5] = 0;
    f.touches.data[6] = 0;
    f.touches.data[8] = 2; // charging
    f.touches.data[10] = 0.05; // screen su
    const c = new Copper().frame(f);
    const b = c.box();
    expect(b.x1 - b.x0).toBeGreaterThan(c.list.width - 2);
    // The charge ring spans its screen radius: 0.05 × 240 = 12 lines up and down.
    expect(b.l1 - b.l0).toBeGreaterThan(2 * 0.05 * COPPER_LINES - 3);
    expect(b.l1 - b.l0).toBeLessThan(2 * 0.05 * COPPER_LINES + 6);
  });

  it('the trail moves with the camera in whole pixels, carrying the remainder; a zoom or a jump clears it', () => {
    const t = new CameraTrack();
    const carry = new TrailCarry();
    const scr = { pxW: 1280, pxH: 720, worldW: 16 / 9, worldH: 1, pxPerSu: 720, cssPerSu: 720, zoom: 1, camX: 0, camY: 0, fieldW: 16 / 3, fieldH: 3 };
    t.update(scr);
    expect(carry.step(t, COPPER_LINES)).toBe(true);
    let sx = 0;
    let sy = 0;
    for (let k = 1; k <= 30; k++) {
      t.update({ ...scr, camX: k * 0.0013, camY: -k * 0.0021 });
      expect(carry.step(t, COPPER_LINES)).toBe(true);
      sx += carry.sx;
      sy += carry.sy;
    }
    expect(Math.abs(sx - 30 * 0.0013 * COPPER_LINES)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(sy + 30 * 0.0021 * COPPER_LINES)).toBeLessThanOrEqual(0.5);
    t.update({ ...scr, camX: 30 * 0.0013, camY: -30 * 0.0021, zoom: 1.2 });
    expect(carry.step(t, COPPER_LINES * 1.2)).toBe(false);
    // A jump (Home from far away) clears it too.
    t.update({ ...scr, zoom: 1.2, camX: 2 });
    expect(carry.step(t, COPPER_LINES * 1.2)).toBe(false);
  });

  it('a fast pan with the zoom swinging round the seam: 23 writes a line, no NaNs, and Safe Light holds from frame 0', () => {
    for (const [name, opts, t0] of [
      ['strobe', { strobe: true }, 3],
      ['annihilate', { annihilateEvery: 0.5, autoBang: false, crowd: 8 }, 6.2],
      ['crowd', { crowd: 40 }, 6.2],
      ['bang', {}, 8 * ((60 / 124) * 4) - 0.5],
    ] as const) {
      const c = new Copper();
      const res = panSafety(
        new FrameRig(opts, t0),
        (f) => {
          c.frame(f);
          for (let l = 0; l < c.list.lines; l++) expect(c.list.used[l]).toBeLessThanOrEqual(COPPER_WRITES);
          expect(Number.isFinite(c.list.ax) && Number.isFinite(c.list.ay) && Number.isFinite(c.list.k)).toBe(true);
          return { data: c.px, width: c.list.width, height: c.list.lines };
        },
        rigCamera(),
        120,
        11,
      );
      expect(res.outOver, `${name}: protected output over the limit (worst ${res.outMax.toFixed(3)})`).toBe(0);
    }
  }, 180_000);

  it('the lowest quality levels still step the list (built every 2nd or 3rd frame) while the camera moves', () => {
    // The pacer is the chip's (index.ts); here: a skipped build leaves the anchor where it was, and the next build
    // takes the whole step since the last one.
    const w = new World();
    const cam = rigCamera();
    const c = new Copper();
    c.frame(viewFrame(w.step(), cam));
    cam.x = 0.03;
    viewFrame(w.step(), cam); // a skipped frame: no build
    cam.x = 0.06;
    c.frame(viewFrame(w.step(), cam));
    expect(c.list.track.dx).toBeCloseTo(0.06, 12);
    expect(c.list.ax).toBeCloseTo(0.06, 12);
    fastCamera(cam, 0.1);
  });

  it('Beat Rings and Pulses near the seam show across it with the field open, and not while it is closed', () => {
    // Zoomed right out (the view is the whole field), a Pulsar and a Pulse just inside the right-hand seam: their
    // copies come in at the left-hand edge of the screen, and only there. Still 23 writes a line.
    const leftLit = (open: boolean, echo = false) => {
      const rig = new FrameRig();
      const cam = rigCamera();
      cam.zoom = 1 / 3;
      const c = new Copper();
      for (let k = 0; k < 3; k++) {
        const pulse = { id: 4, kind: Kind.Pulse, x: 2.5, y: -0.6, r: 0.45, flags: Flag.Strikes | (echo ? Flag.Echo : 0), e: { [OE.pulse.strength]: 1 } };
        const f = setWorld(rig.next(), echo ? [pulse] : [{ id: 3, kind: Kind.Pulsar, x: 2.45, y: 0.3, r: 0.03, flags: Flag.Anchor }, pulse]);
        f.snap[SH.ringAlpha] = 1;
        const v = viewFrame(f, cam);
        if (!open) v.screen = { ...v.screen, fieldW: undefined, fieldH: undefined };
        c.frame(v);
        for (let l = 0; l < c.list.lines; l++) expect(c.list.used[l]).toBeLessThanOrEqual(COPPER_WRITES);
      }
      const edge = (-1.9 / 3) * COPPER_LINES + c.list.width / 2;
      let n = 0;
      for (let x = 0; x < edge; x++) for (const v of c.column(x)) if (v > 24) n++;
      return n;
    };
    expect(leftLit(true)).toBeGreaterThan(8);
    expect(leftLit(false)).toBe(0);
    // An echo's origin is a mirror image outside the world: it doesn't wrap.
    expect(leftLit(true, true)).toBe(0);
  });

  it('the Bang centres on the world centre (Home) through the camera, at its world size', () => {
    // A little under a second after it landed (the screen-wide line flash has gone), zoomed out so all of it shows.
    for (const [zoom, cx, cy] of [
      [1 / 3, 0.9, 0],
      [1 / 3, -1.1, 0.1],
    ] as const) {
      const rig = new FrameRig();
      const cam = rigCamera();
      cam.zoom = zoom;
      cam.x = cx;
      cam.y = cy;
      const age = 0.95;
      const f = setWorld(rig.next(), []);
      f.snap[SH.bangTime] = f.sample - age * SR;
      const c = new Copper().frame(viewFrame(f, cam));
      const b = c.box();
      const want = screenPx(c.list, cam, 0, 0);
      expect(b.n).toBeGreaterThan(20);
      expect(Math.abs((b.x0 + b.x1) / 2 - want.x)).toBeLessThan(2);
      expect(Math.abs((b.l0 + b.l1) / 2 - want.l)).toBeLessThan(2);
      expect(Math.abs((b.x1 - b.x0) / 2 - age * 1.45 * zoom * COPPER_LINES)).toBeLessThan(3);
    }
  });
});
