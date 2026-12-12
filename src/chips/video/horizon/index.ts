/**
 * Horizon: low-poly 3D (17-video-chips.md §Horizon).
 *
 * The void tilts into a landscape: a floor recedes from the camera into fog and a horizon, Pulses roll
 * across it as ripples, and matter floats over it as faceted, flat-shaded bodies that wobble on a
 * coarse vertex grid. Drawn at about 240 px on the short side and scaled up without smoothing.
 *
 * Its 23: polygons per object (scene.ts). Over budget: objects lose polygons.
 * The same position always means the same place: see camera.ts (the play plane is the image plane).
 *
 * Adaptive quality (20 §5): the 240-px picture is the chip's look at every level. Strong GPUs get a
 * finer floor, reflections in it, a two-pass bloom and more shards; weak ones a coarser floor, no
 * reflections, a cheap bloom (then none) and no decorative shards. The upscale is the only full-size
 * pass, and the host's render scale already sizes it.
 */
import { VideoChipId, Kind } from '../../../core/types';
import { RH } from '../../../core/protocol';
import { FULLSCREEN_VS, Program } from '../../../render/gl';
import type { QualityProfile } from '../../../render/quality';
import type { VideoChip, VideoChipContext, VideoChipDescriptor, VideoFrame, VideoTarget, VideoChipStats } from '../types';
import { HorizonScene, VERT_FLOATS } from './scene';
import { FOCAL, CAM_H, NEAR, FAR, T_FLOOR_MAX, FLOOR_CELL } from './camera';
import { HORIZON_ROM_BASE, HORIZON_ROM_BYTES, FACETS } from './mesh';
import { OBJ_VS, OBJ_FS, FLOOR_VS, FLOOR_FS, SKY_FS, BRIGHT_FS, BLUR_FS, POST_FS } from './shaders';

/** The boot screen's floor reveal line when there is none (a finite number: GLSL has no safe infinity). */
const NO_REVEAL = 1e9;

/** Pixels along the short side (17: "About 240 pixels"). */
export const HORIZON_SHORT = 240;

export const HORIZON_DESCRIPTOR: VideoChipDescriptor = {
  id: VideoChipId.Horizon,
  key: 'horizon',
  name: 'Horizon',
  revision: 1,
  unitName: 'polygon per object',
  units: 23,
  resolutionRule: { kind: 'short-side', pixels: HORIZON_SHORT },
  tables: [{ start: HORIZON_ROM_BASE, end: HORIZON_ROM_BASE + HORIZON_ROM_BYTES, what: 'Mesh ROM: 6 templates × 23 facets (scale byte + 9 signed bytes per facet)' }],
  reportMap: {
    pitch: 'Ripple height across the floor (high notes stand tall; low notes roll long and low)',
    loudness: 'Glow and fog (matter lights the floor; the fog and the horizon glow with the mix)',
    harshness: 'Polygon jitter',
    kick: 'The floor heaves',
    overBudget: 'Objects lose polygons (they circle the body, or lie on the floor beneath it)',
  },
  crunchMap: {
    low: 'Clean flat shading at 240 px, fine colour, one-pixel vertex snap',
    high: 'Fewer pixels and colours, a coarser vertex grid, polygons wobble and break apart; motion steps at the tick rate',
  },
  touchGuides: true,
  gpu: 'medium',
  // Polygons and a pinhole: any zoom works (the 240-px picture stays 240 px). Its camera tilt is fixed (17); rotating
  // the view waits for N2.
  camera: { rotate: false },
};

/** Per quality level: floor grid density (vertices per su), reflections, bloom, decorative shards. */
export interface HorizonTier {
  floorDensity: number;
  reflections: boolean;
  /** Bloom buffer divisor (2 = half the low-res picture, 4 = a quarter); 0 = off. */
  bloomDiv: number;
  bloomPasses: number;
  debris: number;
  debrisCap: number;
  short: number;
}
export function horizonTier(level: number): HorizonTier {
  switch (Math.max(0, Math.min(4, level | 0))) {
    case 0:
      return { floorDensity: 64, reflections: true, bloomDiv: 2, bloomPasses: 2, debris: 1, debrisCap: 512, short: HORIZON_SHORT };
    case 1:
      return { floorDensity: 50, reflections: true, bloomDiv: 2, bloomPasses: 1, debris: 1, debrisCap: 384, short: HORIZON_SHORT };
    case 2:
      return { floorDensity: 40, reflections: false, bloomDiv: 4, bloomPasses: 1, debris: 0.6, debrisCap: 192, short: HORIZON_SHORT };
    case 3:
      return { floorDensity: 30, reflections: false, bloomDiv: 4, bloomPasses: 1, debris: 0.35, debrisCap: 96, short: HORIZON_SHORT };
    default:
      return { floorDensity: 22, reflections: false, bloomDiv: 0, bloomPasses: 0, debris: 0, debrisCap: 1, short: 216 };
  }
}

/** Crunch → pixels on the short side, vertex snap (px), colour levels per channel. */
export function crunchLook(c: number, short: number): { short: number; snap: number; levels: number } {
  const px = c < 0.45 ? short : c < 0.7 ? Math.round(short * 0.8) : c < 0.85 ? Math.round(short * 0.66) : Math.round(short * 0.5);
  const snap = c < 0.6 ? 1 : c < 0.8 ? 2 : 3;
  const levels = c < 0.5 ? 31 : c < 0.8 ? 15 : 7;
  return { short: px, snap, levels };
}

class Rt {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  depth: WebGLRenderbuffer | null = null;
  w = 0;
  h = 0;
  constructor(
    private gl: WebGL2RenderingContext,
    private withDepth: boolean,
    private linear: boolean,
  ) {
    this.tex = gl.createTexture()!;
    this.fbo = gl.createFramebuffer()!;
    if (withDepth) this.depth = gl.createRenderbuffer();
  }
  size(w: number, h: number): boolean {
    w = Math.max(1, w | 0);
    h = Math.max(1, h | 0);
    if (w === this.w && h === this.h) return false;
    const gl = this.gl;
    this.w = w;
    this.h = h;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    const f = this.linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    if (this.withDepth && this.depth) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
    }
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return true;
  }
  dispose(): void {
    const gl = this.gl;
    gl.deleteTexture(this.tex);
    gl.deleteFramebuffer(this.fbo);
    if (this.depth) gl.deleteRenderbuffer(this.depth);
  }
}

export class HorizonChip implements VideoChip {
  readonly descriptor = HORIZON_DESCRIPTOR;
  readonly bootSeconds = 1.1;
  readonly scene = new HorizonScene();
  private gl!: WebGL2RenderingContext;
  private ready = false;
  private tier = horizonTier(2);
  private pObj: Program | null = null;
  private pFloor: Program | null = null;
  private pSky: Program | null = null;
  private pBright: Program | null = null;
  private pBlur: Program | null = null;
  private pPost: Program | null = null;
  private vaoEmpty: WebGLVertexArrayObject | null = null;
  private vaoFloor: WebGLVertexArrayObject | null = null;
  private vboFloor: WebGLBuffer | null = null;
  private iboFloor: WebGLBuffer | null = null;
  private floorIndices = 0;
  private floorCols = 0;
  private floorRows = 0;
  private vaoSolid: WebGLVertexArrayObject | null = null;
  private vboSolid: WebGLBuffer | null = null;
  private vaoGlow: WebGLVertexArrayObject | null = null;
  private vboGlow: WebGLBuffer | null = null;
  private low: Rt | null = null;
  private bloomD: Rt | null = null;
  private bloomA: Rt | null = null;
  private bloomB: Rt | null = null;
  private levels = 31;
  private snap = 1;
  private lastStep = -1;
  private held = false;
  private kindCols = new Float32Array(24);
  private stat = { frames: 0, tris: 0, floorTris: 0 };

  init(ctx: VideoChipContext, quality: QualityProfile): void {
    const gl = ctx.gl;
    this.gl = gl;
    this.pObj = new Program(gl, OBJ_VS, OBJ_FS, 'horizon-obj');
    this.pFloor = new Program(gl, FLOOR_VS, FLOOR_FS, 'horizon-floor');
    this.pSky = new Program(gl, FULLSCREEN_VS, SKY_FS, 'horizon-sky');
    this.pBright = new Program(gl, FULLSCREEN_VS, BRIGHT_FS, 'horizon-bright');
    this.pBlur = new Program(gl, FULLSCREEN_VS, BLUR_FS, 'horizon-blur');
    this.pPost = new Program(gl, FULLSCREEN_VS, POST_FS, 'horizon-post');
    this.vaoEmpty = gl.createVertexArray();
    this.vaoFloor = gl.createVertexArray();
    this.vboFloor = gl.createBuffer();
    this.iboFloor = gl.createBuffer();
    this.floorCols = this.floorRows = 0;
    const mkTri = (cap: number): [WebGLVertexArrayObject, WebGLBuffer] => {
      const vao = gl.createVertexArray()!;
      const vbo = gl.createBuffer()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, cap * 3 * VERT_FLOATS * 4, gl.DYNAMIC_DRAW);
      const stride = VERT_FLOATS * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 24);
      gl.bindVertexArray(null);
      return [vao, vbo];
    };
    [this.vaoSolid, this.vboSolid] = mkTri(this.scene.solid.capTris);
    [this.vaoGlow, this.vboGlow] = mkTri(this.scene.glow.capTris);
    this.low = new Rt(gl, true, false);
    this.bloomD = new Rt(gl, false, true);
    this.bloomA = new Rt(gl, false, true);
    this.bloomB = new Rt(gl, false, true);
    this.lastStep = -1;
    this.held = false;
    this.ready = true;
    this.setQuality(quality);
  }

  setQuality(q: QualityProfile): void {
    this.tier = horizonTier(q.level);
    this.scene.debrisScale = this.tier.debris;
    this.scene.setDebrisCap(this.tier.debrisCap);
  }

  resize(): void {
    /* The low-res picture follows the world's shape each frame; the upscale follows the target. */
  }

  /** The floor grid: (cols + 1) × (rows + 1) vertices in screen space, two triangles per cell. */
  private ensureFloor(worldW: number, floorSpan: number): void {
    const d = this.tier.floorDensity;
    const cols = Math.max(8, Math.round(d * worldW));
    const rows = Math.max(6, Math.round(d * floorSpan));
    if (cols === this.floorCols && rows === this.floorRows) return;
    this.floorCols = cols;
    this.floorRows = rows;
    const gl = this.gl;
    const verts = new Float32Array((cols + 1) * (rows + 1) * 2);
    for (let r = 0; r <= rows; r++)
      for (let c = 0; c <= cols; c++) {
        const i = (r * (cols + 1) + c) * 2;
        verts[i] = c / cols;
        verts[i + 1] = r / rows;
      }
    const idx = new Uint32Array(cols * rows * 6);
    let k = 0;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const a = r * (cols + 1) + c;
        const b = a + 1;
        const cc = a + cols + 1;
        const dd = cc + 1;
        // Alternate the diagonal (the facets read as a lattice, not as stripes).
        if ((r + c) % 2 === 0) {
          idx[k++] = a; idx[k++] = b; idx[k++] = dd;
          idx[k++] = a; idx[k++] = dd; idx[k++] = cc;
        } else {
          idx[k++] = a; idx[k++] = b; idx[k++] = cc;
          idx[k++] = b; idx[k++] = dd; idx[k++] = cc;
        }
      }
    gl.bindVertexArray(this.vaoFloor);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vboFloor);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.iboFloor);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.floorIndices = k;
  }

  render(f: VideoFrame, target: VideoTarget): void {
    if (!this.ready) return;
    const c = Math.max(0, Math.min(1, f.crunch));
    // High Crunch: the picture steps at the chip's tick rate, then half of it (07 "Motion").
    const tick = f.report && f.report[RH.tickRate] > 0 ? Math.min(30, Math.max(12, f.report[RH.tickRate])) : 30;
    const stepHz = c > 0.85 ? tick / 2 : c > 0.62 ? tick : 0;
    let frame = f;
    if (stepHz > 0) {
      const since = f.wall - this.lastStep;
      if (this.held && since >= 0 && since < 1 / stepHz && f.fired.count === 0) {
        this.post(f, target);
        return;
      }
      frame = { ...f, dt: Math.min(0.1, this.lastStep < 0 ? f.dt : since) };
      this.lastStep = f.wall;
    }
    this.held = stepHz > 0;
    this.scene.build(frame);
    this.drawLow(frame, c);
    this.bloom();
    this.post(frame, target);
  }

  private uploadKinds(f: VideoFrame): void {
    this.kindCols.set(f.palette.kinds);
  }

  /** The low-res picture: horizon band, reflections, floor, matter. */
  private drawLow(f: VideoFrame, c: number, reveal = NO_REVEAL): void {
    const gl = this.gl;
    const S = this.scene;
    const cam = S.cam;
    const g = S.g;
    const look = crunchLook(c, this.tier.short);
    this.levels = look.levels;
    this.snap = look.snap;
    const lw = Math.max(16, Math.round(look.short * cam.W));
    const lh = Math.max(16, Math.round(look.short * cam.H));
    const low = this.low!;
    low.size(lw, lh);
    gl.bindFramebuffer(gl.FRAMEBUFFER, low.fbo);
    gl.viewport(0, 0, lw, lh);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 1);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.uploadKinds(f);

    const projA = -(FAR + NEAR) / (FAR - NEAR);
    const projB = (-2 * FAR * NEAR) / (FAR - NEAR);
    const px = FOCAL / (cam.W / 2);
    const py = FOCAL / (cam.H / 2);
    const fogC = g.fog;
    const fogD = g.fogDensity;

    // 1. The horizon band (fog where the floor runs out; a glow above the horizon when it's loud).
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.vaoEmpty);
    this.pSky!.use().f2('uWorld', cam.W, cam.H).f1('uHorizon', cam.horizonY).f1('uFloorTop', cam.floorTopY).f3('uFogC', fogC[0], fogC[1], fogC[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Upload matter.
    const solidN = S.solid.n;
    const glowN = S.glow.n;
    if (solidN > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vboSolid);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, S.solid.data, 0, solidN * VERT_FLOATS);
    }
    if (glowN > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vboGlow);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, S.glow.data, 0, glowN * VERT_FLOATS);
    }
    const po = this.pObj!.use();
    po.f4('uProj', px, py, projA, projB).f2('uLowRes', lw, lh).f1('uSnap', this.snap).f3('uUp', cam.up[0], cam.up[1], cam.up[2]).f1('uCamH', CAM_H).f1('uFogD', fogD).f3('uFogC', fogC[0], fogC[1], fogC[2]);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);

    // 2. Reflections in the floor (strong GPUs): matter mirrored under the floor plane, dimmed.
    if (this.tier.reflections && reveal >= NO_REVEAL) {
      po.f1('uMirror', 1).f1('uDim', 0.28).f1('uAdd', 0);
      if (solidN > 0) {
        gl.bindVertexArray(this.vaoSolid);
        gl.drawArrays(gl.TRIANGLES, 0, solidN);
      }
      if (glowN > 0) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.depthMask(false);
        po.f1('uDim', 0.22).f1('uAdd', 1);
        gl.bindVertexArray(this.vaoGlow);
        gl.drawArrays(gl.TRIANGLES, 0, glowN);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
    }

    // 3. The floor (added over its reflections; writes depth so matter sits on it properly).
    const floorSpan = cam.floorTopY + cam.H / 2 + 0.04;
    this.ensureFloor(cam.W + 0.06, floorSpan);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    const pf = this.pFloor!.use();
    const a = f.palette.accent;
    const pc = f.palette.kinds;
    pf.f4('uProj', px, py, projA, projB)
      .f2('uLowRes', lw, lh)
      .f1('uSnap', this.snap)
      .f2('uWorld', cam.W, cam.H)
      .f1('uFloorTop', cam.floorTopY)
      .f1('uF', FOCAL)
      .f1('uSinT', cam.sinT)
      .f1('uCosT', cam.cosT)
      .f1('uCamH', CAM_H)
      .f3('uUp', cam.up[0], cam.up[1], cam.up[2])
      .f3('uFwd', cam.fwd[0], cam.fwd[1], cam.fwd[2])
      .f1('uTFar', T_FLOOR_MAX)
      .f1('uFogD', fogD)
      .f1('uLift', g.lift)
      .f3('uSky', g.sky[0], g.sky[1], g.sky[2])
      .f3('uAccent', a[0], a[1], a[2])
      .f1('uCellSu', 1 / Math.max(8, this.tier.floorDensity))
      .f3('uGrid', g.grid[0], g.grid[1], g.grid[2])
      .f3('uFogC', fogC[0], fogC[1], fogC[2])
      .f1('uCell', FLOOR_CELL)
      .f4('uGridCam', S.grid[0], S.grid[1], S.grid[2], S.grid[3])
      .f1('uSpacing', Math.max(0.02, g.spacing))
      .f2('uCellHalf', g.cellHalf[0], g.cellHalf[1])
      .f1('uBeatInBar', g.beatInBar)
      .f1('uBpb', g.beatsPerBar)
      .f3('uPulsarCol', pc[Kind.Pulsar * 3], pc[Kind.Pulsar * 3 + 1], pc[Kind.Pulsar * 3 + 2])
      .f1('uPxSu', 1 / look.short)
      .f1('uReveal', reveal)
      .i1('uSrcN', S.sources.n)
      .i1('uLightN', S.lights.n)
      .i1('uPulsarN', g.pulsarN);
    gl.uniform3fv(pf.u('uKind'), this.kindCols);
    gl.uniform4fv(pf.u('uSrcA'), S.sources.a);
    gl.uniform4fv(pf.u('uSrcB'), S.sources.b);
    gl.uniform4fv(pf.u('uSrcC'), S.sources.c);
    gl.uniform4fv(pf.u('uLightA'), S.lights.a);
    gl.uniform4fv(pf.u('uLightB'), S.lights.b);
    gl.uniform4fv(pf.u('uPulsar'), g.pulsars);
    gl.bindVertexArray(this.vaoFloor);
    gl.drawElements(gl.TRIANGLES, this.floorIndices, gl.UNSIGNED_INT, 0);
    gl.disable(gl.BLEND);

    // 4. Matter: solid facets, then additive light (rings, ribbons, trails, beams, shards).
    po.use().f1('uMirror', 0).f1('uDim', 1).f1('uAdd', 0);
    if (solidN > 0) {
      gl.bindVertexArray(this.vaoSolid);
      gl.drawArrays(gl.TRIANGLES, 0, solidN);
    }
    if (glowN > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      po.f1('uAdd', 1);
      gl.bindVertexArray(this.vaoGlow);
      gl.drawArrays(gl.TRIANGLES, 0, glowN);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);
    this.stat.frames++;
    this.stat.tris = (solidN + glowN) / 3;
    this.stat.floorTris = this.floorIndices / 3;
  }

  /** A small bloom on the low-res picture, with persistence (light lingers by the audio decay). */
  private bloom(): void {
    const T = this.tier;
    if (T.bloomDiv <= 0) return;
    const gl = this.gl;
    const low = this.low!;
    const bw = Math.max(4, Math.round(low.w / T.bloomDiv));
    const bh = Math.max(4, Math.round(low.h / T.bloomDiv));
    const D = this.bloomD!;
    D.size(bw, bh);
    this.bloomA!.size(bw, bh);
    this.bloomB!.size(bw, bh);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vaoEmpty);
    gl.bindFramebuffer(gl.FRAMEBUFFER, D.fbo);
    gl.viewport(0, 0, bw, bh);
    this.pBright!.use().tex('uSrc', 0, low.tex).f2('uTexel', 1 / low.w, 1 / low.h).f1('uThr', 0.32);
    // The low-res picture is nearest-filtered; four taps at ±1 texel still cover the block.
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // The camera: the bloom's persistence moves with the world; a jump drops it (26, N1).
    const tr = this.scene.track;
    const cam = this.scene.cam;
    const move = tr.moved && !tr.cut;
    const keep = tr.cut ? 0 : this.scene.g.bloomKeep;
    const kz = tr.prevZoom / tr.zoom;
    const shx = (tr.dx * tr.prevZoom) / cam.W;
    const shy = (tr.dy * tr.prevZoom) / cam.H;
    for (let p = 0; p < T.bloomPasses; p++) {
      // A → B with persistence from B's last frame: swap so B always holds the latest.
      const src = p === 0 ? D : this.bloomB!;
      const dst = this.bloomA!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      gl.viewport(0, 0, bw, bh);
      this.pBlur!.use()
        .tex('uSrc', 0, src.tex)
        .tex('uPrev', 1, this.bloomB!.tex)
        .f2('uTexel', 1 / bw, 1 / bh)
        .f1('uKeep', p === 0 ? keep : 0)
        .f1('uMove', move ? 1 : 0)
        .f1('uK', kz)
        .f2('uShift', shx, shy);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const t = this.bloomA;
      this.bloomA = this.bloomB;
      this.bloomB = t;
    }
  }

  /** Up to the screen: no smoothing, dithered to the chip's colour depth. */
  private post(f: VideoFrame, target: VideoTarget): void {
    const gl = this.gl;
    const low = this.low!;
    const g = this.scene.g;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.width, target.height);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.vaoEmpty);
    const bloomOn = this.tier.bloomDiv > 0;
    const p = this.pPost!.use();
    p.tex('uLow', 0, low.tex)
      .tex('uBloom', 1, bloomOn ? this.bloomB!.tex : low.tex)
      .f2('uLowRes', low.w, low.h)
      .f1('uBloomK', bloomOn ? g.bloom * (f.reducedMotion ? 0.8 : 1) : 0)
      .f1('uLevels', this.levels)
      .f1('uInvert', g.invert)
      .f1('uSplit', g.split);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  /**
   * The boot screen, in Horizon's own way: the floor's grid is raised row by row from the bottom of
   * the screen to the horizon, and a body's 23 facets fly in and lock together.
   */
  renderBoot(f: VideoFrame, target: VideoTarget, u: number): void {
    if (!this.ready) return;
    const S = this.scene;
    S.buildBoot(f, u);
    const cam = S.cam;
    const reveal = -cam.H / 2 + (cam.floorTopY + cam.H / 2 + 0.05) * Math.min(1, u * 1.6);
    this.drawLow(f, 0.2, reveal);
    this.bloom();
    this.post(f, target);
  }

  stats(): VideoChipStats {
    const S = this.scene;
    return {
      unitsUsed: S.bodyFacets,
      sharing: S.looseFacets,
      objects: S.objects,
      facets: S.objectFacets,
      tris: this.stat.tris,
      floorTris: this.stat.floorTris,
      perObject: FACETS,
    };
  }

  lost(): void {
    this.ready = false;
    this.pObj = this.pFloor = this.pSky = this.pBright = this.pBlur = this.pPost = null;
    this.low = this.bloomD = this.bloomA = this.bloomB = null;
  }

  dispose(): void {
    if (!this.ready) return;
    const gl = this.gl;
    for (const p of [this.pObj, this.pFloor, this.pSky, this.pBright, this.pBlur, this.pPost]) p?.dispose();
    for (const v of [this.vaoEmpty, this.vaoFloor, this.vaoSolid, this.vaoGlow]) if (v) gl.deleteVertexArray(v);
    for (const b of [this.vboFloor, this.iboFloor, this.vboSolid, this.vboGlow]) if (b) gl.deleteBuffer(b);
    for (const t of [this.low, this.bloomD, this.bloomA, this.bloomB]) t?.dispose();
    this.ready = false;
  }
}

export function createHorizon(): VideoChip {
  return new HorizonChip();
}
