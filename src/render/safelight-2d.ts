/**
 * Safe Light for the Canvas 2D fallback, applied by the render host (rule 10: "Safety sits after the
 * sockets"; 24 §Safe Light: "Canvas 2D fallback: applies the same logic in JavaScript").
 *
 * The chip (Glyph 2D) draws its whole picture, glow included, into a work canvas the host owns. The host
 * reads it back, protects it here, puts it back and scales it to the screen: the last thing before
 * present, and nothing is drawn after it. No chip code imports or calls Safe Light.
 *
 * SafeLight2D is the DOM-free half (testable in Node); Fallback2D is the canvas plumbing.
 */
import { SafeLightCpu } from '../safety/safelight-cpu';
import type { SafeLightSettings } from '../safety/safelight-math';
import { cellsFromFrame } from '../safety/flash-analyser';
import { SL_CELLS } from '../safety/safelight-math';
import type { QualityProfile } from './quality';
import type { VideoFrame, VideoChipStats } from '../chips/video/types';
import { Glyph2D } from '../chips/video/glyph/canvas2d';

/** Protects RGBA frames in place, keeping the last output (Safe Light blends from what was shown). */
export class SafeLight2D {
  readonly safe = new SafeLightCpu();
  /** The last protected output. */
  private prev = new Uint8ClampedArray(0);
  private w = 0;
  private h = 0;
  /** Diagnostics (filled when `debug`): cells of the chip's picture and of what is shown. */
  debug = false;
  readonly inLum = new Float32Array(SL_CELLS);
  readonly inRed = new Float32Array(SL_CELLS);
  readonly outLum = new Float32Array(SL_CELLS);
  readonly outRed = new Float32Array(SL_CELLS);

  setSettings(s: { safeLight: boolean; reducedMotion: boolean }): void {
    const ss: SafeLightSettings = { enabled: s.safeLight, reducedMotion: s.reducedMotion };
    this.safe.setSettings(ss);
  }

  /** Protect `rgba` (w × h, sRGB bytes) in place, `dt` seconds after the last frame shown. Returns the engagement. */
  protect(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, dt: number): number {
    if (w !== this.w || h !== this.h || this.prev.length !== w * h * 4) {
      // A new size starts from black (as a resize always has); the analysis state carries on.
      this.w = w;
      this.h = h;
      this.prev = new Uint8ClampedArray(w * h * 4);
      for (let i = 3; i < this.prev.length; i += 4) this.prev[i] = 255;
    }
    if (this.debug) cellsFromFrame({ width: w, height: h, data: rgba }, this.inLum, this.inRed);
    const e = this.safe.protect(this.prev, rgba, this.prev, w, h, dt);
    rgba.set(this.prev);
    if (this.debug) cellsFromFrame({ width: w, height: h, data: rgba }, this.outLum, this.outRed);
    return e;
  }

  state(): [number, number] {
    return [this.safe.analyser.fraction, this.safe.engage];
  }
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * The 2D path: Glyph 2D draws into a work canvas at about 16 px per cell (8 on quality 3 and 4: Safe Light
 * runs per pixel in JavaScript), Safe Light protects it, and it is scaled to the screen without smoothing.
 */
export class Fallback2D {
  readonly chip = new Glyph2D();
  readonly light = new SafeLight2D();
  private work: OffscreenCanvas | HTMLCanvasElement;
  private wctx: Ctx2D;
  private cellPx = 16;
  /**
   * Drawn into the chip's picture after the chip and before Safe Light (the host's off-screen glints, 26 N1).
   * Gets the work context and its size in pixels.
   */
  overlay: ((ctx: Ctx2D, w: number, h: number) => void) | null = null;
  private w = 1;
  private h = 1;

  constructor(private screen: Ctx2D) {
    if (typeof OffscreenCanvas !== 'undefined') this.work = new OffscreenCanvas(1, 1);
    else {
      this.work = document.createElement('canvas');
      this.work.width = this.work.height = 1;
    }
    this.wctx = this.work.getContext('2d', { alpha: false, willReadFrequently: true }) as Ctx2D;
  }

  setQuality(q: QualityProfile): void {
    this.chip.setQuality(q);
    this.cellPx = q.level >= 3 ? 8 : 16;
  }
  setSettings(s: { safeLight: boolean; reducedMotion: boolean }): void {
    this.light.setSettings(s);
  }
  resize(w: number, h: number): void {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
  }
  setGhost(f: VideoFrame | null, k: number): void {
    this.chip.setGhost(f, k);
  }
  stats(): VideoChipStats {
    return this.chip.stats();
  }
  safeLightState(): [number, number] {
    return this.light.state();
  }
  debugCells(inLum: Float32Array, inRed: Float32Array, outLum: Float32Array, outRed: Float32Array): void {
    inLum.set(this.light.inLum);
    inRed.set(this.light.inRed);
    outLum.set(this.light.outLum);
    outRed.set(this.light.outRed);
  }

  render(f: VideoFrame, dt: number): void {
    if (this.w !== f.screen.pxW || this.h !== f.screen.pxH) this.resize(f.screen.pxW, f.screen.pxH);
    const r = Math.min(1, this.cellPx / (Math.min(this.w, this.h) / 23));
    const ww = Math.max(1, Math.round(this.w * r));
    const wh = Math.max(1, Math.round(this.h * r));
    if (this.work.width !== ww || this.work.height !== wh) {
      this.work.width = ww;
      this.work.height = wh;
    }
    const o = this.screen;
    if (!this.chip.render(f, this.wctx, ww, wh)) {
      o.fillStyle = '#000';
      o.fillRect(0, 0, this.w, this.h);
      return;
    }
    this.overlay?.(this.wctx, ww, wh);
    // Safe Light, on the chip's whole picture: the last thing before present.
    const img = this.wctx.getImageData(0, 0, ww, wh);
    this.light.protect(img.data, ww, wh, dt);
    this.wctx.putImageData(img, 0, 0);
    o.globalCompositeOperation = 'source-over';
    o.globalAlpha = 1;
    o.imageSmoothingEnabled = false;
    o.drawImage(this.work as CanvasImageSource, 0, 0, this.w, this.h);
  }
}
