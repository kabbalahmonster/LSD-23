/**
 * Reference flash analyser in JavaScript (design/24-test-plan.md §Safe Light, "Testing").
 * Uses exactly the same definition and cell math as the GPU Safe Light (safelight-math.ts), over
 * recorded RGBA frames. Also drives the Canvas 2D fallback's Safe Light.
 *
 * SAFETY ISOLATION: imports nothing from chips or Working Memory.
 */
import {
  SL_COLS,
  SL_ROWS,
  SL_CELLS,
  AREA_LIMIT,
  FLASHES_LIMIT,
  newCellState,
  resetCellState,
  srgbToLinear,
  updateCells,
  type CellState,
} from './safelight-math';

/** A recorded frame: sRGB-encoded RGBA bytes, row-major, top row first. */
export interface RecordedFrame {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

/** 256-entry sRGB byte → linear table. */
const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) LIN[i] = srgbToLinear(i / 255);

/** Average linear colour per cell → relative luminance and redness, written into lum/red (SL_CELLS). */
export function cellsFromFrame(f: RecordedFrame, lum: Float32Array, red: Float32Array, cols = SL_COLS, rows = SL_ROWS): void {
  cellsRGB(f, null, cols, rows, lum, red);
}

/**
 * Average linear colour per cell, as (R, G, B) triples in `rgb` (SL_CELLS × 3), × `gain`. The same samples as
 * cellsFromFrame, so lumLinear/rednessLinear of a triple are exactly that function's values.
 */
export function cellsRGBFromFrame(f: RecordedFrame, rgb: Float32Array, gain = 1): void {
  cellsRGB(f, rgb, SL_COLS, SL_ROWS, null, null, gain);
}

function cellsRGB(f: RecordedFrame, rgb: Float32Array | null, cols: number, rows: number, lum: Float32Array | null, red: Float32Array | null, gain = 1): void {
  const { width: w, height: h, data } = f;
  for (let cy = 0; cy < rows; cy++) {
    const y0 = Math.floor((cy * h) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * h) / rows));
    for (let cx = 0; cx < cols; cx++) {
      const x0 = Math.floor((cx * w) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * w) / cols));
      let R = 0;
      let G = 0;
      let B = 0;
      let n = 0;
      // Sample at most 8 × 8 points per cell (the GPU uses a fixed 4 × 4 tap grid; both are averages).
      const sx = Math.max(1, Math.floor((x1 - x0) / 8));
      const sy = Math.max(1, Math.floor((y1 - y0) / 8));
      for (let y = y0; y < y1; y += sy) {
        let o = (y * w + x0) * 4;
        for (let x = x0; x < x1; x += sx, o += 4 * sx) {
          R += LIN[data[o] | 0];
          G += LIN[data[o + 1] | 0];
          B += LIN[data[o + 2] | 0];
          n++;
        }
      }
      const c = cy * cols + cx;
      R /= n;
      G /= n;
      B /= n;
      if (rgb) {
        rgb[c * 3] = R * gain;
        rgb[c * 3 + 1] = G * gain;
        rgb[c * 3 + 2] = B * gain;
      }
      if (lum && red) cellValues(R, G, B, lum, red, c);
    }
  }
}

/** Luminance and redness of an averaged linear colour. Same formula as the GPU analysis pass. */
export function cellValues(R: number, G: number, B: number, lum: Float32Array, red: Float32Array, c: number): void {
  lum[c] = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const s = R + G + B;
  red[c] = s > 1e-6 && R / s >= 0.8 ? Math.max(0, R - G - B) : 0;
}

/** Streaming analyser: push frames (or precomputed cells) with their frame interval. */
export class FlashAnalyser {
  readonly state: CellState = newCellState();
  readonly lum = new Float32Array(SL_CELLS);
  readonly red = new Float32Array(SL_CELLS);
  flashesLimit: number;
  areaLimit: number;
  /** Fraction of cells flashing at the last push. */
  fraction = 0;

  constructor(flashesLimit = FLASHES_LIMIT, areaLimit = AREA_LIMIT) {
    this.flashesLimit = flashesLimit;
    this.areaLimit = areaLimit;
  }

  reset(): void {
    resetCellState(this.state);
    this.fraction = 0;
  }

  pushFrame(f: RecordedFrame, dt: number): number {
    cellsFromFrame(f, this.lum, this.red);
    return this.pushCells(this.lum, this.red, dt);
  }

  /** `lum`/`red` hold SL_CELLS values computed by `cellValues`. */
  pushCells(lum: ArrayLike<number>, red: ArrayLike<number>, dt: number): number {
    this.fraction = updateCells(this.state, lum, red, dt, this.flashesLimit);
    return this.fraction;
  }

  /** Over the limit (Safe Light would engage)? */
  get exceeded(): boolean {
    return this.fraction > this.areaLimit;
  }
}

export interface AnalysisResult {
  frames: number;
  /** Worst flashing-cell fraction seen. */
  maxFraction: number;
  /** Frames where more than AREA_LIMIT of the cells had reached the flash limit. */
  flaggedFrames: number;
  /** True if no frame went over the limit. */
  passes: boolean;
  perFrame: Float32Array;
}

/** Analyse a recorded sequence at a fixed frame rate. */
export function analyseFrames(frames: Iterable<RecordedFrame>, fps = 60, flashesLimit = FLASHES_LIMIT, areaLimit = AREA_LIMIT): AnalysisResult {
  const a = new FlashAnalyser(flashesLimit, areaLimit);
  const per: number[] = [];
  let max = 0;
  let flagged = 0;
  for (const f of frames) {
    const fr = a.pushFrame(f, 1 / fps);
    per.push(fr);
    if (fr > max) max = fr;
    if (fr > areaLimit) flagged++;
  }
  return { frames: per.length, maxFraction: max, flaggedFrames: flagged, passes: flagged === 0, perFrame: Float32Array.from(per) };
}
