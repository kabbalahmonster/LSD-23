/**
 * Prism: tiles and sprites (17-video-chips.md §Prism), the GPU chip.
 *
 * The picture processor (ppu.ts) builds the frame the way a 16-bit console did, one scanline at a time, into a
 * 224-pixel-high indexed picture: two scrolling layers and up to 23 sprites per line. This chip uploads that picture
 * (about 90 KB) and the 64-word colour RAM each frame, and paints the screen in ONE fullscreen pass. Low GPU, as
 * specified; the CPU side is a fixed ~90 k pixels whatever the screen.
 *
 * Its 23: sprites per scanline. Over budget: sprites flicker and vanish.
 */
import { VideoChipId } from '../../../core/types';
import { RH } from '../../../core/protocol';
import { FULLSCREEN_VS, Program } from '../../../render/gl';
import type { QualityProfile } from '../../../render/quality';
import type { VideoChip, VideoChipContext, VideoChipDescriptor, VideoFrame, VideoTarget, VideoChipStats } from '../types';
import { PrismPPU, PRISM_SHORT, SPRITES_PER_LINE } from './ppu';
import { PRISM_ATLAS_BASE, PRISM_ATLAS_BYTES, atlasDamage } from './patterns';
import { PRISM_FS } from './shaders';
import { PIXEL_CAMERA } from '../pixel-camera';

export const PRISM_DESCRIPTOR: VideoChipDescriptor = {
  id: VideoChipId.Prism,
  key: 'prism',
  name: 'Prism',
  revision: 1,
  unitName: 'sprite per scanline',
  units: 23,
  resolutionRule: { kind: 'short-side', pixels: PRISM_SHORT },
  tables: [{ start: PRISM_ATLAS_BASE, end: PRISM_ATLAS_BASE + PRISM_ATLAS_BYTES, what: 'Pattern atlas: 128 tiles × 8 × 8, 4 bits a pixel (shade codes)' }],
  reportMap: {
    pitch: 'Sprite wobble rate (low notes sway, high notes shiver)',
    loudness: 'Palette brightness (in 9-bit steps), and loud matter moves up a palette',
    harshness: 'Palette cycling speed',
    kick: 'Per-line scroll shock, travelling out from the anchor',
    overBudget: 'More than 23 sprites on a line: the rest flicker and vanish',
  },
  crunchMap: {
    low: '9-bit colour, crisp sprites, a soft glow',
    high: 'The palette shrinks to 2, then 1 bit a channel; sprites tear; motion steps at the tick rate',
  },
  touchGuides: false,
  gpu: 'low',
  camera: PIXEL_CAMERA,
};

function bootLines(atlasOk: boolean): string[] {
  return ['LSD-23  MODEL 23', 'PRISM SP23 REV.1', `PATTERNS $7800 ${atlasOk ? 'OK' : '??'}`, 'SPRITES 23/LINE OK', 'PALETTE 4X16 .. OK', '', 'LOADING SPRITES'];
}

export class PrismChip implements VideoChip {
  readonly descriptor = PRISM_DESCRIPTOR;
  readonly bootSeconds = 1.2;
  readonly ppu = new PrismPPU();
  private gl!: WebGL2RenderingContext;
  private prog: Program | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private tIdx: WebGLTexture | null = null;
  private tPal: WebGLTexture | null = null;
  private texW = 0;
  private texH = 0;
  private ready = false;
  private taps = 4;
  private glow = 0.8;
  private scan = 0.18;
  private mask = 0;
  private lastStep = -1;
  private readonly where = { left: 0, top: 0, px: 0 };

  init(ctx: VideoChipContext, quality: QualityProfile): void {
    const gl = ctx.gl;
    this.gl = gl;
    this.prog = new Program(gl, FULLSCREEN_VS, PRISM_FS, 'prism');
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
    this.tIdx = mk();
    this.tPal = mk();
    gl.bindTexture(gl.TEXTURE_2D, this.tPal);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 64, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.texW = this.texH = 0;
    this.ready = true;
    this.setQuality(quality);
  }

  setQuality(q: QualityProfile): void {
    // The picture is always 224 lines; quality only changes the output pass and the decorative particles.
    this.ppu.particleScale = q.particles > 0 ? (q.level >= 2 ? 0.5 : 1) : 0;
    this.taps = q.level <= 0 ? 12 : q.level <= 2 ? 4 : 0;
    this.glow = q.level <= 0 ? 1 : 0.8;
    this.scan = q.level >= 4 ? 0 : 0.18;
    this.mask = q.level <= 0 ? 0.08 : 0;
  }

  resize(): void {
    /* The picture follows the world size each frame; the shader follows the target size. */
  }

  render(f: VideoFrame, target: VideoTarget): void {
    if (!this.ready) return;
    // Crunch high: motion steps at the chip's tick rate, then at half of it (07). The picture is held between steps.
    const c = Math.max(0, Math.min(1, f.crunch));
    const tr = f.report ? f.report[RH.tickRate] : 0;
    const tick = tr > 0 ? Math.min(30, Math.max(12, tr)) : 30;
    const stepHz = c > 0.85 ? tick / 2 : c > 0.62 ? tick : 0;
    let fr = f;
    let build = true;
    if (stepHz > 0 && this.lastStep >= 0) {
      const since = f.wall - this.lastStep;
      if (since >= 0 && since < 1 / stepHz && f.fired.count === 0 && f.touches.count === 0) build = false;
      else fr = { ...f, dt: Math.min(0.1, Math.max(f.dt, since)) };
    }
    if (build) {
      if (stepHz > 0) this.lastStep = f.wall;
      this.ppu.build(fr);
      this.upload();
    }
    this.draw(target, this.glow);
  }

  renderBoot(f: VideoFrame, target: VideoTarget, u: number): void {
    if (!this.ready) return;
    this.ppu.boot(f, u, bootLines(atlasDamage(this.ppu.atlasRaw) === 0));
    this.upload();
    this.draw(target, this.glow * 0.8, false);
  }

  private upload(): void {
    const gl = this.gl;
    const P = this.ppu;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tIdx);
    if (P.W !== this.texW || P.H !== this.texH) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, P.W, P.H, 0, gl.RED, gl.UNSIGNED_BYTE, P.out);
      this.texW = P.W;
      this.texH = P.H;
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, P.W, P.H, gl.RED, gl.UNSIGNED_BYTE, P.out);
    gl.bindTexture(gl.TEXTURE_2D, this.tPal);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 1, gl.RGBA, gl.UNSIGNED_BYTE, P.cramRGBA);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  private draw(target: VideoTarget, glow: number, cam = true): void {
    const gl = this.gl;
    const P = this.ppu;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.width, target.height);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    // Short side = 1 su = 224 picture lines; the picture is centred, so a position always means the same place.
    let scale = Math.min(target.width, target.height) / PRISM_SHORT;
    let offX = (target.width - P.W * scale) / 2;
    let offY = (target.height - P.H * scale) / 2;
    if (cam && !P.lat.home) {
      // The camera (26, N1): picture pixels 1, 2 or 3 times their Home size, on the world-anchored lattice.
      const w = P.lat.place(target.width, target.height, this.where);
      scale = w.px;
      offX = w.left;
      offY = w.top;
    }
    const p = this.prog!.use();
    p.tex('uIdx', 0, this.tIdx).tex('uPal', 1, this.tPal);
    p.f2('uRes', target.width, target.height)
      .f2('uSrc', P.W, P.H)
      .f2('uOff', offX, offY)
      .f1('uScale', scale)
      .f1('uScan', scale >= 2.5 ? this.scan : this.scan * 0.4)
      .f1('uGlow', glow)
      .i1('uTaps', this.taps)
      .f1('uSplit', Math.round(P.split * 3))
      .f1('uMask', scale >= 4 ? this.mask : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  stats(): VideoChipStats {
    const s = this.ppu.stats;
    return { unitsUsed: Math.min(SPRITES_PER_LINE, s.worstLine), sharing: s.dropped, worstLine: s.worstLine, droppedLines: s.droppedLines, sprites: s.sprites };
  }

  lost(): void {
    this.ready = false;
    this.prog = null;
  }

  dispose(): void {
    if (!this.ready) return;
    const gl = this.gl;
    this.prog?.dispose();
    for (const t of [this.tIdx, this.tPal]) if (t) gl.deleteTexture(t);
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.ready = false;
  }
}

export function createPrism(): VideoChip {
  return new PrismChip();
}
