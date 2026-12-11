/**
 * Annihilation shock rings (22 §Collisions, D59): every video chip draws a ring after an annihilation (a World
 * collision with b = 1) and not after an ordinary collision of the same strength. CPU pictures are judged by shape:
 * light all the way round an annulus at the ring's radius. Nebula and Horizon (GPU only) by their instance and
 * floor-source lists. Safe Light for the new scene is in src/render/safelight-excursion.test.ts ('annihilate').
 */
import { describe, it, expect } from 'vitest';
import { EF, Evt, EVT_SLOT } from '../../core/protocol';
import { Kind, Role } from '../../core/types';
import { FrameRig, setWorld } from './frame-rig';
import type { VideoFrame } from './types';
import { ShockRings, shockLevel, SHOCK_S, SHOCK_S_RM, SHOCK_R, SHOCK_R_RM, SHOCK_RISE_S } from './shock';
import { CathodeBeam } from './cathode/beam';
import { CathodeRef } from './cathode/ref';
import { PrismPPU, resolveRGBA } from './prism/ppu';
import { CopperList } from './copper/list';
import { newCopperProgram, readCopperProgram } from './copper/program';
import { FrameSignals } from './signals';
import { SiltLcd } from './silt/lcd';
import { newSiltTable, readSiltTable } from './silt/table';
import { GlyphPixels } from './glyph/canvas2d';
import { NebulaScene, INST_FLOATS } from './nebula/scene';
import { SHAPE } from './nebula/shaders';
import { HorizonScene, SRC } from './horizon/scene';

const EX = 0.1;
const EY = 0.05;

/** A frame holding one fired collision at (EX, EY), strength 1; b = 1 makes it an annihilation. */
function hit(rig: FrameRig, b: number, extra: Partial<VideoFrame> = {}): VideoFrame {
  const f = setWorld(rig.next(extra), []);
  const d = f.fired.data;
  d.fill(0, 0, EVT_SLOT);
  d[EF.type] = Evt.collision;
  d[EF.time] = rig.t;
  d[EF.x] = EX;
  d[EF.y] = EY;
  d[EF.strength] = 1;
  d[EF.id] = 13;
  d[EF.a] = 14;
  d[EF.role] = Role.Kick;
  d[EF.kind] = Kind.Mass;
  d[EF.b] = b;
  f.fired.count = 1;
  return f;
}

interface Pic {
  data: ArrayLike<number>;
  w: number;
  h: number;
  /** World → picture pixel. */
  X: (x: number) => number;
  Y: (y: number) => number;
  /** Pixels per su. */
  k: number;
}

/** Of 24 sectors round the annulus [0.75 r, 1.25 r] about (EX, EY), how many hold a lit pixel. */
function sectors(p: Pic, r: number): number {
  const cx = p.X(EX);
  const cy = p.Y(EY);
  const lit = new Uint8Array(24);
  const R0 = 0.75 * r * p.k;
  const R1 = 1.25 * r * p.k + 1;
  for (let y = Math.max(0, Math.floor(cy - R1)); y <= Math.min(p.h - 1, Math.ceil(cy + R1)); y++) {
    for (let x = Math.max(0, Math.floor(cx - R1)); x <= Math.min(p.w - 1, Math.ceil(cx + R1)); x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.hypot(dx, dy);
      if (d < R0 || d > R1) continue;
      const o = (y * p.w + x) * 4;
      const L = 0.3 * p.data[o] + 0.59 * p.data[o + 1] + 0.11 * p.data[o + 2];
      if (L < 40) continue;
      let a = Math.atan2(dy, dx);
      if (a < 0) a += Math.PI * 2;
      lit[Math.min(23, Math.floor((a / (Math.PI * 2)) * 24))] = 1;
    }
  }
  return lit.reduce((s, v) => s + v, 0);
}

type Chip = { paint: (f: VideoFrame) => Pic; shock: () => ShockRings };

function cathode(): Chip {
  const b = new CathodeBeam();
  const ref = new CathodeRef(427, 240);
  const S = 240;
  return {
    paint: (f) => {
      b.build(f);
      ref.frame(b, f);
      return { data: ref.rgba, w: ref.W, h: ref.H, X: (x) => ref.W / 2 + x * S, Y: (y) => ref.H / 2 - y * S, k: S };
    },
    shock: () => b.shock,
  };
}
function prism(): Chip {
  const p = new PrismPPU();
  let rgba = new Uint8Array(4);
  return {
    paint: (f) => {
      p.build(f);
      if (rgba.length !== p.W * p.H * 4) rgba = new Uint8Array(p.W * p.H * 4);
      resolveRGBA(p, rgba);
      return { data: rgba, w: p.W, h: p.H, X: (x) => p.pxX(x), Y: (y) => p.pxY(y), k: p.pxX(1) - p.pxX(0) };
    },
    shock: () => p.shock,
  };
}
function copper(): Chip {
  const list = new CopperList();
  const prog = newCopperProgram();
  const sig = new FrameSignals();
  let px = new Uint8Array(4);
  return {
    paint: (f) => {
      readCopperProgram(f.memory, prog);
      sig.update(f);
      list.build(f, prog, sig);
      const n = list.width * list.lines * 4;
      if (px.length !== n) px = new Uint8Array(n);
      list.paint(px);
      return { data: px, w: list.width, h: list.lines, X: (x) => list.px(x), Y: (y) => list.ln(y), k: list.k };
    },
    shock: () => sig.shock,
  };
}
function silt(): Chip {
  const lcd = new SiltLcd();
  const table = newSiltTable();
  const sig = new FrameSignals();
  let out = new Uint8Array(4);
  return {
    paint: (f) => {
      readSiltTable(f.memory, table);
      sig.update(f);
      lcd.build(f, table, sig);
      if (out.length !== lcd.w * lcd.h * 4) out = new Uint8Array(lcd.w * lcd.h * 4);
      // Darkness is ink on Silt: judge the display level directly (0 = clear, 3 = darkest).
      for (let i = 0; i < lcd.w * lcd.h; i++) out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = Math.round(Math.max(0, Math.min(3, lcd.disp[i])) * 85);
      return { data: out, w: lcd.w, h: lcd.h, X: (x) => lcd.px(x), Y: (y) => lcd.py(y), k: lcd.px(1) - lcd.px(0) };
    },
    shock: () => sig.shock,
  };
}
function glyph(): Chip {
  const g = new GlyphPixels();
  return {
    paint: (f) => {
      g.frame(f);
      const r = g.raster;
      const k = 8 / r.cell;
      return { data: g.cur, w: g.bw, h: g.bh, X: (x) => (x - r.x0) * k, Y: (y) => (r.yTop - y) * k, k };
    },
    shock: () => g.raster.shock,
  };
}

/** Hit, then run quiet frames to ~0.2 s; returns the lit sectors at the ring's radius then. */
function ringSectors(make: () => Chip, b: number): number {
  const rig = new FrameRig({ autoBang: false });
  const c = make();
  c.paint(hit(rig, b));
  let p: Pic | null = null;
  for (let k = 0; k < 12; k++) p = c.paint(setWorld(rig.next(), []));
  const sh = c.shock();
  const r = sh.count ? sh.list[0].r : SHOCK_R * (1 - Math.pow(1 - 13 / 60 / SHOCK_S, 3));
  return sectors(p!, r);
}

describe('annihilation shock ring: shared timing', () => {
  it('ramps up, then fades, within 0.3–0.6 s, and reduced motion is smaller and slower', () => {
    expect(SHOCK_S).toBeGreaterThanOrEqual(0.3);
    expect(SHOCK_S).toBeLessThanOrEqual(0.5);
    expect(SHOCK_S_RM).toBeGreaterThan(SHOCK_S);
    expect(SHOCK_R_RM).toBeLessThan(SHOCK_R);
    expect(shockLevel(0, SHOCK_S)).toBe(0);
    expect(shockLevel(SHOCK_RISE_S / 2, SHOCK_S)).toBeLessThan(0.6);
    expect(shockLevel(SHOCK_S, SHOCK_S)).toBe(0);
    // The ramp never jumps more than a quarter of full level in one 60 Hz frame.
    let prev = 0;
    for (let t = 0; t <= SHOCK_S + 0.02; t += 1 / 60) {
      const v = shockLevel(t, SHOCK_S);
      expect(Math.abs(v - prev)).toBeLessThan(0.3);
      prev = v;
    }
  });

  it('only collisions with b = 1 start a ring; it grows, then is gone', () => {
    const sr = new ShockRings();
    const d = new Float64Array(EVT_SLOT * 2);
    d[EF.type] = Evt.collision;
    d[EF.b] = 0;
    d[EVT_SLOT + EF.type] = Evt.edgeHit;
    d[EVT_SLOT + EF.b] = 1;
    sr.update({ count: 2, data: d }, 1, false);
    expect(sr.count).toBe(0);
    d[EF.b] = 1;
    sr.update({ count: 1, data: d }, 1, false);
    expect(sr.count).toBe(1);
    const r0 = sr.list[0].r;
    sr.update({ count: 0, data: d }, 1.2, false);
    expect(sr.list[0].r).toBeGreaterThan(r0);
    sr.update({ count: 0, data: d }, 1 + SHOCK_S + 0.01, false);
    expect(sr.count).toBe(0);
  });
});

describe('annihilation shock ring on every chip (and not after an ordinary collision)', () => {
  const chips: Array<[string, () => Chip]> = [
    ['Cathode', cathode],
    ['Prism', prism],
    ['Copper', copper],
    ['Silt', silt],
    ['Glyph (Canvas 2D fallback; the GPU chip draws the same cells)', glyph],
  ];
  for (const [name, make] of chips) {
    it(name, () => {
      const ann = ringSectors(make, 1);
      const plain = ringSectors(make, 0);
      expect(ann).toBeGreaterThanOrEqual(20);
      expect(plain).toBeLessThanOrEqual(ann - 8);
    });
  }

  it('Nebula: a double-lined ring at the impact, growing; none after an ordinary collision', () => {
    const run = (b: number, rm = false): Float32Array[] => {
      const rig = new FrameRig({ autoBang: false });
      const sc = new NebulaScene(256);
      sc.build(hit(rig, b, { reducedMotion: rm }));
      for (let k = 0; k < 12; k++) sc.build(setWorld(rig.next({ reducedMotion: rm }), []));
      const out: Float32Array[] = [];
      for (let i = 0; i < sc.rings.count; i++) {
        const o = i * INST_FLOATS;
        const q = sc.rings.data.slice(o, o + INST_FLOATS);
        if ((q[3] | 0) === SHAPE.ring && Math.abs(q[0] - EX) < 1e-6 && Math.abs(q[1] - EY) < 1e-6 && q[13] > 0) out.push(q);
      }
      return out;
    };
    const ann = run(1);
    expect(ann.length).toBe(1);
    expect(ann[0][8]).toBeGreaterThan(0.1);
    expect(ann[0][8]).toBeLessThan(SHOCK_R + 0.01);
    expect(run(0).length).toBe(0);
    expect(run(1, true)[0][8]).toBeLessThan(ann[0][8]);
  });

  it('Horizon: a floor shockwave with a trough behind it; none after an ordinary collision', () => {
    const run = (b: number, rm = false): Array<{ R: number; h: number }> => {
      const rig = new FrameRig({ autoBang: false });
      const sc = new HorizonScene();
      sc.build(hit(rig, b, { reducedMotion: rm }));
      for (let k = 0; k < 12; k++) sc.build(setWorld(rig.next({ reducedMotion: rm }), []));
      const L = sc.sources;
      const out: Array<{ R: number; h: number }> = [];
      for (let i = 0; i < L.n; i++) {
        const o = i * 4;
        if (L.b[o + 2] === SRC.ring && L.b[o + 3] === Kind.Mass && Math.abs(L.a[o] - EX) < 1e-6 && Math.abs(L.a[o + 1] - EY) < 1e-6) out.push({ R: L.a[o + 2], h: L.b[o] });
      }
      return out;
    };
    const ann = run(1);
    expect(ann.length).toBe(2);
    expect(ann.some((s) => s.h > 0) && ann.some((s) => s.h < 0)).toBe(true);
    expect(run(0).length).toBe(0);
    const rm = run(1, true);
    expect(Math.max(...rm.map((s) => s.R))).toBeLessThan(Math.max(...ann.map((s) => s.R)));
  });
});
