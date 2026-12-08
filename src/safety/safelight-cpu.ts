/**
 * Safe Light in JavaScript: the whole pipeline (analysis → state → engagement → blend) on the CPU.
 * Used by the Canvas 2D fallback and as the reference for the GPU path in tests.
 *
 * SAFETY ISOLATION: imports nothing from chips or Working Memory.
 */
import { FlashAnalyser, cellsFromFrame, type RecordedFrame } from './flash-analyser';
import { SL_CELLS, blendWeight, limitsFor, limiterEngaged, nextEngage, srgbToLinear, type SafeLightSettings } from './safelight-math';

/** sRGB byte → linear light (the same curve as relLuminance, tabulated for per-pixel use). */
const LIN8 = new Float64Array(256);
for (let i = 0; i < 256; i++) LIN8[i] = srgbToLinear(i / 255);

export class SafeLightCpu {
  readonly analyser = new FlashAnalyser();
  /** Engagement 0..1 (the GPU keeps this in its 1 × 1 reduction texture). */
  engage = 0;
  settings: SafeLightSettings = { enabled: true, reducedMotion: false };
  private lum = new Float32Array(SL_CELLS);
  private red = new Float32Array(SL_CELLS);

  setSettings(s: SafeLightSettings): void {
    this.settings = { ...s };
    const l = limitsFor(s);
    this.analyser.flashesLimit = l.flashes;
    this.analyser.areaLimit = l.area;
  }

  /** Analyse the chip's image (before display) and update engagement. Returns engagement. */
  analyse(frame: RecordedFrame, dt: number): number {
    cellsFromFrame(frame, this.lum, this.red);
    return this.analyseCells(this.lum, this.red, dt);
  }

  analyseCells(lum: ArrayLike<number>, red: ArrayLike<number>, dt: number): number {
    const f = this.analyser.pushCells(lum, red, dt);
    const on = this.settings.enabled && limiterEngaged(f, this.analyser.areaLimit);
    this.engage = this.settings.enabled ? nextEngage(this.engage, on, dt) : 0;
    return this.engage;
  }

  /** Uniform blend weight for renderers that can only blend whole frames (Canvas 2D globalAlpha). */
  uniformWeight(dt: number): number {
    // Worst case |Δ| = 1 gives the strictest weight; the low-pass term dominates anyway.
    return blendWeight(0, 1, dt, this.engage);
  }

  /**
   * Per-pixel final pass: out = prev + (cur − prev) × w, with w from each pixel's luminance change.
   * `prev` is the previous OUTPUT. Arrays are RGBA bytes.
   */
  blendRGBA(prev: ArrayLike<number>, cur: ArrayLike<number>, out: Uint8Array | Uint8ClampedArray, dt: number): void {
    const e = this.engage;
    const n = out.length;
    if (e <= 0) {
      for (let i = 0; i < n; i++) out[i] = cur[i];
      return;
    }
    for (let i = 0; i < n; i += 4) {
      const lp = 0.2126 * LIN8[prev[i] | 0] + 0.7152 * LIN8[prev[i + 1] | 0] + 0.0722 * LIN8[prev[i + 2] | 0];
      const lc = 0.2126 * LIN8[cur[i] | 0] + 0.7152 * LIN8[cur[i + 1] | 0] + 0.0722 * LIN8[cur[i + 2] | 0];
      const w = blendWeight(lp, lc, dt, e);
      out[i] = step8(prev[i], cur[i], w);
      out[i + 1] = step8(prev[i + 1], cur[i + 1], w);
      out[i + 2] = step8(prev[i + 2], cur[i + 2], w);
      out[i + 3] = 255;
    }
  }
}

/** 8-bit blend step that always moves at least one level toward the target (no stuck pixels). */
export function step8(prev: number, cur: number, w: number): number {
  const d = (cur - prev) * w;
  if (d === 0) return prev;
  const m = Math.abs(d) < 1 ? Math.sign(d) : d;
  return Math.round(prev + m);
}
