/**
 * Cathode: vector beam (17-video-chips.md §Cathode), the GPU chip.
 *
 * The beam (beam.ts) turns the world into a display list and spends this frame's 23 screen-lengths of beam on it.
 * This chip strikes those segments into a phosphor buffer (additive Gaussian quads, one instanced draw), lets the
 * phosphor fade by the audio decay, and tones it to the screen through a small bloom chain. Native resolution, lines
 * only. GPU cost: one full-size decay pass, the lines, a few small blur passes and one output pass.
 *
 * Its 23: screen-lengths of beam per frame. Over budget: the refresh falls, the image dims and flickers.
 */
import { VideoChipId } from '../../../core/types';
import { FULLSCREEN_VS, Program, DoubleTarget, Target } from '../../../render/gl';
import type { QualityProfile } from '../../../render/quality';
import type { VideoChip, VideoChipContext, VideoChipDescriptor, VideoFrame, VideoTarget, VideoChipStats } from '../types';
import { CathodeBeam, BEAM_SCREENS } from './beam';
import { CATHODE_ROM_BASE, CATHODE_ROM_BYTES } from './rom';
import { CATHODE_CONTROLS } from './controls';
import { phosphorColours, DECAY_EPS, reprojection, type Reprojection } from './phosphor';
import { DECAY_FS, LINE_VS, LINE_FS, DOWN_FS, OUT_FS } from './shaders';

export const CATHODE_DESCRIPTOR: VideoChipDescriptor = {
  id: VideoChipId.Cathode,
  key: 'cathode',
  name: 'Cathode',
  revision: 1,
  unitName: 'screen-length of beam per frame',
  units: 23,
  resolutionRule: { kind: 'adaptive' },
  tables: [{ start: CATHODE_ROM_BASE, end: CATHODE_ROM_BASE + CATHODE_ROM_BYTES, what: 'Vector ROM: phosphor, scope and focus registers; 64 shapes; the stroke font' }],
  reportMap: {
    pitch: 'A wave drawn on the line (more cycles for higher notes)',
    loudness: 'Beam intensity',
    harshness: 'The line turns jagged (sine, square, saw, torn)',
    kick: 'The whole picture jumps',
    overBudget: 'Past 23 screen-lengths a frame the refresh falls: the image dims and flickers',
  },
  crunchMap: {
    low: 'A fine, steady beam on clean phosphor',
    high: 'The beam wobbles with the load and blooms; the deflection steps coarsen',
  },
  touchGuides: false,
  gpu: 'low',
  controls: CATHODE_CONTROLS,
  // A beam has no pixels: any zoom is as sharp as another (26 "Picture"). Rotation waits for N2.
  camera: { rotate: false },
};

function bootLines(romOk: boolean): string[] {
  return ['LSD-23 MODEL 23', 'CATHODE VB23 REV.1', `VECTOR ROM $8800 ${romOk ? 'OK' : '??'}`, 'BEAM 23 SCREENS OK', '', 'WARMING THE TUBE'];
}

const INST = 8;

export class CathodeChip implements VideoChip {
  readonly descriptor = CATHODE_DESCRIPTOR;
  readonly bootSeconds = 1.3;
  readonly beam = new CathodeBeam();
  private gl!: WebGL2RenderingContext;
  private floatOk = false;
  private ready = false;
  private pDecay: Program | null = null;
  private pLine: Program | null = null;
  private pDown: Program | null = null;
  private pOut: Program | null = null;
  private vaoFs: WebGLVertexArrayObject | null = null;
  private vaoLine: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private vboCap = 0;
  private inst = new Float32Array(1024 * INST);
  private ph: DoubleTarget | null = null;
  private blooms: Target[] = [];
  private levels = 3;
  private pc = new Float32Array(9);
  private readonly rp: Reprojection = { move: false, cut: false, k: 1, sx: 0, sy: 0 };

  init(ctx: VideoChipContext, quality: QualityProfile): void {
    const gl = ctx.gl;
    this.gl = gl;
    this.floatOk = ctx.floatTargets;
    this.pDecay = new Program(gl, FULLSCREEN_VS, DECAY_FS, 'cathode-decay');
    this.pLine = new Program(gl, LINE_VS, LINE_FS, 'cathode-line');
    this.pDown = new Program(gl, FULLSCREEN_VS, DOWN_FS, 'cathode-down');
    this.pOut = new Program(gl, FULLSCREEN_VS, OUT_FS, 'cathode-out');
    this.vaoFs = gl.createVertexArray();
    this.vaoLine = gl.createVertexArray();
    this.vbo = gl.createBuffer();
    this.vboCap = 0;
    gl.bindVertexArray(this.vaoLine);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, INST * 4, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, INST * 4, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
    this.ph = null;
    this.blooms = [];
    this.ready = true;
    this.setQuality(quality);
  }

  setQuality(q: QualityProfile): void {
    const B = this.beam;
    B.particleScale = q.particles > 0 ? (q.level >= 2 ? 0.5 : 1) : 0;
    B.scopePts = [1400, 1000, 760, 560, 400][q.level] ?? 560;
    B.maxCircle = q.level <= 1 ? 128 : q.level <= 3 ? 96 : 64;
    const want = [4, 3, 3, 2, 1][q.level] ?? 2;
    if (want !== this.levels) {
      this.levels = want;
      this.freeBlooms();
    }
  }

  resize(): void {
    /* The phosphor follows the target's size each frame. */
  }

  private ensure(w: number, h: number): void {
    const gl = this.gl;
    const fmt = this.floatOk ? 'rgba16f' : 'rgba8';
    if (!this.ph) this.ph = new DoubleTarget(gl, w, h, fmt, this.floatOk, 'linear');
    else if (this.ph.width !== w || this.ph.height !== h) {
      this.ph.resize(w, h);
      // A fresh buffer is black; the old one (another size) is meaningless.
      this.ph.read.clear();
      this.ph.write.clear();
    }
    let bw = w;
    let bh = h;
    for (let k = 0; k < this.levels; k++) {
      bw = Math.max(1, Math.ceil(bw / 2));
      bh = Math.max(1, Math.ceil(bh / 2));
      if (!this.blooms[k]) this.blooms[k] = new Target(gl, bw, bh, fmt, this.floatOk, 'linear');
      else this.blooms[k].resize(bw, bh);
    }
  }

  private freeBlooms(): void {
    for (const t of this.blooms) t.dispose();
    this.blooms = [];
  }

  render(f: VideoFrame, target: VideoTarget): void {
    if (!this.ready) return;
    this.beam.build(f);
    this.strike(f, target);
  }

  renderBoot(f: VideoFrame, target: VideoTarget, u: number): void {
    if (!this.ready) return;
    this.beam.boot(f, u, bootLines(!this.beam.rom.damaged));
    this.strike(f, target);
  }

  /** Fade the phosphor, strike this frame's segments, bloom and tone it to the target. */
  private strike(f: VideoFrame, target: VideoTarget): void {
    const gl = this.gl;
    const B = this.beam;
    const W = target.width;
    const H = target.height;
    this.ensure(W, H);
    const ph = this.ph!;
    const store = this.floatOk ? 1 : 0.125;
    gl.disable(gl.BLEND);
    // Decay.
    ph.write.bind();
    gl.bindVertexArray(this.vaoFs);
    // The camera (26, N1): the afterglow moves with the world; a jump (Home from far away, a new field) drops it.
    const rp = reprojection(B.track, Math.min(W, H), this.rp);
    const keep = rp.cut ? 0 : Math.exp((-Math.max(0, f.dt) * B.decayMul) / Math.max(0.01, B.tau));
    this.pDecay!.use()
      .tex('uPrev', 0, ph.read.tex)
      .f1('uKeep', keep)
      .f1('uEps', this.floatOk ? DECAY_EPS : 1 / 255)
      .f1('uMove', rp.move ? 1 : 0)
      .f1('uK', rp.k)
      .f2('uShift', rp.sx, rp.sy)
      .f2('uRes', W, H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // Lines.
    const n = B.ne;
    if (n > 0) {
      if (this.inst.length < n * INST) this.inst = new Float32Array(Math.ceil(n * 1.5) * INST);
      const S = Math.min(W, H);
      const E = B.emit;
      const I = this.inst;
      for (let k = 0; k < n; k++) {
        const o = k * 8;
        const d = k * INST;
        I[d] = W / 2 + E[o] * S;
        I[d + 1] = H / 2 + E[o + 1] * S;
        I[d + 2] = W / 2 + E[o + 2] * S;
        I[d + 3] = H / 2 + E[o + 3] * S;
        I[d + 4] = E[o + 4];
        I[d + 5] = E[o + 5];
        I[d + 6] = E[o + 6];
        I[d + 7] = 0;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      if (this.vboCap < this.inst.length) {
        gl.bufferData(gl.ARRAY_BUFFER, this.inst.byteLength, gl.DYNAMIC_DRAW);
        this.vboCap = this.inst.length;
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.inst, 0, n * INST);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.bindVertexArray(this.vaoLine);
      const sig = Math.max(0.8, S / 700) * B.widthMul;
      this.pLine!.use().f2('uRes', W, H).f1('uSig', sig).f1('uStore', store);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      gl.disable(gl.BLEND);
    }
    ph.swap();
    // Bloom chain.
    gl.bindVertexArray(this.vaoFs);
    let src: Target = ph.read;
    for (let k = 0; k < this.levels; k++) {
      const dst = this.blooms[k];
      dst.bind();
      this.pDown!.use().tex('uSrc', 0, src.tex).f2('uSrcTexel', 1 / src.width, 1 / src.height).f2('uDst', dst.width, dst.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      src = dst;
    }
    // Out.
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, W, H);
    phosphorColours(B.rom.phosphor, f.palette.accent, this.pc);
    const pc = this.pc;
    const p = this.pOut!.use();
    p.tex('uPh', 0, ph.read.tex);
    for (let k = 0; k < 4; k++) p.tex(`uB${k}`, 1 + k, (this.blooms[Math.min(k, this.levels - 1)] ?? ph.read).tex);
    p.i1('uLevels', this.levels)
      .f1('uDecode', 1 / store)
      .f1('uBloom', (f.reducedMotion ? 0.8 : 1) * B.bloomMul)
      .f2('uRes', W, H)
      .f3('uPA', pc[0], pc[1], pc[2])
      .f3('uPB', pc[3], pc[4], pc[5])
      .f3('uPM', pc[6], pc[7], pc[8])
      .f1('uSplit', Math.round(B.split * Math.max(2, Math.min(W, H) / 180)));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  stats(): VideoChipStats {
    const s = this.beam.stats;
    return {
      unitsUsed: Math.min(BEAM_SCREENS, Math.round(s.drawn)),
      sharing: s.needed > BEAM_SCREENS ? Math.ceil(s.needed - BEAM_SCREENS) : 0,
      needed: s.needed,
      refreshHz: Math.round(60 * s.refresh),
      segments: s.segments,
    };
  }

  lost(): void {
    this.ready = false;
    this.pDecay = this.pLine = this.pDown = this.pOut = null;
    this.ph = null;
    this.blooms = [];
    this.vbo = null;
  }

  dispose(): void {
    if (!this.ready) return;
    const gl = this.gl;
    for (const p of [this.pDecay, this.pLine, this.pDown, this.pOut]) p?.dispose();
    this.ph?.dispose();
    this.freeBlooms();
    if (this.vbo) gl.deleteBuffer(this.vbo);
    if (this.vaoFs) gl.deleteVertexArray(this.vaoFs);
    if (this.vaoLine) gl.deleteVertexArray(this.vaoLine);
    this.ready = false;
  }
}

export function createCathode(): VideoChip {
  return new CathodeChip();
}
