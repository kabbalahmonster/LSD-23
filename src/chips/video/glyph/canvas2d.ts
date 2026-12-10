/**
 * Glyph in Canvas 2D: the no-WebGL2 renderer (20 §3 "Fall back to a Canvas 2D version of Glyph").
 *
 * The rasteriser fills a cell grid; this paints it, 8 × 8 pixels per cell from the character ROM, into a
 * tiny RGBA buffer (a 16:9 screen is 41 × 23 cells = 328 × 184 px). Safe Light then runs on that buffer
 * in JavaScript, per pixel, BEFORE anything is shown (24: "Canvas 2D fallback: applies the same logic
 * in JavaScript"), and the protected buffer is scaled up without smoothing. A soft glow (the same
 * buffer, scaled with smoothing) is added on top and fades out whenever Safe Light is limiting, so the
 * limit holds for what is actually on screen.
 *
 * Cheap by construction: a few thousand cells and ~60 k pixels per frame, no getImageData readback.
 */
import { SafeLightCpu } from '../../../safety/safelight-cpu';
import { SL_COLS, SL_ROWS, SL_CELLS } from '../../../safety/safelight-math';
import type { QualityProfile } from '../../../render/quality';
import type { VideoFrame, VideoChipStats } from '../types';
import { Kind } from '../../../core/types';
import { GlyphRaster, GLYPH_PX, GP, CH, inkLevel, blinkExempt } from './raster';
import { GlyphCells } from './cells';
import type { FakeCrashLayer } from '../../../render/fake-crash';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function makeCanvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** MIRRORS the host's compose pass (uGhost = strength × 0.55). */
const GHOST_GAIN = 0.55;

/** sRGB byte → linear, as a table. */
const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const s = i / 255;
  LIN[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * The DOM-free half: rasterise, paint the cells into an RGBA buffer, run Safe Light on it. Testable in
 * Node, and reusable by the GPU Glyph (which can upload `out` or paint the same cells in a shader).
 */
export class GlyphPixels {
  /** Raster + live ROM + Crush/glitch/words (shared with the GPU chip). */
  readonly gc = new GlyphCells();
  get raster(): GlyphRaster {
    return this.gc.raster;
  }
  /** Chip image (what the rasteriser drew) and the protected output (what is shown), RGBA bytes. */
  cur = new Uint8ClampedArray(4);
  out = new Uint8ClampedArray(4);
  bw = 0;
  bh = 0;
  readonly safe = new SafeLightCpu();
  private lum = new Float32Array(SL_CELLS);
  private red = new Float32Array(SL_CELLS);
  private cnt = new Float32Array(SL_CELLS);
  /** Glow the presenter adds on top (fraction of the image), so the analysis can include it. */
  glowK = 0.28;
  glowNow = 0;
  private lastStep = -1;
  /** Déjà vu: the bar before, as a second set of cells laid over the live picture before Safe Light. */
  private ghostCells: GlyphCells | null = null;
  private ghostBuf = new Uint8ClampedArray(4);
  private ghostFrame: VideoFrame | null = null;
  private ghostK = 0;
  private particleScale = 1;
  /** The Fake Crash picture (render/fake-crash.ts), laid over the cells before Safe Light. Set by the render core. */
  crash: FakeCrashLayer | null = null;

  /** Set each frame the ghost shows; (null, 0) when it doesn't. `k` is the host's strength 0..1. */
  setGhost(f: VideoFrame | null, k: number): void {
    this.ghostFrame = f;
    this.ghostK = k;
  }

  setSettings(s: { safeLight: boolean; reducedMotion: boolean }): void {
    this.safe.setSettings({ enabled: s.safeLight, reducedMotion: s.reducedMotion });
  }

  setQuality(q: QualityProfile): void {
    this.raster.particleScale = this.particleScale = q.particles > 0 ? 1 : 0.35;
    if (this.ghostCells) this.ghostCells.raster.particleScale = this.particleScale;
    this.glowK = q.level >= 4 ? 0 : q.level >= 3 ? 0.18 : 0.28;
  }

  /** Glow strength for this frame: off while Safe Light is limiting, so the limit holds on screen. */
  glowFor(reducedMotion: boolean): number {
    this.glowNow = reducedMotion ? 0 : this.glowK * (1 - Math.min(1, this.safe.engage * 4));
    return this.glowNow;
  }

  /** Diagnostic: Safe Light cells of the chip image (in) and of what is shown (out, glow included). */
  debugCells(inLum: Float32Array, inRed: Float32Array, outLum: Float32Array, outRed: Float32Array): void {
    inLum.set(this.lum);
    inRed.set(this.red);
    this.cells(this.out, outLum, outRed, 1 + this.glowNow);
  }

  private ensureBuffer(): boolean {
    const bw = this.raster.cols * GLYPH_PX;
    const bh = this.raster.rows * GLYPH_PX;
    if (bw === this.bw && bh === this.bh) return false;
    this.bw = bw;
    this.bh = bh;
    this.cur = new Uint8ClampedArray(bw * bh * 4);
    this.out = new Uint8ClampedArray(bw * bh * 4);
    for (let i = 3; i < this.out.length; i += 4) {
      this.out[i] = 255;
      this.cur[i] = 255;
    }
    return true;
  }

  /** 32 × 18 Safe Light cells (mean linear luminance and redness) of an RGBA buffer. */
  cells(buf: Uint8ClampedArray, lum: Float32Array, red: Float32Array, gain: number): void {
    const bw = this.bw;
    const bh = this.bh;
    lum.fill(0);
    red.fill(0);
    const cnt = this.cnt;
    cnt.fill(0);
    // Sample every other pixel in each direction (cells are ~10 × 10 px).
    for (let y = 0; y < bh; y += 2) {
      const cy = Math.min(SL_ROWS - 1, Math.floor((y / bh) * SL_ROWS));
      for (let x = 0; x < bw; x += 2) {
        const cx = Math.min(SL_COLS - 1, Math.floor((x / bw) * SL_COLS));
        const i = (y * bw + x) * 4;
        const R = LIN[buf[i]];
        const G = LIN[buf[i + 1]];
        const B = LIN[buf[i + 2]];
        const k = cy * SL_COLS + cx;
        lum[k] += 0.2126 * R + 0.7152 * G + 0.0722 * B;
        const s = R + G + B;
        if (s > 1e-6 && R / s >= 0.8) red[k] += Math.max(0, R - G - B);
        cnt[k]++;
      }
    }
    for (let k = 0; k < SL_CELLS; k++) {
      const c = Math.max(1, cnt[k]);
      lum[k] = Math.min(1, (lum[k] / c) * gain);
      red[k] = Math.min(1, (red[k] / c) * gain);
    }
  }

  /**
   * One frame. Returns false when the picture is held (high Crunch steps at the chip's tick rate),
   * true when `out` holds a new protected image. `resized` is set when the buffer changed size.
   */
  frame(f: VideoFrame): boolean {
    // High Crunch: cells update at the chip's tick rate, then half of it (07 Motion row).
    if (!this.gc.update(f)) return false;
    const fr = this.gc.lastFrame ?? f;
    this.resized = this.ensureBuffer();
    this.paint(this.gc, this.cur);
    this.addGhost();
    if (this.crash && this.crash.update(f.snap, f.hasWorld, f.sample, f.sampleRate, f.reducedMotion, this.raster.cols, this.raster.rows, f.memory, f.palette, f.touches)) this.crash.paintRGBA(this.cur, this.bw, this.bh);
    // Safe Light: analyse the chip image (with the glow it will carry), then blend per pixel.
    this.cells(this.cur, this.lum, this.red, 1 + this.glowK);
    this.safe.analyseCells(this.lum, this.red, fr.dt);
    this.safe.blendRGBA(this.out, this.cur, this.out, fr.dt);
    return true;
  }
  resized = false;

  /** The same look as the GPU path's compose pass: half desaturated, tinted, added, never covering. */
  private addGhost(): void {
    if (!this.ghostFrame || !(this.ghostK > 0)) return;
    if (!this.ghostCells) {
      this.ghostCells = new GlyphCells();
      this.ghostCells.raster.particleScale = this.particleScale;
    }
    if (this.ghostBuf.length !== this.cur.length) this.ghostBuf = new Uint8ClampedArray(this.cur.length);
    this.ghostCells.update(this.ghostFrame);
    this.ghostFrame = null;
    // A raster that came out a different shape (a resize mid-bar) just skips this frame.
    if (this.ghostCells.raster.cols !== this.raster.cols || this.ghostCells.raster.rows !== this.raster.rows) return;
    this.paint(this.ghostCells, this.ghostBuf);
    const g = this.ghostBuf;
    const c = this.cur;
    const k = this.ghostK * GHOST_GAIN;
    for (let i = 0; i < c.length; i += 4) {
      const l = 0.2126 * g[i] + 0.7152 * g[i + 1] + 0.0722 * g[i + 2];
      c[i] += (g[i] * 0.5 + l * 0.5) * k;
      c[i + 1] += (g[i + 1] * 0.5 + l * 0.5) * k;
      c[i + 2] += (g[i + 2] * 0.5 + l * 0.5) * k;
    }
  }

  /** Paint every cell (ink on paper) into `buf`, with row shifts and the clipping split. */
  private paint(C: GlyphCells, buf: Uint8ClampedArray): void {
    const R = C.raster;
    const g = R.g;
    const bw = this.bw;
    const pal = R.pal;
    const cols = R.cols;
    const rows = R.rows;
    const rom = C.rom;
    const blinkHue = g.blink ? GP.kind + Kind.Visitor : -1;
    // Empty paper: the Dimension's tint while the world is lit (silence → black).
    const paperTint = g.black ? 0 : g.presence * 0.05;
    for (let r = 0; r < rows; r++) {
      const shift = Math.round(R.rowShift[r]);
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const code = C.code[i];
        const inkI = C.inkI[i];
        // Ink colour (the BRIGHT attribute: four steps), white-hot above full.
        let lv = inkLevel(Math.min(1, inkI));
        const ih = C.ink[i];
        let ph = C.paper[i];
        const hot = Math.max(0, Math.min(1, inkI - 1)) * 0.7;
        let ir = (pal[ih * 3] * (1 - hot) + hot) * lv;
        let ig = (pal[ih * 3 + 1] * (1 - hot) + hot * 0.96) * lv;
        let ib = (pal[ih * 3 + 2] * (1 - hot) + hot * 0.9) * lv;
        // Paper: the second colour of the cell (clash, glow, the Bang's flood), else the faint tint.
        let pI = R.paperI[i];
        let pr: number, pg: number, pb: number;
        if (ih === blinkHue && lv > 0 && !blinkExempt(code)) {
          // The slow attribute blink (Visitors): inverse video, ink and paper trade places.
          pr = ir * 0.6;
          pg = ig * 0.6;
          pb = ib * 0.6;
          ir = ig = ib = 0;
          lv = 1;
          ph = ih;
          pI = 0;
        } else if (pI > 0.02) {
          pI = Math.min(0.5, pI);
          pr = pal[ph * 3] * pI;
          pg = pal[ph * 3 + 1] * pI;
          pb = pal[ph * 3 + 2] * pI;
        } else {
          pr = pal[GP.tint * 3] * paperTint;
          pg = pal[GP.tint * 3 + 1] * paperTint;
          pb = pal[GP.tint * 3 + 2] * paperTint;
        }
        const IR = Math.round(Math.min(1, ir) * 255);
        const IG = Math.round(Math.min(1, ig) * 255);
        const IB = Math.round(Math.min(1, ib) * 255);
        const PR = Math.round(Math.min(1, pr) * 255);
        const PG = Math.round(Math.min(1, pg) * 255);
        const PB = Math.round(Math.min(1, pb) * 255);
        const gb = code * 8;
        const showInk = lv > 0 && code !== CH.space;
        for (let y = 0; y < GLYPH_PX; y++) {
          const bits = showInk ? rom[gb + y] : 0;
          const row = (r * GLYPH_PX + y) * bw;
          for (let x = 0; x < GLYPH_PX; x++) {
            const px = c * GLYPH_PX + x + shift;
            if (px < 0 || px >= bw) continue;
            const o = (row + px) * 4;
            if (bits & (0x80 >> x)) {
              buf[o] = IR;
              buf[o + 1] = IG;
              buf[o + 2] = IB;
            } else {
              buf[o] = PR;
              buf[o + 1] = PG;
              buf[o + 2] = PB;
            }
          }
        }
        // A shifted row leaves a gap at one end: paper it.
        if (shift !== 0 && (c === 0 || c === cols - 1)) {
          for (let y = 0; y < GLYPH_PX; y++) {
            const row = (r * GLYPH_PX + y) * bw;
            const from = shift > 0 ? 0 : bw + shift;
            for (let x = 0; x < Math.abs(shift); x++) {
              const o = (row + from + x) * 4;
              buf[o] = buf[o + 1] = buf[o + 2] = 0;
            }
          }
        }
      }
    }
    // Master clipping → RGB split at the screen edges (red pulled outward, blue inward).
    const sp = Math.round(g.split * 3);
    if (sp > 0) {
      const edge = Math.floor(bw * 0.22);
      for (let y = 0; y < this.bh; y++) {
        const row = y * bw;
        for (let x = 0; x < edge; x++) {
          const o = (row + x) * 4;
          buf[o] = buf[(row + Math.min(bw - 1, x + sp)) * 4];
          buf[o + 2] = buf[(row + Math.max(0, x - sp)) * 4 + 2];
        }
        for (let x = bw - 1; x >= bw - edge; x--) {
          const o = (row + x) * 4;
          buf[o] = buf[(row + Math.max(0, x - sp)) * 4];
          buf[o + 2] = buf[(row + Math.min(bw - 1, x + sp)) * 4 + 2];
        }
      }
    }
  }
}


/** Glyph on a Canvas 2D context: present the protected buffer, scaled up without smoothing, plus glow. */
export class Glyph2D {
  readonly px = new GlyphPixels();
  private out: Ctx2D;
  private small: OffscreenCanvas | HTMLCanvasElement;
  private sc: Ctx2D;
  private img: ImageData | null = null;
  private w = 1;
  private h = 1;

  constructor(ctx: Ctx2D) {
    this.out = ctx;
    this.small = makeCanvas(1, 1);
    this.sc = this.small.getContext('2d') as Ctx2D;
  }

  get raster(): GlyphRaster {
    return this.px.raster;
  }
  setSettings(s: { safeLight: boolean; reducedMotion: boolean }): void {
    this.px.setSettings(s);
  }
  setQuality(q: QualityProfile): void {
    this.px.setQuality(q);
  }
  resize(w: number, h: number): void {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
  }
  stats(): VideoChipStats {
    return { unitsUsed: 23, sharing: this.px.raster.clashes, cols: this.px.raster.cols, rows: this.px.raster.rows };
  }
  safeLightState(): [number, number] {
    return [this.px.safe.analyser.fraction, this.px.safe.engage];
  }
  debugCells(inLum: Float32Array, inRed: Float32Array, outLum: Float32Array, outRed: Float32Array): void {
    this.px.debugCells(inLum, inRed, outLum, outRed);
  }

  /** Déjà vu: the bar before, added under Safe Light. */
  setGhost(f: VideoFrame | null, k: number): void {
    this.px.setGhost(f, k);
  }

  render(f: VideoFrame): void {
    if (this.w !== f.screen.pxW || this.h !== f.screen.pxH) this.resize(f.screen.pxW, f.screen.pxH);
    const P = this.px;
    const fresh = P.frame(f);
    if (fresh) {
      if (!this.img || P.resized || this.img.width !== P.bw || this.img.height !== P.bh) {
        this.small.width = P.bw;
        this.small.height = P.bh;
        this.img = this.sc.createImageData(P.bw, P.bh);
      }
      this.img.data.set(P.out);
      this.sc.putImageData(this.img, 0, 0);
    }
    if (!this.img) return;
    const o = this.out;
    const cellPx = Math.min(this.w, this.h) / 23;
    const dw = P.raster.cols * cellPx;
    const dh = P.raster.rows * cellPx;
    const dx = (this.w - dw) / 2;
    const dy = (this.h - dh) / 2;
    o.globalCompositeOperation = 'source-over';
    o.globalAlpha = 1;
    o.fillStyle = '#000';
    o.fillRect(0, 0, this.w, this.h);
    o.imageSmoothingEnabled = false;
    o.drawImage(this.small as CanvasImageSource, dx, dy, dw, dh);
    // Glow: the same protected image, softly magnified. Off while Safe Light is limiting.
    const glow = P.glowFor(f.reducedMotion);
    if (glow > 0.01) {
      o.imageSmoothingEnabled = true;
      o.globalCompositeOperation = 'lighter';
      o.globalAlpha = glow;
      o.drawImage(this.small as CanvasImageSource, dx - cellPx * 0.25, dy - cellPx * 0.25, dw + cellPx * 0.5, dh + cellPx * 0.5);
      o.globalAlpha = 1;
      o.globalCompositeOperation = 'source-over';
    }
  }
}
