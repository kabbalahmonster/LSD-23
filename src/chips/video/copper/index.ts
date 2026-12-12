/**
 * Copper: per-line programs (17-video-chips.md §Copper), the GPU chip.
 *
 * The CPU runs the Copper program from Working Memory (program.ts) over the world and builds the
 * Copper List (list.ts): about 240 lines along the short side, at most 23 colour-register writes a
 * line. The GPU reads the list from two small textures (a few tens of KB a frame) and runs it into a
 * low-res image in one pass, then scales it up without smoothing, shaping each line like a beam.
 * Very cheap on the GPU, as specified ("Low"); the quality ladder only adds the glow and the trail.
 *
 * Its 23: register writes per line. Over budget: lines fall back to the previous colour.
 */
import { SH } from '../../../core/protocol';
import { VideoChipId } from '../../../core/types';
import { FULLSCREEN_VS, Program, Target, DoubleTarget } from '../../../render/gl';
import type { QualityProfile } from '../../../render/quality';
import type { VideoChip, VideoChipContext, VideoChipDescriptor, VideoFrame, VideoTarget, VideoChipStats } from '../types';
import { FrameSignals } from '../signals';
import { CopperList, COPPER_LINES, COPPER_WRITES, LIST_STRIDE } from './list';
import { COPPER_BASE, COPPER_BYTES, newCopperProgram, readCopperProgram } from './program';
import { COPPER_LIST_FS, COPPER_TRAIL_FS, COPPER_PRESENT_FS, glowTaps } from './shaders';
import { zoomOf, type CameraTrack } from '../horizon/chip-camera';

/**
 * The trail with the camera (26, N1): the old light moves by whole low-res pixels with the world (the remainder
 * carries to the next frame), so a pan doesn't smear it across the screen. A zoom or a jump clears it instead: Copper's
 * trail is short, and rescaling a raster by fractions would blur its lines.
 */
export class TrailCarry {
  sx = 0;
  sy = 0;
  private cx = 0;
  private cy = 0;
  /** After a list build: the shift (pixels, y up) for this frame's trail pass; returns false to clear the trail. */
  step(t: CameraTrack, k: number): boolean {
    this.sx = this.sy = 0;
    if (!t.moved) return true;
    if (t.cut || t.zoom !== t.prevZoom) {
      this.cx = this.cy = 0;
      return false;
    }
    this.cx += t.dx * k;
    this.cy += t.dy * k;
    this.sx = Math.round(this.cx);
    this.sy = Math.round(this.cy);
    this.cx -= this.sx;
    this.cy -= this.sy;
    return true;
  }
}

export const COPPER_DESCRIPTOR: VideoChipDescriptor = {
  id: VideoChipId.Copper,
  key: 'copper',
  name: 'Copper',
  revision: 1,
  unitName: 'register write per line',
  units: 23,
  resolutionRule: { kind: 'short-side', pixels: COPPER_LINES },
  tables: [{ start: COPPER_BASE, end: COPPER_BASE + COPPER_BYTES, what: 'Copper program: bar and plasma registers, bar profile, sine, priorities, line wait and colour masks' }],
  reportMap: {
    pitch: 'Bar spacing (each sounding voice is a group of raster bars at its height; low notes space them wide)',
    loudness: 'Bar brightness',
    harshness: 'Bar noise (the bar lines flicker at the tick rate, and tear)',
    kick: 'Bars jump',
    overBudget: 'Lines fall back to the previous colour (writes that miss never happen; the last colour bleeds right)',
  },
  crunchMap: {
    low: 'Clean raster bars and smooth gradients, a soft glow',
    high: 'Bars lose sync and roll; colour drops to 9-bit, then 6-bit steps',
  },
  touchGuides: true,
  gpu: 'low',
  // The list is always 240 lines on the screen, rebuilt each frame at the camera's zoom: any zoom works. Per-line
  // programs can't rotate (26 "Picture"); N2 decides between a rotated overlay and rotating the output.
  camera: { rotate: false },
};

/** List rebuilds by quality level: every frame on 0–2, every 2nd frame on 3, every 3rd on 4. */
export function listEveryFor(level: number): number {
  return level >= 4 ? 3 : level === 3 ? 2 : 1;
}

/**
 * When to rebuild the Copper List. The build is Copper's whole CPU cost, so on weak devices (quality
 * 3, 4) it runs at 30 or 20 Hz while the GPU passes still run every frame. Any touch, fired event or
 * first-touch ring rebuilds at once (rule 2: the finger is never late), and a skipped frame's time
 * isn't lost: the next build sees the time since the last one. Allocation-free.
 */
export class ListPacer {
  every = 1;
  private age = 0;
  private dt = 0;
  private readonly held = {} as VideoFrame;
  /** The frame to build from (`f`, or a copy carrying the time since the last build), or null to keep the last list. */
  next(f: VideoFrame, mustBuild = false): VideoFrame | null {
    this.dt += Math.max(0, f.dt);
    this.age++;
    const urgent = mustBuild || f.touches.count > 0 || f.fired.count > 0 || f.firstTouch.active;
    if (!urgent && this.age < this.every) return null;
    let lf = f;
    if (this.dt !== f.dt) {
      lf = Object.assign(this.held, f);
      lf.dt = Math.min(0.1, this.dt);
    }
    this.age = 0;
    this.dt = 0;
    return lf;
  }
  force(): void {
    this.age = 1e9;
    this.dt = 0;
  }
}

export class CopperChip implements VideoChip {
  readonly descriptor = COPPER_DESCRIPTOR;
  readonly bootSeconds = 0.9;
  readonly list = new CopperList();
  readonly program = newCopperProgram();
  readonly signals = new FrameSignals();
  private gl!: WebGL2RenderingContext;
  private ready = false;
  private pList: Program | null = null;
  private pTrail: Program | null = null;
  private pPresent: Program | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private tCol: WebGLTexture | null = null;
  private tPos: WebGLTexture | null = null;
  private img: Target | null = null;
  private trail: DoubleTarget | null = null;
  private texLines = 0;
  private trailOn = true;
  private glowTaps = 6;
  private readonly taps = new Float32Array(24);
  private glow = 0.35;
  private scan = 0.6;
  private trailClean = true;
  readonly pacer = new ListPacer();
  private listStale = false;
  readonly carry = new TrailCarry();

  init(ctx: VideoChipContext, quality: QualityProfile): void {
    const gl = ctx.gl;
    this.gl = gl;
    this.pList = new Program(gl, FULLSCREEN_VS, COPPER_LIST_FS, 'copper-list');
    this.pTrail = new Program(gl, FULLSCREEN_VS, COPPER_TRAIL_FS, 'copper-trail');
    this.pPresent = new Program(gl, FULLSCREEN_VS, COPPER_PRESENT_FS, 'copper-present');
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
    this.tCol = mk();
    this.tPos = mk();
    this.texLines = 0;
    this.img = new Target(gl, 4, 4, 'rgba8', true, 'linear');
    this.trail = new DoubleTarget(gl, 4, 4, 'rgba8', true, 'linear');
    this.trailClean = true;
    this.ready = true;
    this.setQuality(quality);
  }

  /** The ladder: the list (the picture itself) is the same at every level; only the finish changes. */
  setQuality(q: QualityProfile): void {
    const l = q.level;
    this.glowTaps = l === 0 ? 12 : l === 1 ? 6 : 0;
    glowTaps(this.glowTaps, this.taps);
    this.glow = l === 0 ? 0.42 : 0.32;
    this.trailOn = l <= 2;
    this.scan = l >= 4 ? 0 : 0.6;
    // The list build is Copper's whole CPU cost (a few ms a frame on a phone). On the two lowest
    // levels it runs at 30 or 20 Hz; the trail and the present pass still run every frame, and any
    // touch or event rebuilds at once (rule 2: the finger is never late).
    this.pacer.every = listEveryFor(l);
    if (!this.trailOn) this.trailClean = true;
  }

  resize(): void {
    /* The list follows the world size each frame; the present pass follows the target. */
  }

  render(f: VideoFrame, target: VideoTarget): void {
    if (!this.ready) return;
    const lf = this.pacer.next(f, this.list.lines === 0);
    if (lf) {
      readCopperProgram(f.memory, this.program);
      // The camera first: the signals keep event positions between frames, so they read the anchored frame too.
      const af = this.list.view(lf);
      this.signals.update(af);
      this.list.build(af, this.program, this.signals);
      this.listStale = false;
      if (!this.carry.step(this.list.track, this.list.k)) this.trailClean = true;
    } else {
      this.listStale = true;
      this.carry.sx = this.carry.sy = 0;
    }
    const el = f.hasWorld ? f.snap[SH.elasticity] : 0.5;
    const tau = 0.035 + 0.12 * el * el + 0.03 * this.signals.echoes;
    const keep = Math.exp((-Math.max(0, f.dt) * this.signals.holdDecay) / tau);
    this.draw(f, target, keep, this.signals.clip);
  }

  renderBoot(f: VideoFrame, target: VideoTarget, u: number): void {
    if (!this.ready) return;
    const z = zoomOf(f.screen);
    this.list.bootPattern(f.screen.worldW * z, f.screen.worldH * z, f.palette, u);
    this.listStale = false;
    this.pacer.force(); // the first real frame builds the list
    this.trailClean = true;
    this.draw(f, target, 0, 0, true);
  }

  private upload(): void {
    if (this.listStale && this.texLines === this.list.lines) return; // the list hasn't changed
    const gl = this.gl;
    const L = this.list.lines;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tCol);
    if (L !== this.texLines) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, LIST_STRIDE, L, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.list.col);
    else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LIST_STRIDE, L, gl.RGBA, gl.UNSIGNED_BYTE, this.list.col);
    gl.bindTexture(gl.TEXTURE_2D, this.tPos);
    if (L !== this.texLines) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, LIST_STRIDE, L, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, this.list.pos);
    else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LIST_STRIDE, L, gl.RED_INTEGER, gl.UNSIGNED_SHORT, this.list.pos);
    this.texLines = L;
  }

  private draw(f: VideoFrame, target: VideoTarget, keep: number, split: number, boot = false): void {
    const gl = this.gl;
    const W = this.list.width;
    const L = this.list.lines;
    this.upload();
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    // 1. Run the list into the low-res image.
    const img = this.img!;
    if (img.resize(W, L)) this.trailClean = true;
    img.bind();
    this.pList!.use().tex('uCol', 0, this.tCol).tex('uPos', 1, this.tPos).i1('uLines', L);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    let src = img.tex;
    // 2. Trail: light lingers as long as the sound decays.
    if (this.trailOn && !boot) {
      const tr = this.trail!;
      if (tr.resize(W, L)) this.trailClean = true;
      if (this.trailClean) {
        tr.read.clear();
        this.trailClean = false;
      }
      tr.write.bind();
      const pt = this.pTrail!.use().tex('uCur', 0, img.tex).tex('uPrev', 1, tr.read.tex).f1('uKeep', keep);
      gl.uniform2i(pt.u('uShift'), this.carry.sx, this.carry.sy);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      tr.swap();
      src = tr.read.tex;
    }
    // 3. Present: scale up, centred; the short side is exactly 240 lines.
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.width, target.height);
    const short = Math.min(target.width, target.height);
    const pxPer = short / COPPER_LINES;
    const pp = this.pPresent!.use();
    gl.uniform2fv(pp.u('uTaps'), this.taps);
    pp.tex('uImg', 0, src)
      .f2('uRes', target.width, target.height)
      .f2('uGrid', W, L)
      .f1('uPx', pxPer)
      .f1('uScan', pxPer >= 2.5 ? this.scan : 0)
      .f1('uGlow', f.reducedMotion ? this.glow * 0.7 : this.glow)
      .i1('uGlowTaps', this.glowTaps)
      .f1('uSplit', split);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  stats(): VideoChipStats {
    const l = this.list;
    return { unitsUsed: Math.min(COPPER_WRITES, l.maxUsed), sharing: l.overLines, lines: l.lines, groups: l.groupCount, dropped: l.dropped, damage: this.program.damage };
  }

  lost(): void {
    this.ready = false;
    this.pList = this.pTrail = this.pPresent = null;
    this.img = null;
    this.trail = null;
  }

  dispose(): void {
    if (!this.ready) return;
    const gl = this.gl;
    this.pList?.dispose();
    this.pTrail?.dispose();
    this.pPresent?.dispose();
    for (const t of [this.tCol, this.tPos]) if (t) gl.deleteTexture(t);
    this.img?.dispose();
    this.trail?.dispose();
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.ready = false;
  }
}

export function createCopper(): VideoChip {
  return new CopperChip();
}
