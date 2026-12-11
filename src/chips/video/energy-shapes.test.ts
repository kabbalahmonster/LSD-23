/**
 * Stream energies in the picture (27 §Picture): every energy draws a different SHAPE (not colour alone) on every
 * CPU video chip; Lightning's arcs are thin, last at least 3 frames and ramp rather than step; reduced motion
 * halves Fire's embers, reduces Lightning's branches and stills Acid's ripples; Plasma draws exactly today's
 * picture. (Nebula and Horizon draw on the GPU: the same geometry, checked in the browser video crawl.)
 */
import { describe, it, expect } from 'vitest';
import { SNAP_SIZE, SH, OF, OE, SNAP_HEADER, OBJ_STRIDE, SNAP_POINTS_BASE, SNAP_FX_BASE, FX } from '../../core/protocol';
import { Energy, Kind } from '../../core/types';
import { drawStreamEnergy, drawEnergyFx, ARC_SHOW_S, EMBERS, type EnergySink } from './energy-shapes';
import { FrameRig } from './frame-rig';
import type { VideoFrame } from './types';
import { PrismPPU, resolveRGBA } from './prism/ppu';
import { CopperList } from './copper/list';
import { newCopperProgram, readCopperProgram } from './copper/program';
import { FrameSignals } from './signals';
import { SiltLcd } from './silt/lcd';
import { newSiltTable, readSiltTable } from './silt/table';
import { CathodeBeam } from './cathode/beam';
import { CathodeRef } from './cathode/ref';
import { GlyphPixels } from './glyph/canvas2d';

class Count implements EnergySink {
  lines = 0;
  dots = 0;
  rings = 0;
  maxW = 0;
  I: number[] = [];
  line(_a: number, _b: number, _c: number, _d: number, I: number, w: number): void {
    this.lines++;
    this.maxW = Math.max(this.maxW, w);
    this.I.push(I);
  }
  dot(): void {
    this.dots++;
  }
  ring(): void {
    this.rings++;
  }
}

function streamSnap(energy: number): Float64Array {
  const s = new Float64Array(SNAP_SIZE);
  s[SH.objectCount] = 1;
  const o = SNAP_HEADER;
  s[o + OF.id] = 5;
  s[o + OF.kind] = Kind.Stream;
  s[o + OE.stream.first] = 0;
  s[o + OE.stream.count] = 24;
  s[o + OE.stream.width] = 0.012;
  s[o + OE.stream.energy] = energy;
  for (let i = 0; i < 24; i++) {
    s[SNAP_POINTS_BASE + i * 2] = -0.3 + i * 0.025;
    s[SNAP_POINTS_BASE + i * 2 + 1] = 0.05 * Math.sin(i / 2);
  }
  return s;
}

describe('the shapes (geometry)', () => {
  it('Plasma adds nothing; Fire, Lightning and Acid each add their own kind of shape', () => {
    const c = [0, 1, 2, 3].map((e) => {
      const k = new Count();
      drawStreamEnergy(streamSnap(e), SNAP_HEADER, 1.3, 1, false, k);
      return k;
    });
    expect(c[Energy.Plasma].lines + c[Energy.Plasma].dots + c[Energy.Plasma].rings).toBe(0);
    expect(c[Energy.Fire].dots).toBeGreaterThanOrEqual(10 + EMBERS); // taper + embers
    expect(c[Energy.Fire].lines).toBe(0);
    expect(c[Energy.Lightning].lines).toBeGreaterThan(8); // branches
    expect(c[Energy.Acid].lines).toBeGreaterThan(2); // drops hanging
    expect(c[Energy.Acid].dots).toBe(c[Energy.Acid].lines);
  });

  it('reduced motion: Fire’s embers halve; Lightning’s branches are fewer', () => {
    const n = (e: number, rm: boolean) => {
      const k = new Count();
      drawStreamEnergy(streamSnap(e), SNAP_HEADER, 1.3, 1, rm, k);
      return k;
    };
    expect(n(Energy.Fire, false).dots - n(Energy.Fire, true).dots).toBe(EMBERS / 2);
    expect(n(Energy.Lightning, true).lines).toBeLessThan(n(Energy.Lightning, false).lines);
  });

  it('Lightning arcs are thin, drawn for at least 3 frames, and ramp from 0 instead of stepping', () => {
    const s = new Float64Array(SNAP_SIZE);
    const sr = 48000;
    s[SNAP_FX_BASE + FX.arcCount] = 1;
    const p = SNAP_FX_BASE + FX.arcs;
    s[p] = 0;
    s[p + 1] = 0;
    s[p + 2] = 0.12;
    s[p + 3] = 0.05;
    s[p + 4] = 10 * sr;
    s[p + 5] = 1;
    const levels: number[] = [];
    let w = 0;
    for (let f = 0; f < 20; f++) {
      s[SH.time] = 10 * sr + (f / 60) * sr;
      const k = new Count();
      drawEnergyFx(s, sr, 1, false, k);
      levels.push(k.I.length ? Math.max(...k.I) : 0);
      w = Math.max(w, k.maxW);
    }
    expect(w).toBeLessThanOrEqual(0.003); // thin
    const shown = levels.filter((l) => l > 0.02).length;
    expect(shown).toBeGreaterThanOrEqual(3);
    expect(shown).toBeLessThanOrEqual(Math.ceil(ARC_SHOW_S * 60) + 1);
    expect(levels[0]).toBeLessThan(0.05); // starts dark
    for (let f = 1; f < levels.length; f++) expect(Math.abs(levels[f] - levels[f - 1])).toBeLessThan(0.45); // no steps
  });

  it('pools ripple (rings), stilled to one ring under reduced motion', () => {
    const s = new Float64Array(SNAP_SIZE);
    s[SH.time] = 48000 * 3;
    s[SNAP_FX_BASE + FX.poolCount] = 1;
    s[SNAP_FX_BASE + FX.pools + 2] = 0.03;
    const a = new Count();
    drawEnergyFx(s, 48000, 1, false, a);
    const b = new Count();
    drawEnergyFx(s, 48000, 1, true, b);
    expect(a.rings).toBe(2);
    expect(b.rings).toBe(1);
  });
});

/** Lit-pixel masks (luminance only: colour can't tell them apart) for each energy on one chip, at the same moment. */
type Painter = (f: VideoFrame) => { data: ArrayLike<number>; width: number; height: number } | null;

function masks(paint: () => Painter): Uint8Array[] {
  return [0, 1, 2, 3].map((e) => {
    const rig = new FrameRig({ streamEnergy: e, autoBang: false }, 6.2);
    const p = paint();
    let pic: ReturnType<Painter> = null;
    for (let k = 0; k < 4; k++) pic = p(rig.next({}, 1 / 60));
    const m = new Uint8Array(pic!.width * pic!.height);
    for (let i = 0; i < m.length; i++) {
      const L = 0.3 * pic!.data[i * 4] + 0.59 * pic!.data[i * 4 + 1] + 0.11 * pic!.data[i * 4 + 2];
      m[i] = L > 40 ? 1 : 0;
    }
    return m;
  });
}
const differ = (a: Uint8Array, b: Uint8Array) => {
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
};

describe('every CPU video chip draws the four energies as different shapes', () => {
  const chips: Array<{ name: string; make: () => Painter }> = [
    {
      name: 'Prism',
      make: () => {
        const p = new PrismPPU();
        let rgba = new Uint8Array(4);
        return (f) => {
          p.build(f);
          if (rgba.length !== p.W * p.H * 4) rgba = new Uint8Array(p.W * p.H * 4);
          resolveRGBA(p, rgba);
          return { data: rgba, width: p.W, height: p.H };
        };
      },
    },
    {
      name: 'Copper',
      make: () => {
        const list = new CopperList();
        const prog = newCopperProgram();
        const sig = new FrameSignals();
        let px = new Uint8Array(4);
        return (f) => {
          readCopperProgram(f.memory, prog);
          sig.update(f);
          list.build(f, prog, sig);
          const n = list.width * list.lines * 4;
          if (px.length !== n) px = new Uint8Array(n);
          list.paint(px);
          return { data: px, width: list.width, height: list.lines };
        };
      },
    },
    {
      name: 'Silt',
      make: () => {
        const lcd = new SiltLcd();
        const table = newSiltTable();
        const sig = new FrameSignals();
        return (f) => {
          readSiltTable(f.memory, table);
          sig.update(f);
          lcd.build(f, table, sig);
          const out = new Uint8Array(lcd.w * lcd.h * 4);
          for (let i = 0; i < lcd.w * lcd.h; i++) out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = Math.min(255, lcd.disp[i] * 100);
          return { data: out, width: lcd.w, height: lcd.h };
        };
      },
    },
    {
      name: 'Cathode',
      make: () => {
        const b = new CathodeBeam();
        const ref = new CathodeRef(213, 120);
        return (f) => {
          b.build(f);
          ref.frame(b, f);
          return { data: ref.rgba, width: ref.W, height: ref.H };
        };
      },
    },
    {
      name: 'Glyph',
      make: () => {
        const px = new GlyphPixels();
        return (f) => {
          px.frame(f);
          return px.bw ? { data: px.cur, width: px.bw, height: px.bh } : null;
        };
      },
    },
  ];
  for (const c of chips) {
    it(c.name, () => {
      const m = masks(c.make);
      const n = m[0].length;
      const minDiff = Math.max(4, Math.round(n * 0.0002));
      for (const e of [Energy.Fire, Energy.Lightning, Energy.Acid]) expect(differ(m[Energy.Plasma], m[e]), `${c.name} energy ${e} vs Plasma`).toBeGreaterThan(minDiff);
      expect(differ(m[Energy.Fire], m[Energy.Lightning])).toBeGreaterThan(minDiff);
      expect(differ(m[Energy.Fire], m[Energy.Acid])).toBeGreaterThan(minDiff);
      expect(differ(m[Energy.Lightning], m[Energy.Acid])).toBeGreaterThan(minDiff);
    });
  }
});
