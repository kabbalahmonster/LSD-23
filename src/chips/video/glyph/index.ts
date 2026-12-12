/**
 * Glyph: character cells (17-video-chips.md §Glyph), the GPU chip.
 *
 * The CPU rasteriser (raster.ts, shared with the Canvas 2D fallback) turns the world into a grid of
 * 23 cells across the short side, one symbol and two colours per cell. GlyphCells (cells.ts) adds the
 * machine: the live character ROM read from Working Memory at $7000 every frame, Crunch stepping,
 * Crush, the video glitch knob and words under Corruption. This chip uploads three tiny textures
 * (a few KB a frame) and paints the screen in ONE fullscreen pass. Very cheap, as specified.
 *
 * Its 23: cells across the short side. Over budget: colours clash between neighbouring objects.
 */
import { VideoChipId, Kind } from '../../../core/types';
import { FULLSCREEN_VS, Program } from '../../../render/gl';
import type { QualityProfile } from '../../../render/quality';
import type { VideoChip, VideoChipContext, VideoChipDescriptor, VideoFrame, VideoTarget, VideoChipStats } from '../types';
import { GlyphCells } from './cells';
import { GP, CH, GLYPH_CELLS } from './raster';
import { GLYPH_ROM_BASE, romDamage } from './rom';
import { GLYPH_FS } from './shaders';
import { PIXEL_CAMERA } from '../pixel-camera';

export const GLYPH_DESCRIPTOR: VideoChipDescriptor = {
  id: VideoChipId.Glyph,
  key: 'glyph',
  name: 'Glyph',
  revision: 1,
  unitName: 'cell across the short side',
  units: 23,
  resolutionRule: { kind: 'cells', cells: GLYPH_CELLS },
  tables: [{ start: GLYPH_ROM_BASE, end: GLYPH_ROM_BASE + 0x800, what: 'Character ROM: 256 glyphs × 8 bytes' }],
  reportMap: {
    pitch: 'Which character is shown (low notes in shade blocks, high notes in light ASCII)',
    loudness: 'Colour intensity (the BRIGHT attribute, in steps)',
    harshness: 'Characters get denser',
    kick: 'Whole rows shift',
    overBudget: 'Colours clash between neighbouring objects (attribute clash)',
  },
  crunchMap: {
    low: 'Crisp symbols with a soft phosphor glow',
    high: 'Cells update at the tick rate, then half of it; Crush turns symbols into blocks',
  },
  touchGuides: false,
  gpu: 'very-low',
  camera: PIXEL_CAMERA,
};

/** Boot screen text (18: boot screens on chip swaps; dry service-manual voice, nothing explained). */
function bootLines(romOk: boolean): string[] {
  return ['LSD-23  MODEL 23', 'GLYPH VIDEO REV.1', '', `CHAR ROM $7000 ${romOk ? '.. OK' : '.. ??'}`, 'CELLS 23 ...... OK', 'PALETTE $6000 . OK', '', 'READY.'];
}

export class GlyphChip implements VideoChip {
  readonly descriptor = GLYPH_DESCRIPTOR;
  readonly bootSeconds = 1.15;
  readonly cells = new GlyphCells();
  private gl!: WebGL2RenderingContext;
  private prog: Program | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private tCells: WebGLTexture | null = null;
  private tRows: WebGLTexture | null = null;
  private tRom: WebGLTexture | null = null;
  private cellBytes = new Uint8Array(4);
  private rowBytes = new Uint8Array(4);
  private romBytes = new Uint8Array(9 * 256);
  private texCols = 0;
  private texRows = 0;
  private glowK = 0.28;
  private scan = 0.12;
  private ready = false;
  private pal16 = new Float32Array(48);
  private readonly where = { left: 0, top: 0, px: 0 };
  // Boot screen scratch (not the live cells).
  private bootCode = new Uint8Array(1);
  private bootInk = new Uint8Array(1);
  private bootI = new Float32Array(1);
  private bootPaperI = new Float32Array(1);

  init(ctx: VideoChipContext, quality: QualityProfile): void {
    const gl = ctx.gl;
    this.gl = gl;
    this.prog = new Program(gl, FULLSCREEN_VS, GLYPH_FS, 'glyph');
    this.vao = gl.createVertexArray();
    const mk = () => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    this.tCells = mk();
    this.tRows = mk();
    this.tRom = mk();
    this.texCols = this.texRows = 0;
    this.cells.romChanged = true;
    this.ready = true;
    this.setQuality(quality);
  }

  setQuality(q: QualityProfile): void {
    this.cells.raster.particleScale = q.particles > 0 ? 1 : 0.35;
    this.glowK = q.level >= 4 ? 0 : q.level >= 3 ? 0.18 : 0.28;
    this.scan = q.level >= 3 ? 0.06 : 0.12;
  }

  resize(): void {
    /* The grid follows the world size each frame; the shader follows the target size. */
  }

  render(f: VideoFrame, target: VideoTarget): void {
    if (!this.ready) return;
    const C = this.cells;
    if (C.update(f)) this.pack(C.code, C.ink, C.paper, C.inkI, C.raster.paperI);
    this.draw(f, target, C.raster.g.black ? 0 : C.raster.g.presence * 0.05, C.raster.g.blink ? GP.kind + Kind.Visitor : -1, C.raster.g.split, this.glowK);
  }

  /** The boot screen, in Glyph's own text mode: the machine checks itself, one line at a time. */
  renderBoot(f: VideoFrame, target: VideoTarget, u: number): void {
    if (!this.ready) return;
    const C = this.cells;
    const R = C.raster;
    // Boot text is screen space: the Home layout over the whole screen at any zoom.
    const z = f.screen.zoom ?? 1;
    R.resize(f.screen.worldW * z, f.screen.worldH * z);
    C.readRom(f.memory);
    // The raster's palette is only rebuilt by build(); make sure it is current for the boot text.
    const P = f.palette;
    R.pal.set(P.accent, GP.accent * 3);
    R.pal[GP.white * 3] = 1;
    R.pal[GP.white * 3 + 1] = 0.96;
    R.pal[GP.white * 3 + 2] = 0.9;
    const n = R.cols * R.rows;
    if (this.bootCode.length !== n) {
      this.bootCode = new Uint8Array(n);
      this.bootInk = new Uint8Array(n);
      this.bootI = new Float32Array(n);
      this.bootPaperI = new Float32Array(n);
    }
    this.bootCode.fill(CH.space);
    this.bootI.fill(0);
    const lines = bootLines(romDamage(C.rom) === 0);
    let total = 0;
    for (const l of lines) total += Math.max(1, l.length);
    let reveal = Math.floor(Math.min(1, u * 1.35) * total);
    const c0 = Math.max(0, Math.min(1, R.cols - 20));
    const r0 = Math.max(0, Math.floor((R.rows - lines.length) / 2) - 1);
    let cursorAt = -1;
    for (let li = 0; li < lines.length && reveal > 0; li++) {
      const l = lines[li];
      const r = r0 + li;
      if (r >= R.rows) break;
      for (let k = 0; k < l.length && reveal > 0; k++, reveal--) {
        const c = c0 + k;
        if (c >= R.cols) continue;
        const i = r * R.cols + c;
        this.bootCode[i] = l.charCodeAt(k) & 0xff;
        this.bootInk[i] = li < 2 ? GP.white : GP.accent;
        this.bootI[i] = li < 2 ? 0.8 : 0.6;
        cursorAt = r * R.cols + Math.min(R.cols - 1, c + 1);
      }
      if (l.length === 0) reveal--;
    }
    // The cursor: a block after the last character (slow, small: Safe Light-friendly).
    if (cursorAt >= 0 && Math.floor(f.wall * 3) % 2 === 0) {
      this.bootCode[cursorAt] = CH.block;
      this.bootInk[cursorAt] = GP.accent;
      this.bootI[cursorAt] = 0.6;
    }
    this.pack(this.bootCode, this.bootInk, this.bootInk, this.bootI, this.bootPaperI, true);
    this.draw(f, target, 0, -1, 0, this.glowK * 0.7, false);
  }

  /** Cells → textures (cells, row shifts, and the ROM when it changed). */
  private pack(code: Uint8Array, ink: Uint8Array, paper: Uint8Array, inkI: Float32Array, paperI: Float32Array, noShift = false): void {
    const gl = this.gl;
    const R = this.cells.raster;
    const cols = R.cols;
    const rows = R.rows;
    const n = cols * rows;
    if (this.cellBytes.length !== n * 4) this.cellBytes = new Uint8Array(n * 4);
    if (this.rowBytes.length !== rows * 4) this.rowBytes = new Uint8Array(rows * 4);
    const cb = this.cellBytes;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      cb[o] = code[i];
      cb[o + 1] = ((ink[i] & 15) << 4) | (paper[i] & 15);
      cb[o + 2] = Math.min(255, Math.round(inkI[i] * 127.5));
      cb[o + 3] = Math.min(255, Math.round(paperI[i] * 510));
    }
    for (let r = 0; r < rows; r++) this.rowBytes[r * 4] = noShift ? 128 : Math.max(0, Math.min(255, 128 + Math.round(R.rowShift[r])));
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tCells);
    if (cols !== this.texCols || rows !== this.texRows) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, cb);
      gl.bindTexture(gl.TEXTURE_2D, this.tRows);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, rows, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.rowBytes);
      this.texCols = cols;
      this.texRows = rows;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, cb);
      gl.bindTexture(gl.TEXTURE_2D, this.tRows);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, rows, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.rowBytes);
    }
    const C = this.cells;
    if (C.romChanged) {
      const rb = this.romBytes;
      for (let c = 0; c < 256; c++) {
        for (let y = 0; y < 8; y++) rb[c * 9 + y] = C.rom[c * 8 + y];
        rb[c * 9 + 8] = C.cov[c];
      }
      gl.bindTexture(gl.TEXTURE_2D, this.tRom);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 9, 256, 0, gl.RED, gl.UNSIGNED_BYTE, rb);
      C.romChanged = false;
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  private draw(f: VideoFrame, target: VideoTarget, paperTint: number, blinkHue: number, split: number, glow: number, cam = true): void {
    const gl = this.gl;
    const R = this.cells.raster;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.width, target.height);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    const short = Math.min(target.width, target.height);
    const p = this.prog!.use();
    p.tex('uCells', 0, this.tCells).tex('uRows', 1, this.tRows).tex('uRom', 2, this.tRom);
    // Short side = 1 su = 23 cells; the grid is centred, so a position always means the same place.
    let cellPx = short / GLYPH_CELLS;
    let shX = 0;
    let shY = 0;
    if (cam && !R.lat.home) {
      // The camera (26, N1): cells 1, 2 or 3 times their Home size, on the world-anchored grid.
      const w = R.lat.place(target.width, target.height, this.where);
      cellPx = w.px;
      shX = w.left - (target.width - R.cols * cellPx) / 2;
      shY = w.top - (target.height - R.rows * cellPx) / 2;
    }
    this.pal16.set(R.pal.subarray(0, 48));
    gl.uniform3fv(p.u('uPal'), this.pal16);
    p.f2('uRes', target.width, target.height)
      .f2('uGrid', R.cols, R.rows)
      .f1('uCellPx', cellPx)
      .f2('uShift', shX, shY)
      .f1('uPaperTint', paperTint)
      .i1('uBlinkHue', blinkHue)
      .f1('uGlow', f.reducedMotion ? glow * 0.6 : glow)
      .f1('uSplit', Math.round(split * 3))
      .f1('uScan', this.scan);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  stats(): VideoChipStats {
    return { unitsUsed: GLYPH_CELLS, sharing: this.cells.raster.clashes, cols: this.cells.raster.cols, rows: this.cells.raster.rows, words: this.cells.words.shown };
  }

  lost(): void {
    this.ready = false;
    this.prog = null;
  }

  dispose(): void {
    if (!this.ready) return;
    const gl = this.gl;
    this.prog?.dispose();
    for (const t of [this.tCells, this.tRows, this.tRom]) if (t) gl.deleteTexture(t);
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.ready = false;
  }
}

export function createGlyph(): VideoChip {
  return new GlyphChip();
}
