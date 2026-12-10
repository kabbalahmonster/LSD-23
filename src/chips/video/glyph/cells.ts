/**
 * Glyph's finished cell picture, shared by the GPU chip and the Canvas 2D fallback.
 *
 * The rasteriser draws the world (raster.ts). This layer then applies what belongs to the machine
 * rather than the world, without touching the rasteriser's own persistence:
 *   - the live character ROM, read from Working Memory at $7000 every frame (Corruption decays it);
 *   - Crunch motion stepping (cells update at the chip's tick rate at high Crunch);
 *   - Pressure 4 "Crush": the palette collapses onto the ramp and symbols turn into blocks;
 *   - the `videoGlitch` header knob: wrong symbols and attribute bleed;
 *   - words surfacing under Corruption (words.ts).
 *
 * Allocation-free in steady state.
 */
import { RH, SH } from '../../../core/protocol';
import { HDR } from '../../../memory/map';
import type { VideoFrame } from '../types';
import { GlyphRaster, GP, CH } from './raster';
import { readGlyphRom, glyphCoverage, GLYPH_ROM_BYTES } from './rom';
import { GlyphWords, PsalmMutter, rng32 } from './words';

/** Relative luminance (WCAG) of an sRGB colour, channels 0..1. A chip's own copy: chips never import safety code (rule 10). */
function relLuminance(r: number, g: number, b: number): number {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Pressure 4: every colour falls onto the 4-step ramp by its brightness. */
export function collapseHue(pal: Float32Array, hue: number): number {
  if (hue === GP.black) return hue;
  const L = relLuminance(pal[hue * 3], pal[hue * 3 + 1], pal[hue * 3 + 2]);
  return GP.ramp + (L > 0.6 ? 3 : L > 0.3 ? 2 : L > 0.12 ? 1 : 0);
}

/** A block of similar weight (by lit pixels in the live ROM): Pressure 4's chunky light. */
function chunkyOf(code: number, cov: Uint8Array): number {
  if (code === CH.space) return code;
  const bits = cov[code];
  return bits > 30 ? CH.block : bits > 18 ? CH.shade75 : bits > 9 ? CH.shade50 : CH.shade25;
}

export class GlyphCells {
  readonly raster = new GlyphRaster();
  /** The live character ROM (from Working Memory, else the built-in one) and its per-glyph coverage. */
  readonly rom = new Uint8Array(GLYPH_ROM_BYTES);
  readonly cov = new Uint8Array(256);
  /** Set when `rom` changed this frame (the GPU chip re-uploads it). */
  romChanged = true;
  readonly words = new GlyphWords();
  /** Psalm's phonemes, when it's seated and this copy of memory sees them. */
  readonly mutter = new PsalmMutter();
  /** Final per-cell symbol, ink, paper and ink intensity (paper intensity is raster.paperI). */
  code = new Uint8Array(1);
  ink = new Uint8Array(1);
  paper = new Uint8Array(1);
  inkI = new Float32Array(1);
  /** 0..1 from HDR.videoGlitch. */
  glitch = 0;
  /** Corruption stage 0..5 (snapshot, else the header byte). */
  stage = 0;
  private lastStep = -1;
  private rand = rng32(0x23);
  private stepFrame: VideoFrame | null = null;

  constructor() {
    this.romChanged = readGlyphRom(null, this.rom) || true;
    glyphCoverage(this.rom, this.cov);
  }

  /** Re-read the ROM (also while the picture is held: decay shows at once). */
  readRom(mem: Uint8Array | null): void {
    if (readGlyphRom(mem, this.rom)) {
      this.romChanged = true;
      glyphCoverage(this.rom, this.cov);
    }
  }

  /**
   * One frame. Returns false when the picture is held (high Crunch steps at the chip's tick rate):
   * the previous cells stay valid.
   */
  update(f: VideoFrame): boolean {
    this.readRom(f.memory);
    const c = Math.max(0, Math.min(1, f.crunch));
    const tr = f.report ? f.report[RH.tickRate] : 0;
    const tick = tr > 0 ? Math.min(30, Math.max(12, tr)) : 30;
    const stepHz = c > 0.85 ? tick / 2 : c > 0.62 ? tick : 0;
    let fr = f;
    if (stepHz > 0 && this.code.length === this.raster.cols * this.raster.rows && this.lastStep >= 0) {
      const since = f.wall - this.lastStep;
      if (since >= 0 && since < 1 / stepHz && f.fired.count === 0) return false;
      fr = { ...f, dt: Math.min(0.1, since) };
    }
    if (stepHz > 0) this.lastStep = f.wall;
    this.stepFrame = fr;
    this.raster.build(fr);
    this.finish(fr);
    return true;
  }

  /** Copy the raster's cells into the final arrays, then apply Crush, glitch and words. */
  finish(f: VideoFrame): void {
    const R = this.raster;
    const n = R.cols * R.rows;
    if (this.code.length !== n) {
      this.code = new Uint8Array(n);
      this.ink = new Uint8Array(n);
      this.paper = new Uint8Array(n);
      this.inkI = new Float32Array(n);
    }
    const mem = f.memory;
    this.glitch = mem ? Math.min(1, (mem[HDR.videoGlitch] ?? 0) / 255) : 0;
    const snapStage = f.hasWorld ? f.snap[SH.corruptionStage] : 0;
    this.stage = Math.max(0, Math.min(5, Math.max(snapStage | 0, mem ? (mem[HDR.corruptionStage] ?? 0) % 6 : 0)));
    const collapse = R.g.collapse > 0.5;
    const pal = R.pal;
    for (let i = 0; i < n; i++) {
      let code = R.code[i];
      let ih = R.ink[i];
      let ph = R.paper[i];
      if (collapse) {
        ih = collapseHue(pal, ih);
        ph = collapseHue(pal, ph);
        code = chunkyOf(code, this.cov);
      }
      this.code[i] = code;
      this.ink[i] = ih;
      this.paper[i] = ph;
      this.inkI[i] = R.inkI[i];
    }
    // Video glitch: lit cells show a neighbouring ROM entry, or take the paper of the cell beside them.
    if (this.glitch > 0.004) {
      const p = this.glitch * 0.06;
      for (let i = 0; i < n; i++) {
        if (this.inkI[i] < 0.07) continue;
        const r = this.rand();
        if (r < p) this.code[i] = (this.code[i] + 1 + ((this.rand() * 4) | 0)) & 0xff;
        else if (r < p * 1.6 && i + 1 < n) this.paper[i] = this.ink[i + 1];
      }
    }
    if (mem && f.touched) {
      const mutter = this.mutter.read(mem, f.wall);
      if (mutter) this.words.spawn(this, f.wall, mutter);
    }
    this.words.apply(this, f);
  }

  /** The frame used by the last build (Crunch stepping may have changed dt). */
  get lastFrame(): VideoFrame | null {
    return this.stepFrame;
  }
}
