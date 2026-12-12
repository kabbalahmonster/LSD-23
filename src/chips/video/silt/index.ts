/**
 * Silt: slow LCD (17-video-chips.md §Silt), the GPU chip.
 *
 * Everything that makes Silt Silt runs on the CPU in a buffer of about 144 × 256 pixels (lcd.ts):
 * the raster, the 4-shade dither, the 23-rows-per-tick refresh and the slow crystal. The GPU gets one
 * small RG8 texture a frame and paints the panel in one pass. The cheapest chip to run, as specified
 * ("Very low"), and the natural low-stimulation and battery-saver choice: flashes are spread into a
 * rolling band by the refresh itself, before Safe Light even sees them.
 *
 * Its 23: rows refreshed per tick. Over budget: refresh falls behind and motion tears.
 */
import { VideoChipId, HOME_HUES, Kind } from '../../../core/types';
import { FULLSCREEN_VS, Program } from '../../../render/gl';
import type { QualityProfile } from '../../../render/quality';
import type { VideoChip, VideoChipContext, VideoChipDescriptor, VideoFrame, VideoTarget, VideoChipStats } from '../types';
import { FrameSignals } from '../signals';
import { SiltLcd, SILT_PX, SILT_ROWS_PER_TICK } from './lcd';
import { SILT_BASE, SILT_BYTES, newSiltTable, readSiltTable, tintFor } from './table';
import { SILT_FS } from './shaders';
import { PIXEL_CAMERA } from '../pixel-camera';

export const SILT_DESCRIPTOR: VideoChipDescriptor = {
  id: VideoChipId.Silt,
  key: 'silt',
  name: 'Silt',
  revision: 1,
  unitName: 'row refreshed per tick',
  units: 23,
  resolutionRule: { kind: 'short-side', pixels: SILT_PX },
  tables: [{ start: SILT_BASE, end: SILT_BASE + SILT_BYTES, what: 'LCD tables: three tints × 3 shades, 8 dither patterns, 256 row drivers' }],
  reportMap: {
    pitch: 'Dither pattern (low notes in coarse blobs, high notes in a fine checker)',
    loudness: 'Darkness: how deep into the four shades the crystal is driven (the panel runs in negative, so deeper is lighter)',
    harshness: 'Dither roughness (the pattern breaks into noise that changes every tick)',
    kick: 'Smear jolt (the crystal smears down a pixel or two, then settles)',
    overBudget: 'Refresh falls behind and motion tears (more than 23 changed rows a tick)',
  },
  crunchMap: {
    low: 'A clean panel: crisp pixels, short ghosts',
    high: 'Heavier ghosting, worse contrast',
  },
  touchGuides: false,
  gpu: 'very-low',
  camera: PIXEL_CAMERA,
};

const MINT = HOME_HUES[Kind.Visitor];

export class SiltChip implements VideoChip {
  readonly descriptor = SILT_DESCRIPTOR;
  readonly bootSeconds = 0.8;
  readonly lcd = new SiltLcd();
  readonly table = newSiltTable();
  readonly signals = new FrameSignals();
  private gl!: WebGL2RenderingContext;
  private ready = false;
  private prog: Program | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private tex: WebGLTexture | null = null;
  private texW = 0;
  private texH = 0;
  private gap = 1;
  private glowTaps = 4;
  private glow = 0.12;
  private shades = new Float32Array(9);
  private mint = new Float32Array(9);
  private touch = new Float32Array(40);
  private readonly where = { left: 0, top: 0, px: 0 };

  init(ctx: VideoChipContext, quality: QualityProfile): void {
    const gl = ctx.gl;
    this.gl = gl;
    this.prog = new Program(gl, FULLSCREEN_VS, SILT_FS, 'silt');
    this.vao = gl.createVertexArray();
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.tex = t;
    this.texW = this.texH = 0;
    // Mint shades for Visitor pixels.
    const m = [(MINT >> 16) & 255, (MINT >> 8) & 255, MINT & 255];
    for (let s = 0; s < 3; s++) for (let c = 0; c < 3; c++) this.mint[s * 3 + c] = (m[c] / 255) * [0.35, 0.65, 1][s];
    this.ready = true;
    this.setQuality(quality);
  }

  /** The ladder only changes the panel's finish; the LCD itself (and so its look in motion) is the same. */
  setQuality(q: QualityProfile): void {
    const l = q.level;
    this.gap = l >= 4 ? 0 : 1;
    this.glowTaps = l === 0 ? 8 : l === 1 ? 4 : 0;
    this.glow = l === 0 ? 0.16 : 0.12;
    this.lcd.particleScale = q.particles > 0 ? 1 : 0.4;
  }

  resize(): void {
    /* The LCD follows the world size each frame. */
  }

  render(f: VideoFrame, target: VideoTarget): void {
    if (!this.ready) return;
    readSiltTable(f.memory, this.table);
    this.signals.update(f);
    this.lcd.build(f, this.table, this.signals);
    this.draw(f, target, this.signals.clip, Math.max(0, Math.min(1, f.crunch)));
  }

  renderBoot(f: VideoFrame, target: VideoTarget, u: number): void {
    if (!this.ready) return;
    readSiltTable(f.memory, this.table);
    // The power-up sweep is screen space: the Home layout over the whole screen at any zoom.
    const z = f.screen.zoom ?? 1;
    this.lcd.bootPattern(f.screen.worldW * z, f.screen.worldH * z, u, Math.max(0, Math.min(0.1, f.dt)));
    this.draw(f, target, 0, 0, true);
  }

  private draw(f: VideoFrame, target: VideoTarget, split: number, crunch: number, boot = false): void {
    const gl = this.gl;
    const L = this.lcd;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (L.w !== this.texW || L.h !== this.texH) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, L.w, L.h, 0, gl.RG, gl.UNSIGNED_BYTE, L.out);
      this.texW = L.w;
      this.texH = L.h;
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, L.w, L.h, gl.RG, gl.UNSIGNED_BYTE, L.out);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    // The tint: from the table in Working Memory, chosen by the Dimension's accent.
    const ti = tintFor(f.palette.accent);
    for (let i = 0; i < 9; i++) this.shades[i] = this.table.tints[ti * 9 + i];
    // Touches (instant: from touch state, not through the refresh).
    let tn = 0;
    if (!boot) {
      const t = f.touches;
      const cnt = Math.min(10, t.count);
      for (let k = 0; k < cnt; k++) {
        const o = 4 + k * 8;
        const state = t.data[o + 4] | 0;
        this.touch[tn * 4] = L.px(t.data[o + 1]);
        this.touch[tn * 4 + 1] = L.py(t.data[o + 2]);
        this.touch[tn * 4 + 2] = state === 2 ? Math.max(0, t.data[o + 6]) * L.k : 0;
        this.touch[tn * 4 + 3] = 1;
        tn++;
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.width, target.height);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    const short = Math.min(target.width, target.height);
    let pxPer = short / SILT_PX;
    let shX = 0;
    let shY = 0;
    if (!boot && !L.lat.home) {
      // The camera (26, N1): LCD dots 1, 2 or 3 times their Home size, on the world-anchored lattice.
      const w = L.lat.place(target.width, target.height, this.where);
      pxPer = w.px;
      shX = w.left - (target.width - L.w * pxPer) / 2;
      shY = -(w.top - (target.height - L.h * pxPer) / 2);
    }
    const p = this.prog!.use();
    p.tex('uLcd', 0, this.tex);
    gl.uniform3fv(p.u('uShade'), this.shades);
    gl.uniform3fv(p.u('uMint'), this.mint);
    gl.uniform4fv(p.u('uTouch'), this.touch);
    p.i1('uTouchN', tn)
      .f2('uRes', target.width, target.height)
      .f2('uGrid', L.w, L.h)
      .f1('uPx', pxPer)
      .f2('uShift', shX, shY)
      .f1('uGap', pxPer >= 3 ? this.gap : 0)
      .i1('uGlowTaps', this.glowTaps)
      .f1('uGlow', this.glow)
      .f1('uContrast', 1 - 0.45 * Math.max(0, (crunch - 0.5) / 0.5))
      .f1('uSplit', split);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  stats(): VideoChipStats {
    const L = this.lcd;
    return { unitsUsed: Math.min(SILT_ROWS_PER_TICK, L.refreshed), sharing: L.waiting, rows: L.h, cols: L.w, damage: this.table.damage };
  }

  lost(): void {
    this.ready = false;
    this.prog = null;
  }

  dispose(): void {
    if (!this.ready) return;
    const gl = this.gl;
    this.prog?.dispose();
    if (this.tex) gl.deleteTexture(this.tex);
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.ready = false;
  }
}

export function createSilt(): VideoChip {
  return new SiltChip();
}
