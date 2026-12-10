/**
 * Safe Light on the GPU (design/24-test-plan.md §Safe Light, normative; rule 10).
 *
 * Runs after every video chip, on the final image, before it reaches the screen. GPU only, no
 * readback: each frame renders a 32 × 18 luminance + redness texture, updates a state texture holding
 * each cell's recent transitions (ages of the last 6), reduces it to the fraction of cells at ≥ 3
 * flashes per second, and — if over 25% — the final pass blends the frame with the previous output so
 * the luminance change per frame stays under 10% (and a 0.8 s low-pass turns strobes into fades).
 * It also analyses its own previous OUTPUT into a second state texture, and a guard pass holds any cell one
 * transition short of the limit while such cells are widespread (safelight-math.ts, "The output guard"), so what
 * reaches the screen never goes over it. The blend is per cell and in linear light.
 *
 * No chip, Cartridge, Style or Corruption can reach this: it takes a texture in and writes the screen.
 * Only the settings screen calls `setSettings`.
 *
 * SAFETY ISOLATION: imports nothing from chips or Working Memory (self-contained GL helpers).
 * If the device can't render float targets, the 32 × 18 analysis is read back synchronously (before
 * the frame is shown) and the state runs in JS — the same math, so the same result.
 */
import { SL_COLS, SL_ROWS, SL_CELLS, ENGAGE_MARGIN, GUARD_AREA, limitsFor, lumLinear, rednessLinear, type SafeLightSettings } from './safelight-math';
import { SafeLightCpu } from './safelight-cpu';
import { SL_FULLSCREEN_VS, SL_ANALYSE_FS, SL_STATE_FS, SL_REDUCE_FS, SL_FINAL_FS, SL_RISK_FS, SL_GUARD_FS } from './safelight-shaders';

interface Tex {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

export class SafeLightGpu {
  private gl: WebGL2RenderingContext;
  private float: boolean;
  private progs: Record<string, { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> }> = {};
  private vao: WebGLVertexArrayObject;
  private analysis!: Tex;
  /** Analysis of the previous output (what was shown). */
  private analysisOut!: Tex;
  private state: Array<{ fbo: WebGLFramebuffer; tex: WebGLTexture[] }> = [];
  private stateIdx = 0;
  /** Output tracker (same layout as `state`). */
  private outState: Array<{ fbo: WebGLFramebuffer; tex: WebGLTexture[] }> = [];
  private outStateIdx = 0;
  private risk: Tex | null = null;
  /** Per-cell weights: rendered by the guard pass (float), or uploaded from the JS state (8-bit). */
  private weights: Tex | null = null;
  private weightTex: WebGLTexture | null = null;
  private prevDt = 1 / 60;
  private reduce: Tex[] = [];
  private reduceIdx = 0;
  private out: Tex[] = [];
  private outIdx = 0;
  private outValid = false;
  private w = 0;
  private h = 0;
  private settings: SafeLightSettings = { enabled: true, reducedMotion: false };
  private cpu: SafeLightCpu | null = null;
  private readBuf: Uint8Array | null = null;
  private lumTmp = new Float32Array(SL_CELLS);
  private redTmp = new Float32Array(SL_CELLS);
  private curRGB = new Float32Array(SL_CELLS * 3);
  private prevRGB = new Float32Array(SL_CELLS * 3);

  constructor(gl: WebGL2RenderingContext, floatTargets: boolean) {
    this.gl = gl;
    this.float = floatTargets;
    this.vao = gl.createVertexArray()!;
    this.progs.analyse = this.prog(SL_ANALYSE_FS);
    this.progs.final = this.prog(SL_FINAL_FS);
    this.analysis = this.tex(SL_COLS, SL_ROWS, floatTargets);
    this.analysisOut = this.tex(SL_COLS, SL_ROWS, floatTargets);
    if (floatTargets) {
      this.progs.state = this.prog(SL_STATE_FS);
      this.progs.reduce = this.prog(SL_REDUCE_FS);
      this.progs.risk = this.prog(SL_RISK_FS);
      this.progs.guard = this.prog(SL_GUARD_FS);
      const mrt = () => {
        const fbo = gl.createFramebuffer()!;
        const texs: WebGLTexture[] = [];
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        for (let a = 0; a < 3; a++) {
          const t = this.rawTex(SL_COLS, SL_ROWS, true);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + a, gl.TEXTURE_2D, t, 0);
          texs.push(t);
        }
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
        return { fbo, tex: texs };
      };
      for (let k = 0; k < 2; k++) {
        this.state.push(mrt());
        this.outState.push(mrt());
      }
      this.reduce = [this.tex(1, 1, true), this.tex(1, 1, true)];
      this.risk = this.tex(1, 1, true);
      this.weights = this.tex(SL_COLS, SL_ROWS, true);
      this.resetState();
    } else {
      this.cpu = new SafeLightCpu();
      this.readBuf = new Uint8Array(SL_CELLS * 4);
      // Weights from the JS state, uploaded each frame (R32F is sampleable without float render targets).
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, SL_COLS, SL_ROWS, 0, gl.RED, gl.FLOAT, new Float32Array(SL_CELLS).fill(1));
      this.weightTex = t;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  setSettings(s: SafeLightSettings): void {
    this.settings = { enabled: !!s.enabled, reducedMotion: !!s.reducedMotion };
    this.cpu?.setSettings(this.settings);
  }

  /** Fresh state (after a context restore, or a resize that changed the picture entirely). */
  resetState(): void {
    const gl = this.gl;
    this.cpu?.reset();
    for (const s of [...this.state, ...this.outState]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, s.fbo);
      gl.clearBufferfv(gl.COLOR, 0, [0, 1, 0, 1]);
      gl.clearBufferfv(gl.COLOR, 1, [8, 8, 8, 8]);
      gl.clearBufferfv(gl.COLOR, 2, [8, 8, 0, 0]);
    }
    for (const r of this.reduce) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, r.fbo);
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.outValid = false;
  }

  resize(w: number, h: number): void {
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    for (const t of this.out) this.freeTex(t);
    this.out = [this.tex(w, h, this.float), this.tex(w, h, this.float)];
    this.outValid = false;
  }

  /**
   * Take the chip's image, write the protected image to the default framebuffer (`screenW × screenH`).
   */
  run(image: WebGLTexture, dt: number, screenW: number, screenH: number): void {
    const gl = this.gl;
    if (this.w === 0) this.resize(screenW, screenH);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    dt = Math.max(0, Math.min(0.25, dt));
    const lim = limitsFor(this.settings);

    const need = lim.flashes * 2;
    const havePrev = this.outValid;
    const prev = this.out[this.outIdx];

    // 1. Analysis of the chip's image, and of the previous output (what is on screen now).
    this.analyse(image, this.analysis);
    if (havePrev) this.analyse(prev.tex, this.analysisOut);

    let wTex: WebGLTexture;
    if (this.float) {
      // 2. Input state (this frame), and output state (the frame just shown, with its own dt).
      this.stateIdx = this.stateStep(this.state, this.stateIdx, this.analysis.tex, dt, need);
      if (havePrev) this.outStateIdx = this.stateStep(this.outState, this.outStateIdx, this.analysisOut.tex, this.prevDt, need);
      const dst = this.state[this.stateIdx];
      const os = this.outState[this.outStateIdx];
      // 3. Reduce: engagement from the input.
      const rs = this.reduce[this.reduceIdx];
      const rd = this.reduce[1 - this.reduceIdx];
      const re = this.use('reduce');
      re.tex('uS2', 0, dst.tex[2]).tex('uPrev', 1, rs.tex).f1('uDt', dt).f1('uArea', lim.area * ENGAGE_MARGIN).f1('uEnabled', this.settings.enabled ? 1 : 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, rd.fbo);
      gl.viewport(0, 0, 1, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.reduceIdx = 1 - this.reduceIdx;
      // 4. Risk: how much of the output is one transition from the limit.
      this.use('risk').tex('uS2', 0, os.tex[2]).f1('uNeed', need);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.risk!.fbo);
      gl.viewport(0, 0, 1, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // 5. Guard: per-cell weights.
      this.use('guard')
        .tex('uCur', 0, this.analysis.tex)
        .tex('uPrev', 1, this.analysisOut.tex)
        .tex('uOS0', 2, os.tex[0])
        .tex('uOS2', 3, os.tex[2])
        .tex('uReduce', 4, rd.tex)
        .tex('uRisk', 5, this.risk!.tex)
        .f1('uDt', dt)
        .f1('uNeed', need)
        .f1('uGuardArea', lim.area * GUARD_AREA)
        .f1('uEnabled', this.settings.enabled ? 1 : 0)
        .f1('uHavePrev', havePrev ? 1 : 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.weights!.fbo);
      gl.viewport(0, 0, SL_COLS, SL_ROWS);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      wTex = this.weights!.tex;
    } else {
      // 8-bit fallback: read the tiny analyses now (before this frame is shown) and run the JS state and guard.
      const cpu = this.cpu!;
      this.readCells(this.analysis, this.curRGB);
      for (let c = 0; c < SL_CELLS; c++) {
        const R = this.curRGB[c * 3], G = this.curRGB[c * 3 + 1], B = this.curRGB[c * 3 + 2];
        this.lumTmp[c] = lumLinear(R, G, B);
        this.redTmp[c] = rednessLinear(R, G, B);
      }
      cpu.analyseCells(this.lumTmp, this.redTmp, dt);
      if (havePrev) {
        this.readCells(this.analysisOut, this.prevRGB);
        cpu.observe(this.prevRGB, this.prevDt);
        cpu.plan(this.prevRGB, this.curRGB, dt);
      } else cpu.weights.fill(1);
      gl.bindTexture(gl.TEXTURE_2D, this.weightTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SL_COLS, SL_ROWS, gl.RED, gl.FLOAT, cpu.weights);
      wTex = this.weightTex!;
    }

    // 6. Final blend into the next output texture.
    const next = this.out[1 - this.outIdx];
    const fi = this.use('final');
    fi.tex('uCur', 0, image)
      .tex('uPrevOut', 1, havePrev ? prev.tex : image)
      .tex('uW', 2, wTex)
      .f1('uMinStep', this.float ? 0 : 1 / 255);
    gl.bindFramebuffer(gl.FRAMEBUFFER, next.fbo);
    gl.viewport(0, 0, next.w, next.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.outIdx = 1 - this.outIdx;
    this.outValid = true;
    this.prevDt = dt;

    // 7. To the screen.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, next.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, next.w, next.h, 0, 0, screenW, screenH, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindVertexArray(null);
  }

  /**
   * Diagnostic only (lab, tests — never in the product loop): the 32 × 18 luminance/redness of the
   * chip's image (`which = 'in'`) or of the last protected output (`'out'`). Stalls the GPU.
   */
  debugCells(image: WebGLTexture, which: 'in' | 'out', lum: Float32Array, red: Float32Array): void {
    const gl = this.gl;
    if (!this.dbg) this.dbg = this.tex(SL_COLS, SL_ROWS, this.float);
    const src = which === 'in' ? image : this.out[this.outIdx].tex;
    gl.bindVertexArray(this.vao);
    this.use('analyse').tex('uImg', 0, src);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.dbg.fbo);
    gl.viewport(0, 0, SL_COLS, SL_ROWS);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (this.float) {
      const buf = new Float32Array(SL_CELLS * 4);
      gl.readPixels(0, 0, SL_COLS, SL_ROWS, gl.RGBA, gl.FLOAT, buf);
      for (let i = 0; i < SL_CELLS; i++) {
        // Analysis texels are (R, G, B, lum), linear.
        lum[i] = buf[i * 4 + 3];
        red[i] = rednessLinear(buf[i * 4], buf[i * 4 + 1], buf[i * 4 + 2]);
      }
    } else {
      const buf = new Uint8Array(SL_CELLS * 4);
      gl.readPixels(0, 0, SL_COLS, SL_ROWS, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      for (let i = 0; i < SL_CELLS; i++) {
        lum[i] = buf[i * 4 + 3] / 255;
        red[i] = rednessLinear(buf[i * 4] / 255, buf[i * 4 + 1] / 255, buf[i * 4 + 2] / 255);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
  }
  private dbg: Tex | null = null;

  /** Diagnostic only (lab, tests): read the 1 × 1 reduction — (fraction, engagement). Stalls; never in the frame loop. */
  debugRead(): [number, number] {
    const gl = this.gl;
    if (!this.float) return [this.cpu!.analyser.fraction, this.cpu!.engage];
    const buf = new Float32Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.reduce[this.reduceIdx].fbo);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return [buf[0], buf[1]];
  }

  dispose(): void {
    const gl = this.gl;
    for (const k in this.progs) gl.deleteProgram(this.progs[k].p);
    for (const t of [this.analysis, this.analysisOut, ...this.reduce, ...this.out]) this.freeTex(t);
    if (this.risk) this.freeTex(this.risk);
    if (this.weights) this.freeTex(this.weights);
    if (this.weightTex) gl.deleteTexture(this.weightTex);
    for (const s of [...this.state, ...this.outState]) {
      gl.deleteFramebuffer(s.fbo);
      for (const t of s.tex) gl.deleteTexture(t);
    }
    gl.deleteVertexArray(this.vao);
  }

  // ── tiny GL helpers (kept local: Safe Light depends on nothing) ──

  private analyse(src: WebGLTexture, dst: Tex): void {
    const gl = this.gl;
    this.use('analyse').tex('uImg', 0, src);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
    gl.viewport(0, 0, SL_COLS, SL_ROWS);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** One tracker update (MRT ping-pong); returns the new index. */
  private stateStep(set: Array<{ fbo: WebGLFramebuffer; tex: WebGLTexture[] }>, idx: number, analysis: WebGLTexture, dt: number, need: number): number {
    const gl = this.gl;
    const src = set[idx];
    const dst = set[1 - idx];
    this.use('state').tex('uA', 0, analysis).tex('uS0', 1, src.tex[0]).tex('uS1', 2, src.tex[1]).tex('uS2', 3, src.tex[2]).f1('uDt', dt).f1('uNeed', need);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
    gl.viewport(0, 0, SL_COLS, SL_ROWS);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return 1 - idx;
  }

  /** 8-bit path: read an analysis texture as mean linear RGB triples. Synchronous, 32 × 18 only. */
  private readCells(t: Tex, rgb: Float32Array): void {
    const gl = this.gl;
    const buf = this.readBuf!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.readPixels(0, 0, SL_COLS, SL_ROWS, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    for (let i = 0; i < SL_CELLS; i++) {
      rgb[i * 3] = buf[i * 4] / 255;
      rgb[i * 3 + 1] = buf[i * 4 + 1] / 255;
      rgb[i * 3 + 2] = buf[i * 4 + 2] / 255;
    }
  }

  private prog(fs: string): { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> } {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`[safelight] ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, SL_FULLSCREEN_VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`[safelight] link: ${gl.getProgramInfoLog(p)}`);
    return { p, u: new Map() };
  }

  private use(name: string) {
    const gl = this.gl;
    const pr = this.progs[name];
    gl.useProgram(pr.p);
    const loc = (n: string) => {
      let l = pr.u.get(n);
      if (l === undefined) {
        l = gl.getUniformLocation(pr.p, n);
        pr.u.set(n, l);
      }
      return l;
    };
    const api = {
      tex(n: string, unit: number, t: WebGLTexture) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.uniform1i(loc(n), unit);
        return api;
      },
      f1(n: string, v: number) {
        gl.uniform1f(loc(n), v);
        return api;
      },
    };
    return api;
  }

  private rawTex(w: number, h: number, float: boolean): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return t;
  }

  private tex(w: number, h: number, float: boolean): Tex {
    const gl = this.gl;
    const tex = this.rawTex(w, h, float);
    if (w > 1 && h > 1 && (w !== SL_COLS || h !== SL_ROWS)) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w, h };
  }

  private freeTex(t: Tex): void {
    this.gl.deleteTexture(t.tex);
    this.gl.deleteFramebuffer(t.fbo);
  }
}
