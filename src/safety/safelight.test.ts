import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { analyseFrames, type RecordedFrame } from './flash-analyser';
import { SafeLightCpu } from './safelight-cpu';
import {
  AGE_SLOTS,
  SL_CELLS,
  newCellState,
  relLuminance,
  trackStep,
  updateCells,
  blendWeight,
  nextEngage,
  srgbToLinear,
} from './safelight-math';

const W = 64;
const H = 36;

/** sRGB byte for a linear value. */
function enc(lin: number): number {
  const c = lin <= 0.0031308 ? lin * 12.92 : 1.055 * Math.pow(lin, 1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(1, c)) * 255);
}

function frame(fill: (x: number, y: number) => [number, number, number]): RecordedFrame {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [r, g, b] = fill(x, y);
      const o = (y * W + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
  return { width: W, height: H, data };
}

function* seq(n: number, f: (i: number) => RecordedFrame): Generator<RecordedFrame> {
  for (let i = 0; i < n; i++) yield f(i);
}

const WHITE = frame(() => [255, 255, 255]);
const BLACK = frame(() => [0, 0, 0]);

/** Square-wave strobe at `hz` (60 fps). */
const strobe = (hz: number, on = WHITE, off = BLACK) => (i: number) => (Math.floor((i / 60) * hz * 2) % 2 === 0 ? on : off);

describe('flash analyser (reference, WCAG 2.3.1 definition)', () => {
  it('flags a 5 Hz full-screen flash', () => {
    const r = analyseFrames(seq(180, strobe(5)), 60);
    expect(r.passes).toBe(false);
    expect(r.maxFraction).toBe(1);
  });

  it('passes a 2 Hz full-screen flash (under 3 per second)', () => {
    const r = analyseFrames(seq(240, strobe(2)), 60);
    expect(r.passes).toBe(true);
  });

  it('passes slow fades', () => {
    // 0.5 Hz sine fade between black and white.
    const r = analyseFrames(
      seq(360, (i) => {
        const v = enc(0.5 + 0.5 * Math.sin((i / 60) * Math.PI * 2 * 0.5));
        return frame(() => [v, v, v]);
      }),
      60,
    );
    expect(r.passes).toBe(true);
    expect(r.maxFraction).toBe(0);
  });

  it('passes small-area flicker', () => {
    // A small block (~6% of the screen) flickering at 10 Hz.
    const r = analyseFrames(
      seq(180, (i) => {
        const on = Math.floor((i / 60) * 20) % 2 === 0;
        return frame((x, y) => (on && x < 16 && y < 9 ? [255, 255, 255] : [0, 0, 0]));
      }),
      60,
    );
    expect(r.maxFraction).toBeGreaterThan(0);
    expect(r.passes).toBe(true);
  });

  it('counts saturated-red flashes even when the luminance change is small', () => {
    const red = enc(0.3); // linear R 0.3 → luminance 0.064, under the 0.1 luminance threshold
    const redFrame = frame(() => [red, 0, 0]);
    const r = analyseFrames(seq(180, strobe(5, redFrame, BLACK)), 60);
    expect(relLuminance(red / 255, 0, 0)).toBeLessThan(0.1);
    expect(r.passes).toBe(false);
    // A grey of the same luminance is not a flash.
    const g = enc(relLuminance(red / 255, 0, 0));
    const grey = frame(() => [g, g, g]);
    expect(analyseFrames(seq(180, strobe(5, grey, BLACK)), 60).passes).toBe(true);
  });

  it('ignores flicker where the darker state is at or above 0.80', () => {
    const a = enc(0.85);
    const bright = frame(() => [a, a, a]);
    expect(analyseFrames(seq(180, strobe(8, WHITE, bright)), 60).passes).toBe(true);
  });
});

describe('Safe Light state math (CPU port of the shader)', () => {
  it('trackStep is a hysteresis extreme tracker', () => {
    const o = [0, 0, 0];
    trackStep(0, 1, 0.5, 0.1, true, o); // rising: follow max
    expect(o).toEqual([0.5, 1, 0]);
    trackStep(0.5, 1, 0.45, 0.1, true, o); // small dip: nothing
    expect(o).toEqual([0.5, 1, 0]);
    trackStep(0.5, 1, 0.3, 0.1, true, o); // fall ≥ 0.1: transition
    expect(o).toEqual([0.3, -1, 1]);
    trackStep(0.3, -1, 0.1, 0.1, true, o); // follow min
    expect(o).toEqual([0.1, -1, 0]);
    trackStep(0.1, -1, 0.25, 0.1, true, o); // rise ≥ 0.1: transition
    expect(o).toEqual([0.25, 1, 1]);
  });

  it('ages transitions and counts only the last second', () => {
    const s = newCellState();
    const lum = new Float32Array(SL_CELLS);
    const red = new Float32Array(SL_CELLS);
    let frac = 0;
    // 7 segments = 6 transitions within 0.7 s on every cell → flashing (the first rise from the
    // initial state is not a transition).
    for (let i = 0; i < 42; i++) {
      lum.fill(Math.floor(i / 6) % 2 === 0 ? 1 : 0);
      frac = updateCells(s, lum, red, 1 / 60);
    }
    expect(frac).toBe(1);
    // Steady for 1.1 s: everything ages out.
    for (let i = 0; i < 66; i++) frac = updateCells(s, lum, red, 1 / 60);
    expect(frac).toBe(0);
    expect(s.ages.length).toBe(SL_CELLS * AGE_SLOTS);
  });

  it('engagement rises fast and releases slowly', () => {
    let e = 0;
    for (let i = 0; i < 6; i++) e = nextEngage(e, true, 1 / 60);
    expect(e).toBe(1);
    e = nextEngage(e, false, 1 / 60);
    expect(e).toBeGreaterThan(0.95);
    expect(blendWeight(0, 1, 1 / 60, 0)).toBe(1);
    expect(blendWeight(0, 1, 1 / 60, 1)).toBeLessThan(0.03);
  });

  it('turns a 5 Hz full-screen strobe into a fade that passes the analyser, from its very first frame', () => {
    const sl = new SafeLightCpu();
    const outFrames: RecordedFrame[] = [];
    let prev = new Uint8Array(W * H * 4);
    let maxStep = 0;
    for (let i = 0; i < 300; i++) {
      const cur = strobe(5)(i);
      const out = new Uint8Array(W * H * 4);
      sl.protect(prev, cur.data, out, W, H, 1 / 60);
      if (i > 0) {
        const d = Math.abs(relLuminance(out[0] / 255, out[1] / 255, out[2] / 255) - relLuminance(prev[0] / 255, prev[1] / 255, prev[2] / 255));
        // The first flashes (before 3 per second are reached) pass through untouched by design.
        if (sl.engage >= 1) maxStep = Math.max(maxStep, d);
      }
      outFrames.push({ width: W, height: H, data: out });
      prev = out;
    }
    expect(maxStep).toBeLessThan(0.1);
    // The whole output, onset included: the output guard holds the flash that would have made it 3 per second
    // (before Session 5 only the steady state passed; the onset went to 100% of cells for ~0.6 s).
    const r = analyseFrames(outFrames, 60);
    expect(r.passes).toBe(true);
    expect(analyseFrames(outFrames.slice(60), 60).passes).toBe(true);
  });

  it('leaves non-flashing content untouched', () => {
    const sl = new SafeLightCpu();
    let prev = new Uint8Array(W * H * 4);
    for (let i = 0; i < 120; i++) {
      const v = enc(0.5 + 0.5 * Math.sin(i / 30));
      const cur = frame(() => [v, v, v]);
      const out = new Uint8Array(W * H * 4);
      sl.protect(prev, cur.data, out, W, H, 1 / 60);
      expect(out[0]).toBe(v);
      prev = out;
    }
    expect(sl.engage).toBe(0);
  });

  it('never engages when disabled in settings', () => {
    const sl = new SafeLightCpu();
    sl.setSettings({ enabled: false, reducedMotion: false });
    for (let i = 0; i < 120; i++) sl.analyse(strobe(8)(i), 1 / 60);
    expect(sl.engage).toBe(0);
  });

  it('reduced motion is stricter', () => {
    const a = new SafeLightCpu();
    const b = new SafeLightCpu();
    b.setSettings({ enabled: true, reducedMotion: true });
    for (let i = 0; i < 180; i++) {
      const f = strobe(2.5)(i);
      a.analyse(f, 1 / 60);
      b.analyse(f, 1 / 60);
    }
    expect(a.engage).toBe(0);
    expect(b.engage).toBeGreaterThan(0);
  });

  it('srgb linearisation matches the reference curve', () => {
    expect(srgbToLinear(1)).toBeCloseTo(1, 6);
    expect(srgbToLinear(0.5)).toBeCloseTo(0.214, 3);
  });
});

describe('isolation (rule 10)', () => {
  it('Safe Light and the analyser import nothing from chips or memory', () => {
    const dir = join(__dirname);
    const files = readdirSync(dir).filter((f) => /^(safelight|flash-analyser)/.test(f) && f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) {
      const src = readFileSync(join(dir, f), 'utf8');
      const imports = [...src.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
      for (const i of imports) {
        if (f.endsWith('.test.ts') && i.startsWith('node:')) continue;
        if (f.endsWith('.test.ts') && i === 'vitest') continue;
        expect(i.startsWith('./'), `${f} imports ${i}`).toBe(true);
        expect(/chips|memory/.test(i), `${f} imports ${i}`).toBe(false);
      }
    }
  });
});
