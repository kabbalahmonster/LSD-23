/**
 * The output guard (Session 5, safelight-math.ts "The output guard"): Safe Light's OUTPUT never goes over the flash
 * limit, judged by the reference analyser from the very first frame, including the cases that used to get through:
 * a strobe starting from cold, a 2.5–3.1 Hz square wave at full engagement, and an aliased strobe at an uneven
 * frame rate that lets the limiter release and re-engage (the "1 run in 45" excursion).
 *
 * LSD_SEEDS raises the number of randomised runs (default 40; Session 5 ran 200).
 */
import { describe, it, expect } from 'vitest';
import { SafeLightCpu } from './safelight-cpu';
import { FlashAnalyser, type RecordedFrame } from './flash-analyser';
import { RM_AREA_LIMIT, RM_FLASHES_LIMIT } from './safelight-math';

const W = 64;
const H = 36;
const SEEDS = Number((globalThis as { process?: { env?: Record<string, string> } }).process?.env?.LSD_SEEDS ?? 40);

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

const solid = (r: number, g: number, b: number): Uint8Array => {
  const d = new Uint8Array(W * H * 4);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
    d[i + 3] = 255;
  }
  return d;
};
const WHITE = solid(255, 255, 255);
const BLACK = solid(0, 0, 0);
const RED = solid(160, 0, 0);

interface Run {
  flagged: number;
  max: number;
  identical: boolean;
}

/** Drive Safe Light with `input(t, i)` at frame intervals `dts`; judge the output from frame 0. */
function run(input: (t: number, i: number) => Uint8Array, dts: number[], opts: { reduced?: boolean; enabled?: boolean } = {}): Run {
  const sl = new SafeLightCpu();
  sl.setSettings({ enabled: opts.enabled ?? true, reducedMotion: opts.reduced ?? false });
  const judge = opts.reduced ? new FlashAnalyser(RM_FLASHES_LIMIT, RM_AREA_LIMIT) : new FlashAnalyser();
  let prev = new Uint8Array(W * H * 4);
  let t = 0;
  let flagged = 0;
  let max = 0;
  let identical = true;
  for (let i = 0; i < dts.length; i++) {
    t += dts[i];
    const cur = input(t, i);
    const out = new Uint8Array(W * H * 4);
    sl.protect(prev, cur, out, W, H, dts[i]);
    for (let k = 0; k < out.length && identical; k++) if (out[k] !== cur[k]) identical = false;
    const f = judge.pushFrame({ width: W, height: H, data: out } as RecordedFrame, dts[i]);
    if (f > judge.areaLimit) flagged++;
    max = Math.max(max, f);
    prev = out;
  }
  return { flagged, max, identical };
}

const square = (hz: number, on = WHITE, off = BLACK) => (t: number) => (Math.floor(t * hz * 2) % 2 === 0 ? on : off);
const steady = (n: number, dt = 1 / 60) => new Array<number>(n).fill(dt);
const jitter = (seed: number, n: number) => {
  const r = lcg(seed);
  return Array.from({ length: n }, () => 1 / 60 + r() * (1 / 8 - 1 / 60)); // 8–60 fps, like SwiftShader under load
};

describe('Safe Light output guard: the output never goes over the limit', () => {
  it('full-screen square waves from 2 to 12 Hz, from cold, at 60 fps', () => {
    for (const hz of [2, 2.5, 2.8, 3, 3.2, 3.5, 4, 5, 6, 8, 10, 12]) {
      const r = run(square(hz), steady(300));
      expect(r.flagged, `${hz} Hz`).toBe(0);
    }
  }, 120_000);

  it(`an 8 Hz strobe at an uneven 8–60 fps, ${SEEDS} seeds (the aliasing that released and re-engaged the limiter)`, () => {
    let bad = 0;
    for (let s = 1; s <= SEEDS; s++) if (run(square(8), jitter(s, 160)).flagged > 0) bad++;
    expect(bad).toBe(0);
  }, 300_000);

  it(`random patches flickering at random rates over part of the screen, ${SEEDS} seeds`, () => {
    let bad = 0;
    for (let s = 1; s <= SEEDS; s++) {
      const r = lcg(1000 + s);
      // 6 × 4 blocks, each with its own rate (1–12 Hz) and phase, about half of them active.
      const rates = Array.from({ length: 24 }, () => (r() < 0.5 ? 1 + r() * 11 : 0));
      const phase = rates.map(() => r());
      const buf = new Uint8Array(W * H * 4);
      const input = (t: number) => {
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const b = Math.floor(y / 9) * 6 + Math.min(5, Math.floor(x / 11));
            const on = rates[b] > 0 && Math.floor((t + phase[b]) * rates[b] * 2) % 2 === 0;
            const o = (y * W + x) * 4;
            buf[o] = on ? 240 : 8;
            buf[o + 1] = on ? (b % 3 === 0 ? 0 : 240) : 8;
            buf[o + 2] = on ? (b % 3 === 0 ? 0 : 240) : 8;
            buf[o + 3] = 255;
          }
        return buf;
      };
      if (run(input, s % 2 ? jitter(s, 160) : steady(160)).flagged > 0) bad++;
    }
    expect(bad).toBe(0);
  }, 300_000);

  it('saturated-red flashes are held too', () => {
    expect(run(square(5, RED, BLACK), steady(240)).flagged).toBe(0);
    expect(run(square(8, RED, BLACK), jitter(7, 160)).flagged).toBe(0);
  }, 60_000);

  it('reduced motion: its stricter limit (2 per second over 10%) holds as well', () => {
    for (const hz of [1.5, 2.5, 4, 8]) expect(run(square(hz), steady(240), { reduced: true }).flagged, `${hz} Hz`).toBe(0);
  }, 60_000);

  it('leaves what is allowed alone: slow full-screen flashes, and fast flicker over a small area, pass unchanged', () => {
    expect(run(square(1.5), steady(240)).identical).toBe(true);
    const buf = new Uint8Array(W * H * 4);
    const small = (t: number) => {
      const on = Math.floor(t * 20) % 2 === 0;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const o = (y * W + x) * 4;
          const v = on && x < 16 && y < 9 ? 255 : 0;
          buf[o] = buf[o + 1] = buf[o + 2] = v;
          buf[o + 3] = 255;
        }
      return buf;
    };
    const r = run(small, steady(240));
    expect(r.max).toBeGreaterThan(0); // the small block really flashes…
    expect(r.flagged).toBe(0);
    expect(r.identical).toBe(true); // …and nothing touched it
  }, 60_000);

  it('off in settings means off: the strobe goes straight through (and is flagged)', () => {
    const r = run(square(8), steady(120), { enabled: false });
    expect(r.identical).toBe(true);
    expect(r.flagged).toBeGreaterThan(0);
  });
});
