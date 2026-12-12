/**
 * Glyph in Canvas 2D: the no-WebGL2 renderer (20 §3 "Fall back to a Canvas 2D version of Glyph").
 *
 * The rasteriser fills a cell grid; this paints it, 8 × 8 pixels per cell from the character ROM, into a
 * tiny RGBA buffer (a 16:9 screen is 41 × 23 cells = 328 × 184 px), then draws it, scaled up without
 * smoothing, plus a soft glow (the same buffer, scaled with smoothing), into the context the render core
 * hands it. That is the chip's whole output: Safe Light is applied afterwards by the render core
 * (render/safelight-2d.ts), on everything drawn here, glow included, and nothing is drawn after it
 * (rule 10: no chip code reaches Safe Light).
 *
 * Cheap by construction: a few thousand cells and ~60 k pixels per frame.
 */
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


/**
 * The DOM-free half: rasterise and paint the cells into an RGBA buffer (`cur`). Testable in Node, and
 * reusable by the GPU Glyph (which can upload `cur` or paint the same cells in a shader). No Safe Light
 * here: the render core applies it to the chip's finished output (rule 10).
 */
export class GlyphPixels {
  /** Raster + live ROM + Crush/glitch/words (shared with the GPU chip). */
  readonly gc = new GlyphCells();
  get raster(): GlyphRaster {
    return this.gc.raster;
  }
  /** The chip image (what the rasteriser drew), RGBA bytes. */
  cur = new Uint8ClampedArray(4);
  bw = 0;
  bh = 0;
  /** Glow the presenter adds on top (fraction of the image). */
  glowK = 0.28;
  /** Déjà vu: the bar before, as a second set of cells laid over the live picture. */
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

  setQuality(q: QualityProfile): void {
    this.raster.particleScale = this.particleScale = q.particles > 0 ? 1 : 0.35;
    if (this.ghostCells) this.ghostCells.raster.particleScale = this.particleScale;
    this.glowK = q.level >= 4 ? 0 : q.level >= 3 ? 0.18 : 0.28;
  }

  /** Glow strength (none with reduced motion). Safe Light, after the chip, limits it with everything else. */
  glowFor(reducedMotion: boolean): number {
    return reducedMotion ? 0 : this.glowK;
  }

  private ensureBuffer(): boolean {
    const bw = this.raster.cols * GLYPH_PX;
    const bh = this.raster.rows * GLYPH_PX;
    if (bw === this.bw && bh === this.bh) return false;
    this.bw = bw;
    this.bh = bh;
    this.cur = new Uint8ClampedArray(bw * bh * 4);
    for (let i = 3; i < this.cur.length; i += 4) this.cur[i] = 255;
    return true;
  }

  /**
   * One frame. Returns false when the picture is held (high Crunch steps at the chip's tick rate),
   * true when `cur` holds a new image. `resized` is set when the buffer changed size.
   */
  frame(f: VideoFrame): boolean {
    // High Crunch: cells update at the chip's tick rate, then half of it (07 Motion row).
    if (!this.gc.update(f)) return false;
    this.resized = this.ensureBuffer();
    this.paint(this.gc, this.cur);
    this.addGhost();
    if (this.crash && this.crash.update(f.snap, f.hasWorld, f.sample, f.sampleRate, f.reducedMotion, this.raster.cols, this.raster.rows, f.memory, f.palette, f.touches)) this.crash.paintRGBA(this.cur, this.bw, this.bh);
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


/** Glyph on a Canvas 2D context: the cell buffer scaled up without smoothing, plus glow, into the context the core gives it. */
export class Glyph2D {
  readonly px = new GlyphPixels();
  private small: OffscreenCanvas | HTMLCanvasElement;
  private sc: Ctx2D;
  private img: ImageData | null = null;
  private readonly where = { left: 0, top: 0, px: 0 };

  constructor() {
    this.small = makeCanvas(1, 1);
    this.sc = this.small.getContext('2d') as Ctx2D;
  }

  get raster(): GlyphRaster {
    return this.px.raster;
  }
  setQuality(q: QualityProfile): void {
    this.px.setQuality(q);
  }
  stats(): VideoChipStats {
    return { unitsUsed: 23, sharing: this.px.raster.clashes, cols: this.px.raster.cols, rows: this.px.raster.rows };
  }

  /** Déjà vu: the bar before, added to the chip image. */
  setGhost(f: VideoFrame | null, k: number): void {
    this.px.setGhost(f, k);
  }

  /**
   * Draw this frame into `o` (w × h pixels, the screen's shape): the cells, scaled up without smoothing,
   * and the glow. Returns false before the first image exists. The render core protects it afterwards.
   */
  render(f: VideoFrame, o: Ctx2D, w: number, h: number): boolean {
    const P = this.px;
    const fresh = P.frame(f);
    if (fresh) {
      if (!this.img || P.resized || this.img.width !== P.bw || this.img.height !== P.bh) {
        this.small.width = P.bw;
        this.small.height = P.bh;
        this.img = this.sc.createImageData(P.bw, P.bh);
      }
      this.img.data.set(P.cur);
      this.sc.putImageData(this.img, 0, 0);
    }
    if (!this.img) return false;
    let cellPx = Math.min(w, h) / 23;
    let dw = P.raster.cols * cellPx;
    let dh = P.raster.rows * cellPx;
    let dx = (w - dw) / 2;
    let dy = (h - dh) / 2;
    const lat = P.raster.lat;
    if (!lat.home) {
      // The camera (26, N1): the same placement as the GPU chip (cells 1, 2 or 3 × Home, world-anchored grid).
      const at = lat.place(w, h, this.where);
      cellPx = at.px;
      dw = P.raster.cols * cellPx;
      dh = P.raster.rows * cellPx;
      dx = at.left;
      dy = at.top;
    }
    o.globalCompositeOperation = 'source-over';
    o.globalAlpha = 1;
    o.fillStyle = '#000';
    o.fillRect(0, 0, w, h);
    o.imageSmoothingEnabled = false;
    o.drawImage(this.small as CanvasImageSource, dx, dy, dw, dh);
    // Glow: the same image, softly magnified (Safe Light follows, on all of it).
    const glow = P.glowFor(f.reducedMotion);
    if (glow > 0.01) {
      o.imageSmoothingEnabled = true;
      o.globalCompositeOperation = 'lighter';
      o.globalAlpha = glow;
      o.drawImage(this.small as CanvasImageSource, dx - cellPx * 0.25, dy - cellPx * 0.25, dw + cellPx * 0.5, dh + cellPx * 0.5);
      o.globalAlpha = 1;
      o.globalCompositeOperation = 'source-over';
    }
    return true;
  }
}
