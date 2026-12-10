/**
 * Safe Light in JavaScript: the whole pipeline (analysis → state → engagement → output guard → blend) on the CPU.
 * Used by the Canvas 2D fallback, the 8-bit GPU fallback's state, and as the reference for the GPU path in tests.
 *
 * Per frame (`protect` does all of it):
 *  1. the chip's image is analysed and the INPUT tracker sets the engagement (fades start here);
 *  2. per cell, a weight from the engagement's low-pass, then the OUTPUT guard (safelight-math.ts): a cell one
 *     transition short of the limit may not make it while such cells are widespread;
 *  3. the blend, per cell and in linear light: out = prev + (cur − prev) × w, so each cell's mean moves on a line;
 *  4. what is now shown is analysed and the OUTPUT tracker updated (the guard's view of the screen).
 *
 * SAFETY ISOLATION: imports nothing from chips or Working Memory.
 */
import { FlashAnalyser, cellsRGBFromFrame, type RecordedFrame } from './flash-analyser';
import {
  SL_CELLS,
  SL_COLS,
  SL_ROWS,
  GUARD_AREA,
  blendWeight,
  cellCount,
  guardWeight,
  limitsFor,
  limiterEngaged,
  lumLinear,
  newCellState,
  nextEngage,
  rednessLinear,
  resetCellState,
  riskFraction,
  srgbToLinear,
  updateCells,
  type CellState,
  type SafeLightSettings,
} from './safelight-math';

/** sRGB byte → linear light (the same curve as relLuminance, tabulated for per-pixel use). */
const LIN8 = new Float64Array(256);
for (let i = 0; i < 256; i++) LIN8[i] = srgbToLinear(i / 255);

/** Linear light (0..1, in 1/65535 steps) → nearest sRGB byte. */
const ENC_N = 65535;
const ENC8 = new Uint8Array(ENC_N + 1);
for (let i = 0; i <= ENC_N; i++) {
  const l = i / ENC_N;
  const c = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
  ENC8[i] = Math.round(Math.max(0, Math.min(1, c)) * 255);
}

export interface ProtectGains {
  /** Gain on the chip image's cells for the input analysis (e.g. a glow the presenter will add). */
  inGain?: number;
  /** Gain the shown picture carries: a number, or a function of this frame's engagement. */
  outGain?: number | ((engage: number) => number);
}

export class SafeLightCpu {
  /** Input tracker (the chip's image). */
  readonly analyser = new FlashAnalyser();
  /** Output tracker (what was shown): the same state the reference analyser would hold for the screen. */
  readonly outState: CellState = newCellState();
  /** Engagement 0..1 (the GPU keeps this in its 1 × 1 reduction texture). */
  engage = 0;
  settings: SafeLightSettings = { enabled: true, reducedMotion: false };
  /** Per-cell weights of the last frame: 1 = the chip's image unchanged, 0 = held (the previous output). */
  readonly weights = new Float32Array(SL_CELLS).fill(1);
  /** Diagnostics of the last frame: cells the guard slowed or held, and the at-risk fraction it saw. */
  guarded = 0;
  risk = 0;
  private lum = new Float32Array(SL_CELLS);
  private red = new Float32Array(SL_CELLS);
  private curRGB = new Float32Array(SL_CELLS * 3);
  /** Cells of the last output as drawn (before any presenter gain). */
  private prevRGB = new Float32Array(SL_CELLS * 3);
  private pG = new Float32Array(SL_CELLS * 3);
  private cG = new Float32Array(SL_CELLS * 3);
  private hasPrev = false;
  private colCell = new Int16Array(0);
  private rowCell = new Int16Array(0);
  private cw = 0;
  private ch = 0;

  setSettings(s: SafeLightSettings): void {
    this.settings = { ...s };
    const l = limitsFor(s);
    this.analyser.flashesLimit = l.flashes;
    this.analyser.areaLimit = l.area;
  }

  /** Fresh state (a context restore, a picture that changed entirely). */
  reset(): void {
    this.analyser.reset();
    resetCellState(this.outState);
    this.engage = 0;
    this.hasPrev = false;
    this.weights.fill(1);
  }

  /** Analyse the chip's image (before display) and update engagement. Returns engagement. */
  analyse(frame: RecordedFrame, dt: number): number {
    cellsRGBFromFrame(frame, this.curRGB);
    this.splitCells(this.curRGB, this.lum, this.red);
    return this.analyseCells(this.lum, this.red, dt);
  }

  analyseCells(lum: ArrayLike<number>, red: ArrayLike<number>, dt: number): number {
    const f = this.analyser.pushCells(lum, red, dt);
    const on = this.settings.enabled && limiterEngaged(f, this.analyser.areaLimit);
    this.engage = this.settings.enabled ? nextEngage(this.engage, on, dt) : 0;
    return this.engage;
  }

  /**
   * This frame's per-cell weights (into `weights`), from the engagement and the output guard. `prevRGB` holds the
   * cells (mean linear RGB) of the previous output as shown, `curRGB` those of the chip's image as it would be
   * shown. Call after `analyseCells` for this frame.
   */
  plan(prevRGB: ArrayLike<number>, curRGB: ArrayLike<number>, dt: number): Float32Array {
    const w = this.weights;
    this.guarded = 0;
    if (!this.settings.enabled) {
      w.fill(1);
      return w;
    }
    const need = this.analyser.flashesLimit * 2 - 1;
    this.risk = riskFraction(this.outState, this.analyser.flashesLimit);
    const guardOn = this.risk > this.analyser.areaLimit * GUARD_AREA;
    const e = this.engage;
    for (let c = 0; c < SL_CELLS; c++) {
      const o = c * 3;
      const pR = prevRGB[o], pG = prevRGB[o + 1], pB = prevRGB[o + 2];
      const cR = curRGB[o], cG = curRGB[o + 1], cB = curRGB[o + 2];
      let k = blendWeight(lumLinear(pR, pG, pB), lumLinear(cR, cG, cB), dt, e);
      if (guardOn && cellCount(this.outState, c) >= need) {
        const g = guardWeight(k, pR, pG, pB, cR, cG, cB, this.outState, c);
        if (g < k) this.guarded++;
        k = g;
      }
      w[c] = k;
    }
    return w;
  }

  /** What was shown this frame (cells, mean linear RGB) after `dt`: updates the output tracker. */
  observe(shownRGB: ArrayLike<number>, dt: number): void {
    this.splitCells(shownRGB, this.lum, this.red);
    updateCells(this.outState, this.lum, this.red, dt, this.analyser.flashesLimit);
  }

  /**
   * The whole stage on RGBA bytes: analyse `cur`, plan, blend into `out` (which may be `prev`), observe the result.
   * `prev` is the previous OUTPUT. Returns the engagement.
   */
  protect(prev: ArrayLike<number>, cur: ArrayLike<number>, out: Uint8Array | Uint8ClampedArray, width: number, height: number, dt: number, gains: ProtectGains = {}): number {
    const inGain = gains.inGain ?? 1;
    cellsRGBFromFrame({ width, height, data: cur }, this.curRGB, inGain);
    this.splitCells(this.curRGB, this.lum, this.red);
    this.analyseCells(this.lum, this.red, dt);
    const og = gains.outGain;
    const g = typeof og === 'function' ? og(this.engage) : (og ?? 1);
    if (this.hasPrev) {
      const k = inGain > 0 ? g / inGain : g;
      for (let i = 0; i < this.pG.length; i++) {
        this.pG[i] = this.prevRGB[i] * g;
        this.cG[i] = this.curRGB[i] * k;
      }
      this.plan(this.pG, this.cG, dt);
    } else this.weights.fill(1);
    this.blendRGBA(prev, cur, out, width, height);
    cellsRGBFromFrame({ width, height, data: out }, this.prevRGB);
    this.hasPrev = true;
    for (let i = 0; i < this.pG.length; i++) this.pG[i] = this.prevRGB[i] * g;
    this.observe(this.pG, dt);
    return this.engage;
  }

  /** Uniform blend weight for renderers that can only blend whole frames (Canvas 2D globalAlpha). */
  uniformWeight(dt: number): number {
    // Worst case |Δ| = 1 gives the strictest weight; the low-pass term dominates anyway.
    return blendWeight(0, 1, dt, this.engage);
  }

  /**
   * Final pass with this frame's `weights`: per pixel, in linear light, out = prev + (cur − prev) × w of its cell.
   * An 8-bit pixel with w > 0 always moves at least one level toward the target (no stuck pixels).
   */
  blendRGBA(prev: ArrayLike<number>, cur: ArrayLike<number>, out: Uint8Array | Uint8ClampedArray, width: number, height: number): void {
    const n = out.length;
    this.cellTables(width, height);
    const wt = this.weights;
    const cc = this.colCell;
    const rc = this.rowCell;
    for (let y = 0; y < height; y++) {
      const row = rc[y] * SL_COLS;
      let i = y * width * 4;
      for (let x = 0; x < width && i < n; x++, i += 4) {
        const w = wt[row + cc[x]];
        if (w >= 1) {
          out[i] = cur[i];
          out[i + 1] = cur[i + 1];
          out[i + 2] = cur[i + 2];
        } else if (w <= 0) {
          out[i] = prev[i];
          out[i + 1] = prev[i + 1];
          out[i + 2] = prev[i + 2];
        } else {
          out[i] = step8(prev[i], cur[i], w);
          out[i + 1] = step8(prev[i + 1], cur[i + 1], w);
          out[i + 2] = step8(prev[i + 2], cur[i + 2], w);
        }
        out[i + 3] = 255;
      }
    }
  }

  /** Which cell each column and row belongs to: exactly cellsFromFrame's partition. */
  private cellTables(width: number, height: number): void {
    if (width === this.cw && height === this.ch) return;
    this.cw = width;
    this.ch = height;
    this.colCell = new Int16Array(width);
    this.rowCell = new Int16Array(height);
    for (let x = 0; x < width; x++) this.colCell[x] = Math.min(SL_COLS - 1, Math.max(0, Math.ceil(((x + 1) * SL_COLS) / width) - 1));
    for (let y = 0; y < height; y++) this.rowCell[y] = Math.min(SL_ROWS - 1, Math.max(0, Math.ceil(((y + 1) * SL_ROWS) / height) - 1));
  }

  private splitCells(rgb: ArrayLike<number>, lum: Float32Array, red: Float32Array): void {
    for (let c = 0; c < SL_CELLS; c++) {
      const R = rgb[c * 3], G = rgb[c * 3 + 1], B = rgb[c * 3 + 2];
      lum[c] = lumLinear(R, G, B);
      red[c] = rednessLinear(R, G, B);
    }
  }
}

/** 8-bit blend step in linear light that always moves at least one level toward the target (no stuck pixels). */
export function step8(prev: number, cur: number, w: number): number {
  const p = prev | 0;
  const c = cur | 0;
  if (p === c) return p;
  // 0 < w < 1 here, so l lies between two table values in [0, 1].
  const lp = LIN8[p];
  let v = ENC8[((lp + (LIN8[c] - lp) * w) * ENC_N + 0.5) | 0];
  if (v === p) v = c > p ? p + 1 : p - 1;
  return v;
}
