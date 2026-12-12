/**
 * Horizon and the camera (26 "Picture", N1): identical at Home, matter where the camera says at any zoom, the floor
 * grid scrolls and scales with the world (no seam jump), the horizon stays put, shock rings and shards land where
 * worldToView says and stay there while the camera moves, no NaNs on a fast pan.
 */
import { describe, it, expect } from 'vitest';
import { EF, Evt, EVT_SLOT, OE, SH } from '../../../core/protocol';
import { Kind, Flag } from '../../../core/types';
import { wrap, type Camera } from '../../../core/camera';
import { FrameRig, SR, setWorld } from '../frame-rig';
import type { VideoFrame } from '../types';
import { HorizonCamera, FLOOR_CELL } from './camera';
import { HorizonScene, VERT_FLOATS, SRC } from './scene';
import { HORIZON_DESCRIPTOR } from './index';
import { rigCamera, viewFrame, fastCamera } from './camera-rig.testkit';

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
};

/** Screen bounding box of the solid facets (projected through the scene's pinhole). */
function solidBox(sc: HorizonScene): { x0: number; x1: number; y0: number; y1: number; n: number } {
  const r = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, n: 0 };
  const S = new Float64Array(2);
  for (let v = 0; v < sc.solid.n; v++) {
    const o = v * VERT_FLOATS;
    if (!sc.cam.project(sc.solid.data[o], sc.solid.data[o + 1], sc.solid.data[o + 2], S)) continue;
    r.n++;
    r.x0 = Math.min(r.x0, S[0]);
    r.x1 = Math.max(r.x1, S[0]);
    r.y0 = Math.min(r.y0, S[1]);
    r.y1 = Math.max(r.y1, S[1]);
  }
  return r;
}

function annihilate(f: VideoFrame, x: number, y: number): VideoFrame {
  const d = f.fired.data;
  d.fill(0, 0, EVT_SLOT);
  d[EF.type] = Evt.collision;
  d[EF.x] = x;
  d[EF.y] = y;
  d[EF.strength] = 1;
  d[EF.b] = 1;
  f.fired.count = 1;
  return f;
}

/** Grid coordinates of the floor point under a world point, through a camera and the scene's grid transform. */
function gridAt(hc: HorizonCamera, grid: Float64Array, cam: Camera, wx: number, wy: number): [number, number] {
  const p = cam.worldToSu(wx, wy, { x: 0, y: 0 });
  const F = new Float64Array(2);
  expect(hc.floorAt(p.x, p.y, F)).toBe(true);
  return [F[0] * grid[0] + grid[2], F[1] * grid[1] + grid[3]];
}
/** Distance between two grid coordinates modulo the cell (the grid repeats). */
const cellDist = (a: number, b: number) => Math.abs(wrap(a - b, FLOOR_CELL));

describe('Horizon with the camera (26, N1)', () => {
  it('declares its camera: continuous zoom, no rotation yet', () => {
    expect(HORIZON_DESCRIPTOR.camera?.zoomSteps).toBeUndefined();
    expect(HORIZON_DESCRIPTOR.camera?.rotate).toBe(false);
  });

  it('at Home it is bit-identical to today: camera fields absent, or present at Home; the grid transform is exactly 1, 1, 0, 0', () => {
    const run = (withCam: boolean) => {
      const rig = new FrameRig({ crowd: 14, annihilateEvery: 0.5 }, 6.2);
      const sc = new HorizonScene();
      const cam = rigCamera(720, 1);
      const out: Float32Array[] = [];
      for (let k = 0; k < 60; k++) {
        const f = rig.next();
        sc.build(withCam ? viewFrame(f, cam) : f);
        expect(Array.from(sc.grid)).toEqual([1, 1, 0, 0]);
        out.push(sc.solid.data.slice(0, sc.solid.n * VERT_FLOATS), sc.glow.data.slice(0, sc.glow.n * VERT_FLOATS), sc.sources.a.slice(), sc.sources.b.slice(), sc.sources.c.slice(), sc.lights.a.slice(), sc.g.pulsars.slice());
      }
      return out;
    };
    const a = run(false);
    const b = run(true);
    for (let i = 0; i < a.length; i++) expect(same(a[i], b[i]), `buffer ${i}`).toBe(true);
    // An open field at Home: still the identity transform for the floor.
    // (core/camera.ts: opening the field wraps x = 0 to 4.4e-16, so Home is set exactly here; reported to the lead.)
    const sc = new HorizonScene();
    const home = rigCamera();
    home.x = home.y = 0;
    sc.build(viewFrame(setWorld(new FrameRig().next(), []), home));
    expect(Array.from(sc.grid)).toEqual([1, 1, 0, 0]);
  }, 60_000);

  for (const [zoom, cx, cy] of [
    [2, 0.1, -0.05],
    [1 / 3, -0.4, 0.2],
  ] as const) {
    it(`at ${zoom === 2 ? '2×' : '1/3×'} a Mass lands where the camera says, at its zoomed size, no NaNs`, () => {
      const rig = new FrameRig();
      const sc = new HorizonScene();
      const cam = rigCamera();
      cam.x = cx;
      cam.y = cy;
      cam.zoom = zoom;
      const r = 0.06;
      for (let k = 0; k < 3; k++) sc.build(viewFrame(setWorld(rig.next(), [{ id: 1, kind: Kind.Mass, x: 0.3, y: 0.1, r }]), cam));
      const want = cam.worldToSu(0.3, 0.1, { x: 0, y: 0 });
      const b = solidBox(sc);
      expect(b.n).toBeGreaterThan(20);
      expect((b.x0 + b.x1) / 2).toBeCloseTo(want.x, 1);
      expect(Math.abs((b.x0 + b.x1) / 2 - want.x)).toBeLessThan(0.15 * r * zoom + 0.004);
      expect(Math.abs((b.y0 + b.y1) / 2 - want.y)).toBeLessThan(0.15 * r * zoom + 0.004);
      const half = (b.x1 - b.x0) / 2;
      expect(half).toBeGreaterThan(r * zoom * 0.7);
      expect(half).toBeLessThan(r * zoom * 1.4);
      for (let i = 0; i < sc.solid.n * VERT_FLOATS; i++) expect(Number.isFinite(sc.solid.data[i])).toBe(true);
    });
  }

  it('the floor grid moves with the world: pan scrolls it, zoom scales it, and the horizon stays where it is', () => {
    const rig = new FrameRig();
    const pts: Array<[number, number]> = [
      [0.01, 0.005],
      [-0.015, 0.01],
      [0.0, -0.012],
    ];
    const look = (x: number, y: number, z: number) => {
      const sc = new HorizonScene();
      const cam = rigCamera();
      cam.x = x;
      cam.y = y;
      cam.zoom = z;
      sc.build(viewFrame(setWorld(rig.next(), []), cam));
      return { sc, cam };
    };
    const A = look(0.2, -0.1, 1);
    for (const [x, y, z] of [
      [0.2, -0.1, 2],
      [0.2, -0.1, 1 / 3],
    ] as const) {
      const B = look(x, y, z);
      // The horizon is at infinity: a camera that only translates never moves it.
      expect(B.sc.cam.horizonY).toBeCloseTo(A.sc.cam.horizonY, 12);
      // The same world points sit on the same grid coordinates, whatever the zoom (points near the screen's centre,
      // where the floor's perspective is linear).
      for (const [dx, dy] of pts) {
        const ga = gridAt(A.sc.cam, A.sc.grid, A.cam, 0.2 + dx / 3, -0.1 + dy / 3);
        const gb = gridAt(B.sc.cam, B.sc.grid, B.cam, 0.2 + dx / 3, -0.1 + dy / 3);
        expect(cellDist(ga[0], gb[0])).toBeLessThan(2e-3);
        expect(cellDist(ga[1], gb[1])).toBeLessThan(2e-3);
      }
    }
    // Panning (one camera, moving): a world point's grid coordinates stay put as it slides across the screen.
    const sc = new HorizonScene();
    const cam = rigCamera();
    const at = { x: 0.05, y: 0.02 };
    let g0: [number, number] | null = null;
    for (let k = 0; k < 10; k++) {
      cam.x = at.x + (k - 5) * 0.002;
      cam.y = at.y + (k - 5) * 0.001;
      sc.build(viewFrame(setWorld(rig.next(), []), cam));
      const g = gridAt(sc.cam, sc.grid, cam, at.x, at.y);
      if (!g0) g0 = g;
      expect(cellDist(g[0], g0[0]), `x, frame ${k}`).toBeLessThan(2e-3);
      expect(cellDist(g[1], g0[1]), `z, frame ${k}`).toBeLessThan(2e-3);
    }
  });

  it("the grid doesn't jump when the camera crosses the field's seam", () => {
    const rig = new FrameRig();
    const sc = new HorizonScene();
    const cam = rigCamera();
    let prev: Float64Array | null = null;
    const steps: Array<[number, number]> = [];
    for (let k = 0; k < 60; k++) {
      cam.x = wrap(cam.fieldW / 2 - 0.15 + k * 0.005, cam.fieldW);
      cam.y = wrap(cam.fieldH / 2 - 0.15 + k * 0.005, cam.fieldH);
      sc.build(viewFrame(setWorld(rig.next(), []), cam));
      if (prev) steps.push([cellDist(sc.grid[2], prev[2]), cellDist(sc.grid[3], prev[3])]);
      prev = sc.grid.slice();
    }
    // Equal camera steps move the grid by equal amounts, through the seam too (no jump).
    expect(steps[0][0]).toBeGreaterThan(1e-4);
    for (const [x, z] of steps) {
      expect(x).toBeCloseTo(steps[0][0], 6);
      expect(z).toBeCloseTo(steps[0][1], 6);
    }
  });

  it('Beat Ring spacing on the floor takes the zoom (distance is time, in the world)', () => {
    const spacing = (z: number) => {
      const sc = new HorizonScene();
      const cam = rigCamera();
      cam.zoom = z;
      sc.build(viewFrame(setWorld(new FrameRig().next(), [{ id: 1, kind: Kind.Pulsar, x: 0, y: 0 }]), cam));
      return sc.g.spacing;
    };
    expect(spacing(2) / spacing(1)).toBeCloseTo(2, 9);
    expect(spacing(1 / 3) / spacing(1)).toBeCloseTo(1 / 3, 9);
  });

  it('the annihilation shockwave and its shards land where worldToView says, and stay there while the camera moves', () => {
    const rig = new FrameRig();
    const sc = new HorizonScene();
    const cam = rigCamera();
    const at = { x: 0.25, y: -0.2 };
    let rings = 0;
    for (let k = 0; k < 20; k++) {
      cam.x = -0.1 + k * 0.012;
      cam.y = k * 0.004;
      cam.zoom = 1 + k * 0.03;
      const f = setWorld(rig.next(), []);
      if (k === 0) annihilate(f, at.x, at.y);
      sc.build(viewFrame(f, cam));
      const want = cam.worldToSu(at.x, at.y, { x: 0, y: 0 });
      for (let i = 0; i < sc.sources.n; i++) {
        if (sc.sources.b[i * 4 + 2] !== SRC.ring || sc.sources.b[i * 4 + 3] !== Kind.Mass || !(sc.sources.b[i * 4] > 0)) continue;
        expect(sc.sources.a[i * 4], `frame ${k}`).toBeCloseTo(want.x, 6);
        expect(sc.sources.a[i * 4 + 1], `frame ${k}`).toBeCloseTo(want.y, 6);
        rings++;
      }
      // The shards fly out in an even ring round the impact: their centre is the impact.
      const d = (sc as unknown as { debris: Float32Array }).debris;
      let n = 0;
      let mx = 0;
      let my = 0;
      for (let i = 0; i * 12 < d.length; i++) {
        if (d[i * 12 + 10] <= 0) continue;
        n++;
        mx += d[i * 12];
        my += d[i * 12 + 1];
      }
      if (n >= 6 && k > 0 && k < 12) {
        expect(Math.abs(mx / n - want.x), `shards, frame ${k}`).toBeLessThan(0.03);
        expect(Math.abs(my / n - want.y), `shards, frame ${k}`).toBeLessThan(0.03);
      }
    }
    expect(rings).toBeGreaterThan(5);
  });

  it('a fast pan with the zoom swinging round the seam: no NaNs anywhere in the scene', () => {
    const rig = new FrameRig({ crowd: 30, annihilateEvery: 0.5, autoBang: false }, 6.2);
    const sc = new HorizonScene();
    const cam = rigCamera();
    let t = 0;
    for (let k = 0; k < 150; k++) {
      const dt = k % 7 === 0 ? 1 / 8 : 1 / 60;
      t += dt;
      fastCamera(cam, t);
      sc.build(viewFrame(rig.next({}, dt), cam));
      let bad = 0;
      for (const buf of [sc.solid.data.subarray(0, sc.solid.n * VERT_FLOATS), sc.glow.data.subarray(0, sc.glow.n * VERT_FLOATS), sc.sources.a.subarray(0, sc.sources.n * 4), sc.sources.b.subarray(0, sc.sources.n * 4), sc.grid])
        for (let i = 0; i < buf.length; i++) if (!Number.isFinite(buf[i])) bad++;
      expect(bad, `frame ${k}`).toBe(0);
    }
  }, 120_000);

  it("Beat Rings and a Pulse near the seam show across it with the field open (the crest keeps its 23 facets), not while closed", () => {
    // Zoomed right out (the view is the whole field), a Pulsar and a Pulse just inside the right-hand seam.
    const run = (open: boolean, echo = false) => {
      const rig = new FrameRig();
      const sc = new HorizonScene();
      const cam = rigCamera();
      cam.zoom = 1 / 3;
      for (let k = 0; k < 3; k++) {
        const pulse = { id: 4, kind: Kind.Pulse, x: 2.5, y: -0.6, r: 0.45, flags: Flag.Strikes | (echo ? Flag.Echo : 0), e: { [OE.pulse.strength]: 1 } };
        const f = setWorld(rig.next(), echo ? [pulse] : [{ id: 3, kind: Kind.Pulsar, x: 2.45, y: 0.3, r: 0.03, flags: Flag.Anchor }, pulse]);
        f.snap[SH.ringAlpha] = 1;
        const v = viewFrame(f, cam);
        if (!open) v.screen = { ...v.screen, fieldW: undefined, fieldH: undefined };
        sc.build(v);
      }
      // Pulse floor ripples (ring sources at the Pulse's radius) and crest light at the left-hand edge of the screen.
      const ripples: number[] = [];
      for (let i = 0; i < sc.sources.n; i++) if (sc.sources.b[i * 4 + 2] === SRC.ring && Math.abs(sc.sources.a[i * 4 + 2] - 0.15) < 1e-6) ripples.push(sc.sources.a[i * 4]);
      const S = new Float64Array(2);
      let left = 0;
      for (let v = 0; v < sc.glow.n; v++) {
        const o = v * VERT_FLOATS;
        if (sc.cam.project(sc.glow.data[o], sc.glow.data[o + 1], sc.glow.data[o + 2], S) && S[0] < -0.75) left++;
      }
      return { sc, ripples, left };
    };
    const z = 1 / 3;
    const open = run(true);
    // The Pulsar's Beat Rings (40 of them, out past the field's height): itself first, then its copies across the seam,
    // one field to the left among them, each clipped to its cell.
    const P = open.sc.g.pulsars;
    expect(open.sc.g.pulsarN).toBeGreaterThanOrEqual(2);
    expect(P[0]).toBeCloseTo(2.45 * z, 6);
    expect(P[1]).toBeCloseTo(0.3 * z, 6);
    let leftCopy = 0;
    for (let k = 1; k < open.sc.g.pulsarN; k++) if (Math.abs(P[k * 4] - (2.45 - 16 / 3) * z) < 1e-6 && Math.abs(P[k * 4 + 1] - 0.3 * z) < 1e-6) leftCopy++;
    expect(leftCopy).toBe(1);
    expect(open.sc.g.cellHalf[0]).toBeCloseTo((8 / 3) * z, 9);
    expect(open.sc.g.cellHalf[1]).toBeCloseTo(1.5 * z, 9);
    expect(open.ripples.sort((a, b) => a - b).map((x) => +x.toFixed(6))).toEqual([+((2.5 - 16 / 3) * z).toFixed(6), +(2.5 * z).toFixed(6)]);
    expect(open.left).toBeGreaterThan(4);
    // Rule 7: the Pulse's crest is still exactly 23 facets (the Pulsar's own are counted too, the same both ways).
    const closed = run(false);
    expect(open.sc.objectFacets).toBe(closed.sc.objectFacets);
    expect(closed.sc.g.pulsarN).toBe(1);
    expect(closed.sc.g.cellHalf).toEqual([0, 0]);
    expect(closed.ripples).toEqual([Math.fround(2.5 * z)]);
    expect(closed.left).toBe(0);
    // An echo's origin is a mirror image outside the world: it doesn't wrap.
    const echo = run(true, true);
    expect(echo.ripples.length).toBe(1);
    expect(echo.left).toBe(0);
  });

  it('the Bang centres on the world centre (Home) through the camera, at its world size', () => {
    for (const [zoom, cx, cy] of [
      [1 / 3, 0.9, 0],
      [1, -0.5, 0.2],
      [2, 0.3, -0.1],
    ] as const) {
      const rig = new FrameRig();
      const sc = new HorizonScene();
      const cam = rigCamera();
      cam.zoom = zoom;
      cam.x = cx;
      cam.y = cy;
      const age = 0.4;
      const f = setWorld(rig.next(), []);
      f.snap[SH.bangTime] = f.sample - age * SR;
      sc.build(viewFrame(f, cam));
      const want = cam.worldToSu(0, 0, { x: 0, y: 0 });
      let found = 0;
      for (let i = 0; i < sc.sources.n; i++) {
        if (sc.sources.b[i * 4 + 2] !== SRC.ring || Math.abs(sc.sources.a[i * 4 + 2] - age * 1.45 * zoom) > 1e-4) continue;
        found++;
        expect(sc.sources.a[i * 4]).toBeCloseTo(want.x, 5);
        expect(sc.sources.a[i * 4 + 1]).toBeCloseTo(want.y, 5);
      }
      expect(found).toBe(1);
    }
  });
});
