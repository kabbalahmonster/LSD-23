/**
 * Nebula: liquid light (17-video-chips.md). The default video chip.
 *
 * Per frame:
 *   1. CPU: NebulaScene builds instance lists (shapes, splats, particles) and field parameters.
 *   2. Fluid (stable fluids): forces → velocity splats → vorticity → viscosity → project → advect;
 *      dye splats → advect dye (dissipation tied to audio decay; Voids eat light).
 *   3. Phosphor: previous light × persistence, then the crisp matter shapes and particles on top.
 *   4. Scene: dye + phosphor, warped by the kick pump, bass wobble, the Bang's shockwave, Void lensing.
 *   5. Bloom (dual filter), then the final pass: tone map, Bang invert, tint, and Crunch.
 * The image goes into the host's target; Safe Light runs after it (the chip never sees it).
 */
import { RH, SH } from '../../../core/protocol';
import { VideoChipId } from '../../../core/types';
import { HDR } from '../../../memory/map';
import { FULLSCREEN_VS, Program, Target, DoubleTarget, drawFullscreen } from '../../../render/gl';
import type { QualityProfile } from '../../../render/quality';
import type { VideoChip, VideoChipContext, VideoChipDescriptor, VideoFrame, VideoTarget, VideoChipStats } from '../types';
import * as S from './shaders';
import { NebulaScene, INST_FLOATS, SPLAT_FLOATS, PARTICLE_FLOATS, INJECTORS } from './scene';

export const NEBULA_DESCRIPTOR: VideoChipDescriptor = {
  id: VideoChipId.Nebula,
  key: 'nebula',
  name: 'Nebula',
  revision: 1,
  unitName: 'fluid injector',
  units: 23,
  resolutionRule: { kind: 'adaptive' },
  tables: [],
  reportMap: {
    pitch: 'Ripple wavelength (low notes make long, slow rings)',
    loudness: 'Glow',
    harshness: 'Chromatic fringe',
    kick: 'Shoves the fluid',
    overBudget: 'Injectors merge, colour goes muddy',
  },
  crunchMap: {
    low: 'Studio: soft additive glow, smooth fluid, deep bloom, native resolution',
    high: 'Blown Cartridge: chunky low-res pixels, dithered 9-bit-style colour, stepped motion, scanlines, palette cycling',
  },
  touchGuides: false,
  gpu: 'high',
};

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class NebulaChip implements VideoChip {
  readonly descriptor = NEBULA_DESCRIPTOR;
  private gl!: WebGL2RenderingContext;
  private ctx!: VideoChipContext;
  private q!: QualityProfile;
  private scene = new NebulaScene(12288);
  private ready = false;
  private w = 1;
  private h = 1;
  private worldW = 1;
  private worldH = 1;
  private fluidOn = true;

  // GL resources
  private p!: Record<string, Program>;
  private emptyVao!: WebGLVertexArrayObject;
  private quadVao!: WebGLVertexArrayObject;
  private annVao!: WebGLVertexArrayObject;
  private splatVao!: WebGLVertexArrayObject;
  private partVao!: WebGLVertexArrayObject;
  private quadInst!: WebGLBuffer;
  private annInst!: WebGLBuffer;
  private splatInst!: WebGLBuffer;
  private partBuf!: WebGLBuffer;
  private partCap = 0;
  private vel!: DoubleTarget;
  private dye!: DoubleTarget;
  private pressure!: DoubleTarget;
  private div!: Target;
  private curl!: Target;
  private x0!: Target;
  private phos!: DoubleTarget;
  private light!: Target;
  private sceneT!: Target;
  private bloomDown: Target[] = [];
  private bloomUp: Target[] = [];
  private held!: Target;
  private heldValid = false;
  private lastStep = -1;
  private fluidAcc = 0;
  private glitch = 0;
  private readonly voidTmp = new Float32Array(16);

  init(ctx: VideoChipContext, quality: QualityProfile): void {
    this.ctx = ctx;
    this.gl = ctx.gl;
    this.q = quality;
    this.fluidOn = ctx.floatTargets;
    const gl = this.gl;
    const P = (fs: string, name: string) => new Program(gl, FULLSCREEN_VS, fs, name);
    this.p = {
      advect: P(S.ADVECT_FS, 'advect'),
      divergence: P(S.DIVERGENCE_FS, 'divergence'),
      curl: P(S.CURL_FS, 'curl'),
      vorticity: P(S.VORTICITY_FS, 'vorticity'),
      diffuse: P(S.DIFFUSE_FS, 'diffuse'),
      pressure: P(S.PRESSURE_FS, 'pressure'),
      gradient: P(S.GRADIENT_FS, 'gradient'),
      scale: P(S.SCALE_FS, 'scale'),
      forces: P(S.FORCES_FS, 'forces'),
      scene: P(S.SCENE_FS, 'scene'),
      bloomPre: P(S.BLOOM_PRE_FS, 'bloomPre'),
      bloomDown: P(S.BLOOM_DOWN_FS, 'bloomDown'),
      bloomUp: P(S.BLOOM_UP_FS, 'bloomUp'),
      final: P(S.FINAL_FS, 'final'),
      copy: P(S.COPY_FS, 'copy'),
      phosphor: P(S.PHOSPHOR_FS, 'phosphor'),
      splat: new Program(gl, S.SPLAT_VS, S.SPLAT_FS, 'splat'),
      shape: new Program(gl, S.SHAPE_VS, S.SHAPE_FS, 'shape'),
      particle: new Program(gl, S.PARTICLE_VS, S.PARTICLE_FS, 'particle'),
    };
    this.emptyVao = gl.createVertexArray()!;

    // Quad mesh (triangle strip).
    const quadMesh = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    const ann: number[] = [];
    for (let i = 0; i <= S.ANNULUS_SEGMENTS; i++) ann.push(i / S.ANNULUS_SEGMENTS, 0, i / S.ANNULUS_SEGMENTS, 1);
    const annMesh = new Float32Array(ann);
    const mkStatic = (data: Float32Array) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return b;
    };
    const quadBuf = mkStatic(quadMesh);
    const annBuf = mkStatic(annMesh);
    this.quadInst = gl.createBuffer()!;
    this.annInst = gl.createBuffer()!;
    this.splatInst = gl.createBuffer()!;
    const shapeVao = (mesh: WebGLBuffer, inst: WebGLBuffer) => {
      const v = gl.createVertexArray()!;
      gl.bindVertexArray(v);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, inst);
      gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_DRAW);
      for (let a = 0; a < 4; a++) {
        gl.enableVertexAttribArray(1 + a);
        gl.vertexAttribPointer(1 + a, 4, gl.FLOAT, false, INST_FLOATS * 4, a * 16);
        gl.vertexAttribDivisor(1 + a, 1);
      }
      gl.bindVertexArray(null);
      return v;
    };
    this.quadVao = shapeVao(quadBuf, this.quadInst);
    this.annVao = shapeVao(annBuf, this.annInst);
    // Splats.
    this.splatVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.splatVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.splatInst);
    gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_DRAW);
    const st = SPLAT_FLOATS * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, st, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, st, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, st, 32);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);
    // Particles.
    this.partBuf = gl.createBuffer()!;
    this.partVao = gl.createVertexArray()!;
    this.setupParticles(Math.max(1, quality.particles));

    // Targets (sized properly in resize / setQuality).
    const f = this.ctx.floatTargets;
    this.vel = new DoubleTarget(gl, 4, 4, 'rg16f', f);
    this.dye = new DoubleTarget(gl, 4, 4, 'rgba16f', f);
    this.pressure = new DoubleTarget(gl, 4, 4, 'r16f', f);
    this.div = new Target(gl, 4, 4, 'r16f', f);
    this.curl = new Target(gl, 4, 4, 'r16f', f);
    this.x0 = new Target(gl, 4, 4, 'rg16f', f);
    this.phos = new DoubleTarget(gl, 4, 4, 'rgba16f', f);
    this.light = new Target(gl, 4, 4, 'rgba16f', f);
    this.sceneT = new Target(gl, 4, 4, 'rgba16f', f);
    this.held = new Target(gl, 4, 4, 'rgba8', f, 'nearest');
    this.bloomDown = [];
    this.bloomUp = [];
    this.ready = true;
    this.heldValid = false;
    this.applySizes();
  }

  private setupParticles(cap: number): void {
    const gl = this.gl;
    this.partCap = cap;
    this.scene.particles.resize(cap);
    gl.bindVertexArray(this.partVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.partBuf);
    gl.bufferData(gl.ARRAY_BUFFER, cap * PARTICLE_FLOATS * 4, gl.DYNAMIC_DRAW);
    const st = PARTICLE_FLOATS * 4;
    for (let a = 0; a < 3; a++) {
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, 4, gl.FLOAT, false, st, a * 16);
    }
    gl.bindVertexArray(null);
    this.scene.particles.dirtyLo = 0;
    this.scene.particles.dirtyHi = cap;
  }

  setQuality(q: QualityProfile): void {
    this.q = q;
    if (!this.ready) return;
    const cap = Math.max(1, q.particles);
    if (cap !== this.partCap) this.setupParticles(cap);
    // Level 0 (strong GPUs): dense decorative particles from audible events (rule 1: only audible events spawn them).
    this.scene.particles.scale = q.particles > 0 ? Math.min(4, q.particles / 8192) : 0;
    this.applySizes();
  }

  resize(width: number, height: number): void {
    this.w = Math.max(1, width | 0);
    this.h = Math.max(1, height | 0);
    const short = Math.min(this.w, this.h);
    this.worldW = this.w / short;
    this.worldH = this.h / short;
    if (this.ready) this.applySizes();
  }

  private applySizes(): void {
    const q = this.q;
    const short = Math.min(this.w, this.h);
    const fs = q.fluidShort;
    this.vel.resize(Math.round(fs * this.worldW), Math.round(fs * this.worldH));
    this.pressure.resize(this.vel.width, this.vel.height);
    this.div.resize(this.vel.width, this.vel.height);
    this.curl.resize(this.vel.width, this.vel.height);
    this.x0.resize(this.vel.width, this.vel.height);
    const ds = Math.min(q.dyeShort, short);
    this.dye.resize(Math.round(ds * this.worldW), Math.round(ds * this.worldH));
    this.phos.resize(this.w, this.h);
    this.light.resize(this.w, this.h);
    this.sceneT.resize(this.w, this.h);
    this.held.resize(this.w, this.h);
    this.heldValid = false;
    // Bloom chain: level 0 at half resolution.
    const levels = Math.max(1, q.bloomLevels);
    const gl = this.gl;
    while (this.bloomDown.length > levels) {
      this.bloomDown.pop()!.dispose();
      this.bloomUp.pop()!.dispose();
    }
    while (this.bloomDown.length < levels) {
      this.bloomDown.push(new Target(gl, 4, 4, 'rgba16f', this.ctx.floatTargets));
      this.bloomUp.push(new Target(gl, 4, 4, 'rgba16f', this.ctx.floatTargets));
    }
    let bw = Math.max(1, this.w >> 1);
    let bh = Math.max(1, this.h >> 1);
    for (let i = 0; i < levels; i++) {
      this.bloomDown[i].resize(bw, bh);
      this.bloomUp[i].resize(bw, bh);
      bw = Math.max(1, bw >> 1);
      bh = Math.max(1, bh >> 1);
    }
  }

  render(f: VideoFrame, target: VideoTarget): void {
    if (!this.ready) return;
    const gl = this.gl;
    if (target.width !== this.w || target.height !== this.h) this.resize(target.width, target.height);
    const c = Math.max(0, Math.min(1, f.crunch));
    this.glitch = f.memory ? Math.min(1, (f.memory[HDR.videoGlitch] ?? 0) / 255) : 0;

    // Motion stepping at high Crunch: the picture steps at the chip's tick rate, then half of it.
    const tick = f.report && f.report[RH.tickRate] > 0 ? Math.min(30, Math.max(12, f.report[RH.tickRate])) : 30;
    const stepHz = c > 0.85 ? tick / 2 : c > 0.62 ? tick : 0;
    let dtStep = f.dt;
    if (stepHz > 0) {
      const since = f.wall - this.lastStep;
      if (this.heldValid && since >= 0 && since < 1 / stepHz && f.fired.count === 0) {
        this.blit(this.held, target);
        this.scene.build(f); // keep event/glow bookkeeping running
        return;
      }
      dtStep = Math.min(0.08, this.lastStep < 0 ? f.dt : since);
      this.lastStep = f.wall;
    }
    const frame = dtStep !== f.dt ? { ...f, dt: dtStep } : f;

    this.scene.build(frame);
    const g = this.scene.g;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);

    if (this.fluidOn) this.fluid(frame);
    this.phosphor(frame);
    this.composite(frame, target, c);

    if (stepHz > 0) {
      this.blit(target, this.held);
      this.heldValid = true;
    } else this.heldValid = false;
    void g;
  }

  private blit(from: { fbo: WebGLFramebuffer; width: number; height: number }, to: { fbo: WebGLFramebuffer; width: number; height: number }): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.fbo);
    gl.blitFramebuffer(0, 0, from.width, from.height, 0, 0, to.width, to.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }

  private fs(t: Target): void {
    t.bind();
    drawFullscreen(this.gl);
  }

  private fluid(f: VideoFrame): void {
    const gl = this.gl;
    const g = this.scene.g;
    const q = this.q;
    // Sub-step only when the frame was long (keeps the solver stable at low frame rates).
    // Hold: the World is frozen, and so is the fluid (the light hangs).
    const dtAll = Math.min(0.1, f.dt) * g.motion;
    if (dtAll < 1e-5) return;
    const steps = dtAll > 0.034 ? 2 : 1;
    const dt = dtAll / steps;
    const vw = this.vel.width;
    const vh = this.vel.height;
    const tx = 1 / vw;
    const ty = 1 / vh;
    const H = this.worldW / vw;
    gl.bindVertexArray(this.emptyVao);

    for (let s = 0; s < steps; s++) {
      // Field forces.
      const pf = this.p.forces.use();
      pf.tex('uVel', 0, this.vel.read.tex)
        .f2('uWorld', this.worldW, this.worldH)
        .f1('uDt', dt)
        .f1('uTime', f.wall)
        .f4('uKick', g.kick[0], g.kick[1], g.kick[2], 0)
        .f1('uBass', g.bass)
        .f4('uBang', g.bang[0], g.bang[1], g.bang[2], g.bangForce)
        .f1('uGather', g.gather)
        .f4('uPanic', g.panic[0], g.panic[1], g.panic[2], g.panic[3])
        .f1('uDamp', Math.pow(g.velocityKeep, 1 / steps));
      gl.uniform4fv(pf.u('uVoids'), g.voids);
      gl.uniform1i(pf.u('uVoidN'), g.voidCount);
      this.fs(this.vel.write);
      this.vel.swap();

      // Velocity splats (once per frame).
      if (s === 0 && this.scene.vel.count > 0) {
        this.vel.read.bind();
        this.drawSplats(this.scene.vel.data, this.scene.vel.count);
        gl.bindVertexArray(this.emptyVao);
      }

      // Vorticity confinement: the swirl.
      this.p.curl.use().tex('uVel', 0, this.vel.read.tex).f2('uTexel', tx, ty).f1('uH', H);
      this.fs(this.curl);
      this.p.vorticity
        .use()
        .tex('uVel', 0, this.vel.read.tex)
        .tex('uCurl', 1, this.curl.tex)
        .f2('uTexel', tx, ty)
        .f1('uH', H)
        .f1('uCurlK', g.curl)
        .f1('uDt', dt);
      this.fs(this.vel.write);
      this.vel.swap();

      // Viscous diffusion (Laws: viscosity).
      if (q.diffuseIters > 0 && g.viscosity > 0.02) {
        this.p.copy.use().tex('uSrc', 0, this.vel.read.tex);
        this.fs(this.x0);
        const a = (g.viscosity * 0.0015 * dt) / (H * H);
        for (let i = 0; i < q.diffuseIters; i++) {
          this.p.diffuse.use().tex('uX', 0, this.vel.read.tex).tex('uX0', 1, this.x0.tex).f2('uTexel', tx, ty).f1('uA', a);
          this.fs(this.vel.write);
          this.vel.swap();
        }
      }

      // Projection.
      this.p.divergence.use().tex('uVel', 0, this.vel.read.tex).f2('uTexel', tx, ty).f1('uH', H);
      this.fs(this.div);
      this.p.scale.use().tex('uSrc', 0, this.pressure.read.tex).f1('uK', 0.8);
      this.fs(this.pressure.write);
      this.pressure.swap();
      const pp = this.p.pressure;
      for (let i = 0; i < q.pressureIters; i++) {
        pp.use().tex('uP', 0, this.pressure.read.tex).tex('uDiv', 1, this.div.tex).f2('uTexel', tx, ty).f1('uH', H);
        this.fs(this.pressure.write);
        this.pressure.swap();
      }
      this.p.gradient.use().tex('uP', 0, this.pressure.read.tex).tex('uVel', 1, this.vel.read.tex).f2('uTexel', tx, ty).f1('uH', H);
      this.fs(this.vel.write);
      this.vel.swap();

      // Self-advection.
      const pa = this.p.advect.use();
      pa.tex('uVel', 0, this.vel.read.tex).tex('uSrc', 1, this.vel.read.tex).f1('uDt', dt).f2('uWorld', this.worldW, this.worldH).f1('uDecay', 1);
      gl.uniform1i(pa.u('uVoidN'), 0);
      this.fs(this.vel.write);
      this.vel.swap();
    }

    // Dye.
    if (this.scene.dye.count > 0) {
      this.dye.read.bind();
      this.drawSplats(this.scene.dye.data, this.scene.dye.count);
      gl.bindVertexArray(this.emptyVao);
    }
    const pa = this.p.advect.use();
    pa.tex('uVel', 0, this.vel.read.tex).tex('uSrc', 1, this.dye.read.tex).f1('uDt', dtAll).f2('uWorld', this.worldW, this.worldH).f1('uDecay', g.dyeKeep);
    // Voids eat light (w = presence).
    const vv = this.voidTmp;
    vv.fill(0);
    for (let i = 0; i < g.voidCount; i++) {
      vv[i * 4] = g.voids[i * 4];
      vv[i * 4 + 1] = g.voids[i * 4 + 1];
      vv[i * 4 + 2] = g.voids[i * 4 + 2];
      vv[i * 4 + 3] = g.voidRim[i * 4 + 1];
    }
    gl.uniform4fv(pa.u('uVoids'), vv);
    gl.uniform1i(pa.u('uVoidN'), g.voidCount);
    this.fs(this.dye.write);
    this.dye.swap();
  }

  private drawSplats(data: Float32Array, count: number): void {
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    this.p.splat.use().f2('uWorld', this.worldW, this.worldH);
    gl.bindVertexArray(this.splatVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.splatInst);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * SPLAT_FLOATS), gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.disable(gl.BLEND);
  }

  private phosphor(f: VideoFrame): void {
    const gl = this.gl;
    const g = this.scene.g;
    gl.bindVertexArray(this.emptyVao);
    this.light.clear(0, 0, 0, 1);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    const px = this.worldH / this.h;
    const sp = this.p.shape.use();
    sp.f2('uWorld', this.worldW, this.worldH).f1('uPx', px).f1('uTime', f.wall).f1('uSpacing', g.spacing);
    const sc = this.scene;
    gl.uniform4fv(sp.u('uInterf'), g.interf);
    gl.uniform4fv(sp.u('uVoids'), g.voids);
    gl.uniform1i(sp.u('uVoidN'), g.voidCount);
    if (sc.quads.count > 0) {
      gl.uniform1i(sp.u('uAnnulus'), 0);
      gl.bindVertexArray(this.quadVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadInst);
      gl.bufferData(gl.ARRAY_BUFFER, sc.quads.data.subarray(0, sc.quads.count * INST_FLOATS), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, sc.quads.count);
    }
    // Particles.
    const P = sc.particles;
    if (this.q.particles > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.partBuf);
      if (P.dirtyHi > P.dirtyLo) {
        gl.bufferSubData(gl.ARRAY_BUFFER, P.dirtyLo * PARTICLE_FLOATS * 4, P.data, P.dirtyLo * PARTICLE_FLOATS, (P.dirtyHi - P.dirtyLo) * PARTICLE_FLOATS);
        P.clean();
      }
      this.p.particle.use().f2('uWorld', this.worldW, this.worldH).f1('uTime', sc.clock).f1('uPxPerSu', this.h / this.worldH);
      gl.bindVertexArray(this.partVao);
      gl.drawArrays(gl.POINTS, 0, this.partCap);
    } else P.clean();
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.emptyVao);
    this.p.phosphor.use().tex('uPrev', 0, this.phos.read.tex).tex('uLight', 1, this.light.tex).f1('uKeep', g.phosphorKeep);
    this.fs(this.phos.write);
    this.phos.swap();
  }

  private composite(f: VideoFrame, target: VideoTarget, c: number): void {
    const gl = this.gl;
    const g = this.scene.g;
    const q = this.q;
    gl.bindVertexArray(this.emptyVao);
    // Scene.
    const ps = this.p.scene.use();
    ps.tex('uDye', 0, this.dye.read.tex)
      .tex('uPhos', 1, this.phos.read.tex)
      .tex('uVel', 2, this.vel.read.tex)
      .f2('uWorld', this.worldW, this.worldH)
      .f1('uTime', f.wall)
      .f1('uDyeGain', this.fluidOn ? 1 : 0)
      .f1('uPump', g.pump)
      .f1('uWobble', g.wobble)
      .f4('uBang', g.bang[0], g.bang[1], g.bang[2], g.bang[3])
      .f1('uGlitch', this.glitch * 0.5);
    gl.uniform4fv(ps.u('uVoids'), g.voids);
    gl.uniform4fv(ps.u('uVoidRim'), g.voidRim);
    gl.uniform1i(ps.u('uVoidN'), g.voidCount);
    const kc = f.palette.kinds;
    ps.f3('uVoidColour', kc[18], kc[19], kc[20]);
    this.fs(this.sceneT);
    // Pulses and Beat Rings: crisp, glassy rings drawn fresh each frame (no phosphor smear).
    const sc = this.scene;
    if (sc.rings.count > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      const sp = this.p.shape.use();
      sp.f2('uWorld', this.worldW, this.worldH).f1('uPx', this.worldH / this.h).f1('uTime', f.wall).i1('uAnnulus', 1).f1('uSpacing', g.spacing);
      gl.uniform4fv(sp.u('uInterf'), g.interf);
      gl.uniform4fv(sp.u('uVoids'), g.voids);
      gl.uniform1i(sp.u('uVoidN'), g.voidCount);
      gl.bindVertexArray(this.annVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.annInst);
      gl.bufferData(gl.ARRAY_BUFFER, sc.rings.data.subarray(0, sc.rings.count * INST_FLOATS), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (S.ANNULUS_SEGMENTS + 1), sc.rings.count);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(this.emptyVao);
    }

    // Bloom (dual filter).
    const L = this.bloomDown.length;
    const simple = q.bloomSimple ? 1 : 0;
    const d0 = this.bloomDown[0];
    this.p.bloomPre.use().tex('uSrc', 0, this.sceneT.tex).f2('uTexel', 1 / this.sceneT.width, 1 / this.sceneT.height).f1('uThreshold', 0.22);
    this.fs(d0);
    for (let i = 1; i < L; i++) {
      const src = this.bloomDown[i - 1];
      this.p.bloomDown.use().tex('uSrc', 0, src.tex).f2('uTexel', 1 / src.width, 1 / src.height).i1('uSimple', simple);
      this.fs(this.bloomDown[i]);
    }
    let bloomTex = this.bloomDown[L - 1].tex;
    for (let i = L - 2; i >= 0; i--) {
      const src = i === L - 2 ? this.bloomDown[L - 1] : this.bloomUp[i + 1];
      this.p.bloomUp
        .use()
        .tex('uSrc', 0, src.tex)
        .tex('uBase', 1, this.bloomDown[i].tex)
        .f2('uTexel', 1 / src.width, 1 / src.height)
        .f1('uScatter', 0.85)
        .i1('uSimple', simple);
      this.fs(this.bloomUp[i]);
      bloomTex = this.bloomUp[i].tex;
    }

    // Final + Crunch.
    const short = Math.min(target.width, target.height);
    const sPix = Math.pow(smooth(0.22, 1, c), 1.35);
    // Pressure 4 (Crush): whatever the Crunch, the light gets chunky and the palette collapses.
    const crush = g.crush;
    const lowShort = Math.min(short + (96 - short) * sPix, short + (120 - short) * crush);
    const pix = Math.max(1, Math.round(short / Math.max(16, lowShort)));
    const qz = smooth(0.12, 0.95, c);
    let levels = c < 0.12 ? 255 : Math.exp(Math.log(64) + (Math.log(7) - Math.log(64)) * qz);
    if (crush > 0.01) levels = Math.min(levels, 255 + (4 - 255) * crush);
    const scan = Math.max(smooth(0.45, 0.9, c) * 0.38, crush * 0.25);
    const cycle = Math.max(smooth(0.62, 1, c) * 0.55, crush * 0.45);
    const beat = f.hasWorld ? f.snap[SH.beat] : f.wall * 2;
    const cycleOff = Math.floor(beat * 2) / 16;
    const grain = 0.022 * smooth(0.08, 0.35, c) * (1 - smooth(0.6, 0.9, c));
    const bloomK = (0.85 - 0.55 * c) * (1 + g.haze * 0.6) * (L > 3 ? 1 : 0.85) + g.bangBloom;
    const pf = this.p.final.use();
    pf.tex('uScene', 0, this.sceneT.tex)
      .tex('uBloom', 1, bloomTex)
      .f2('uRes', target.width, target.height)
      .f1('uBloomK', g.black ? 0.6 : bloomK)
      .f1('uExposure', 1.0)
      .f3('uTint', f.palette.tint[0] * g.presence, f.palette.tint[1] * g.presence, f.palette.tint[2] * g.presence)
      .f1('uPix', pix)
      .f1('uLevels', levels)
      .f1('uDither', 1 - 0.65 * crush)
      .f1('uScan', scan)
      .f2('uCycle', cycle, cycleOff)
      .f1('uSplit', g.split)
      .f1('uInvert', g.invert)
      .i1('uSafeInvert', f.safeLight ? 1 : 0)
      .f1('uGrain', grain)
      .f1('uTime', f.wall)
      .f1('uBlack', g.black ? 1 : 0);
    gl.uniform3fv(pf.u('uRamp'), f.palette.ramp);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.width, target.height);
    drawFullscreen(gl);
  }

  stats(): VideoChipStats {
    return { unitsUsed: Math.min(INJECTORS, this.scene.injectorsUsed), sharing: this.scene.sharing, fluid: this.fluidOn ? this.vel.width : 0 };
  }

  lost(): void {
    this.ready = false;
    this.bloomDown = [];
    this.bloomUp = [];
    this.heldValid = false;
  }

  dispose(): void {
    if (!this.ready) return;
    const gl = this.gl;
    for (const k in this.p) this.p[k].dispose();
    for (const t of [this.vel, this.dye, this.pressure, this.phos]) t.dispose();
    for (const t of [this.div, this.curl, this.x0, this.sceneT, this.light, this.held, ...this.bloomDown, ...this.bloomUp]) t.dispose();
    for (const b of [this.quadInst, this.annInst, this.splatInst, this.partBuf]) gl.deleteBuffer(b);
    for (const v of [this.emptyVao, this.quadVao, this.annVao, this.splatVao, this.partVao]) gl.deleteVertexArray(v);
    this.ready = false;
  }
}

export function createNebula(): VideoChip {
  return new NebulaChip();
}
